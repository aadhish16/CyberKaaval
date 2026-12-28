from __future__ import annotations

from sqlalchemy.orm import Session

from .models import AuditEntry


def audit(db: Session, actor_id: int | None, action: str, case_id: int | None = None, detail: str = "") -> None:
    """Record an access/change event. Never pass raw evidence text, credentials or prompts here."""
    db.add(AuditEntry(actor_id=actor_id, case_id=case_id, action=action, detail=detail[:500]))
