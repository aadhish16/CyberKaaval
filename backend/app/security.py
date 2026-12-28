"""Authentication, CSRF, rate limiting and object-level permission checks.

Two ways to authenticate, so any frontend can integrate:
  * Cookie session: HttpOnly `ck_session` cookie + `X-CSRF-Token` header on unsafe methods.
  * Bearer token:   `Authorization: Bearer <token>` (no CSRF needed; token never sent by browsers implicitly).
"""
from __future__ import annotations

import hashlib
import secrets
import threading
import time
from collections import defaultdict, deque
from datetime import UTC, datetime, timedelta

from argon2 import PasswordHasher
from argon2.exceptions import VerificationError
from fastapi import Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from .config import get_settings
from .db import get_db
from .models import AuthSession, Case, User

SESSION_COOKIE = "ck_session"
CSRF_COOKIE = "ck_csrf"
_ph = PasswordHasher()  # Argon2id by default


def hash_password(pw: str) -> str:
    return _ph.hash(pw)


def verify_password(pw: str, hashed: str) -> bool:
    try:
        return _ph.verify(hashed, pw)
    except VerificationError:
        return False
    except Exception:
        return False


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def create_session(db: Session, user: User) -> tuple[str, str]:
    token = secrets.token_urlsafe(32)
    csrf = secrets.token_urlsafe(24)
    s = get_settings()
    db.add(
        AuthSession(
            token_hash=_token_hash(token),
            csrf_token=csrf,
            user_id=user.id,
            expires_at=datetime.now(UTC) + timedelta(hours=s.session_hours),
        )
    )
    db.commit()
    return token, csrf


def destroy_session(db: Session, token: str) -> None:
    sess = db.scalar(select(AuthSession).where(AuthSession.token_hash == _token_hash(token)))
    if sess:
        db.delete(sess)
        db.commit()


def _extract_token(request: Request) -> tuple[str | None, bool]:
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        return auth[7:].strip(), True
    return request.cookies.get(SESSION_COOKIE), False


def get_current_session(request: Request, db: Session = Depends(get_db)) -> AuthSession:
    token, is_bearer = _extract_token(request)
    if not token:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail={"code": "not_authenticated", "message": "Sign in required."})
    sess = db.scalar(select(AuthSession).where(AuthSession.token_hash == _token_hash(token)))
    if not sess:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail={"code": "session_invalid", "message": "Session not found. Sign in again."})
    exp = sess.expires_at if sess.expires_at.tzinfo else sess.expires_at.replace(tzinfo=UTC)
    if exp < datetime.now(UTC):
        db.delete(sess)
        db.commit()
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail={"code": "session_expired", "message": "Your session expired. Sign in again."})
    if not is_bearer and request.method not in ("GET", "HEAD", "OPTIONS"):
        sent = request.headers.get("x-csrf-token")
        if not sent or not secrets.compare_digest(sent, sess.csrf_token):
            raise HTTPException(status.HTTP_403_FORBIDDEN, detail={"code": "csrf_failed", "message": "Missing or invalid CSRF token."})
    return sess


def current_user(sess: AuthSession = Depends(get_current_session)) -> User:
    return sess.user


def require_role(*roles: str):
    def dep(user: User = Depends(current_user)) -> User:
        if user.role not in roles:
            raise HTTPException(status.HTTP_403_FORBIDDEN, detail={"code": "forbidden_role", "message": "Your role cannot perform this action."})
        return user

    return dep


def require_writable(user: User = Depends(current_user)) -> User:
    if user.is_demo_readonly:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail={"code": "read_only", "message": "The sample workspace is read-only."})
    return user


def can_view_case(user: User, case: Case) -> bool:
    if user.role == "citizen":
        return case.citizen_id == user.id
    if user.role == "investigator":
        return case.investigator_id == user.id or (user.is_demo_readonly and case.is_sample)
    if user.role == "reviewer":
        return case.reviewer_id == user.id
    return False


def get_case_for(db: Session, user: User, case_ref: str, staff_only: bool = False) -> Case:
    """Load a case and enforce object permissions BEFORE any retrieval or model call."""
    case = db.scalar(select(Case).where(Case.case_ref == case_ref))
    # Same 404 for "missing" and "not yours" so case IDs cannot be probed.
    if not case or not can_view_case(user, case):
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail={"code": "case_not_found", "message": "Case not found or not assigned to you."})
    if staff_only and user.role == "citizen":
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail={"code": "case_not_found", "message": "Case not found or not assigned to you."})
    return case


class RateLimiter:
    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()

    def check(self, key: str, per_minute: int) -> None:
        now = time.monotonic()
        with self._lock:
            q = self._hits[key]
            while q and now - q[0] > 60:
                q.popleft()
            if len(q) >= per_minute:
                wait = max(1, int(60 - (now - q[0])) + 1)
                raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS,
                                    detail={"code": "rate_limited", "message": f"Too many requests. Retry in about {wait} s.", "retryable": True},
                                    headers={"Retry-After": str(wait)})
            q.append(now)

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


limiter = RateLimiter()
