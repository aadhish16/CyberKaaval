"""Investigator evidence assistant: threads, questions, feedback and pinning answers to reports."""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..audit import audit
from ..config import get_settings
from ..db import get_db
from ..models import Case, ChatMessage, ChatThread, User
from ..security import get_case_for, limiter, require_role
from ..serializers import message_out, thread_out
from ..services import qa
from ..services.gemini import GeminiError

router = APIRouter(prefix="/api", tags=["investigator-chat"])
staff = require_role("investigator", "reviewer")

SUGGESTED = [
    {"en": "Summarize this case in Tamil.", "ta": "இந்த வழக்கை தமிழில் சுருக்கமாகச் சொல்லுங்கள்."},
    {"en": "Why is ₹75,000 reported but ₹74,000 shown as net outflow?", "ta": "₹75,000 போனதாகச் சொல்கிறார். வங்கிக் கணக்கில் ஏன் ₹74,000 குறைந்துள்ளது?"},
    {"en": "Indha payment-ku endha receipt irukku?", "ta": "இந்தப் பணத்திற்கு எந்த ரசீது உள்ளது?"},
    {"en": "Which receipts repeat statement entries?", "ta": "எந்த ரசீதுகள் வங்கி அறிக்கையை மீண்டும் காட்டுகின்றன?"},
    {"en": "Who controls the receiving account?", "ta": "பணம் பெற்ற கணக்கை யார் கட்டுப்படுத்துகிறார்கள்?"},
    {"en": "What still needs verification?", "ta": "இன்னும் எதைச் சரிபார்க்க வேண்டும்?"},
]


def _thread(db: Session, user: User, thread_id: int) -> tuple[ChatThread, Case]:
    t = db.get(ChatThread, thread_id)
    # chat histories are private to their owner
    if not t or t.user_id != user.id or t.scope != "investigator":
        raise HTTPException(404, detail={"code": "thread_not_found", "message": "Conversation not found."})
    case = db.get(Case, t.case_id)
    get_case_for(db, user, case.case_ref, staff_only=True)  # still assigned?
    return t, case


@router.get("/cases/{ref}/suggested-questions")
def suggested(ref: str, user: User = Depends(staff), db: Session = Depends(get_db)):
    get_case_for(db, user, ref, staff_only=True)
    return SUGGESTED


@router.get("/cases/{ref}/threads")
def list_threads(ref: str, user: User = Depends(staff), db: Session = Depends(get_db)):
    case = get_case_for(db, user, ref, staff_only=True)
    return [thread_out(t) for t in db.scalars(select(ChatThread).where(ChatThread.case_id == case.id, ChatThread.user_id == user.id, ChatThread.scope == "investigator").order_by(ChatThread.id.desc()))]


class ThreadIn(BaseModel):
    title: str = Field(default="New conversation", max_length=200)


@router.post("/cases/{ref}/threads")
def create_thread(ref: str, body: ThreadIn, user: User = Depends(staff), db: Session = Depends(get_db)):
    case = get_case_for(db, user, ref, staff_only=True)
    t = ChatThread(user_id=user.id, scope="investigator", case_id=case.id, title=body.title)
    db.add(t)
    db.commit()
    return thread_out(t)


@router.patch("/threads/{thread_id}")
def rename_thread(thread_id: int, body: ThreadIn, user: User = Depends(staff), db: Session = Depends(get_db)):
    t, _ = _thread(db, user, thread_id)
    t.title = body.title
    db.commit()
    return thread_out(t)


@router.delete("/threads/{thread_id}")
def delete_thread(thread_id: int, user: User = Depends(staff), db: Session = Depends(get_db)):
    t, case = _thread(db, user, thread_id)
    db.delete(t)
    audit(db, user.id, "delete_thread", case.id)
    db.commit()
    return {"ok": True}


@router.get("/threads/{thread_id}/messages")
def messages(thread_id: int, user: User = Depends(staff), db: Session = Depends(get_db)):
    t, _ = _thread(db, user, thread_id)
    return [message_out(m) for m in db.scalars(select(ChatMessage).where(ChatMessage.thread_id == t.id).order_by(ChatMessage.id))]


class AskIn(BaseModel):
    question: str = Field(min_length=1, max_length=1500)


def _render(payload: dict) -> str:
    lines = []
    for c in payload["claims"]:
        cites = "; ".join(f"{x['evidence_id']} · {x['location']}" for x in c["citations"])
        lines.append(f"{c['text']}" + (f" [{cites}]" if cites else ""))
    return "\n".join(lines)


@router.post("/threads/{thread_id}/ask")
def ask(thread_id: int, body: AskIn, user: User = Depends(staff), db: Session = Depends(get_db)):
    t, case = _thread(db, user, thread_id)  # permission checked BEFORE any retrieval or model call
    limiter.check(f"model:{user.id}", get_settings().model_rate_per_min)
    db.add(ChatMessage(thread_id=t.id, role="user", content=body.question))
    if t.title == "New conversation":
        t.title = body.question[:60]
    try:
        payload = qa.answer(db, case, body.question)
    except GeminiError as ge:
        db.commit()
        raise HTTPException(503, detail={"code": f"ai_{ge.kind}", "message": ge.message, "retryable": ge.kind in ("timeout", "rate_limited", "unavailable", "invalid_output")})
    payload["question"] = body.question
    m = ChatMessage(thread_id=t.id, role="assistant", content=_render(payload), payload=payload, mode=payload["mode"])
    db.add(m)
    audit(db, user.id, "ask_assistant", case.id, payload["mode"])
    db.commit()
    return message_out(m)


class FeedbackIn(BaseModel):
    value: Literal["up", "down"] | None


def _msg(db: Session, user: User, message_id: int) -> tuple[ChatMessage, Case]:
    m = db.get(ChatMessage, message_id)
    if not m:
        raise HTTPException(404, detail={"code": "message_not_found", "message": "Message not found."})
    t, case = _thread(db, user, m.thread_id)
    return m, case


@router.post("/messages/{message_id}/feedback")
def feedback(message_id: int, body: FeedbackIn, user: User = Depends(staff), db: Session = Depends(get_db)):
    m, _ = _msg(db, user, message_id)
    m.feedback = body.value
    db.commit()
    return message_out(m)


class PinIn(BaseModel):
    pinned: bool = True


@router.post("/messages/{message_id}/pin")
def pin(message_id: int, body: PinIn, user: User = Depends(require_role("investigator")), db: Session = Depends(get_db)):
    m, case = _msg(db, user, message_id)
    if m.role != "assistant" or not m.payload:
        raise HTTPException(422, detail={"code": "not_answer", "message": "Only assistant answers can be added to a report."})
    if m.payload.get("data_version") != case.data_version and body.pinned:
        raise HTTPException(409, detail={"code": "stale_answer", "message": "The case changed after this answer. Ask again before adding it to a report."})
    m.payload = {**m.payload, "pinned": body.pinned}
    audit(db, user.id, "pin_answer" if body.pinned else "unpin_answer", case.id)
    db.commit()
    return message_out(m)
