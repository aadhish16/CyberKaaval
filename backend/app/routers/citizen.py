"""Citizen portal: drafts, intake chat, attachments, submission and tracking.

A citizen only ever sees their own drafts/cases, citizen-visible status entries and clarification requests.
"""
from __future__ import annotations

import html
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..audit import audit
from ..config import get_settings
from ..db import get_db
from ..models import Case, CaseRevision, ChatMessage, ChatThread, ClarificationRequest, ComplaintDraft, StatusHistory, User
from ..routers.auth import DEMO_ACCOUNTS
from ..security import limiter, require_role, require_writable
from ..serializers import iso, message_out
from ..services import intake
from ..services.gemini import GeminiError
from ..services.intake_files import add_evidence
from ..services.money import format_inr, to_paise
from ..services.storage import sanitize_filename, sha256_hex, sniff

router = APIRouter(prefix="/api", tags=["citizen"])
citizen = require_role("citizen")
CATEGORIES = ("investment_fraud", "job_scam", "impersonation", "payment_dispute", "harassment", "other")
DRAFT_FIELDS = ("category", "incident_date", "incident_time", "description", "amount", "currency", "platform", "preferred_language", "city", "original_text", "writing_language")


class DraftPatch(BaseModel):
    category: str | None = None
    incident_date: str | None = Field(default=None, max_length=40)
    incident_time: str | None = Field(default=None, max_length=20)
    description: str | None = Field(default=None, max_length=5000)
    amount: str | None = Field(default=None, max_length=20)
    currency: str | None = Field(default=None, max_length=3)
    platform: str | None = Field(default=None, max_length=80)
    preferred_language: str | None = Field(default=None, pattern="^(en|ta)$")
    city: str | None = Field(default=None, max_length=80)
    # The citizen's own words before any suggestions, and the language they write in (English, Tamil, Tanglish).
    original_text: str | None = Field(default=None, max_length=5000)
    writing_language: str | None = Field(default=None, max_length=20)
    synthetic_confirmed: bool | None = None


def _draft(db: Session, user: User, draft_id: int) -> ComplaintDraft:
    d = db.get(ComplaintDraft, draft_id)
    if not d or d.citizen_id != user.id:
        raise HTTPException(404, detail={"code": "draft_not_found", "message": "Draft not found."})
    return d


def _draft_out(d: ComplaintDraft) -> dict[str, Any]:
    data = dict(d.data or {})
    atts = [{k: v for k, v in a.items() if k != "path"} for a in data.pop("attachments", [])]
    return {"id": d.id, "fields": data, "attachments": atts, "synthetic_confirmed": d.synthetic_confirmed, "submitted_case_ref": None, "updated_at": iso(d.updated_at)}


@router.get("/drafts")
def list_drafts(user: User = Depends(citizen), db: Session = Depends(get_db)):
    ds = db.scalars(select(ComplaintDraft).where(ComplaintDraft.citizen_id == user.id, ComplaintDraft.submitted_case_id.is_(None)).order_by(ComplaintDraft.id.desc()))
    return [_draft_out(d) for d in ds]


@router.post("/drafts")
def create_draft(user: User = Depends(citizen), _w: User = Depends(require_writable), db: Session = Depends(get_db)):
    d = ComplaintDraft(citizen_id=user.id, data={"preferred_language": user.preferred_language, "currency": "INR"})
    db.add(d)
    db.commit()
    return _draft_out(d)


@router.get("/drafts/{draft_id}")
def get_draft(draft_id: int, user: User = Depends(citizen), db: Session = Depends(get_db)):
    return _draft_out(_draft(db, user, draft_id))


