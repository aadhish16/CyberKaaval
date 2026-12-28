"""Templates, letter and email drafts, and DOCX/EML downloads. The app never sends anything."""
from __future__ import annotations

import hmac
import time
from datetime import UTC, datetime
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..audit import audit
from ..db import get_db
from ..models import Case, DocDraft, DocTemplate, User
from ..security import get_case_for, require_role, require_writable
from ..serializers import iso
from ..services.docx_out import email_eml, letter_docx, report_docx
from ..services.reports import STATUS_LABELS
from ..services.templates import BUILTIN, PLACEHOLDERS, fill, placeholder_values, today_text, unfilled, unknown_placeholders
from .reports import _report, _sign

router = APIRouter(prefix="/api", tags=["documents"])
staff = require_role("investigator", "reviewer")
Kind = Literal["letter", "email"]
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
LINK_SECONDS = 120


# ---------------------------------------------------------------- templates

class TemplateIn(BaseModel):
    kind: Kind
    name: str = Field(min_length=1, max_length=120)
    subject: str = Field(default="", max_length=300)
    body: str = Field(min_length=1, max_length=20000)


def _template_out(t: DocTemplate) -> dict[str, Any]:
    return {"id": str(t.id), "kind": t.kind, "name": t.name, "recipient": "", "subject": t.subject, "body": t.body, "builtin": False}


def _own_template(db: Session, user: User, template_id: int) -> DocTemplate:
    t = db.get(DocTemplate, template_id)
    if not t or t.owner_id != user.id:
        raise HTTPException(404, detail={"code": "template_not_found", "message": "Template not found."})
    return t


def _check(body: TemplateIn) -> None:
    if bad := unknown_placeholders(body.subject, body.body):
        raise HTTPException(422, detail={"code": "unknown_placeholder", "message": "Unknown placeholder: " + ", ".join("{{" + b + "}}" for b in bad)})


@router.get("/doc-templates")
def list_templates(user: User = Depends(staff), db: Session = Depends(get_db)):
    own = db.scalars(select(DocTemplate).where(DocTemplate.owner_id == user.id).order_by(DocTemplate.id))
    return {"templates": [{**t, "builtin": True} for t in BUILTIN] + [_template_out(t) for t in own],
            "placeholders": [{"name": k, "label": v} for k, v in PLACEHOLDERS.items()]}


@router.post("/doc-templates")
def create_template(body: TemplateIn, user: User = Depends(staff), _w: User = Depends(require_writable), db: Session = Depends(get_db)):
    _check(body)
    t = DocTemplate(owner_id=user.id, **body.model_dump())
    db.add(t)
    audit(db, user.id, "create_template", None, body.name)
    db.commit()
    return _template_out(t)


@router.patch("/doc-templates/{template_id}")
def update_template(template_id: int, body: TemplateIn, user: User = Depends(staff), _w: User = Depends(require_writable), db: Session = Depends(get_db)):
    t = _own_template(db, user, template_id)
    _check(body)
    for k, v in body.model_dump().items():
        setattr(t, k, v)
    db.commit()
    return _template_out(t)


@router.delete("/doc-templates/{template_id}")
def delete_template(template_id: int, user: User = Depends(staff), _w: User = Depends(require_writable), db: Session = Depends(get_db)):
    db.delete(_own_template(db, user, template_id))
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- drafts

class NewDraft(BaseModel):
    template_id: str = Field(max_length=40)


class DraftPatch(BaseModel):
    recipient: str | None = Field(default=None, max_length=500)
    subject: str | None = Field(default=None, max_length=300)
    body: str | None = Field(default=None, max_length=20000)


def _draft_out(x: DocDraft, case: Case, names: dict[int, str], user: User) -> dict[str, Any]:
    return {"id": x.id, "case_ref": case.case_ref, "kind": x.kind, "recipient": x.recipient, "subject": x.subject, "body": x.body,
            "author": names.get(x.author_id), "can_edit": x.author_id == user.id and not user.is_demo_readonly, "unfilled": unfilled(x.recipient, x.subject, x.body),
            "outdated": x.data_version != case.data_version, "created_at": iso(x.created_at), "updated_at": iso(x.updated_at)}


def _draft(db: Session, user: User, draft_id: int, write: bool = False) -> tuple[DocDraft, Case]:
    x = db.get(DocDraft, draft_id)
    if not x:
        raise HTTPException(404, detail={"code": "document_not_found", "message": "Document not found."})
    case = get_case_for(db, user, db.get(Case, x.case_id).case_ref, staff_only=True)
    if write and x.author_id != user.id:
        raise HTTPException(403, detail={"code": "not_author", "message": "Only the officer who wrote this draft can change it."})
    return x, case


def _names(db: Session) -> dict[int, str]:
    return {u.id: u.name for u in db.scalars(select(User))}


@router.get("/cases/{ref}/documents")
def list_drafts(ref: str, user: User = Depends(staff), db: Session = Depends(get_db)):
    case = get_case_for(db, user, ref, staff_only=True)
    names = _names(db)
    return [_draft_out(x, case, names, user) for x in db.scalars(select(DocDraft).where(DocDraft.case_id == case.id).order_by(DocDraft.id.desc()))]


