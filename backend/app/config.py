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
    # Leave blank to auto-derive from the active deployment origin (/api/fortnox/callback)
    fortnox_redirect_uri: str = ""
    # Leave blank on Vercel Services so OAuth redirects stay on the shared domain (same-origin)
    frontend_url: str = ""
    database_path: str = Field(default_factory=_default_database_path)
    # Optional database URL (e.g., sqlite:///tmp/app.db or future Postgres URL)
    database_url: str = ""
    # Optional symmetric key for encrypting stored Fortnox OAuth2 tokens at rest
    token_encryption_key: str = ""
    policy_max_limit_sek: float = 1_000_000.0

    @property
    def effective_database_path(self) -> str:
        """Use /tmp/app.db on Vercel where the deployment filesystem is read-only."""
        if self.database_url.startswith("sqlite:///"):
            candidate = self.database_url.removeprefix("sqlite:///")
            if os.getenv("VERCEL") and not candidate.startswith("/tmp/"):
                return "/tmp/app.db"
            return candidate
        if os.getenv("VERCEL"):
            if self.database_path.startswith("/tmp/"):
                return self.database_path
            return "/tmp/app.db"
        return self.database_path

    @property
    def effective_frontend_url(self) -> str:
        """Return configured FRONTEND_URL, same-origin empty prefix on Vercel, or localhost:3000 in local dev."""
        if self.frontend_url.strip():
            return self.frontend_url.strip().rstrip("/")
        if os.getenv("VERCEL"):
            return ""
        return "http://localhost:3000"

    def resolve_fortnox_redirect_uri(self, request_origin: str | None = None) -> str:
        """Resolve Fortnox OAuth2 callback URL for standalone dev, vercel dev, previews, or production."""
        if self.fortnox_redirect_uri.strip():
            return self.fortnox_redirect_uri.strip()
        if request_origin and request_origin.strip():
            return f"{request_origin.strip().rstrip('/')}/api/fortnox/callback"
        if prod_host := os.getenv("VERCEL_PROJECT_PRODUCTION_URL"):
            return f"https://{prod_host.strip().rstrip('/')}/api/fortnox/callback"
        if vercel_host := os.getenv("VERCEL_URL"):
            return f"https://{vercel_host.strip().rstrip('/')}/api/fortnox/callback"
        return "http://localhost:8000/api/fortnox/callback"

    @property
    def fortnox_configured(self) -> bool:
        return bool(self.fortnox_client_id.strip() and self.fortnox_client_secret.strip())

    @property
    def fortnox_mode(self) -> str:
        return "live_oauth2" if self.fortnox_configured else "demo_sandbox"

    @property
    def fixtures_dir(self) -> Path:
        """Prefer fixtures bundled inside backend/app/fixtures (for isolated Vercel service builds),
        falling back to repo-root fixtures/."""
        in_package = Path(__file__).resolve().parent / "fixtures"
        if in_package.is_dir():
            return in_package
        return Path(__file__).resolve().parents[2] / "fixtures"


settings = Settings()