@router.patch("/drafts/{draft_id}")
def patch_draft(draft_id: int, body: DraftPatch, user: User = Depends(citizen), db: Session = Depends(get_db)):
    d = _draft(db, user, draft_id)
    if d.submitted_case_id:
        raise HTTPException(409, detail={"code": "already_submitted", "message": "This draft was already submitted."})
    upd = body.model_dump(exclude_unset=True)
    if "category" in upd and upd["category"] and upd["category"] not in CATEGORIES:
        raise HTTPException(422, detail={"code": "bad_category", "message": "Unknown category."})
    if "amount" in upd and upd["amount"] and to_paise(upd["amount"]) is None:
        raise HTTPException(422, detail={"code": "bad_amount", "message": "Amount must be a number, e.g. 75000."})
    if "synthetic_confirmed" in upd:
        d.synthetic_confirmed = bool(upd.pop("synthetic_confirmed"))
    data = dict(d.data or {})
    for k, v in upd.items():
        if k in DRAFT_FIELDS:
            data[k] = v
    d.data = data
    db.commit()
    return _draft_out(d)


@router.delete("/drafts/{draft_id}")
def delete_draft(draft_id: int, user: User = Depends(citizen), _w: User = Depends(require_writable), db: Session = Depends(get_db)):
    """Deletes an unsubmitted draft, its intake chat (FK cascade) and its uploaded files."""
    d = _draft(db, user, draft_id)
    if d.submitted_case_id:
        raise HTTPException(409, detail={"code": "already_submitted", "message": "Submitted drafts cannot be deleted."})
    paths = [Path(a["path"]) for a in (d.data or {}).get("attachments", []) if a.get("path")]
    db.delete(d)
    db.commit()
    for p in paths:
        p.unlink(missing_ok=True)
    folder = Path(get_settings().storage_dir) / "drafts" / str(draft_id)
    if folder.is_dir() and not any(folder.iterdir()):
        folder.rmdir()
    return {"ok": True}


@router.post("/drafts/{draft_id}/files")
async def add_draft_files(draft_id: int, request: Request, files: list[UploadFile] = File(...), user: User = Depends(citizen), db: Session = Depends(get_db)):
    s = get_settings()
    limiter.check(f"upload:{user.id}", s.upload_rate_per_min)
    d = _draft(db, user, draft_id)
    if d.submitted_case_id:
        raise HTTPException(409, detail={"code": "already_submitted", "message": "This draft was already submitted."})
    data = dict(d.data or {})
    atts = list(data.get("attachments", []))
    results = []
    for uf in files:
        raw = await uf.read(s.max_file_mb * 1024 * 1024 + 1)
        name = sanitize_filename(uf.filename or "file")
        try:
            if len(raw) > s.max_file_mb * 1024 * 1024:
                raise HTTPException(413, detail={"code": "file_too_large", "message": f"{name} exceeds {s.max_file_mb} MB."})
            if not raw:  # checked here too, or the draft keeps a file that later blocks submission
                raise HTTPException(422, detail={"code": "empty_file", "message": f"{name} is empty."})
            kind = sniff(raw, name)
        except HTTPException as exc:
            results.append({"filename": name, "ok": False, "error": exc.detail})
            continue
        sha = sha256_hex(raw)
        if any(a["sha256"] == sha for a in atts):
            results.append({"filename": name, "ok": True, "duplicate": True, "sha256": sha})
            continue
        if len(atts) >= s.max_files_per_case:
            results.append({"filename": name, "ok": False, "error": {"code": "too_many_files", "message": "File limit reached."}})
            continue
        folder = Path(s.storage_dir) / "drafts" / str(d.id)
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / f"{sha}{kind.ext}"
        path.write_bytes(raw)
        atts.append({"sha256": sha, "filename": name, "kind": kind.kind, "mime": kind.mime, "size": len(raw), "path": str(path)})
        results.append({"filename": name, "ok": True, "sha256": sha})
    data["attachments"] = atts
    d.data = data
    db.commit()
    return {"results": results, "draft": _draft_out(d)}


