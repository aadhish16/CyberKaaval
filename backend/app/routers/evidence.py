"""Evidence files, excerpts, extracted fields, reviewer decisions and analysis jobs."""
from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..audit import audit
from ..config import get_settings
from ..db import get_db
from ..models import Case, Evidence, ExtractedField, Job, SourceExcerpt, User
from ..security import get_case_for, limiter, require_role, require_writable
from ..serializers import evidence_out, field_out, job_out
from ..services.intake_files import add_evidence
from ..services.jobs import enqueue
from ..services.money import to_paise
from ..services.reconcile import reconcile
from ..services.storage import safe_read

router = APIRouter(prefix="/api", tags=["evidence"])
staff = require_role("investigator", "reviewer")
investigator = require_role("investigator")


def _editable(user: User, case: Case) -> None:
    if user.role != "investigator" or case.investigator_id != user.id or user.is_demo_readonly:
        raise HTTPException(403, detail={"code": "forbidden", "message": "Only the assigned investigator can change this case."})


def _ev(db: Session, case: Case, code: str) -> Evidence:
    ev = db.scalar(select(Evidence).where(Evidence.case_id == case.id, Evidence.code == code.upper()))
    if not ev:
        raise HTTPException(404, detail={"code": "evidence_not_found", "message": f"{code} is not part of this case."})
    return ev


@router.get("/cases/{ref}/evidence")
def list_evidence(ref: str, user: User = Depends(staff), db: Session = Depends(get_db)):
    case = get_case_for(db, user, ref, staff_only=True)
    evs = list(db.scalars(select(Evidence).where(Evidence.case_id == case.id).order_by(Evidence.code)))
    fields = list(db.scalars(select(ExtractedField).where(ExtractedField.case_id == case.id).order_by(ExtractedField.loc_index, ExtractedField.id)))
    codes = {e.id: e.code for e in evs}
    out = []
    for e in evs:
        d = evidence_out(e)
        d["fields"] = [field_out(f, codes[f.evidence_id]) for f in fields if f.evidence_id == e.id]
        d["pending_reviews"] = sum(1 for f in fields if f.evidence_id == e.id and f.review_status == "pending")
        out.append(d)
    return out


@router.post("/cases/{ref}/evidence")
async def upload_evidence(ref: str, files: list[UploadFile] = File(...), confirm_synthetic: bool = Form(False), description: str = Form(""), user: User = Depends(investigator), _w: User = Depends(require_writable), db: Session = Depends(get_db)):
    case = get_case_for(db, user, ref, staff_only=True)
    _editable(user, case)
    s = get_settings()
    limiter.check(f"upload:{user.id}", s.upload_rate_per_min)
    results = []
    for uf in files:
        raw = await uf.read(s.max_file_mb * 1024 * 1024 + 1)
        try:
            ev, created = add_evidence(db, case, raw, uf.filename or "file", user.id, description, cloud_confirmed=confirm_synthetic)
            results.append({"filename": ev.filename, "ok": True, "id": ev.code, "duplicate": not created, "sha256": ev.sha256})
        except HTTPException as exc:
            results.append({"filename": uf.filename, "ok": False, "error": exc.detail})
    audit(db, user.id, "upload_evidence", case.id, f"{sum(r['ok'] for r in results)} file(s)")
    db.commit()
    return {"results": results}


@router.get("/cases/{ref}/evidence/{code}/file")
def evidence_file(ref: str, code: str, user: User = Depends(staff), db: Session = Depends(get_db)):
    case = get_case_for(db, user, ref, staff_only=True)
    ev = _ev(db, case, code)
    audit(db, user.id, "download_evidence", case.id, ev.code)
    db.commit()
    return Response(safe_read(ev.storage_path), media_type=ev.mime, headers={"Content-Disposition": f'inline; filename="{ev.filename}"', "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store"})


