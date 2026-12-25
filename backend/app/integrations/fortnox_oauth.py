"""Fortnox OAuth2 Authorization Code Flow & Strict Refresh Token Rotation (Multi-Tenant).

Supports both:
- Global/operator connection (`provider="fortnox"`) for ad-hoc terminal sync
- Per-applicant connections (`provider="fortnox:{application_id}"`) where each business applying
  for credit authenticates with Fortnox so the credit institution receives persistent read-only
  bookkeeping access (1h access token + 45d single-use rotating refresh token).
"""

from __future__ import annotations

import base64
import secrets
from urllib.parse import urlencode

import httpx

from app.config import Settings
from app.db.store import OAuthTokenRecord, SQLiteStore

FORTNOX_AUTH_URL = "https://apps.fortnox.se/oauth-v1/auth"
FORTNOX_TOKEN_URL = "https://apps.fortnox.se/oauth-v1/token"
FORTNOX_SCOPES = "bookkeeping companyinformation"


def fortnox_provider_key(application_id: str | None = None) -> str:
    """Return SQLite oauth_tokens provider key for either a specific application or global operator."""
    return f"fortnox:{application_id}" if application_id else "fortnox"


class FortnoxOAuthError(RuntimeError):
    """Raised when Fortnox OAuth2 exchange or refresh fails."""