@router.delete("/drafts/{draft_id}/files/{sha}")
def remove_draft_file(draft_id: int, sha: str, user: User = Depends(citizen), db: Session = Depends(get_db)):
    d = _draft(db, user, draft_id)
    data = dict(d.data or {})
    keep = []
    for a in data.get("attachments", []):
        if a["sha256"] == sha:
            Path(a["path"]).unlink(missing_ok=True)
        else:
            keep.append(a)
    data["attachments"] = keep
    d.data = data
    db.commit()
    return _draft_out(d)


@router.get("/drafts/{draft_id}/files/{sha}")
def get_draft_file(draft_id: int, sha: str, user: User = Depends(citizen), db: Session = Depends(get_db)):
    from fastapi.responses import Response

    d = _draft(db, user, draft_id)
    for a in (d.data or {}).get("attachments", []):
        if a["sha256"] == sha:
            return Response(Path(a["path"]).read_bytes(), media_type=a["mime"], headers={"Content-Disposition": f'inline; filename="{a["filename"]}"', "X-Content-Type-Options": "nosniff"})
    raise HTTPException(404, detail={"code": "file_not_found", "message": "Attachment not found."})


# ---------------------------------------------------------------- intake chat


def _intake_thread(db: Session, user: User, d: ComplaintDraft) -> ChatThread:
    t = db.scalar(select(ChatThread).where(ChatThread.draft_id == d.id, ChatThread.user_id == user.id, ChatThread.scope == "intake"))
    if not t:
        t = ChatThread(user_id=user.id, scope="intake", draft_id=d.id, title="Complaint assistant")
        db.add(t)
        db.flush()
    return t


class ChatIn(BaseModel):
    message: str = Field(min_length=1, max_length=2000)


@router.get("/drafts/{draft_id}/chat")
def intake_history(draft_id: int, user: User = Depends(citizen), db: Session = Depends(get_db)):
    d = _draft(db, user, draft_id)
    t = _intake_thread(db, user, d)
    db.commit()
    msgs = db.scalars(select(ChatMessage).where(ChatMessage.thread_id == t.id).order_by(ChatMessage.id))
    return {"thread_id": t.id, "messages": [message_out(m) for m in msgs]}


@router.post("/drafts/{draft_id}/chat")
def intake_chat(draft_id: int, body: ChatIn, user: User = Depends(citizen), db: Session = Depends(get_db)):
    limiter.check(f"model:{user.id}", get_settings().model_rate_per_min)
    d = _draft(db, user, draft_id)
    t = _intake_thread(db, user, d)
    history = [{"role": m.role, "content": m.content} for m in db.scalars(select(ChatMessage).where(ChatMessage.thread_id == t.id).order_by(ChatMessage.id))]
    db.add(ChatMessage(thread_id=t.id, role="user", content=body.message))
    fields = {k: v for k, v in (d.data or {}).items() if k != "attachments"}
    try:
        res = intake.respond(body.message, history, fields, (d.data or {}).get("preferred_language", user.preferred_language))
    except GeminiError as ge:
        db.commit()
        raise HTTPException(503, detail={"code": f"ai_{ge.kind}", "message": ge.message + " Your message was saved; you can retry or fill the form manually."})
    m = ChatMessage(thread_id=t.id, role="assistant", content=res["reply"], payload=res, mode=res["mode"])
    db.add(m)
    db.commit()
    return message_out(m)


# ---------------------------------------------------------------- submission & tracking


class SubmitIn(BaseModel):
    confirm_synthetic: bool


def _new_ref(db: Session) -> str:
    n = (db.scalar(select(func.count(Case.id)).where(Case.is_sample.is_(False))) or 0) + 1
    while True:
        ref = f"CK-2026-{n:04d}"
        if not db.scalar(select(Case.id).where(Case.case_ref == ref)):
            return ref
        n += 1


