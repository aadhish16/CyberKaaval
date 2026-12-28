"""Adding evidence to a case (shared by citizen submission, staff upload and seeding)."""
from __future__ import annotations

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..models import Case, Evidence
from .jobs import enqueue
from .storage import sanitize_filename, sha256_hex, sniff, store_original


def next_code(db: Session, case_id: int) -> str:
    n = db.scalar(select(func.count(Evidence.id)).where(Evidence.case_id == case_id)) or 0
    while True:
        n += 1
        code = f"E{n:02d}"
        if not db.scalar(select(Evidence.id).where(Evidence.case_id == case_id, Evidence.code == code)):
            return code


def add_evidence(db: Session, case: Case, data: bytes, filename: str, uploaded_by: int | None, description: str = "", cloud_confirmed: bool = False, queue: bool = True) -> tuple[Evidence, bool]:
    s = get_settings()
    if len(data) > s.max_file_mb * 1024 * 1024:
        raise HTTPException(413, detail={"code": "file_too_large", "message": f"{filename} exceeds {s.max_file_mb} MB."})
    if len(data) == 0:
        raise HTTPException(422, detail={"code": "empty_file", "message": f"{filename} is empty."})
    name = sanitize_filename(filename)
    kind = sniff(data, name)
    sha = sha256_hex(data)
    existing = db.scalar(select(Evidence).where(Evidence.case_id == case.id, Evidence.sha256 == sha))
    if existing:
        return existing, False  # exact repeat: no new evidence, no change to totals
    count = db.scalar(select(func.count(Evidence.id)).where(Evidence.case_id == case.id)) or 0
    if count >= s.max_files_per_case:
        raise HTTPException(422, detail={"code": "too_many_files", "message": f"A case may hold at most {s.max_files_per_case} files."})
    path = store_original(case.id, sha, kind.ext, data)
    ev = Evidence(
        case_id=case.id, code=next_code(db, case.id), filename=name, mime=kind.mime, kind=kind.kind, sha256=sha, size=len(data),
        storage_path=path, description=description[:300], uploaded_by=uploaded_by, cloud_confirmed=cloud_confirmed,
        state="queued" if queue else "pending",
    )
    db.add(ev)
    db.flush()
    if queue:
        enqueue(db, case.id, "analyze_evidence", ev.id, dedupe_key=f"analyze:{ev.id}")
    return ev, True