class FortnoxOAuthService:
    def __init__(self, settings: Settings, store: SQLiteStore) -> None:
        self.settings = settings
        self.store = store

    def _basic_auth_header(self) -> str:
        raw = f"{self.settings.fortnox_client_id}:{self.settings.fortnox_client_secret}".encode("utf-8")
        encoded = base64.b64encode(raw).decode("ascii")
        return f"Basic {encoded}"

    async def build_authorization_url(
        self,
        *,
        request_origin: str | None = None,
        application_id: str | None = None,
    ) -> dict[str, str]:
        """Generate CSRF state (optionally linked to application_id) and construct Fortnox OAuth2 URL."""
        state = secrets.token_urlsafe(24)
        await self.store.save_oauth_state(state, application_id=application_id)

        client_id = self.settings.fortnox_client_id or "DEMO_SANDBOX_CLIENT"
        redirect_uri = self.settings.resolve_fortnox_redirect_uri(request_origin)
        params = {
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "scope": FORTNOX_SCOPES,
            "state": state,
            "access_type": "offline",
            "response_type": "code",
        }
        auth_url = f"{FORTNOX_AUTH_URL}?{urlencode(params)}"
        result = {
            "auth_url": auth_url,
            "state": state,
            "fortnox_mode": self.settings.fortnox_mode,
            "scopes": FORTNOX_SCOPES,
            "redirect_uri": redirect_uri,
        }
        if application_id:
            result["application_id"] = application_id
        return result

    async def exchange_code(
        self,
        code: str,
        state: str,
        *,
        request_origin: str | None = None,
        http_client: httpx.AsyncClient | None = None,
    ) -> tuple[OAuthTokenRecord, str | None]:
        """Validate CSRF state, resolve linked application_id (if any), and exchange code for tokens."""
        valid_state, application_id = await self.store.consume_oauth_state_with_context(state)
        if not valid_state:
            raise FortnoxOAuthError("Invalid or expired OAuth2 CSRF state token.")

        if not self.settings.fortnox_configured:
            raise FortnoxOAuthError(
                "FORTNOX_CLIENT_ID / FORTNOX_CLIENT_SECRET are not configured; use sandbox connect."
            )

        headers = {
            "Authorization": self._basic_auth_header(),
            "Content-Type": "application/x-www-form-urlencoded",
        }
        data = {
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": self.settings.resolve_fortnox_redirect_uri(request_origin),
        }

        close_client = http_client is None
        client = http_client or httpx.AsyncClient(timeout=20.0)
        try:
            resp = await client.post(FORTNOX_TOKEN_URL, headers=headers, data=data)
        finally:
            if close_client:
                await client.aclose()

        if resp.status_code != 200:
            raise FortnoxOAuthError(
                f"Fortnox token exchange failed (HTTP {resp.status_code}): {resp.text[:300]}"
            )

        payload = resp.json()
        provider = fortnox_provider_key(application_id)
        token = await self.store.upsert_oauth_token(
            provider=provider,
            access_token=payload["access_token"],
            refresh_token=payload["refresh_token"],
            token_type=payload.get("token_type", "Bearer"),
            scope=payload.get("scope", FORTNOX_SCOPES),
            expires_in_seconds=int(payload.get("expires_in", 3600)),
            refresh_ttl_days=45,
            mode="live_oauth2",
        )
        return token, application_id

    async def refresh_access_token(
        self,
        current: OAuthTokenRecord,
        *,
        http_client: httpx.AsyncClient | None = None,
    ) -> OAuthTokenRecord:
        """Rotate Fortnox refresh token atomically for current.provider and return fresh OAuthTokenRecord."""
        if current.mode == "demo_sandbox":
            return await self.store.upsert_oauth_token(
                provider=current.provider,
                access_token=f"sandbox_acc_{secrets.token_hex(12)}",
                refresh_token=f"sandbox_ref_{secrets.token_hex(12)}",
                scope=current.scope,
                expires_in_seconds=3600,
                refresh_ttl_days=45,
                company_name=current.company_name,
                org_nr=current.org_nr,
                mode="demo_sandbox",
            )

        headers = {
            "Authorization": self._basic_auth_header(),
            "Content-Type": "application/x-www-form-urlencoded",
        }
        data = {
            "grant_type": "refresh_token",
            "refresh_token": current.refresh_token,
        }

        close_client = http_client is None
        client = http_client or httpx.AsyncClient(timeout=20.0)
        try:
            resp = await client.post(FORTNOX_TOKEN_URL, headers=headers, data=data)
        finally:
            if close_client:
                await client.aclose()

        if resp.status_code != 200:
            raise FortnoxOAuthError(
                f"Fortnox refresh token rotation failed (HTTP {resp.status_code}): {resp.text[:300]}"
            )

        payload = resp.json()
        new_refresh = payload.get("refresh_token")
        if not new_refresh:
            raise FortnoxOAuthError(
                "Fortnox refresh response did not return a rotated refresh_token."
            )

        return await self.store.upsert_oauth_token(
            provider=current.provider,
            access_token=payload["access_token"],
            refresh_token=new_refresh,
            token_type=payload.get("token_type", "Bearer"),
            scope=payload.get("scope", current.scope),
            expires_in_seconds=int(payload.get("expires_in", 3600)),
            refresh_ttl_days=45,
            company_name=current.company_name,
            org_nr=current.org_nr,
            mode="live_oauth2",
        )

    async def get_valid_token(
        self,
        *,
        provider: str = "fortnox",
        http_client: httpx.AsyncClient | None = None,
    ) -> OAuthTokenRecord:
        """Return a valid Fortnox access token for provider, rotating refresh_token if expired."""
        token = await self.store.get_oauth_token(provider)
        if token is None:
            raise FortnoxOAuthError("Fortnox is not connected. Authorize via OAuth2 first.")
        if token.is_access_expired():
            return await self.refresh_access_token(token, http_client=http_client)
        return token

    async def connect_demo_sandbox(
        self,
        company_name: str = "NordicFlow SaaS AB",
        org_nr: str = "559214-8821",
        *,
        provider: str = "fortnox",
    ) -> OAuthTokenRecord:
        """Establish a simulated Fortnox OAuth2 connection when live API credentials are absent."""
        return await self.store.upsert_oauth_token(
            provider=provider,
            access_token=f"sandbox_acc_{secrets.token_hex(12)}",
            refresh_token=f"sandbox_ref_{secrets.token_hex(12)}",
            token_type="Bearer",
            scope=FORTNOX_SCOPES,
            expires_in_seconds=3600,
            refresh_ttl_days=45,
            company_name=company_name,
            org_nr=org_nr,
            mode="demo_sandbox",
        )