@router.post("/drafts/{draft_id}/submit")
def submit(draft_id: int, body: SubmitIn, user: User = Depends(citizen), _w: User = Depends(require_writable), db: Session = Depends(get_db)):
    d = _draft(db, user, draft_id)
    if d.submitted_case_id:  # idempotent: a repeated click returns the same case
        c = db.get(Case, d.submitted_case_id)
        return {"case_ref": c.case_ref, "duplicate": True}
    if not body.confirm_synthetic:
        raise HTTPException(422, detail={"code": "confirm_required", "message": "Confirm that all details and files are fictional."})
    f = d.data or {}
    missing = [k for k in ("category", "description") if not f.get(k)]
    if missing:
        raise HTTPException(422, detail={"code": "incomplete", "message": "Please complete: " + ", ".join(missing), "fields": missing})
    inv = db.scalar(select(User).where(User.email == DEMO_ACCOUNTS["investigator"]))
    rev = db.scalar(select(User).where(User.email == DEMO_ACCOUNTS["reviewer"]))
    lang = "ta" if any("\u0b80" <= ch <= "\u0bff" for ch in f["description"]) else "en"
    c = Case(
        case_ref=_new_ref(db), title=f"{f['category'].replace('_', ' ').title()} reported by {user.name}", category=f["category"], status="submitted",
        city=f.get("city"), platform=f.get("platform"), incident_date=f.get("incident_date"), narrative=f["description"], narrative_language=lang,
        complainant_name=user.name, reported_amount_paise=to_paise(f.get("amount")), reported_currency=f.get("currency") or "INR",
        citizen_id=user.id, investigator_id=inv.id if inv else None, reviewer_id=rev.id if rev else None,
    )
    db.add(c)
    db.flush()
    for a in f.get("attachments", []):
        raw = Path(a["path"]).read_bytes()
        add_evidence(db, c, raw, a["filename"], user.id, description="Submitted by complainant", cloud_confirmed=True)
    db.add(StatusHistory(case_id=c.id, status="submitted", note="Complaint received (demo).", visible_to_citizen=True, actor_id=user.id))
    d.submitted_case_id = c.id
    d.synthetic_confirmed = True
    audit(db, user.id, "submit_complaint", c.id)
    db.commit()
    return {"case_ref": c.case_ref, "duplicate": False}


def _my_case(db: Session, user: User, ref: str) -> Case:
    c = db.scalar(select(Case).where(Case.case_ref == ref, Case.citizen_id == user.id))
    if not c:
        raise HTTPException(404, detail={"code": "case_not_found", "message": "Case not found."})
    return c


# A complainant may change their complaint or add files until the investigator starts writing the report.
CITIZEN_EDITABLE = ("submitted", "under_review", "awaiting_citizen")
EDIT_LOCKED = {"code": "edit_locked", "message": "This complaint can no longer be changed because the investigator is writing the report or the case is closed. Reply to a clarification request or contact the investigator instead."}
FIELD_LABELS = {"category": "category", "incident_date": "date", "platform": "platform", "description": "description", "amount": "amount"}


def _revisions_out(db: Session, c: Case) -> list[dict[str, Any]]:
    revs = db.scalars(select(CaseRevision).where(CaseRevision.case_id == c.id).order_by(CaseRevision.id))
    return [{"id": r.id, "at": iso(r.created_at), "changes": r.changes, "reason": r.reason} for r in revs]


def _citizen_case_out(db: Session, c: Case) -> dict[str, Any]:
    hist = db.scalars(select(StatusHistory).where(StatusHistory.case_id == c.id, StatusHistory.visible_to_citizen.is_(True)).order_by(StatusHistory.id))
    clar = db.scalars(select(ClarificationRequest).where(ClarificationRequest.case_id == c.id).order_by(ClarificationRequest.id))
    from ..models import Evidence

    evs = db.scalars(select(Evidence).where(Evidence.case_id == c.id).order_by(Evidence.code))
    return {
        "ref": c.case_ref, "title": c.title, "category": c.category, "status": c.status, "incident_date": c.incident_date, "platform": c.platform,
        "description": c.narrative, "reported_amount": format_inr(c.reported_amount_paise), "reported_amount_paise": c.reported_amount_paise, "created_at": iso(c.created_at),
        "editable": c.status in CITIZEN_EDITABLE, "revisions": _revisions_out(db, c),
        "status_history": [{"status": h.status, "note": h.note, "at": iso(h.created_at)} for h in hist],
        "clarifications": [{"id": q.id, "question": q.question, "answer": q.answer, "asked_at": iso(q.created_at), "answered_at": iso(q.answered_at)} for q in clar],
        "files": [{"id": e.code, "filename": e.filename} for e in evs],
    }


