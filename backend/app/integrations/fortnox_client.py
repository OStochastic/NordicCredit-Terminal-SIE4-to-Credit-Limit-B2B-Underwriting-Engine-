"""Fortnox REST API v3 client for SIE4 export, Company Information, and AR Invoices (/3/invoices).

Handles:
- GET https://api.fortnox.se/3/sie/4 (returns raw CP437 SIE4 bytes)
- GET https://api.fortnox.se/3/companyinformation
- GET https://api.fortnox.se/3/invoices (summarizes top customer share & >60d overdue AR)
- Exponential backoff on HTTP 429 Too Many Requests (Fortnox rate limit: 25 req / 5s sliding window)
- Transparent per-applicant refresh-token rotation when access token expires
- Demo Sandbox fallback when FORTNOX_CLIENT_ID is not configured
"""

from __future__ import annotations

import asyncio
from collections import defaultdict
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

import httpx

from app.config import Settings
from app.core.verification import FortnoxARSnapshot
from app.integrations.external_checks import fetch_sandbox_fortnox_ar
from app.integrations.fortnox_oauth import FortnoxOAuthService

FORTNOX_API_BASE = "https://api.fortnox.se/3"

SANDBOX_FIXTURE_MAP = {
    "healthy_saas": ("healthy_saas_ab.se", "NordicFlow SaaS AB", "559214-8821"),
    "liquidity_strain": ("liquidity_strain_bygg_ab.se", "SveaBygg Entreprenad AB", "556842-3190"),
    "tax_kbr_distress": ("tax_kbr_distress_ab.se", "SnabbHandel Retail AB", "559103-7745"),
    "fraud_cash_mismatch": ("fraud_cash_mismatch_ab.se", "SkuggTech Konsult AB", "559418-6602"),
}


class FortnoxAPIError(RuntimeError):
    """Raised when Fortnox API calls fail after retries."""


