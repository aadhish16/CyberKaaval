from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..audit import audit
from ..config import get_settings
from ..db import get_db
from ..models import AuthSession, User
from ..security import (
    CSRF_COOKIE,
    SESSION_COOKIE,
    create_session,
    destroy_session,
    get_current_session,
    hash_password,
    limiter,
    verify_password,
)
from ..serializers import user_out

router = APIRouter(prefix="/api/auth", tags=["auth"])

DEMO_ACCOUNTS = {
    "citizen": "arun.citizen@demo.cyberkaaval.local",
    "investigator": "meena.investigator@demo.cyberkaaval.local",
    "reviewer": "ravi.reviewer@demo.cyberkaaval.local",
    "investigator2": "karthik.investigator@demo.cyberkaaval.local",
    "sample": "sample.viewer@demo.cyberkaaval.local",
}


class LoginIn(BaseModel):
    email: str
    password: str


class RegisterIn(BaseModel):
    email: EmailStr
    name: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=8, max_length=200)
    preferred_language: str = Field(default="en", pattern="^(en|ta)$")


class DemoLoginIn(BaseModel):
    account: str


def _issue(db: Session, response: Response, user: User) -> dict:
    token, csrf = create_session(db, user)
    s = get_settings()
    response.set_cookie(SESSION_COOKIE, token, httponly=True, samesite="lax", secure=s.cookie_secure, max_age=s.session_hours * 3600, path="/")
    response.set_cookie(CSRF_COOKIE, csrf, httponly=False, samesite="lax", secure=s.cookie_secure, max_age=s.session_hours * 3600, path="/")
    # token is also returned for non-browser / bearer-token clients
    return {"user": user_out(user), "csrf_token": csrf, "token": token}


@router.post("/login")
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    limiter.check(f"login:{request.client.host if request.client else 'x'}", get_settings().login_rate_per_min)
    user = db.scalar(select(User).where(User.email == body.email.lower().strip()))
    if not user or not verify_password(body.password, user.password_hash):
        raise HTTPException(401, detail={"code": "bad_credentials", "message": "Email or password is incorrect."})
    audit(db, user.id, "login")
    return _issue(db, response, user)


@router.post("/demo-login")
def demo_login(body: DemoLoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    if not get_settings().demo_mode:
        raise HTTPException(404, detail={"code": "not_found", "message": "Demo sign-in is disabled."})
    limiter.check(f"login:{request.client.host if request.client else 'x'}", get_settings().login_rate_per_min)
    email = DEMO_ACCOUNTS.get(body.account)
    user = db.scalar(select(User).where(User.email == email)) if email else None
    if not user:
        raise HTTPException(404, detail={"code": "unknown_demo_account", "message": "Unknown demo account. Run the seed script."})
    audit(db, user.id, "demo_login")
    return _issue(db, response, user)


@router.post("/register")
def register(body: RegisterIn, request: Request, response: Response, db: Session = Depends(get_db)):
    limiter.check(f"login:{request.client.host if request.client else 'x'}", get_settings().login_rate_per_min)
    email = body.email.lower()
    if db.scalar(select(User).where(User.email == email)):
        raise HTTPException(409, detail={"code": "email_taken", "message": "An account with this email already exists."})
    # Registration always creates a citizen. A role sent by the browser is ignored.
    user = User(email=email, name=body.name.strip(), role="citizen", password_hash=hash_password(body.password), preferred_language=body.preferred_language)
    db.add(user)
    db.flush()
    audit(db, user.id, "register")
    return _issue(db, response, user)


@router.post("/logout")
def logout(request: Request, response: Response, sess: AuthSession = Depends(get_current_session), db: Session = Depends(get_db)):
    token = request.headers.get("authorization", "")[7:].strip() or request.cookies.get(SESSION_COOKIE)
    if token:
        destroy_session(db, token)
    response.delete_cookie(SESSION_COOKIE, path="/")
    response.delete_cookie(CSRF_COOKIE, path="/")
    return {"ok": True}


@router.get("/me")
def me(sess: AuthSession = Depends(get_current_session)):
    return {"user": user_out(sess.user), "csrf_token": sess.csrf_token, "expires_at": sess.expires_at.isoformat()}


class PrefsIn(BaseModel):
    preferred_language: str = Field(pattern="^(en|ta)$")


@router.patch("/me")
def update_me(body: PrefsIn, sess: AuthSession = Depends(get_current_session), db: Session = Depends(get_db)):
    user = db.get(User, sess.user_id)
    user.preferred_language = body.preferred_language
    db.commit()
    return {"user": user_out(user)}