@router.get("/cases/{ref}/evidence/{code}/excerpts")
def evidence_excerpts(ref: str, code: str, user: User = Depends(staff), db: Session = Depends(get_db)):
    case = get_case_for(db, user, ref, staff_only=True)
    ev = _ev(db, case, code)
    xs = db.scalars(select(SourceExcerpt).where(SourceExcerpt.evidence_id == ev.id).order_by(SourceExcerpt.loc_type, SourceExcerpt.loc_index))
    return {"evidence": evidence_out(ev), "excerpts": [{"id": x.id, "loc_type": x.loc_type, "loc_index": x.loc_index, "text": x.text, "language": x.language, "translation": x.translation} for x in xs]}


class AnalyzeIn(BaseModel):
    confirm_synthetic: bool = False


@router.post("/cases/{ref}/evidence/{code}/analyze")
def analyze_again(ref: str, code: str, body: AnalyzeIn, user: User = Depends(investigator), db: Session = Depends(get_db)):
    case = get_case_for(db, user, ref, staff_only=True)
    _editable(user, case)
    ev = _ev(db, case, code)
    if body.confirm_synthetic:
        ev.cloud_confirmed = True
    ev.state = "queued"
    job = enqueue(db, case.id, "analyze_evidence", ev.id, dedupe_key=f"analyze:{ev.id}")
    audit(db, user.id, "reanalyze", case.id, ev.code)
    db.commit()
    return job_out(job)


class ReviewIn(BaseModel):
    action: Literal["accept", "reject", "correct"]
    reason: str = Field(default="", max_length=1000)
    corrected: dict[str, Any] | None = None


ALLOWED_KEYS = {"date", "time", "amount", "currency", "reference", "direction", "counterparty_alias"}


@router.post("/cases/{ref}/fields/{field_id}/review")
def review_field(ref: str, field_id: int, body: ReviewIn, user: User = Depends(investigator), db: Session = Depends(get_db)):
    case = get_case_for(db, user, ref, staff_only=True)
    _editable(user, case)
    f = db.get(ExtractedField, field_id)
    if not f or f.case_id != case.id:
        raise HTTPException(404, detail={"code": "field_not_found", "message": "Field not found in this case."})
    if body.action in ("reject", "correct") and not body.reason.strip():
        raise HTTPException(422, detail={"code": "reason_required", "message": "Give a reason for rejecting or correcting a value."})
    if body.action == "correct":
        if not body.corrected:
            raise HTTPException(422, detail={"code": "correction_required", "message": "Supply corrected values."})
        bad = set(body.corrected) - ALLOWED_KEYS
        if bad:
            raise HTTPException(422, detail={"code": "bad_keys", "message": f"Cannot correct: {', '.join(sorted(bad))}"})
        new = dict(f.data)
        for k, v in body.corrected.items():
            if k == "amount":
                p = to_paise(v) if v not in (None, "") else None
                if v not in (None, "") and p is None:
                    raise HTTPException(422, detail={"code": "bad_amount", "message": "Amount must be numeric."})
                new["amount_paise"] = p
            else:
                new[k] = v or None
        f.corrected_data = new
        f.review_status = "corrected"
    else:
        f.review_status = "accepted" if body.action == "accept" else "rejected"
    f.review_reason = body.reason or None
    f.reviewer_id = user.id
    reconcile(db, case)  # recompute totals, mark summaries stale, bump data_version
    audit(db, user.id, f"field_{body.action}", case.id, f"field {f.id}")
    db.commit()
    return {"field": field_out(f, _ev_code(db, f)), "data_version": case.data_version}


def _ev_code(db: Session, f: ExtractedField) -> str:
    return db.get(Evidence, f.evidence_id).code


