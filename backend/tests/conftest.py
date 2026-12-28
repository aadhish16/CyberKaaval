from __future__ import annotations

import os
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

_TMP = Path(tempfile.mkdtemp(prefix="ck-test-"))
os.environ.update(
    DATABASE_URL=f"sqlite:///{(_TMP / 'test.db').as_posix()}",
    STORAGE_DIR=str(_TMP / "files"),
    RUN_WORKER="false",
    AI_MODE="local",
    GEMINI_API_KEY="",
    DEMO_MODE="true",
    LOGIN_RATE_PER_MIN="1000",
    MODEL_RATE_PER_MIN="1000",
    UPLOAD_RATE_PER_MIN="1000",
)

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import select  # noqa: E402

from app import db as dbmod  # noqa: E402
from app.config import get_settings  # noqa: E402
from app.main import app, run_migrations  # noqa: E402
from app.models import Case, StatusHistory, User  # noqa: E402
from app.services import gemini  # noqa: E402
from app.services.intake_files import add_evidence  # noqa: E402
from app.services.jobs import run_pending  # noqa: E402
from scripts import seed as seedmod  # noqa: E402

FIX = ROOT / "fixtures" / "sample_cases"


@pytest.fixture(scope="session", autouse=True)
def _db():
    run_migrations()
    with dbmod.SessionLocal() as db:
        seedmod.seed(db)
    run_pending()
    yield
    shutil.rmtree(_TMP, ignore_errors=True)


@pytest.fixture(autouse=True)
def _reset_mode():
    s = get_settings()
    s.ai_mode, s.gemini_api_key = "local", ""
    gemini.set_transport(None)
    from app.security import limiter

    limiter.reset()
    yield
    s.ai_mode, s.gemini_api_key = "local", ""
    gemini.set_transport(None)


@pytest.fixture
def client():
    return TestClient(app)


def login(client: TestClient, account: str) -> dict[str, str]:
    r = client.post("/api/auth/demo-login", json={"account": account})
    assert r.status_code == 200, r.text
    client.cookies.clear()  # use bearer tokens so each helper is independent of cookie state
    return {"Authorization": f"Bearer {r.json()['token']}"}


@pytest.fixture
def db():
    s = dbmod.SessionLocal()
    yield s
    s.close()


_counter = {"n": 0}


def make_case(files: list[str], investigator: str = "investigator", reported: int = 7_500_000) -> str:
    """Create a disposable copy of the sample case with the chosen fixture files, processed."""
    from app.routers.auth import DEMO_ACCOUNTS

    _counter["n"] += 1
    ref = f"CK-TEST-{_counter['n']:03d}"
    with dbmod.SessionLocal() as db:
        inv = db.scalar(select(User).where(User.email == DEMO_ACCOUNTS[investigator]))
        rev = db.scalar(select(User).where(User.email == DEMO_ACCOUNTS["reviewer"]))
        cit = db.scalar(select(User).where(User.email == DEMO_ACCOUNTS["citizen"]))
        c = Case(case_ref=ref, title="test copy", category="investment_fraud", status="under_review", narrative="test", reported_amount_paise=reported,
                 citizen_id=cit.id, investigator_id=inv.id, reviewer_id=rev.id, complainant_name="Arun K (fictional)")
        db.add(c)
        db.flush()
        db.add(StatusHistory(case_id=c.id, status="submitted", note="test"))
        for rel in files:
            p = FIX / rel
            add_evidence(db, c, p.read_bytes(), p.name, inv.id, p.stem, cloud_confirmed=True)
        db.commit()
    run_pending()
    return ref


SAMPLE_FILES = [f"CK-DEMO-001/{n}" for n in ("E01_complaint_ta.pdf", "E02_chat_messages_1-4.png", "E03_statement.csv", "E04_receipt_DEMO-T03.png", "E05_receipt_DEMO-T04.png", "E06_chat_messages_5-8.png")]
