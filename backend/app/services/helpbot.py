"""Kaaval Thunai: the citizen help assistant. Explains how to use the website.

It never sees case data: the only inputs are the user's message, their recent help-chat
turns, the UI language and the name of the page they are on.
"""
from __future__ import annotations

import re
from typing import Any

from ..config import get_settings
from . import gemini
from .ai_schemas import HelpOut
from .intake import SENSITIVE

BOT_NAME = "Kaaval Thunai"
TAMIL = re.compile(r"[\u0b80-\u0bff]")

SENSITIVE_REPLY = (
    "Please never share an OTP, PIN, password, CVV or full card or account number with anyone, including here. CyberKaaval never needs them.",
    "OTP, PIN, கடவுச்சொல், CVV அல்லது முழு அட்டை/கணக்கு எண்ணை யாரிடமும், இங்கும் கூட, பகிர வேண்டாம். CyberKaaval-க்கு அவை தேவையில்லை.",
)
HELPLINE = (
    "This website is only a demo and cannot help with a real case. If this really happened to you, call the cybercrime helpline 1930 or report at https://cybercrime.gov.in, and contact your bank immediately.",
    "இந்தத் தளம் ஒரு மாதிரி மட்டுமே; உண்மையான புகாரை இங்கு பதிவு செய்ய முடியாது. இது உங்களுக்கு உண்மையில் நடந்திருந்தால், 1930 என்ற சைபர் குற்ற உதவி எண்ணை அழைக்கவும் அல்லது https://cybercrime.gov.in-ல் புகார் செய்யவும்; உடனே உங்கள் வங்கியைத் தொடர்பு கொள்ளவும்.",
)
# The reply already warns about sharing secrets (the model usually does this itself).
WARNED = re.compile(r"(?=.*\b(otp|pin|password|cvv)\b|.*கடவுச்சொல்)(?=.*(share|பகிர))", re.IGNORECASE | re.DOTALL)
REAL_VICTIM = re.compile(r"\b(real(ly)?|actual(ly)?|right now|just lost|i lost|got scammed|was scammed|cheated)\b|ஏமாற்ற|ஏமாந்", re.IGNORECASE)

