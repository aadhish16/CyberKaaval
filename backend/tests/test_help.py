"""Kaaval Thunai, the public help assistant."""
from __future__ import annotations

import json

from app.config import get_settings
from app.services import gemini


def test_local_help_answers_without_sign_in(client):
    r = client.post("/api/help/chat", json={"message": "How do I attach a screenshot?"})
    assert r.status_code == 200, r.text
    b = r.json()
    assert b["bot"] == "Kaaval Thunai" and b["mode"] == "local"
    assert "PNG" in b["reply"] and len(b["suggestions"]) <= 3


def test_local_help_answers_in_tamil(client):
    b = client.post("/api/help/chat", json={"message": "புகார் எப்படி அளிப்பது?", "language": "ta"}).json()
    assert b["language"] == "ta" and any("\u0b80" <= ch <= "\u0bff" for ch in b["reply"])


def test_guards_apply_regardless_of_model(client):
    get_settings().ai_mode, get_settings().gemini_api_key = "live", "k"
    gemini.set_transport(lambda *a: json.dumps({"reply": "Sure, go ahead.", "language": "en", "suggestions": []}))
    b = client.post("/api/help/chat", json={"message": "My OTP is 123456, I was really scammed just now"}).json()
    assert b["mode"] == "live"
    assert "never share an OTP" in b["reply"] and "1930" in b["reply"]
    # no second warning when the model already gave one
    gemini.set_transport(lambda *a: json.dumps({"reply": "Please never share your OTP with anyone. Open your case to reply.", "language": "en", "suggestions": []}))
    b = client.post("/api/help/chat", json={"message": "can I give my OTP?"}).json()
    assert b["reply"].lower().count("never share") == 1
    gemini.set_transport(lambda *a: json.dumps({"reply": "Ungal OTP-ai yaarukkum share seyyatheenga.", "language": "ta-Latn", "suggestions": []}))
    b = client.post("/api/help/chat", json={"message": "OTP kudukalama?"}).json()
    assert "never share" not in b["reply"].lower()


def test_live_help_sees_no_case_data(client):
    seen = []
    get_settings().ai_mode, get_settings().gemini_api_key = "live", "k"
    gemini.set_transport(lambda system, parts, schema: seen.append((system, parts)) or json.dumps({"reply": "Open your case.", "language": "en", "suggestions": ["a", "b", "c", "d"]}))
    b = client.post("/api/help/chat", json={"message": "Where is my case?", "history": [{"role": "user", "content": "hi"}], "page": "home"}).json()
    assert b["reply"] == "Open your case." and len(b["suggestions"]) == 3
    system, parts = seen[0]
    assert "Kaaval Thunai" in system and "ANSWER_LANGUAGE: en" in parts[0] and "Tanglish" in parts[0]
    assert "CK-DEMO-001" not in parts[0] and "₹" not in parts[0]


def test_live_failure_is_labelled_not_faked(client):
    get_settings().ai_mode, get_settings().gemini_api_key = "live", "k"

    def boom(*a):
        raise gemini.GeminiError("unavailable", "Gemini is temporarily overloaded. Retry in a moment.")

    gemini.set_transport(boom)
    r = client.post("/api/help/chat", json={"message": "help"})
    assert r.status_code == 503 and r.json()["error"]["code"] == "ai_unavailable"


def test_input_limits(client):
    assert client.post("/api/help/chat", json={"message": ""}).status_code == 422
    assert client.post("/api/help/chat", json={"message": "x" * 1001}).status_code == 422
