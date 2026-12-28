"""`python -m scripts.seed --reset` is the documented demo recovery step. It must work after a
citizen has submitted a complaint and reports, threads and drafts exist. Runs last (file name)
because it wipes and re-seeds demo data in the shared test database."""
from __future__ import annotations

from conftest import login
from sqlalchemy import func, select

from app import db as dbmod
from app.models import Case, ChatThread, ComplaintDraft, ReportVersion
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
        assert {"CK-DEMO-001", "CK-DEMO-002"} <= refs
        assert not any(r.startswith("CK-2026-") for r in refs)
        assert db.scalar(select(func.count()).select_from(ComplaintDraft)) == 0
        assert db.scalar(select(func.count()).select_from(ReportVersion)) == 0
        assert db.scalar(select(func.count()).select_from(ChatThread)) == 0
    # the re-seeded sample case is fully analysed again
    hi = login(client, "investigator")
    assert client.get("/api/cases/CK-DEMO-001", headers=hi).json()["totals"]["net_outflow_paise"] == 7_400_000