@router.get("/my/cases")
def my_cases(user: User = Depends(citizen), db: Session = Depends(get_db)):
    cs = db.scalars(select(Case).where(Case.citizen_id == user.id).order_by(Case.id.desc()))
    return [_citizen_case_out(db, c) for c in cs]


@router.get("/my/cases/{ref}")
def my_case(ref: str, user: User = Depends(citizen), db: Session = Depends(get_db)):
    return _citizen_case_out(db, _my_case(db, user, ref))


class AnswerIn(BaseModel):
    answer: str = Field(min_length=1, max_length=3000)


@router.post("/my/cases/{ref}/clarifications/{cid}/answer")
def answer_clarification(ref: str, cid: int, body: AnswerIn, user: User = Depends(citizen), db: Session = Depends(get_db)):
    c = _my_case(db, user, ref)
    q = db.get(ClarificationRequest, cid)
    if not q or q.case_id != c.id:
        raise HTTPException(404, detail={"code": "not_found", "message": "Request not found."})
    if q.answer:
        raise HTTPException(409, detail={"code": "already_answered", "message": "This request was already answered."})
    q.answer, q.answered_at = body.answer, datetime.now(UTC)
    if c.status == "awaiting_citizen":
        c.status = "under_review"
    db.add(StatusHistory(case_id=c.id, status=c.status, note="Complainant replied to a clarification request.", visible_to_citizen=True, actor_id=user.id))
    audit(db, user.id, "answer_clarification", c.id)
    db.commit()
    return _citizen_case_out(db, c)


class CaseEditIn(BaseModel):
    category: str | None = None
    incident_date: str | None = Field(default=None, max_length=40)
    platform: str | None = Field(default=None, max_length=80)
    description: str | None = Field(default=None, min_length=1, max_length=5000)
    amount: str | None = Field(default=None, max_length=20)
    reason: str = Field(default="", max_length=500)


@router.patch("/my/cases/{ref}")
def citizen_edit_case(ref: str, body: CaseEditIn, user: User = Depends(citizen), _w: User = Depends(require_writable), db: Session = Depends(get_db)):
    """The complainant corrects or adds to their complaint. Previous values are kept as a revision."""
    c = _my_case(db, user, ref)
    if c.status not in CITIZEN_EDITABLE:
        raise HTTPException(409, detail=EDIT_LOCKED)
    upd = body.model_dump(exclude_unset=True)
    reason = (upd.pop("reason", "") or "").strip()
    if "category" in upd and upd["category"] not in CATEGORIES:
        raise HTTPException(422, detail={"code": "bad_category", "message": "Unknown category."})
    new_paise = c.reported_amount_paise
    if "amount" in upd:
        new_paise = to_paise(upd["amount"]) if upd["amount"] not in (None, "") else None
        if upd["amount"] not in (None, "") and new_paise is None:
            raise HTTPException(422, detail={"code": "bad_amount", "message": "Amount must be a number, e.g. 75000."})
    current = {"category": c.category, "incident_date": c.incident_date or "", "platform": c.platform or "", "description": c.narrative,
               "amount": c.reported_amount_paise}
    wanted = {**current, **{k: (v or "") for k, v in upd.items() if k != "amount"}}
    wanted["amount"] = new_paise
    changes = {}
    for k in current:
        if wanted[k] != current[k]:
            old, new = current[k], wanted[k]
            if k == "amount":
                old, new = format_inr(old) if old is not None else "", format_inr(new) if new is not None else ""
            changes[k] = {"from": old, "to": new}
    if not changes:
        return _citizen_case_out(db, c)
    c.category, c.incident_date, c.platform = wanted["category"], wanted["incident_date"] or None, wanted["platform"] or None
    if "description" in changes:
        c.narrative = wanted["description"]
        c.narrative_language = "ta" if any("\u0b80" <= ch <= "\u0bff" for ch in c.narrative) else "en"
    c.reported_amount_paise = new_paise
    c.data_version = (c.data_version or 1) + 1
    c.summary_stale = True
    db.add(CaseRevision(case_id=c.id, actor_id=user.id, changes=changes, reason=reason))
    labels = ", ".join(FIELD_LABELS[k] for k in changes)
    db.add(StatusHistory(case_id=c.id, status=c.status, note=f"Complainant updated the complaint: {labels}." + (f" Reason: {reason}" if reason else ""),
                         visible_to_citizen=True, actor_id=user.id))
    audit(db, user.id, "citizen_edit", c.id, labels)
    db.commit()
    return _citizen_case_out(db, c)


