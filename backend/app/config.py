"""Application configuration loaded from environment variables (.env)."""

from __future__ import annotations

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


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
    database_path: str = "./nordic_credit.db"
    policy_max_limit_sek: float = 1_000_000.0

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
