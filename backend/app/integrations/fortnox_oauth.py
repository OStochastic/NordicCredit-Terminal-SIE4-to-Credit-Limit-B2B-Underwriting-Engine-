"""Fortnox OAuth2 Authorization Code Flow & Strict Refresh Token Rotation.

Implements Fortnox official OAuth2 endpoints:
- Authorize: https://apps.fortnox.se/oauth-v1/auth
- Token:     https://apps.fortnox.se/oauth-v1/token (HTTP Basic Auth client_id:client_secret)
- Access token TTL: ~1 hour (3600s)
- Refresh token TTL: 45 days, single-use rotating token (must immediately overwrite prior token atomically).
- Graceful unconfigured mode: when FORTNOX_CLIENT_ID is unset, exposes demo_sandbox mode so
  the UI can demonstrate the complete OAuth2 connect + live SIE4 sync workflow cleanly.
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

    async def build_authorization_url(self, *, request_origin: str | None = None) -> dict[str, str]:
        """Generate CSRF state and construct the Fortnox OAuth2 authorization URL."""
        state = secrets.token_urlsafe(24)
        await self.store.save_oauth_state(state)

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
        return {
            "auth_url": auth_url,
            "state": state,
            "fortnox_mode": self.settings.fortnox_mode,
            "scopes": FORTNOX_SCOPES,
            "redirect_uri": redirect_uri,
        }

    async def exchange_code(
        self,
        code: str,
        state: str,
        *,
        request_origin: str | None = None,
        http_client: httpx.AsyncClient | None = None,
    ) -> OAuthTokenRecord:
        """Validate CSRF state and exchange authorization code for tokens."""
        valid_state = await self.store.consume_oauth_state(state)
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
        return await self.store.upsert_oauth_token(
            provider="fortnox",
            access_token=payload["access_token"],
            refresh_token=payload["refresh_token"],
            token_type=payload.get("token_type", "Bearer"),
            scope=payload.get("scope", FORTNOX_SCOPES),
            expires_in_seconds=int(payload.get("expires_in", 3600)),
            refresh_ttl_days=45,
            mode="live_oauth2",
        )

    async def refresh_access_token(
        self,
        current: OAuthTokenRecord,
        *,
        http_client: httpx.AsyncClient | None = None,
    ) -> OAuthTokenRecord:
        """Rotate Fortnox refresh token atomically and return fresh OAuthTokenRecord."""
        if current.mode == "demo_sandbox":
            # Simulate rotating token persistence in demo sandbox mode
            return await self.store.upsert_oauth_token(
                provider="fortnox",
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

        # Immediately persist rotated refresh token and discard the previous single-use token atomically
        return await self.store.upsert_oauth_token(
            provider="fortnox",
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
        self, *, http_client: httpx.AsyncClient | None = None
    ) -> OAuthTokenRecord:
        """Return a valid Fortnox access token, transparently rotating refresh_token if expired."""
        token = await self.store.get_oauth_token("fortnox")
        if token is None:
            raise FortnoxOAuthError("Fortnox is not connected. Authorize via OAuth2 first.")
        if token.is_access_expired():
            return await self.refresh_access_token(token, http_client=http_client)
        return token

    async def connect_demo_sandbox(
        self,
        company_name: str = "NordicFlow SaaS AB",
        org_nr: str = "559214-8821",
    ) -> OAuthTokenRecord:
        """Establish a simulated Fortnox OAuth2 connection when live API credentials are absent."""
        return await self.store.upsert_oauth_token(
            provider="fortnox",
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
