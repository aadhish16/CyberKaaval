"""Plain-dict serializers so the JSON contract is explicit and stable for any frontend."""
from __future__ import annotations

from datetime import UTC
from typing import Any

from .models import Case, ChatMessage, ChatThread, Evidence, ExtractedField, Job, ReportVersion, TimelineEvent, User
from .services.money import format_inr
from .services.reconcile import loc_label


def iso(dt) -> str | None:
    """ISO 8601 with an explicit UTC offset. SQLite returns stored UTC times without a timezone,
    and browsers read a bare timestamp as local time, which shifted every time shown by 5½ hours in IST."""
    if not dt:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.isoformat()


def user_out(u: User) -> dict[str, Any]:
    return {"id": u.id, "email": u.email, "name": u.name, "role": u.role, "preferred_language": u.preferred_language, "read_only": u.is_demo_readonly}


def case_brief(c: Case, users: dict[int, User] | None = None) -> dict[str, Any]:
    users = users or {}
    inv = users.get(c.investigator_id) if c.investigator_id else None
    return {
        "ref": c.case_ref, "title": c.title, "category": c.category, "status": c.status, "city": c.city, "platform": c.platform,
        "incident_date": c.incident_date, "reported_amount_paise": c.reported_amount_paise, "reported_amount": format_inr(c.reported_amount_paise),
        "investigator": inv.name if inv else None, "is_sample": c.is_sample, "created_at": iso(c.created_at), "updated_at": iso(c.updated_at),
        "data_version": c.data_version,
    }


def evidence_out(e: Evidence) -> dict[str, Any]:
    return {
        "id": e.code, "db_id": e.id, "filename": e.filename, "mime": e.mime, "kind": e.kind, "sha256": e.sha256, "size": e.size,
        "description": e.description, "language": e.language, "state": e.state, "error": e.error, "origin": e.origin,
        "cloud_confirmed": e.cloud_confirmed, "created_at": iso(e.created_at),
    }


def field_out(f: ExtractedField, code: str) -> dict[str, Any]:
    eff = f.effective
    return {
        "id": f.id, "evidence_id": code, "field_type": f.field_type, "location": loc_label(f.loc_type, f.loc_index),
        "loc_type": f.loc_type, "loc_index": f.loc_index, "visible_text": f.visible_text, "data": f.data, "corrected_data": f.corrected_data,
        "effective": eff, "amount": format_inr(eff.get("amount_paise")) if eff.get("amount_paise") is not None else None,
        "origin": f.origin, "review_status": f.review_status, "review_reason": f.review_reason, "uncertain": f.uncertain,
    }


def event_out(e: TimelineEvent) -> dict[str, Any]:
    return {
        "id": e.id, "date": e.date, "original_timestamp": e.original_timestamp, "date_certain": e.date_certain, "event_type": e.event_type,
        "title": e.title, "amount_paise": e.amount_paise, "amount": format_inr(e.amount_paise) if e.amount_paise is not None else None,
        "direction": e.direction, "sources": e.sources, "timezone": "Asia/Kolkata (as shown in source)",
    }


def job_out(j: Job) -> dict[str, Any]:
    return {"id": j.id, "kind": j.kind, "target_id": j.target_id, "status": j.status, "attempts": j.attempts, "progress": j.progress, "message": j.message, "error": j.error, "updated_at": iso(j.updated_at)}


def thread_out(t: ChatThread) -> dict[str, Any]:
    return {"id": t.id, "title": t.title, "scope": t.scope, "created_at": iso(t.created_at)}


def message_out(m: ChatMessage) -> dict[str, Any]:
    return {"id": m.id, "role": m.role, "content": m.content, "payload": m.payload, "mode": m.mode, "feedback": m.feedback, "created_at": iso(m.created_at)}


def report_out(r: ReportVersion, include_content: bool = True) -> dict[str, Any]:
    d = {
        "id": r.id, "version": r.version, "status": r.status, "author_id": r.author_id, "content_hash": r.content_hash,
        "pdf_status": r.pdf_status, "approved_by": r.approved_by, "approved_at": iso(r.approved_at), "created_at": iso(r.created_at),
    }
    if include_content:
        d["content"] = r.content
    return d