class FortnoxClient:
    def __init__(
        self,
        settings: Settings,
        oauth: FortnoxOAuthService,
        *,
        max_retries: int = 4,
        base_backoff_seconds: float = 0.5,
    ) -> None:
        self.settings = settings
        self.oauth = oauth
        self.max_retries = max_retries
        self.base_backoff_seconds = base_backoff_seconds

    async def _request_with_backoff(
        self,
        method: str,
        path: str,
        *,
        provider: str = "fortnox",
        params: dict[str, Any] | None = None,
        accept: str = "application/json",
        http_client: httpx.AsyncClient | None = None,
    ) -> httpx.Response:
        token = await self.oauth.get_valid_token(provider=provider, http_client=http_client)
        url = f"{FORTNOX_API_BASE}{path}"

        close_client = http_client is None
        client = http_client or httpx.AsyncClient(timeout=30.0)
        try:
            for attempt in range(self.max_retries + 1):
                headers = {
                    "Authorization": f"Bearer {token.access_token}",
                    "Accept": accept,
                }
                resp = await client.request(method, url, headers=headers, params=params)

                if resp.status_code == 429 and attempt < self.max_retries:
                    retry_after = resp.headers.get("Retry-After")
                    delay = (
                        float(retry_after)
                        if retry_after and retry_after.replace(".", "", 1).isdigit()
                        else self.base_backoff_seconds * (2**attempt)
                    )
                    await asyncio.sleep(delay)
                    continue

                if resp.status_code == 401 and attempt == 0:
                    token = await self.oauth.refresh_access_token(token, http_client=client)
                    continue

                if resp.status_code >= 400:
                    raise FortnoxAPIError(
                        f"Fortnox API {method} {path} failed (HTTP {resp.status_code}): {resp.text[:300]}"
                    )
                return resp

            raise FortnoxAPIError(
                f"Fortnox API {method} {path} exhausted retries after repeated HTTP 429 rate limiting."
            )
        finally:
            if close_client:
                await client.aclose()

    async def fetch_company_info(
        self,
        *,
        provider: str = "fortnox",
        sandbox_profile: str = "healthy_saas",
        http_client: httpx.AsyncClient | None = None,
    ) -> dict[str, Any]:
        """Call GET /3/companyinformation (or return sandbox company profile in demo_sandbox mode)."""
        token = await self.oauth.get_valid_token(provider=provider, http_client=http_client)
        if token.mode == "demo_sandbox":
            _, cname, org = SANDBOX_FIXTURE_MAP.get(
                sandbox_profile, SANDBOX_FIXTURE_MAP["healthy_saas"]
            )
            return {
                "CompanyInformation": {
                    "CompanyName": cname,
                    "OrganizationNumber": org,
                    "DatabaseNumber": 994021,
                    "City": "Stockholm",
                    "CountryCode": "SE",
                }
            }

        resp = await self._request_with_backoff(
            "GET",
            "/companyinformation",
            provider=provider,
            accept="application/json",
            http_client=http_client,
        )
        return resp.json()

    async def fetch_sie4(
        self,
        financial_year_id: int | None = None,
        *,
        provider: str = "fortnox",
        sandbox_profile: str = "healthy_saas",
        http_client: httpx.AsyncClient | None = None,
    ) -> tuple[bytes, str]:
        """Call GET /3/sie/4 and return raw SIE4 bytes + source mode tag."""
        token = await self.oauth.get_valid_token(provider=provider, http_client=http_client)
        if token.mode == "demo_sandbox":
            filename, _, _ = SANDBOX_FIXTURE_MAP.get(
                sandbox_profile, SANDBOX_FIXTURE_MAP["healthy_saas"]
            )
            fixture_path: Path = self.settings.fixtures_dir / filename
            if not fixture_path.exists():
                raise FortnoxAPIError(f"Sandbox fixture missing: {fixture_path}")
            return fixture_path.read_bytes(), "FORTNOX_SANDBOX"

        params = {"financialyear": financial_year_id} if financial_year_id is not None else None
        resp = await self._request_with_backoff(
            "GET",
            "/sie/4",
            provider=provider,
            params=params,
            accept="application/octet-stream, text/plain, */*",
            http_client=http_client,
        )
        return resp.content, "FORTNOX_LIVE"

    async def fetch_ar_metrics(
        self,
        *,
        provider: str = "fortnox",
        sandbox_profile: str = "healthy_saas",
        org_nr: str = "",
        http_client: httpx.AsyncClient | None = None,
    ) -> FortnoxARSnapshot:
        """Call GET /3/invoices to summarize open AR, >60d overdue receivables, and customer concentration."""
        token = await self.oauth.get_valid_token(provider=provider, http_client=http_client)
        if token.mode == "demo_sandbox":
            return fetch_sandbox_fortnox_ar(org_nr=org_nr, sandbox_profile=sandbox_profile)

        resp = await self._request_with_backoff(
            "GET",
            "/invoices",
            provider=provider,
            params={"limit": 500},
            accept="application/json",
            http_client=http_client,
        )
        invoices = resp.json().get("Invoices", [])
        today = date.today()
        total_open = 0.0
        overdue_60d = 0.0
        by_customer: dict[str, float] = defaultdict(float)
        total_invoiced = 0.0

        for inv in invoices:
            if inv.get("Cancelled"):
                continue
            total = float(inv.get("Total", 0.0) or 0.0)
            balance = float(inv.get("Balance", 0.0) or 0.0)
            cust = str(inv.get("CustomerName") or inv.get("CustomerNumber") or "Unknown")
            if total > 0:
                total_invoiced += total
                by_customer[cust] += total
            if balance > 0:
                total_open += balance
                due_raw = str(inv.get("DueDate") or "")
                if len(due_raw) >= 10:
                    try:
                        due_dt = date.fromisoformat(due_raw[:10])
                        if (today - due_dt).days > 60:
                            overdue_60d += balance
                    except ValueError:
                        pass

        top_name = ""
        top_share = 0.0
        if by_customer and total_invoiced > 0:
            top_name, top_amt = max(by_customer.items(), key=lambda x: x[1])
            top_share = round((top_amt / total_invoiced) * 100.0, 2)

        return FortnoxARSnapshot(
            total_open_ar_sek=round(total_open, 2),
            overdue_60d_ar_sek=round(overdue_60d, 2),
            top_customer_name=top_name,
            top_customer_share_pct=top_share,
            invoice_count=len(invoices),
            fetched_at=datetime.now(timezone.utc).isoformat(),
        )