@router.post("/my/cases/{ref}/files")
async def citizen_add_files(ref: str, files: list[UploadFile] = File(...), confirm_synthetic: bool = Form(...), user: User = Depends(citizen), _w: User = Depends(require_writable), db: Session = Depends(get_db)):
    if not confirm_synthetic:
        raise HTTPException(422, detail={"code": "confirm_required", "message": "Confirm the files are fictional."})
    limiter.check(f"upload:{user.id}", get_settings().upload_rate_per_min)
    c = _my_case(db, user, ref)
    if c.status not in CITIZEN_EDITABLE:
        raise HTTPException(409, detail=EDIT_LOCKED)
    out = []
    for uf in files:
        raw = await uf.read()
        try:
            ev, created = add_evidence(db, c, raw, uf.filename or "file", user.id, "Added by complainant", cloud_confirmed=True)
            out.append({"filename": ev.filename, "ok": True, "duplicate": not created})
        except HTTPException as exc:
            out.append({"filename": uf.filename, "ok": False, "error": exc.detail})
    added = [o["filename"] for o in out if o["ok"] and not o.get("duplicate")]
    if added:
        c.data_version = (c.data_version or 1) + 1
        c.summary_stale = True
        db.add(StatusHistory(case_id=c.id, status=c.status, note=f"Complainant added {len(added)} file(s): {', '.join(added)}.", visible_to_citizen=True, actor_id=user.id))
    audit(db, user.id, "citizen_upload", c.id, f"{len(added)} added")
    db.commit()
    return {"results": out, "case": _citizen_case_out(db, c)}


@router.get("/my/cases/{ref}/acknowledgement", response_class=HTMLResponse)
def acknowledgement(ref: str, user: User = Depends(citizen), db: Session = Depends(get_db)):
    c = _my_case(db, user, ref)
    e = html.escape
    body = f"""<!doctype html><html><head><meta charset="utf-8"><title>Acknowledgement {e(c.case_ref)}</title>
<style>body{{font-family:'Nirmala UI','Noto Sans Tamil',Segoe UI,Arial;max-width:640px;margin:32px auto;line-height:1.6}}.b{{background:#fff4e0;border:1px solid #e0a030;padding:8px;font-weight:bold}}</style></head><body>
<div class="b">Demo · Synthetic data only · No official complaint is filed · டெமோ மட்டும்</div>
<h1>CyberKaaval acknowledgement</h1><p>Internal tracking ID: <b>{e(c.case_ref)}</b></p>
<p>Received: {e(iso(c.created_at) or '')}<br>Category: {e(c.category)}<br>Reported amount: {e(format_inr(c.reported_amount_paise))}</p>
<p>This acknowledgement is for a demonstration. It is not a police complaint, FIR or official receipt.</p></body></html>"""
    return HTMLResponse(body, headers={"Content-Disposition": f'attachment; filename="{c.case_ref}_acknowledgement.html"'})
