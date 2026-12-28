from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from sqlalchemy import text
from sqlalchemy.orm import Session

from ..config import BACKEND_DIR, get_settings
from ..db import get_db
from ..models import User
from ..security import current_user

router = APIRouter(prefix="/api", tags=["meta"])


@router.get("/health")
def health(db: Session = Depends(get_db)):
    db.execute(text("SELECT 1"))
    s = get_settings()
    return {"status": "ok", "app": s.app_name, "ai_mode": s.ai_mode}


@router.get("/config")
def config():
    """Public, non-secret configuration the UI needs to label modes honestly."""
    s = get_settings()
    return {
        "app_name": s.app_name,
        "ai_mode": s.ai_mode,
        "live_ai_configured": bool(s.gemini_api_key),
        "model": s.gemini_model if s.live_ai else "local-deterministic",
        "demo_mode": s.demo_mode,
        "banner": "Demo · Synthetic data only · No official complaint is filed",
        "limits": {"max_file_mb": s.max_file_mb, "max_files_per_case": s.max_files_per_case, "accepted": ["pdf", "png", "jpeg", "txt", "csv"]},
        "demo_accounts": ["citizen", "investigator", "reviewer", "investigator2", "sample"] if s.demo_mode else [],
    }


@router.get("/demo/sample-pack")
def sample_pack(user: User = Depends(current_user)):
    p = BACKEND_DIR / "fixtures" / "sample_cases" / "CK-DEMO-001_evidence_pack.zip"
    if not get_settings().demo_mode or not p.exists():
        raise HTTPException(404, detail={"code": "not_found", "message": "Sample pack not available."})
    return Response(p.read_bytes(), media_type="application/zip", headers={"Content-Disposition": 'attachment; filename="CK-DEMO-001_evidence_pack.zip"'})