class ManualFieldIn(BaseModel):
    field_type: Literal["payment_receipt", "payment_request", "offer", "payout_claim", "reported_loss", "statement_entry", "other"]
    loc_type: Literal["row", "message", "page", "image", "line"]
    loc_index: int = Field(ge=1, le=10000)
    visible_text: str = Field(default="", max_length=1000)
    date: str | None = None
    time: str | None = None
    amount: str | None = None
    currency: str | None = "INR"
    reference: str | None = None
    direction: Literal["debit", "credit"] | None = None
    counterparty_alias: str | None = None
    reason: str = Field(min_length=1, max_length=500)


@router.post("/cases/{ref}/evidence/{code}/fields")
def add_manual_field(ref: str, code: str, body: ManualFieldIn, user: User = Depends(investigator), db: Session = Depends(get_db)):
    case = get_case_for(db, user, ref, staff_only=True)
    _editable(user, case)
    ev = _ev(db, case, code)
    if not db.scalar(select(SourceExcerpt.id).where(SourceExcerpt.evidence_id == ev.id, SourceExcerpt.loc_type == body.loc_type, SourceExcerpt.loc_index == body.loc_index)):
        from ..services.extraction import _add_excerpt

        _add_excerpt(db, ev, body.loc_type, body.loc_index, body.visible_text or f"[Manually transcribed {body.loc_type} {body.loc_index}]", None, None)
    amt = to_paise(body.amount) if body.amount else None
    f = ExtractedField(
        case_id=case.id, evidence_id=ev.id, field_type=body.field_type, loc_type=body.loc_type, loc_index=body.loc_index, visible_text=body.visible_text,
        data={"date": body.date, "time": body.time, "amount_paise": amt, "currency": body.currency if amt is not None else None, "reference": body.reference, "direction": body.direction, "counterparty_alias": body.counterparty_alias, "account_owner": None},
        origin="manual", review_status="accepted", review_reason=body.reason, reviewer_id=user.id, uncertain=[],
    )
    db.add(f)
    if ev.state == "needs_review":
        ev.state = "done"
        ev.error = None
    db.flush()
    reconcile(db, case)
    audit(db, user.id, "manual_field", case.id, ev.code)
    db.commit()
    return field_out(f, ev.code)


@router.get("/cases/{ref}/jobs")
def list_jobs(ref: str, user: User = Depends(staff), db: Session = Depends(get_db)):
    case = get_case_for(db, user, ref, staff_only=True)
    return [job_out(j) for j in db.scalars(select(Job).where(Job.case_id == case.id).order_by(Job.id.desc()).limit(50))]


def _job(db: Session, user: User, job_id: int) -> Job:
    j = db.get(Job, job_id)
    if not j:
        raise HTTPException(404, detail={"code": "job_not_found", "message": "Job not found."})
    case = db.get(Case, j.case_id)
    get_case_for(db, user, case.case_ref, staff_only=True)
    return j


@router.post("/jobs/{job_id}/cancel")
def cancel_job(job_id: int, user: User = Depends(investigator), db: Session = Depends(get_db)):
    j = _job(db, user, job_id)
    if j.status != "queued":
        raise HTTPException(409, detail={"code": "not_cancellable", "message": f"Job is {j.status}; only queued jobs can be cancelled."})
    j.status, j.message = "cancelled", "Cancelled by user"
    if j.kind == "analyze_evidence" and (ev := db.get(Evidence, j.target_id)):
        ev.state = "pending"
    db.commit()
    return job_out(j)


@router.post("/jobs/{job_id}/retry")
def retry_job(job_id: int, user: User = Depends(investigator), db: Session = Depends(get_db)):
    j = _job(db, user, job_id)
    if j.status not in ("failed", "cancelled"):
        raise HTTPException(409, detail={"code": "not_retryable", "message": f"Job is {j.status}."})
    j.status, j.attempts, j.error, j.message = "queued", 0, None, "Retry requested"
    if j.kind == "analyze_evidence" and (ev := db.get(Evidence, j.target_id)):
        ev.state = "queued"
    db.commit()
    return job_out(j)
