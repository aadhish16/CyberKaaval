"""Public help chat (Kaaval Thunai). No sign-in needed and no access to any case data."""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from ..config import get_settings
from ..security import limiter
from ..services import helpbot
from ..services.gemini import GeminiError

router = APIRouter(prefix="/api/help", tags=["help"])


class Turn(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(max_length=2000)


class HelpIn(BaseModel):
    message: str = Field(min_length=1, max_length=1000)
    history: list[Turn] = Field(default_factory=list, max_length=12)
    language: Literal["en", "ta"] = "en"
    page: str | None = Field(default=None, max_length=40)


@router.post("/chat")
def help_chat(body: HelpIn, request: Request):
    limiter.check(f"help:{request.client.host if request.client else 'x'}", get_settings().model_rate_per_min)
    try:
        return helpbot.respond(body.message.strip(), [t.model_dump() for t in body.history], body.language, body.page)
    except GeminiError as ge:
        raise HTTPException(503, detail={"code": f"ai_{ge.kind}", "message": ge.message, "retryable": ge.kind in ("timeout", "rate_limited", "unavailable", "invalid_output")})
