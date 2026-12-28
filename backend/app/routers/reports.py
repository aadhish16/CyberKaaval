"""Versioned reports and the reviewer workflow."""
from __future__ import annotations

import base64
import hashlib
import hmac
import time
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import HTMLResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..audit import audit
from ..config import get_settings
from ..db import get_db
from ..models import Case, ReportVersion, ReviewAction, User
from ..security import get_case_for, require_role, require_writable
from ..serializers import case_brief, iso, job_out, report_out
from ..services.gemini import GeminiError
from ..services.jobs import enqueue
from ..services.reports import check_transition, create_version, render_html
from ..services.storage import safe_read

router = APIRouter(prefix="/api", tags=["reports"])
staff = require_role("investigator", "reviewer")


def _report(db: Session, user: User, report_id: int) -> tuple[ReportVersion, Case]:
    rv = db.get(ReportVersion, report_id)
    if not rv:
        raise HTTPException(404, detail={"code": "report_not_found", "message": "Report not found."})
    case = db.get(Case, rv.case_id)
    get_case_for(db, user, case.case_ref, staff_only=True)
    return rv, case


@router.get("/cases/{ref}/reports")
def list_reports(ref: str, user: User = Depends(staff), db: Session = Depends(get_db)):
    case = get_case_for(db, user, ref, staff_only=True)
    return [report_out(r, include_content=False) for r in db.scalars(select(ReportVersion).where(ReportVersion.case_id == case.id).order_by(ReportVersion.version.desc()))]


class NewReportIn(BaseModel):
    text: str | None = Field(default=None, max_length=20000)


@router.post("/cases/{ref}/reports")
def new_report(ref: str, body: NewReportIn | None = None, user: User = Depends(require_role("investigator")), _w: User = Depends(require_writable), db: Session = Depends(get_db)):
    case = get_case_for(db, user, ref, staff_only=True)
    if case.investigator_id != user.id:
        raise HTTPException(403, detail={"code": "not_assigned", "message": "Only the assigned investigator can draft reports."})
    try:
        rv = create_version(db, case, user, body.text if body else None)
    except GeminiError as ge:
        raise HTTPException(503, detail={"code": f"ai_{ge.kind}", "message": ge.message}) from ge
    case.summary_stale = False
    if case.status in ("submitted", "under_review"):
        case.status = "report_in_progress"
    audit(db, user.id, "draft_report", case.id, f"v{rv.version}")
    db.commit()
    return report_out(rv)


@router.get("/reports/{report_id}")
def get_report(report_id: int, user: User = Depends(staff), db: Session = Depends(get_db)):
    rv, case = _report(db, user, report_id)
    users = {u.id: u.name for u in db.scalars(select(User))}
    actions = db.scalars(select(ReviewAction).where(ReviewAction.report_id == rv.id).order_by(ReviewAction.id))
    out = report_out(rv)
    out["case"] = case_brief(case)
    out["author"] = users.get(rv.author_id)
    out["actions"] = [{"action": a.action, "from": a.from_status, "to": a.to_status, "comment": a.comment, "actor": users.get(a.actor_id), "at": iso(a.created_at)} for a in actions]
    out["can_approve"] = user.role == "reviewer" and case.reviewer_id == user.id and rv.author_id != user.id
    out["stale"] = rv.content.get("data_version") != case.data_version
    return out


@router.get("/reports/{report_id}/diff")
def diff(report_id: int, user: User = Depends(staff), db: Session = Depends(get_db)):
    rv, case = _report(db, user, report_id)
    prev = db.scalar(select(ReportVersion).where(ReportVersion.case_id == case.id, ReportVersion.version < rv.version).order_by(ReportVersion.version.desc()).limit(1))
    if not prev:
        return {"previous_version": None, "changes": []}
    changes = []
    for key in sorted(set(rv.content) | set(prev.content)):
        if key == "generated_at":
            continue
        if rv.content.get(key) != prev.content.get(key):
            changes.append({"section": key, "before": prev.content.get(key), "after": rv.content.get(key)})
    return {"previous_version": prev.version, "changes": changes}


class TransitionIn(BaseModel):
    to: str
    comment: str = Field(default="", max_length=3000)


