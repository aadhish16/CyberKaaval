"""Staff case queue, overview, notes, clarifications, status and activity."""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..audit import audit
from ..db import get_db
from ..models import AuditEntry, Case, CaseRevision, ClarificationRequest, Evidence, Note, ReportVersion, StatusHistory, User
from ..security import can_view_case, get_case_for, require_role, require_writable
from ..serializers import case_brief, iso
from ..services.money import format_inr
from ..services.reconcile import missing_information, totals

router = APIRouter(prefix="/api/cases", tags=["cases"])
staff = require_role("investigator", "reviewer")
investigator = require_role("investigator")
CASE_STATUSES = ("submitted", "under_review", "awaiting_citizen", "report_in_progress", "closed_demo")


@router.get("")
def list_cases(
    status: str | None = None,
    category: str | None = None,
    officer: str | None = None,
    q: str | None = Query(default=None, max_length=100),
    date_from: str | None = None,
    date_to: str | None = None,
    user: User = Depends(staff),
    db: Session = Depends(get_db),
):
    users = {u.id: u for u in db.scalars(select(User))}
    accessible = [c for c in db.scalars(select(Case).order_by(Case.id.desc())) if can_view_case(user, c)]
    counts = {s: sum(1 for c in accessible if c.status == s) for s in CASE_STATUSES}
    cats = sorted({c.category for c in accessible})
    officers = sorted({users[c.investigator_id].name for c in accessible if c.investigator_id in users})
    rows = accessible
    if status:
        rows = [c for c in rows if c.status == status]
    if category:
        rows = [c for c in rows if c.category == category]
    if officer:
        rows = [c for c in rows if c.investigator_id in users and users[c.investigator_id].name == officer]
    if q:
        ql = q.lower()
        rows = [c for c in rows if ql in c.case_ref.lower() or ql in c.title.lower() or ql in (c.city or "").lower() or ql in c.complainant_name.lower()]
    if date_from:
        rows = [c for c in rows if c.created_at.date().isoformat() >= date_from]
    if date_to:
        rows = [c for c in rows if c.created_at.date().isoformat() <= date_to]
    return {"items": [case_brief(c, users) for c in rows], "total_accessible": len(accessible), "counts": counts, "categories": cats, "officers": officers}


def _next_steps(db: Session, case: Case, tot: dict, pending_ev: int) -> list[str]:
    steps = []
    if pending_ev:
        steps.append(f"Finish processing or manually review {pending_ev} file(s).")
    if tot["pending_reviews"]:
        steps.append(f"Review {tot['pending_reviews']} extracted field(s) against their sources.")
    if tot["conflicts"] or tot["possible_matches"]:
        steps.append("Resolve conflicting or possible receipt matches on the Transactions tab.")
    if tot.get("difference_paise"):
        steps.append(f"Ask the complainant which transfers the reported {format_inr(tot['reported_paise'])} includes.")
    if not db.scalar(select(ReportVersion.id).where(ReportVersion.case_id == case.id)):
        steps.append("Prepare a draft report once findings are reviewed.")
    return steps


@router.get("/{ref}")
def overview(ref: str, user: User = Depends(staff), db: Session = Depends(get_db)):
    case = get_case_for(db, user, ref, staff_only=True)
    users = {u.id: u for u in db.scalars(select(User))}
    tot = totals(db, case)
    evs = list(db.scalars(select(Evidence).where(Evidence.case_id == case.id)))
    pending_ev = sum(1 for e in evs if e.state in ("pending", "queued", "processing", "needs_review", "failed"))
    audit(db, user.id, "view_case", case.id)
    db.commit()
    return {
        "case": {**case_brief(case, users), "narrative": case.narrative, "narrative_language": case.narrative_language, "complainant": case.complainant_name,
                 "reviewer": users[case.reviewer_id].name if case.reviewer_id in users else None, "summary_stale": case.summary_stale},
        "totals": {**tot, **{k.replace("_paise", ""): format_inr(v) for k, v in tot.items() if k.endswith("_paise") and isinstance(v, int)}},
        "labels": {"reported": "Allegation (complainant)", "out": "Checked record (statement)", "net_outflow": "Application calculation"},
        "missing_information": missing_information(db, case, tot),
        "evidence_count": len(evs),
        "evidence_pending": pending_ev,
        "next_steps": _next_steps(db, case, tot, pending_ev),
        "permissions": {"can_edit": user.role == "investigator" and case.investigator_id == user.id and not user.is_demo_readonly, "can_review": user.role == "reviewer" and case.reviewer_id == user.id},
    }


class StatusIn(BaseModel):
    status: str
    note: str = Field(default="", max_length=500)
    visible_to_citizen: bool = True


