"""`python -m scripts.seed --reset` is the documented demo recovery step. It must work after a
citizen has submitted a complaint and reports, threads and drafts exist. Runs last (file name)
because it wipes and re-seeds demo data in the shared test database."""
from __future__ import annotations

from conftest import login
from sqlalchemy import func, select

from app import db as dbmod
from app.models import Case, ChatThread, ComplaintDraft, ReportVersion, User
from app.routers.auth import DEMO_ACCOUNTS
from app.services.jobs import run_pending
from scripts import seed as seedmod


def test_reset_after_submission_and_report(client):
    h = login(client, "citizen")
    d = client.post("/api/drafts", headers=h).json()
    client.patch(f"/api/drafts/{d['id']}", headers=h, json={"category": "job_scam", "description": "Fictional test complaint."})
    assert client.post(f"/api/drafts/{d['id']}/submit", headers=h, json={"confirm_synthetic": True}).status_code == 200
    hi = login(client, "investigator")
    th = client.post("/api/cases/CK-DEMO-001/threads", headers=hi, json={}).json()
    client.post(f"/api/threads/{th['id']}/ask", headers=hi, json={"question": "Which receipts repeat statement entries?"})
    assert client.post("/api/cases/CK-DEMO-001/reports", headers=hi).status_code == 200

    with dbmod.SessionLocal() as db:
        seedmod.reset(db)
        seedmod.seed(db)
    run_pending()

    with dbmod.SessionLocal() as db:
        refs = set(db.scalars(select(Case.case_ref)))
        assert "CK-DEMO-001" in refs and "CK-DEMO-002" not in refs
        assert not any(r.startswith("CK-2026-") for r in refs)
        assert db.scalar(select(func.count()).select_from(ComplaintDraft)) == 0
        assert db.scalar(select(func.count()).select_from(ReportVersion)) == 0
        demo_ids = select(User.id).where(User.email.in_(list(DEMO_ACCOUNTS.values())))
        assert db.scalar(select(func.count()).select_from(ChatThread).where(ChatThread.user_id.in_(demo_ids))) == 0
    # the re-seeded sample case is fully analysed again
    hi = login(client, "investigator")
    assert client.get("/api/cases/CK-DEMO-001", headers=hi).json()["totals"]["net_outflow_paise"] == 7_400_000


def test_reset_removes_retired_demo_accounts(client):
    """Databases seeded by earlier versions still hold Karthik, the sample viewer and Priya."""
    from app.security import hash_password

    with dbmod.SessionLocal() as db:
        for email in seedmod.RETIRED:
            db.add(User(email=email, name="retired", role="investigator", password_hash=hash_password("x-retired-2026")))
        db.commit()
        seedmod.reset(db)
        seedmod.seed(db)
        assert not list(db.scalars(select(User).where(User.email.in_(seedmod.RETIRED))))
    for account in ("investigator2", "sample"):
        assert client.post("/api/auth/demo-login", json={"account": account}).status_code in (400, 404, 422)
    assert client.get("/api/config").json()["demo_accounts"] == ["citizen", "investigator", "reviewer"]
