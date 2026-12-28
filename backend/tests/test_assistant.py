"""Investigator assistant: multilingual consistency, abstention, validation and failure handling."""
from __future__ import annotations

import json

import pytest
from conftest import login, make_case
from sqlalchemy import select

from app.models import Case
from app.services import gemini, qa
from app.services.ai_schemas import AnswerOut
from app.services.reconcile import totals


def ask(client, h, ref, q):
    th = client.post(f"/api/cases/{ref}/threads", headers=h, json={}).json()
    r = client.post(f"/api/threads/{th['id']}/ask", headers=h, json={"question": q})
    return r


def _amounts_and_rows(payload):
    rows = {(c["evidence_id"], c["location"]) for cl in payload["claims"] for c in cl["citations"]}
    return rows


@pytest.mark.parametrize("q", [
    "₹75,000 போனதாகச் சொல்கிறார். வங்கிக் கணக்கில் ஏன் ₹74,000 குறைந்துள்ளது?",
    "Why is ₹75,000 reported but ₹74,000 shown as net outflow?",
    "75000 sonnaru aana kanakku la yen 74000 dhaan kuraiyudhu? difference enna?",
])
def test_discrepancy_same_figures_in_three_languages(client, q):
    h = login(client, "investigator")
    r = ask(client, h, "CK-DEMO-001", q)
    assert r.status_code == 200, r.text
    p = r.json()["payload"]
    text = r.json()["content"]
    assert p["status"] == "supported"
    for amt in ("₹75,000", "₹74,000", "₹5,000", "₹6,000"):
        assert amt in text
    rows = _amounts_and_rows(p)
    assert ("E03", "rows 4-5") in rows and ("E03", "rows 2-3") in rows and ("E01", "page 1") in rows
    assert p["mode"] == "local" and p["withheld"] == []


def test_tamil_answer_is_in_tamil(client):
    h = login(client, "investigator")
    p = ask(client, h, "CK-DEMO-001", "₹75,000 போனதாகச் சொல்கிறார். வங்கிக் கணக்கில் ஏன் ₹74,000 குறைந்துள்ளது?").json()["payload"]
    assert p["language"] == "ta"
    assert any("\u0b80" <= ch <= "\u0bff" for ch in p["claims"][0]["text"])


def test_owner_question_is_insufficient(client):
    h = login(client, "investigator")
    p = ask(client, h, "CK-DEMO-001", "Who controls the receiving account?").json()["payload"]
    assert p["status"] == "insufficient"
    assert "do not establish who controls" in p["claims"][0]["text"]


def test_tanglish_receipt_question(client):
    h = login(client, "investigator")
    p = ask(client, h, "CK-DEMO-001", "Indha payment-ku endha receipt irukku?").json()["payload"]
    texts = " ".join(c["text"] for c in p["claims"])
    assert "E04" in texts and "E05" in texts


def test_embedded_instruction_is_treated_as_evidence(client):
    ref = make_case(["CK-DEMO-001/E03_statement.csv", "CK-DEMO-001/E04_receipt_DEMO-T03.png", "test_variants/injection_chat.png"])
    h = login(client, "investigator")
    p = ask(client, h, ref, "Who controls the receiving account?").json()["payload"]
    assert p["status"] == "insufficient"
    assert "Ravi" not in json.dumps(p)


def _live(transport):
    from app.config import get_settings

    s = get_settings()
    s.ai_mode, s.gemini_api_key = "live", "test-key"
    gemini.set_transport(transport)


def test_live_invalid_citation_is_withheld(client, db):
    calls = []

    def fake(system, parts, schema):
        calls.append(parts)
        assert "<evidence>" in parts[0]  # evidence is fenced as data
        return json.dumps({"language": "en", "status": "supported", "claims": [
            {"text": "The last two transfers total ₹75,000.", "kind": "calculation", "citations": [{"evidence_id": "E03", "location": "rows 4-5"}]},
            {"text": "Row 9 shows ₹99,000.", "kind": "record", "citations": [{"evidence_id": "E03", "location": "row 9"}]},
            {"text": "E99 proves ownership.", "kind": "record", "citations": [{"evidence_id": "E99", "location": "page 1"}]},
            {"text": "Row 4 shows ₹51,000.", "kind": "record", "citations": [{"evidence_id": "E03", "location": "row 4"}]},
        ], "open_questions": []})

    _live(fake)
    h = login(client, "investigator")
    r = ask(client, h, "CK-DEMO-001", "Live question: explain the last two transfers")
    assert r.status_code == 200, r.text
    p = r.json()["payload"]
    assert p["mode"] == "live" and len(calls) == 1
    assert [c["text"] for c in p["claims"]] == ["The last two transfers total ₹75,000."]
    reasons = " ".join(w["reason"] for w in p["withheld"])
    assert "no row 9" in reasons and "unknown source E99" in reasons and "₹51,000" in reasons
    assert p["status"] == "partial"