@router.post("/{ref}/status")
def set_status(ref: str, body: StatusIn, user: User = Depends(investigator), _w: User = Depends(require_writable), db: Session = Depends(get_db)):
    case = get_case_for(db, user, ref, staff_only=True)
    if body.status not in CASE_STATUSES:
        raise HTTPException(422, detail={"code": "bad_status", "message": "Unknown case status."})
    case.status = body.status
    db.add(StatusHistory(case_id=case.id, status=body.status, note=body.note, visible_to_citizen=body.visible_to_citizen, actor_id=user.id))
    audit(db, user.id, "set_status", case.id, body.status)
    db.commit()
    return {"status": case.status}


class NoteIn(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
    kind: str = Field(default="note", pattern="^(note|issue)$")


@router.get("/{ref}/revisions")
def list_revisions(ref: str, user: User = Depends(staff), db: Session = Depends(get_db)):
    """Changes the complainant made after submitting, oldest first, with the previous values."""
    case = get_case_for(db, user, ref, staff_only=True)
    revs = db.scalars(select(CaseRevision).where(CaseRevision.case_id == case.id).order_by(CaseRevision.id))
    return [{"id": r.id, "at": iso(r.created_at), "changes": r.changes, "reason": r.reason} for r in revs]


@router.get("/{ref}/notes")
def list_notes(ref: str, user: User = Depends(staff), db: Session = Depends(get_db)):
    case = get_case_for(db, user, ref, staff_only=True)
    users = {u.id: u.name for u in db.scalars(select(User))}
    return [{"id": n.id, "text": n.text, "kind": n.kind, "resolved": n.resolved, "author": users.get(n.author_id), "created_at": iso(n.created_at)} for n in db.scalars(select(Note).where(Note.case_id == case.id).order_by(Note.id.desc()))]


@router.post("/{ref}/notes")
def add_note(ref: str, body: NoteIn, user: User = Depends(staff), _w: User = Depends(require_writable), db: Session = Depends(get_db)):
    case = get_case_for(db, user, ref, staff_only=True)
    n = Note(case_id=case.id, author_id=user.id, text=body.text, kind=body.kind)
    db.add(n)
    audit(db, user.id, "add_note", case.id, body.kind)
    db.commit()
    return {"id": n.id}


@router.post("/{ref}/notes/{note_id}/resolve")
def resolve_note(ref: str, note_id: int, user: User = Depends(staff), _w: User = Depends(require_writable), db: Session = Depends(get_db)):
    case = get_case_for(db, user, ref, staff_only=True)
    n = db.get(Note, note_id)
    if not n or n.case_id != case.id:
        raise HTTPException(404, detail={"code": "not_found", "message": "Note not found."})
    n.resolved = True
    db.commit()
    return {"ok": True}


class ClarifyIn(BaseModel):
    question: str = Field(min_length=3, max_length=2000)


@router.get("/{ref}/clarifications")
def list_clarifications(ref: str, user: User = Depends(staff), db: Session = Depends(get_db)):
    case = get_case_for(db, user, ref, staff_only=True)
    return [{"id": q.id, "question": q.question, "answer": q.answer, "asked_at": iso(q.created_at), "answered_at": iso(q.answered_at)} for q in db.scalars(select(ClarificationRequest).where(ClarificationRequest.case_id == case.id).order_by(ClarificationRequest.id))]


@router.post("/{ref}/clarifications")
def ask_clarification(ref: str, body: ClarifyIn, user: User = Depends(investigator), _w: User = Depends(require_writable), db: Session = Depends(get_db)):
    case = get_case_for(db, user, ref, staff_only=True)
    q = ClarificationRequest(case_id=case.id, question=body.question, asked_by=user.id)
    db.add(q)
    case.status = "awaiting_citizen"
    db.add(StatusHistory(case_id=case.id, status="awaiting_citizen", note="The investigator asked a question. Please reply.", visible_to_citizen=True, actor_id=user.id))
    audit(db, user.id, "request_clarification", case.id)
    db.commit()
    return {"id": q.id}


@router.get("/{ref}/activity")
def activity(ref: str, user: User = Depends(staff), db: Session = Depends(get_db)):
    case = get_case_for(db, user, ref, staff_only=True)
    users = {u.id: u.name for u in db.scalars(select(User))}
    audits = db.scalars(select(AuditEntry).where(AuditEntry.case_id == case.id).order_by(AuditEntry.id.desc()).limit(200))
    hist = db.scalars(select(StatusHistory).where(StatusHistory.case_id == case.id).order_by(StatusHistory.id.desc()))
    return {
        "audit": [{"id": a.id, "action": a.action, "detail": a.detail, "actor": users.get(a.actor_id), "at": iso(a.created_at)} for a in audits],
        "status_history": [{"status": h.status, "note": h.note, "visible_to_citizen": h.visible_to_citizen, "actor": users.get(h.actor_id), "at": iso(h.created_at)} for h in hist],
    }