# Local (AI_MODE=local) answers: keyword match over a small FAQ, labelled as local in the reply metadata.
FAQ: list[tuple[tuple[str, ...], str, str]] = [
    (("report", "complaint", "file", "start", "new", "pukar", "புகார்"),
     "1. Click \"Report an incident\" on the home page (or sign in as a citizen first).\n2. Describe what happened in the chat, in Tamil, English or Tanglish, and Apply the suggestions you agree with.\n3. Check the form, attach fictional receipts or screenshots.\n4. Tick the synthetic-data box and submit. You will get a case number.",
     "1. முகப்பில் \"Report an incident\" அழுத்தவும்.\n2. நடந்ததை அரட்டையில் தமிழ், ஆங்கிலம் அல்லது Tanglish-ல் சொல்லுங்கள்; சரியான பரிந்துரைகளை Apply செய்யுங்கள்.\n3. படிவத்தைச் சரிபார்த்து, மாதிரி ரசீதுகள் அல்லது திரைப்பிடிப்புகளை இணைக்கவும்.\n4. மாதிரித் தரவு உறுதிப்பெட்டியைத் தேர்ந்து சமர்ப்பிக்கவும். வழக்கு எண் கிடைக்கும்."),
    (("upload", "attach", "file", "screenshot", "receipt", "pdf", "csv", "image", "photo"),
     "You can attach PDF, PNG, JPEG, TXT or CSV files, such as payment receipts, chat screenshots or a bank statement. Use fictional files only. Add them in the Files section of the complaint form before you submit.",
     "PDF, PNG, JPEG, TXT, CSV கோப்புகளை (ரசீது, அரட்டைத் திரைப்பிடிப்பு, வங்கி அறிக்கை) இணைக்கலாம். மாதிரிக் கோப்புகளை மட்டும் பயன்படுத்தவும். சமர்ப்பிக்கும் முன் படிவத்தின் Files பகுதியில் சேர்க்கவும்."),
    (("status", "track", "progress", "case number", "where is", "nilai", "நிலை"),
     "Sign in and open your case from the list. The status shows where it is: Submitted, Investigating, Awaiting clarification, In review, Approved or Closed. The history below shows every step.",
     "உள்நுழைந்து பட்டியலில் உங்கள் வழக்கைத் திறக்கவும். நிலை: Submitted, Investigating, Awaiting clarification, In review, Approved அல்லது Closed. கீழே உள்ள வரலாற்றில் ஒவ்வொரு படியும் தெரியும்."),
    (("clarification", "question", "reply", "asked", "awaiting"),
     "\"Awaiting clarification\" means the investigator asked you a question. Open your case, read the question and send your reply there.",
     "\"Awaiting clarification\" என்றால் விசாரணை அதிகாரி ஒரு கேள்வி கேட்டுள்ளார். உங்கள் வழக்கைத் திறந்து, கேள்வியைப் படித்து, அங்கேயே பதில் அனுப்புங்கள்."),
    (("draft", "save", "delete", "discard"),
     "Your complaint draft saves automatically while you type. To remove it, use the delete option on the draft and confirm.",
     "நீங்கள் தட்டச்சு செய்யும்போதே வரைவு தானாகச் சேமிக்கப்படும். நீக்க, வரைவின் delete விருப்பத்தைப் பயன்படுத்தி உறுதிப்படுத்தவும்."),
    (("sign in", "login", "log in", "account", "register", "password", "username", "signup", "sign up"),
     "Click \"Sign in\". Enter a fictional username and a password of at least 10 characters, and tick \"Create a new citizen account\" the first time. Or use the \"Citizen\" demo account.",
     "\"Sign in\" அழுத்தவும். மாதிரிப் பயனர்பெயரும் குறைந்தது 10 எழுத்துக் கடவுச்சொல்லும் இடுங்கள்; முதல் முறை \"Create a new citizen account\" தேர்வு செய்யவும். அல்லது \"Citizen\" மாதிரிக் கணக்கைப் பயன்படுத்தவும்."),
    (("acknowledg", "receipt of complaint", "download"),
     "Open your submitted case and use the acknowledgement download. It lists your case number and what you submitted. It is a demo document, not an official receipt.",
     "சமர்ப்பித்த வழக்கைத் திறந்து acknowledgement-ஐப் பதிவிறக்கவும். அதில் வழக்கு எண்ணும் நீங்கள் சமர்ப்பித்தவையும் இருக்கும். இது அதிகாரப்பூர்வ ரசீது அல்ல."),
    (("tamil", "language", "english", "தமிழ்", "mozhi"),
     "Use the தமிழ்/English button at the top to switch the website language. You can write your complaint in Tamil, English or Tanglish.",
     "மேலே உள்ள தமிழ்/English பொத்தானால் மொழியை மாற்றலாம். புகாரைத் தமிழ், ஆங்கிலம் அல்லது Tanglish-ல் எழுதலாம்."),
    (("sample", "demo", "example", "explore", "official", "police", "real"),
     "CyberKaaval is a demo with synthetic data only. It does not file an official complaint. \"Explore sample case\" opens the fictional case CK-DEMO-001 to show how evidence is checked.",
     "CyberKaaval மாதிரித் தரவுடன் கூடிய ஒரு செயல்விளக்கம் மட்டுமே; அதிகாரப்பூர்வ புகார் பதிவாகாது. \"Explore sample case\" மாதிரி வழக்கு CK-DEMO-001-ஐக் காட்டும்."),
    (("text size", "bigger", "larger", "contrast", "a+", "read"),
     "Use A+ at the top to make text larger, and High contrast to make the page easier to read.",
     "எழுத்தைப் பெரிதாக்க மேலே உள்ள A+, எளிதாகப் படிக்க High contrast பயன்படுத்தவும்."),
]
FALLBACK = (
    "I can help with using CyberKaaval: reporting an incident, attaching files, tracking your case, answering a clarification, or signing in. What would you like to do?",
    "CyberKaaval-ஐப் பயன்படுத்த உதவுவேன்: புகார் அளித்தல், கோப்புகள் இணைத்தல், வழக்கைக் கண்காணித்தல், கேள்விக்குப் பதில், உள்நுழைவு. என்ன செய்ய வேண்டும்?",
)
SUGGESTIONS = (
    ["How do I report an incident?", "What files can I attach?", "How do I track my case?"],
    ["புகார் எப்படி அளிப்பது?", "என்ன கோப்புகளை இணைக்கலாம்?", "வழக்கை எப்படிக் கண்காணிப்பது?"],
)


def _local(message: str, ta: bool) -> HelpOut:
    m = message.lower()
    best, score = None, 0
    for words, en, tam in FAQ:
        s = sum(1 for w in words if w in m)
        if s > score:
            best, score = (en, tam), s
    i = 1 if ta else 0
    reply = best[i] if best else FALLBACK[i]
    return HelpOut(reply=reply, language="ta" if ta else "en", suggestions=SUGGESTIONS[i])


def respond(message: str, history: list[dict[str, str]], language: str, page: str | None) -> dict[str, Any]:
    ta = language == "ta" or bool(TAMIL.search(message))
    s = get_settings()
    if s.live_ai:
        p = gemini.load_prompt("help_assistant")
        convo = "\n".join(f"{h['role'].upper()}: {h['content']}" for h in history[-8:])
        lang_line = "ta" if ta else "en, or simple Tanglish if the user writes Tamil in Latin letters"
        ctx = f"ANSWER_LANGUAGE: {lang_line}\nUser is on page: {page or 'unknown'}\nConversation so far:\n{convo}\nUSER: {message}"
        out, meta = gemini.call_json(p.text, [ctx], HelpOut)
        info = {"mode": "live", "model": meta["model"], "prompt_version": p.version}
    else:
        out = _local(message, ta)
        info = {"mode": "local", "model": "local-faq", "prompt_version": "help-local-v1"}
    reply = out.reply.strip()
    i = 1 if ta else 0
    # Hard guards that do not depend on the model.
    if SENSITIVE.search(message) and not WARNED.search(reply):
        reply = SENSITIVE_REPLY[i] + "\n\n" + reply
    if REAL_VICTIM.search(message) and "1930" not in reply:
        reply = reply + "\n\n" + HELPLINE[i]
    return {"bot": BOT_NAME, "reply": reply, "language": out.language, "suggestions": out.suggestions[:3], **info}
