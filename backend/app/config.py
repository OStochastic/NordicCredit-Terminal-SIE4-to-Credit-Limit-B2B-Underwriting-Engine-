"""Application configuration loaded from environment variables (.env)."""

from __future__ import annotations

import os
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


def _default_database_path() -> str:
    return "/tmp/app.db" if os.getenv("VERCEL") else "./nordic_credit.db"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    fortnox_client_id: str = ""
    fortnox_client_secret: str = ""
    fortnox_redirect_uri: str = "http://localhost:8000/api/fortnox/callback"
    frontend_url: str = "http://localhost:3000"
    database_path: str = Field(default_factory=_default_database_path)
    policy_max_limit_sek: float = 1_000_000.0

    @property
    def effective_database_path(self) -> str:
        """Use /tmp/app.db on Vercel where the deployment filesystem is read-only."""
        if os.getenv("VERCEL"):
            if self.database_path.startswith("/tmp/"):
                return self.database_path
            return "/tmp/app.db"
        return self.database_path

    @property
    def fortnox_configured(self) -> bool:
        return bool(self.fortnox_client_id.strip() and self.fortnox_client_secret.strip())

    @property
    def fortnox_mode(self) -> str:
        return "live_oauth2" if self.fortnox_configured else "demo_sandbox"

    @property
    def fixtures_dir(self) -> Path:
        # Resolve repo-level fixtures/ directory reliably regardless of CWD
        # backend/app/config.py -> parents[0]=app, parents[1]=backend, parents[2]=repo root
        return Path(__file__).resolve().parents[2] / "fixtures"


settings = Settings()
