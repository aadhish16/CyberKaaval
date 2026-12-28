"""Authentication, roles and case isolation. Denials must happen before any model call."""
from __future__ import annotations

from datetime import UTC

from conftest import OTHER_INV, READONLY, login, login_email

from app.services import gemini


def test_bad_login_and_registration_role(client):
    assert client.post("/api/auth/login", json={"email": "meena.investigator@demo.cyberkaaval.local", "password": "wrong"}).status_code == 401
    r = client.post("/api/auth/register", json={"email": "new.user@example.com", "name": "New", "password": "longpassword1", "role": "reviewer"})
    assert r.status_code == 200 and r.json()["user"]["role"] == "citizen"


def test_cookie_session_requires_csrf(client):
    r = client.post("/api/auth/login", json={"email": "meena.investigator@demo.cyberkaaval.local", "password": "demo-password-2026"})
    csrf = r.json()["csrf_token"]
    assert client.get("/api/auth/me").status_code == 200  # cookie works for reads
    assert client.post("/api/cases/CK-DEMO-001/threads", json={}).status_code == 403
    assert client.post("/api/cases/CK-DEMO-001/threads", json={}, headers={"X-CSRF-Token": csrf}).status_code == 200


def test_unauthenticated(client):
    client.cookies.clear()
    assert client.get("/api/cases").status_code == 401
    assert client.get("/api/auth/me", headers={"Authorization": "Bearer nope"}).json()["error"]["code"] == "session_invalid"


def test_expired_session(client, db):
    from datetime import datetime, timedelta

    from app.models import AuthSession

    h = login(client, "investigator")
    s = db.query(AuthSession).order_by(AuthSession.id.desc()).first()
    s.expires_at = datetime.now(UTC) - timedelta(minutes=1)
    db.commit()
    r = client.get("/api/auth/me", headers=h)
    assert r.status_code == 401 and r.json()["error"]["code"] == "session_expired"


def test_cross_case_access_denied_before_model(client):
    calls = []
    gemini.set_transport(lambda *a: calls.append(a) or "{}")
    from app.config import get_settings

    get_settings().ai_mode = "live"
    get_settings().gemini_api_key = "k"
    h = login(client, "investigator")  # Meena: assigned the sample cases, not CK-TEST-ISO
    for path in ("/api/cases/CK-TEST-ISO", "/api/cases/CK-TEST-ISO/evidence", "/api/cases/CK-TEST-ISO/evidence/E01/file", "/api/cases/CK-TEST-ISO/graph", "/api/cases/CK-TEST-ISO/timeline", "/api/cases/CK-TEST-ISO/transactions", "/api/cases/CK-TEST-ISO/threads"):
        assert client.get(path, headers=h).status_code == 404, path
    assert client.post("/api/cases/CK-TEST-ISO/threads", headers=h, json={}).status_code == 404
    # someone else's thread
    h2 = login_email(client, OTHER_INV)
    th = client.post("/api/cases/CK-TEST-ISO/threads", headers=h2, json={}).json()
    assert client.post(f"/api/threads/{th['id']}/ask", headers=h, json={"question": "BLUE-LOTUS?"}).status_code == 404
    assert client.get(f"/api/threads/{th['id']}/messages", headers=h).status_code == 404
    assert calls == []
    listing = client.get("/api/cases", headers=h).json()
    assert [c["ref"] for c in listing["items"] if c["ref"].startswith("CK-DEMO")] == ["CK-DEMO-003", "CK-DEMO-001"]


def test_other_case_phrase_never_leaks(client, db):
    from sqlalchemy import select

    from app.models import Case
    from app.services.retrieval import retrieve

    c1 = db.scalar(select(Case).where(Case.case_ref == "CK-DEMO-001"))
    hits = retrieve(db, c1.id, "BLUE-LOTUS-7731 registration fee BlueLotus")
    assert hits and all("BLUE" not in ex.text.upper() for ex, _ in hits)
    h = login(client, "investigator")
    th = client.post("/api/cases/CK-DEMO-001/threads", headers=h, json={}).json()
    r = client.post(f"/api/threads/{th['id']}/ask", headers=h, json={"question": "Summarize this case"}).json()
    assert "BLUE-LOTUS" not in str(r) and "Priya" not in str(r)
    g = client.get("/api/cases/CK-DEMO-001/graph", headers=h).json()
    assert "BlueLotus" not in str(g)


def test_citizen_cannot_see_staff_data(client):
    h = login(client, "citizen")
    assert client.get("/api/cases/CK-DEMO-001", headers=h).status_code == 403
    assert client.get("/api/cases/CK-DEMO-001/notes", headers=h).status_code == 403
    mine = client.get("/api/my/cases/CK-DEMO-001", headers=h).json()
    assert "notes" not in mine and "audit" not in mine
    assert client.get("/api/my/cases/CK-TEST-ISO", headers=h).status_code == 404


def test_reviewer_and_readonly_limits(client):
    hr = login(client, "reviewer")
    assert client.get("/api/cases/CK-TEST-ISO", headers=hr).status_code == 404
    assert client.post("/api/cases/CK-DEMO-001/reports", headers=hr).status_code == 403
    hs = login_email(client, READONLY)
    assert client.get("/api/cases/CK-DEMO-001", headers=hs).status_code == 200
    assert client.post("/api/cases/CK-DEMO-001/notes", headers=hs, json={"text": "x"}).status_code == 403


def test_upload_validation(client):
    h = login(client, "investigator")
    files = [("files", ("evil.png", b"MZ\x90\x00 not an image", "image/png")), ("files", ("../../x.csv", b"date,amount\n2026-12-01,5\n", "text/csv"))]
    r = client.post("/api/cases/CK-DEMO-001/evidence", headers=h, files=files, data={"confirm_synthetic": "true"})
    res = r.json()["results"]
    assert res[0]["ok"] is False
    assert res[1]["ok"] is True and "/" not in res[1]["filename"]


def test_rate_limit_returns_retry_after():
    import pytest
    from fastapi import HTTPException

    from app.security import RateLimiter

    rl = RateLimiter()
    rl.check("k", 2)
    rl.check("k", 2)
    with pytest.raises(HTTPException) as ei:
        rl.check("k", 2)
    assert ei.value.status_code == 429
    assert ei.value.detail["code"] == "rate_limited" and ei.value.detail["retryable"] is True
    assert 1 <= int(ei.value.headers["Retry-After"]) <= 61


def test_api_only_mode(monkeypatch):
    """FRONTEND_DIST="" serves the API alone, so a different frontend can be hosted anywhere."""
    from fastapi.testclient import TestClient

    from app.config import get_settings
    from app.main import create_app

    monkeypatch.setenv("FRONTEND_DIST", "")
    get_settings.cache_clear()
    try:
        c = TestClient(create_app())
        assert c.get("/").status_code == 404
        assert c.get("/api/health").status_code == 200
        assert c.get("/api/openapi.json").json()["info"]["title"] == "CyberKaaval API"
    finally:
        get_settings.cache_clear()