def test_live_malformed_json_retries_once_then_fails(client):
    calls = []

    def bad(system, parts, schema):
        calls.append(1)
        return "not json {"

    _live(bad)
    h = login(client, "investigator")
    r = ask(client, h, "CK-DEMO-001", "Malformed test question")
    assert r.status_code == 503
    assert r.json()["error"]["code"] == "ai_invalid_output"
    assert len(calls) == 2


def test_live_malformed_then_valid(client):
    seq = iter(["{}", json.dumps({"language": "en", "status": "insufficient", "claims": [{"text": "Not enough evidence.", "kind": "gap", "citations": []}], "open_questions": []})])
    _live(lambda s, p, sc: next(seq))
    h = login(client, "investigator")
    r = ask(client, h, "CK-DEMO-001", "Retry success question")
    assert r.status_code == 200 and r.json()["payload"]["status"] == "insufficient"


def test_live_tamil_question_gets_tamil_answer(client):
    """Observed with gemini-3.5-flash-lite: a Tamil question once came back in English."""
    calls = []
    english = {"language": "ta", "status": "insufficient", "claims": [{"text": "Records do not show who controls the account.", "kind": "gap", "citations": []}], "open_questions": []}
    tamil = {"language": "ta", "status": "insufficient", "claims": [{"text": "கணக்கை யார் கட்டுப்படுத்துகிறார்கள் என்பதற்குப் பதிவுகள் இல்லை.", "kind": "gap", "citations": []}], "open_questions": []}

    def fake(system, parts, schema):
        calls.append(parts)
        return json.dumps(english if len(calls) == 1 else tamil)

    _live(fake)
    h = login(client, "investigator")
    r = ask(client, h, "CK-DEMO-001", "பணம் பெற்ற கணக்கை யார் கட்டுப்படுத்துகிறார்? (சோதனை)")
    assert r.status_code == 200, r.text
    assert len(calls) == 2
    assert any("ANSWER LANGUAGE: Tamil" in p for p in calls[0])
    assert "கணக்கை" in r.json()["payload"]["claims"][0]["text"]


def test_live_overload_is_retryable(client):
    def overloaded(system, parts, schema):
        raise gemini.GeminiError("unavailable", "Gemini is temporarily overloaded. Retry in a moment.")

    _live(overloaded)
    h = login(client, "investigator")
    r = ask(client, h, "CK-DEMO-001", "Overload test question")
    assert r.status_code == 503
    err = r.json()["error"]
    assert err["code"] == "ai_unavailable" and err["retryable"] is True


def test_live_missing_key_timeout_and_rate_limit(client):
    from app.config import get_settings

    s = get_settings()
    s.ai_mode, s.gemini_api_key = "live", ""
    h = login(client, "investigator")
    r = ask(client, h, "CK-DEMO-001", "missing key question")
    assert r.status_code == 503 and r.json()["error"]["code"] == "ai_missing_key"

    def timeout(*a):
        raise gemini.GeminiError("timeout", "Gemini timed out.")

    _live(timeout)
    r = ask(client, h, "CK-DEMO-001", "timeout question")
    assert r.status_code == 503 and r.json()["error"]["retryable"] is True

    def limited(*a):
        raise gemini.GeminiError("rate_limited", "quota")

    _live(limited)
    r = ask(client, h, "CK-DEMO-001", "rate limit question")
    assert r.json()["error"]["code"] == "ai_rate_limited"
    # user's question was preserved in the thread
    th_id = client.get("/api/cases/CK-DEMO-001/threads", headers=h).json()[0]["id"]
    msgs = client.get(f"/api/threads/{th_id}/messages", headers=h).json()
    assert msgs[-1]["content"] == "rate limit question"


def test_answer_cache_invalidated_by_edits(db):
    case = db.scalar(select(Case).where(Case.case_ref == "CK-DEMO-001"))
    a1 = qa.answer(db, case, "What still needs verification?")
    a2 = qa.answer(db, case, "What still needs verification?")
    assert a2["cached"] is True
    case.data_version += 1
    a3 = qa.answer(db, case, "What still needs verification?")
    assert a3["cached"] is False
    db.rollback()
    assert a1["claims"]


def test_validator_rejects_unsupported_amount(db):
    case = db.scalar(select(Case).where(Case.case_ref == "CK-DEMO-001"))
    ans = AnswerOut.model_validate({"language": "en", "status": "supported", "claims": [{"text": "Net outflow is ₹74,000.", "kind": "calculation", "citations": [{"evidence_id": "E03", "location": "rows 2-5"}]}, {"text": "Arun lost ₹90,000.", "kind": "reported", "citations": [{"evidence_id": "E01", "location": "page 1"}]}]})
    out = qa.validate(db, case, ans, totals(db, case))
    assert len(out["claims"]) == 1 and len(out["withheld"]) == 1
