"""Citizen intake assistant. Proposes field updates; never mutates the draft by itself."""
from __future__ import annotations

import re
from typing import Any

from ..config import get_settings
from . import gemini
from .ai_schemas import IntakeOut, ProposedUpdates
from .qa import detect_language

SENSITIVE = re.compile(r"\b(otp|pin|password|cvv|passcode)\b|கடவுச்சொல்", re.IGNORECASE)
CATEGORY_WORDS = {
    "investment_fraud": ("invest", "returns", "profit", "trading", "முதலீடு", "லாபம்", "mudhaleedu", "crypto"),
    "job_scam": ("job", "work from home", "velai", "வேலை", "internship", "placement", "registration fee"),
    "impersonation": ("pretend", "impersonat", "posing as", "police call", "customs", "fake officer", "போலி"),
    "payment_dispute": ("refund", "not delivered", "seller", "order"),
    "harassment": ("harass", "threat", "blackmail", "abuse", "மிரட்டல்"),
}
PLATFORMS = ("whatsapp", "telegram", "instagram", "facebook", "sms", "phone call", "email", "website", "youtube")
MONTHS = {"jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6, "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12, "டிசம்பர்": 12, "நவம்பர்": 11}

QUESTIONS = {
    "category": ("What kind of incident was it, for example an investment offer, a job offer or someone pretending to be an official?", "இது எந்த வகை சம்பவம்? உதாரணமாக முதலீட்டு அழைப்பு, வேலை வாய்ப்பு அல்லது அதிகாரி போல் நடித்தவர்?"),
    "incident_date": ("When did it happen? An approximate date is fine.", "இது எப்போது நடந்தது? தோராயமான தேதி போதும்."),
    "platform": ("Where did they contact you, for example WhatsApp, Telegram or a phone call?", "அவர்கள் உங்களை எங்கே தொடர்பு கொண்டார்கள்? உதா: WhatsApp, Telegram, தொலைபேசி."),
    "amount": ("Did you pay any money? If yes, roughly how much in total?", "நீங்கள் பணம் செலுத்தினீர்களா? ஆம் எனில் மொத்தம் தோராயமாக எவ்வளவு?"),
    "description": ("Please describe briefly what happened, in your own words.", "என்ன நடந்தது என்பதை உங்கள் வார்த்தைகளில் சுருக்கமாகச் சொல்லுங்கள்."),
}
DONE = ("Thank you. Review the suggested fields, attach any screenshots or receipts, then submit when you are ready. Remember: this is a demo and does not file an official complaint.",
        "நன்றி. பரிந்துரைக்கப்பட்ட விவரங்களைச் சரிபார்த்து, ஸ்கிரீன்ஷாட் அல்லது ரசீதுகளை இணைத்து, தயாரானதும் சமர்ப்பிக்கவும். இது ஒரு டெமோ மட்டுமே; அதிகாரப்பூர்வ புகார் பதிவு செய்யப்படாது.")
SENSITIVE_REPLY = ("Please never share an OTP, PIN or password with anyone, including this assistant. You can continue without it.",
                   "OTP, PIN அல்லது கடவுச்சொல்லை யாரிடமும், இந்த உதவியாளரிடமும் கூட பகிர வேண்டாம். அது இல்லாமலே தொடரலாம்.")


def _local(message: str, draft: dict[str, Any], preferred: str) -> IntakeOut:
    lang = detect_language(message)
    use_ta = (lang == "ta") or (preferred == "ta" and lang != "en")
    low = message.lower()
    upd: dict[str, Any] = {}
    for cat, words in CATEGORY_WORDS.items():
        if any(w in low for w in words):
            upd["category"] = cat
            break
    for p in PLATFORMS:
        if p in low:
            upd["platform"] = "WhatsApp" if p == "whatsapp" else p.title()
            break
    m = re.search(r"(?:₹|rs\.?|inr)?\s*(\d{1,3}(?:,\d{2,3})+|\d{3,9})(?!\s*(?:dec|nov|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|டிசம்))", low)
    if m:
        upd["amount"] = m.group(1).replace(",", "")
        upd["currency"] = "INR"
    d = re.search(r"(\d{4})-(\d{2})-(\d{2})", message) or None
    if d:
        upd["incident_date"] = d.group(0)
    else:
        d2 = re.search(r"(\d{1,2})\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|டிசம்பர்|நவம்பர்)[a-z]*\s*(\d{4})?", low)
        if d2:
            upd["incident_date"] = f"{d2.group(3) or '2026'}-{MONTHS[d2.group(2)]:02d}-{int(d2.group(1)):02d}"
    if len(message.split()) >= 6 and not draft.get("description"):
        upd["description"] = message.strip()
    merged = {**draft, **upd}
    missing = [k for k in ("category", "incident_date", "platform", "amount", "description") if not merged.get(k)]
    if SENSITIVE.search(message):
        reply = SENSITIVE_REPLY[1 if use_ta else 0]
    elif missing:
        reply = QUESTIONS[missing[0]][1 if use_ta else 0]
    else:
        reply = DONE[1 if use_ta else 0]
    sugg = []
    if merged.get("amount"):
        sugg.append("Payment receipt screenshots" if not use_ta else "கட்டண ரசீது ஸ்கிரீன்ஷாட்கள்")
    sugg.append("Chat screenshots with the other party" if not use_ta else "மற்ற நபருடனான உரையாடல் ஸ்கிரீன்ஷாட்கள்")
    return IntakeOut(reply=reply, language=lang, proposed_updates=ProposedUpdates(**upd), missing_fields=missing, evidence_suggestions=sugg)


def respond(message: str, history: list[dict[str, str]], draft: dict[str, Any], preferred: str) -> dict[str, Any]:
    s = get_settings()
    if s.live_ai:
        p = gemini.load_prompt("intake")
        convo = "\n".join(f"{h['role'].upper()}: {h['content']}" for h in history[-10:])
        ctx = f"Preferred language: {preferred}\nCurrent draft fields (user-confirmed): {draft}\nConversation so far:\n{convo}\nUSER: {message}"
        out, meta = gemini.call_json(p.text, [ctx], IntakeOut)
        info = {"mode": "live", "model": meta["model"], "prompt_version": p.version}
        if SENSITIVE.search(message):  # hard guard regardless of model
            out.reply = SENSITIVE_REPLY[1 if preferred == "ta" else 0] + "\n\n" + out.reply
    else:
        out = _local(message, draft, preferred)
        info = {"mode": "local", "model": "local-rules", "prompt_version": "intake-local-v1"}
    updates = {k: v for k, v in out.proposed_updates.model_dump().items() if v not in (None, "")}
    return {"reply": out.reply, "language": out.language, "proposed_updates": updates, "missing_fields": out.missing_fields, "evidence_suggestions": out.evidence_suggestions, **info}