@router.post("/reports/{report_id}/transition")
def transition(report_id: int, body: TransitionIn, user: User = Depends(staff), _w: User = Depends(require_writable), db: Session = Depends(get_db)):
    rv, case = _report(db, user, report_id)
    check_transition(rv, body.to, user, case)
    if body.to in ("returned", "awaiting_clarification") and not body.comment.strip():
        raise HTTPException(422, detail={"code": "comment_required", "message": "Add a comment explaining what needs to change."})
    frm = rv.status
    rv.status = body.to
    if body.to == "approved":
        rv.approved_by, rv.approved_at = user.id, datetime.now(UTC)
    db.add(ReviewAction(report_id=rv.id, actor_id=user.id, action=f"{frm}->{body.to}", from_status=frm, to_status=body.to, comment=body.comment))
    audit(db, user.id, "report_transition", case.id, f"v{rv.version} {frm}->{body.to}")
    db.commit()
    return report_out(rv)


@router.post("/reports/{report_id}/render")
def render(report_id: int, user: User = Depends(staff), db: Session = Depends(get_db)):
    rv, case = _report(db, user, report_id)
    rv.pdf_status = "queued"
    job = enqueue(db, case.id, "render_report", rv.id, dedupe_key=f"render:{rv.id}:{rv.content_hash}")
    audit(db, user.id, "render_report", case.id, f"v{rv.version}")
    db.commit()
    return job_out(job)


@router.get("/reports/{report_id}/preview", response_class=HTMLResponse)
def preview(report_id: int, user: User = Depends(staff), db: Session = Depends(get_db)):
    rv, _ = _report(db, user, report_id)
    return HTMLResponse(render_html(rv), headers={"Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'", "X-Content-Type-Options": "nosniff"})


def _pdf_response(db: Session, user: User, rv: ReportVersion, case: Case) -> Response:
    if rv.pdf_status != "ready" or not rv.pdf_path:
        raise HTTPException(409, detail={"code": "pdf_not_ready", "message": "Render the PDF first."})
    audit(db, user.id, "export_report", case.id, f"v{rv.version}")
    db.commit()
    suffix = "" if rv.status == "approved" else "_DRAFT"
    return Response(safe_read(rv.pdf_path), media_type="application/pdf", headers={"Content-Disposition": f'attachment; filename="{case.case_ref}_report_v{rv.version}{suffix}.pdf"', "Cache-Control": "private, no-store"})


@router.get("/reports/{report_id}/pdf")
def pdf(report_id: int, user: User = Depends(staff), db: Session = Depends(get_db)):
    rv, case = _report(db, user, report_id)
    return _pdf_response(db, user, rv, case)


# A browser saves a file reliably only when it navigates to a URL that answers "attachment".
# The API signs in with a header, which a plain link cannot send, so it hands out a link that
# carries a short-lived signature instead: report id, user id and expiry, HMAC-signed.
PDF_LINK_SECONDS = 120


def _sign(payload: str) -> str:
    key = get_settings().session_secret.encode()
    return base64.urlsafe_b64encode(hmac.new(key, payload.encode(), hashlib.sha256).digest()[:24]).decode().rstrip("=")


@router.post("/reports/{report_id}/pdf-link")
def pdf_link(report_id: int, user: User = Depends(staff), db: Session = Depends(get_db)):
    """A download URL for the rendered PDF, valid for two minutes, for this user only."""
    rv, _ = _report(db, user, report_id)
    if rv.pdf_status != "ready" or not rv.pdf_path:
        raise HTTPException(409, detail={"code": "pdf_not_ready", "message": "Render the PDF first."})
    payload = f"{rv.id}.{user.id}.{int(time.time()) + PDF_LINK_SECONDS}"
    return {"url": f"/api/reports/pdf/{payload}.{_sign(payload)}", "expires_in": PDF_LINK_SECONDS}


@router.get("/reports/pdf/{token}")
def pdf_by_link(token: str, db: Session = Depends(get_db)):
    bad = HTTPException(403, detail={"code": "link_invalid", "message": "This download link is invalid or has expired. Export the PDF again."})
    try:
        rid, uid, exp, sig = token.split(".")
        payload = f"{int(rid)}.{int(uid)}.{int(exp)}"
    except ValueError:
        raise bad from None
    if not hmac.compare_digest(sig, _sign(payload)) or int(exp) < time.time():
        raise bad
    user = db.get(User, int(uid))
    if not user or user.role not in ("investigator", "reviewer"):
        raise bad
    rv, case = _report(db, user, int(rid))  # access is checked again, as if the user asked directly
    return _pdf_response(db, user, rv, case)


@router.get("/review/queue")
def review_queue(user: User = Depends(require_role("reviewer")), db: Session = Depends(get_db)):
    out = []
    for rv in db.scalars(select(ReportVersion).order_by(ReportVersion.id.desc())):
        case = db.get(Case, rv.case_id)
        if case.reviewer_id != user.id:
            continue
        out.append({**report_out(rv, include_content=False), "case": case_brief(case), "unresolved": len(rv.content.get("unresolved", []))})
    return out
