"""Create demo accounts and the two synthetic cases, then process their evidence (local fixtures).

Usage (from backend/):
  python -m scripts.seed            # migrate + seed if missing
  python -m scripts.seed --reset    # delete ONLY demo accounts' data and sample cases, then re-seed
"""
from __future__ import annotations

import argparse
import shutil
import sys
from pathlib import Path

from sqlalchemy import select

from app import db as dbmod
from app.config import BACKEND_DIR, get_settings
from app.main import run_migrations
from app.models import AuthSession, Case, ComplaintDraft, StatusHistory, User
from app.routers.auth import DEMO_ACCOUNTS
from app.security import hash_password
from app.services.intake_files import add_evidence
from app.services.jobs import run_pending

DEMO_PASSWORD = "demo-password-2026"
FIX = BACKEND_DIR / "fixtures" / "sample_cases"
USERS = [
    ("citizen", "Arun K (fictional)", "citizen", "ta", False),
    ("investigator", "Meena S (fictional)", "investigator", "en", False),
    ("reviewer", "Ravi P (fictional)", "reviewer", "en", False),
    ("investigator2", "Karthik R (fictional)", "investigator", "en", False),
    ("sample", "Sample case viewer", "investigator", "en", True),
]
PRIYA = "priya.citizen@demo.cyberkaaval.local"


def reset(db) -> None:
    demo_emails = list(DEMO_ACCOUNTS.values()) + [PRIYA]
    demo_ids = list(db.scalars(select(User.id).where(User.email.in_(demo_emails))))
    cases = list(db.scalars(select(Case).where((Case.is_sample.is_(True)) | (Case.citizen_id.in_(demo_ids)))))
    # Drafts first: complaint_drafts.submitted_case_id points at cases without ON DELETE CASCADE.
    for d in db.scalars(select(ComplaintDraft).where(ComplaintDraft.citizen_id.in_(demo_ids))):
        shutil.rmtree(Path(get_settings().storage_dir) / "drafts" / str(d.id), ignore_errors=True)
        db.delete(d)
    db.flush()
    for c in cases:
        shutil.rmtree(Path(get_settings().storage_dir) / f"case_{c.id}", ignore_errors=True)
        db.execute(__import__("sqlalchemy").text("DELETE FROM excerpts_fts WHERE case_id = :c"), {"c": c.id})
        db.delete(c)
    db.flush()
    for s in db.scalars(select(AuthSession).where(AuthSession.user_id.in_(demo_ids))):
        db.delete(s)
    from app.models import AuditEntry, ChatThread

    for t in db.scalars(select(ChatThread).where(ChatThread.user_id.in_(demo_ids))):
        db.delete(t)
    for a in db.scalars(select(AuditEntry).where(AuditEntry.actor_id.in_(demo_ids))):
        db.delete(a)
    db.commit()
    print(f"Removed {len(cases)} demo case(s).")


def seed(db) -> None:
    users = {}
    for key, name, role, lang, ro in USERS:
        email = DEMO_ACCOUNTS[key]
        u = db.scalar(select(User).where(User.email == email))
        if not u:
            u = User(email=email, name=name, role=role, password_hash=hash_password(DEMO_PASSWORD), preferred_language=lang, is_demo_readonly=ro)
            db.add(u)
        users[key] = u
    priya = db.scalar(select(User).where(User.email == PRIYA))
    if not priya:
        priya = User(email=PRIYA, name="Priya M (fictional)", role="citizen", password_hash=hash_password(DEMO_PASSWORD), preferred_language="en")
        db.add(priya)
    db.flush()

    if not db.scalar(select(Case).where(Case.case_ref == "CK-DEMO-001")):
        c = Case(
            case_ref="CK-DEMO-001", title="The missing ₹1,000 · investment offer", category="investment_fraud", status="under_review", city="Chennai",
            platform="WhatsApp (fictional chat)", incident_date="2026-12-10 to 2026-12-16", complainant_name="Arun K (fictional)",
            narrative="முதலீடு செய்தால் அதிக லாபம் கிடைக்கும் என்று கூறினார்கள். டிசம்பர் 14 அன்று இரண்டு தவணைகளில் ₹75,000 அனுப்பினேன். பணத்தைத் திரும்பப் பெற மேலும் கட்டணம் கேட்டார்கள்.",
            narrative_language="ta", reported_amount_paise=7_500_000, citizen_id=users["citizen"].id, investigator_id=users["investigator"].id,
            reviewer_id=users["reviewer"].id, is_sample=True,
        )
        db.add(c)
        db.flush()
        db.add(StatusHistory(case_id=c.id, status="submitted", note="Complaint received (demo).", actor_id=users["citizen"].id))
        db.add(StatusHistory(case_id=c.id, status="under_review", note="An investigator is reviewing the files.", actor_id=users["investigator"].id))
        for f in sorted((FIX / "CK-DEMO-001").iterdir()):
            desc = {"E01": "Tamil complaint, page 1", "E02": "Chat screenshot, messages 1-4", "E03": "Sample bank statement", "E04": "UPI receipt", "E05": "UPI receipt", "E06": "Chat screenshot, messages 5-8"}[f.name[:3]]
            add_evidence(db, c, f.read_bytes(), f.name, users["citizen"].id, desc, cloud_confirmed=True)

    if not db.scalar(select(Case).where(Case.case_ref == "CK-DEMO-002")):
        c2 = Case(
            case_ref="CK-DEMO-002", title="BlueLotus job offer fee", category="job_scam", status="under_review", city="Coimbatore", platform="Telegram (fictional chat)",
            incident_date="2026-12-02", complainant_name="Priya M (fictional)", narrative="I was offered a work-from-home job and paid a BLUE-LOTUS-7731 registration fee of ₹3,500.",
            narrative_language="en", reported_amount_paise=350_000, citizen_id=priya.id, investigator_id=users["investigator2"].id, reviewer_id=None, is_sample=True,
        )
        db.add(c2)
        db.flush()
        db.add(StatusHistory(case_id=c2.id, status="submitted", note="Complaint received (demo).", actor_id=priya.id))
        for f in sorted((FIX / "CK-DEMO-002").iterdir()):
            add_evidence(db, c2, f.read_bytes(), f.name, priya.id, "Job offer chat" if f.suffix == ".png" else "Sample bank statement", cloud_confirmed=True)
    db.commit()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--reset", action="store_true")
    args = ap.parse_args()
    run_migrations()
    s = get_settings()
    previous_mode = s.ai_mode
    s.ai_mode = "local"  # seeding always uses the labelled fixtures, never the network
    try:
        with dbmod.SessionLocal() as db:
            if args.reset:
                reset(db)
            seed(db)
        n = run_pending()
    finally:
        s.ai_mode = previous_mode
    print(f"Seed complete. Processed {n} job(s). Demo password for all demo accounts: {DEMO_PASSWORD}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
