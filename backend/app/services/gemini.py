"""Thin, server-only wrapper around the official google-genai SDK.

- Reads GEMINI_API_KEY / GEMINI_MODEL from settings; the key never leaves the server.
- Every call is structured: response_schema = a Pydantic model, then re-validated here.
- Malformed output -> one retry with validation feedback, then GeminiError("invalid_output").
"""
from __future__ import annotations

import json
import logging
import time
from dataclasses import dataclass
from pathlib import Path
from typing import TypeVar

from pydantic import BaseModel, ValidationError

from ..config import get_settings

PROMPTS_DIR = Path(__file__).resolve().parent.parent.parent / "prompts"
T = TypeVar("T", bound=BaseModel)
log = logging.getLogger("cyberkaaval.gemini")


class GeminiError(Exception):
    def __init__(self, kind: str, message: str):
        super().__init__(message)
        self.kind = kind  # missing_key | timeout | rate_limited | unavailable | invalid_output | api_error
        self.message = message


@dataclass
class Prompt:
    name: str
    version: str
    text: str


def load_prompt(name: str) -> Prompt:
    raw = (PROMPTS_DIR / f"{name}.md").read_text(encoding="utf-8")
    first, _, body = raw.partition("\n")
    version = first.split(":", 1)[1].strip() if first.lower().startswith("version:") else "0"
    return Prompt(name=name, version=version, text=body.strip())


# Test hook: tests may replace this with a fake callable(system, parts, schema) -> str (raw JSON).
_transport = None


def set_transport(fn) -> None:
    global _transport
    _transport = fn


def _real_transport(system: str, parts: list, schema: type[BaseModel]) -> str:
    s = get_settings()
    if not s.gemini_api_key:
        raise GeminiError("missing_key", "GEMINI_API_KEY is not configured on the server.")
    from google import genai
    from google.genai import errors, types

    client = genai.Client(api_key=s.gemini_api_key, http_options=types.HttpOptions(timeout=s.gemini_timeout_s * 1000))
    contents = []
    for p in parts:
        if isinstance(p, tuple):  # (bytes, mime)
            contents.append(types.Part.from_bytes(data=p[0], mime_type=p[1]))
        else:
            contents.append(p)
    def _send():
        return client.models.generate_content(
            model=s.gemini_model,
            contents=contents,
            config=types.GenerateContentConfig(
                system_instruction=system,
                response_mime_type="application/json",
                response_schema=schema,
                temperature=0.1,
            ),
        )

    try:
        try:
            resp = _send()
        except errors.APIError as exc:
            if getattr(exc, "code", None) not in (500, 503):
                raise
            # Google-side overload ("model is experiencing high demand"): one short, logged retry.
            log.warning("Gemini %s (temporarily unavailable); retrying once in 2 s", exc.code)
            time.sleep(2)
            resp = _send()
    except errors.APIError as exc:
        code = getattr(exc, "code", None)
        log.warning("Gemini API error %s: %s", code, str(exc).replace(s.gemini_api_key, "<key>")[:500])
        if code in (500, 503):
            raise GeminiError("unavailable", "Gemini is temporarily overloaded. Retry in a moment.") from exc
        if code == 429:
            raise GeminiError("rate_limited", "Gemini quota or rate limit reached. Retry shortly.") from exc
        if code in (408, 504):
            raise GeminiError("timeout", "Gemini timed out.") from exc
        raise GeminiError("api_error", f"Gemini API error {code}.") from exc
    except Exception as exc:  # network / timeout from httpx
        log.warning("Gemini call failed: %s: %s", type(exc).__name__, str(exc).replace(s.gemini_api_key, "<key>")[:500])
        name = type(exc).__name__.lower()
        if "timeout" in name:
            raise GeminiError("timeout", "Gemini timed out.") from exc
        raise GeminiError("api_error", f"Gemini call failed ({type(exc).__name__}).") from exc
    return resp.text or ""


def call_json(system: str, parts: list, schema: type[T]) -> tuple[T, dict]:
    """Returns (validated object, meta). Retries once on invalid JSON with feedback."""
    transport = _transport or _real_transport
    s = get_settings()
    started = time.perf_counter()
    attempts = 0
    last_err = ""
    current_parts = list(parts)
    while attempts < 2:
        attempts += 1
        raw = transport(system, current_parts, schema)
        try:
            obj = schema.model_validate(json.loads(raw))
            return obj, {"model": s.gemini_model, "attempts": attempts, "elapsed_ms": int((time.perf_counter() - started) * 1000)}
        except (json.JSONDecodeError, ValidationError) as exc:
            last_err = str(exc)[:800]
            current_parts = list(parts) + [
                "Your previous response was rejected by the validator. Return ONLY JSON matching the schema. "
                f"Validation errors: {last_err}"
            ]
    raise GeminiError("invalid_output", f"Gemini returned invalid output twice: {last_err[:200]}")
