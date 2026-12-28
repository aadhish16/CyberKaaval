"""Runtime configuration, read from environment variables (or backend/.env)."""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BACKEND_DIR / ".env", extra="ignore")

    app_name: str = "CyberKaaval"
    # "local" = labelled fixture outputs + deterministic answers, no network.
    # "live"  = Google Gemini API (requires GEMINI_API_KEY).
    ai_mode: str = "local"
    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.5-flash-lite"
    gemini_timeout_s: int = 60

    demo_mode: bool = True
    database_url: str = f"sqlite:///{(BACKEND_DIR / 'data' / 'cyberkaaval.db').as_posix()}"
    storage_dir: Path = BACKEND_DIR / "data" / "files"
    session_secret: str = "dev-only-change-me"
    session_hours: int = 12
    cookie_secure: bool = False
    # Comma separated list of origins allowed to call the API with credentials.
    allowed_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    max_files_per_case: int = 20
    max_file_mb: int = 10
    max_pdf_pages: int = 20
    max_image_pixels: int = 25_000_000
    retrieval_char_budget: int = 6000
    login_rate_per_min: int = 10
    model_rate_per_min: int = 20
    upload_rate_per_min: int = 30
    run_worker: bool = True
    # Static frontend build served at "/" (None = ../frontend/dist if present, "" = API only)
    frontend_dist: str | None = None

    @property
    def origins(self) -> list[str]:
        return [o.strip() for o in self.allowed_origins.split(",") if o.strip()]

    @property
    def live_ai(self) -> bool:
        return self.ai_mode == "live"


@lru_cache
def get_settings() -> Settings:
    return Settings()
