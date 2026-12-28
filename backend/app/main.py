"""CyberKaaval API. Frontend-agnostic: JSON REST under /api, OpenAPI at /api/docs."""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from .config import BACKEND_DIR, get_settings
from .routers import analysis, auth, cases, chat, citizen, crosscase, documents, evidence, help, meta, reports

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


def run_migrations(url: str | None = None) -> None:
    from alembic.config import Config

    from alembic import command

    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    cfg.set_main_option("sqlalchemy.url", url or get_settings().database_url)
    command.upgrade(cfg, "head")


@asynccontextmanager
async def lifespan(app: FastAPI):
    s = get_settings()
    if s.session_secret == "dev-only-change-me" and not s.demo_mode:
        raise RuntimeError("Set SESSION_SECRET before running outside demo mode.")
    if s.live_ai and not s.gemini_api_key:
        logging.getLogger("cyberkaaval").warning("AI_MODE=live but GEMINI_API_KEY is empty: model calls will fail with a clear error.")
    run_migrations()
    if s.run_worker:
        from .services.jobs import worker

        worker.start()
    yield
    if s.run_worker:
        from .services.jobs import worker

        worker.stop()


def create_app() -> FastAPI:
    s = get_settings()
    app = FastAPI(title="CyberKaaval API", version="1.0.0", docs_url="/api/docs", openapi_url="/api/openapi.json", redoc_url=None, lifespan=lifespan,
                  description="Gemini-powered cybercrime investigation assistant (demo, synthetic data only).")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=s.origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "X-CSRF-Token", "Authorization"],
    )

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        resp = await call_next(request)
        resp.headers.setdefault("X-Content-Type-Options", "nosniff")
        resp.headers.setdefault("Referrer-Policy", "same-origin")
        resp.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        return resp

    @app.exception_handler(HTTPException)
    async def http_exc(_: Request, exc: HTTPException):
        detail = exc.detail if isinstance(exc.detail, dict) else {"code": "error", "message": str(exc.detail)}
        return JSONResponse({"error": detail}, status_code=exc.status_code, headers=getattr(exc, "headers", None))

    @app.exception_handler(RequestValidationError)
    async def val_exc(_: Request, exc: RequestValidationError):
        errs = [{"loc": [str(x) for x in e["loc"]], "message": e["msg"]} for e in exc.errors()]
        return JSONResponse({"error": {"code": "validation_error", "message": "Some fields are invalid.", "fields": errs}}, status_code=422)

    for r in (meta, auth, citizen, cases, evidence, analysis, chat, reports, help, crosscase, documents):
        app.include_router(r.router)

    # Optional: serve a built frontend from the same origin. FRONTEND_DIST points at any static build
    # (default ../frontend/dist); set it to an empty string to serve the API only. Any other frontend can
    # instead call this API cross-origin by adding its origin to ALLOWED_ORIGINS.
    dist_setting = s.frontend_dist if s.frontend_dist is not None else str(BACKEND_DIR.parent / "frontend" / "dist")
    dist = Path(dist_setting) if dist_setting else None
    if dist is not None and (dist / "index.html").exists():
        if (dist / "assets").is_dir():
            app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")

        @app.get("/{path:path}", include_in_schema=False)
        def spa(path: str):
            if path.startswith("api/"):
                raise HTTPException(404, detail={"code": "not_found", "message": "Unknown API route."})
            f = (dist / path).resolve()
            inside = dist.resolve() in f.parents
            return FileResponse(f if path and inside and f.is_file() else dist / "index.html")

    return app


app = create_app()