@router.post("/cases/{ref}/documents")
def create_draft(ref: str, body: NewDraft, user: User = Depends(staff), _w: User = Depends(require_writable), db: Session = Depends(get_db)):
    """Fill a template from the case and save the result as an editable draft."""
    case = get_case_for(db, user, ref, staff_only=True)
    t = next((b for b in BUILTIN if b["id"] == body.template_id), None)
    if t is None:
        t = _template_out(_own_template(db, user, int(body.template_id) if body.template_id.isdecimal() else 0))
    v = placeholder_values(db, case, user)
    x = DocDraft(case_id=case.id, author_id=user.id, kind=t["kind"], recipient=fill(t["recipient"], v)[:500], subject=fill(t["subject"], v)[:300],
                 body=fill(t["body"], v), data_version=case.data_version)
    db.add(x)
    audit(db, user.id, f"create_{x.kind}_draft", case.id, t["name"])
    db.commit()
    return _draft_out(x, case, _names(db), user)


@router.patch("/documents/{draft_id}")
def update_draft(draft_id: int, body: DraftPatch, user: User = Depends(staff), _w: User = Depends(require_writable), db: Session = Depends(get_db)):
    x, case = _draft(db, user, draft_id, write=True)
    for k, v in body.model_dump(exclude_none=True).items():
        setattr(x, k, v)
    x.updated_at = datetime.now(UTC)
    audit(db, user.id, f"edit_{x.kind}_draft", case.id, x.subject)
    db.commit()
    return _draft_out(x, case, _names(db), user)


@router.delete("/documents/{draft_id}")
def delete_draft(draft_id: int, user: User = Depends(staff), _w: User = Depends(require_writable), db: Session = Depends(get_db)):
    x, case = _draft(db, user, draft_id, write=True)
    audit(db, user.id, f"delete_{x.kind}_draft", case.id, x.subject)
    db.delete(x)
    db.commit()
    return {"ok": True}


# ---------------------------------------------------------------- downloads

def _file(data: bytes, mime: str, name: str) -> Response:
    return Response(data, media_type=mime, headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "private, no-store"})


def _report_file(db: Session, user: User, report_id: int) -> Response:
    rv, case = _report(db, user, report_id)
    data = report_docx(rv, STATUS_LABELS.get(rv.status, (rv.status, rv.status)))
    audit(db, user.id, "export_report_docx", case.id, f"v{rv.version}")
    db.commit()
    suffix = "" if rv.status == "approved" else "_DRAFT"
    return _file(data, DOCX, f"{case.case_ref}_report_v{rv.version}{suffix}.docx")


def _draft_file(db: Session, user: User, draft_id: int) -> Response:
    x, case = _draft(db, user, draft_id)
    audit(db, user.id, f"export_{x.kind}_draft", case.id, x.subject)
    db.commit()
    if x.kind == "email":
        return _file(email_eml(x), "message/rfc822", f"{case.case_ref}_email_{x.id}_DRAFT.eml")
    return _file(letter_docx(x, case.case_ref, today_text()), DOCX, f"{case.case_ref}_letter_{x.id}_DRAFT.docx")


FILES = {"report": _report_file, "document": _draft_file}


@router.get("/reports/{report_id}/docx")
def report_file(report_id: int, user: User = Depends(staff), db: Session = Depends(get_db)):
    return _report_file(db, user, report_id)


@router.get("/documents/{draft_id}/file")
def draft_file(draft_id: int, user: User = Depends(staff), db: Session = Depends(get_db)):
    return _draft_file(db, user, draft_id)


def _link(what: str, item_id: int, user: User) -> dict[str, Any]:
    payload = f"{what}.{item_id}.{user.id}.{int(time.time()) + LINK_SECONDS}"
    return {"url": f"/api/downloads/{payload}.{_sign(payload)}", "expires_in": LINK_SECONDS}


@router.post("/reports/{report_id}/docx-link")
def report_link(report_id: int, user: User = Depends(staff), db: Session = Depends(get_db)):
    _report(db, user, report_id)
    return _link("report", report_id, user)


@router.post("/documents/{draft_id}/link")
def draft_link(draft_id: int, user: User = Depends(staff), db: Session = Depends(get_db)):
    _draft(db, user, draft_id)
    return _link("document", draft_id, user)


@router.get("/downloads/{token}")
def download(token: str, db: Session = Depends(get_db)):
    """Signed two-minute link, as for the report PDF, so the browser saves the file itself."""
    bad = HTTPException(403, detail={"code": "link_invalid", "message": "This download link is invalid or has expired. Export the file again."})
    try:
        what, item, uid, exp, sig = token.split(".")
        payload = f"{what}.{int(item)}.{int(uid)}.{int(exp)}"
    except ValueError:
        raise bad from None
    if what not in FILES or not hmac.compare_digest(sig.encode(), _sign(payload).encode()) or int(exp) < time.time():
        raise bad
    user = db.get(User, int(uid))
    if not user or user.role not in ("investigator", "reviewer"):
        raise bad
    return FILES[what](db, user, int(item))  # access is checked again, as if the user asked directly
