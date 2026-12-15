"""Fortnox OAuth2 authorization, token status, sandbox connect, and live SIE4 sync routes."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import RedirectResponse
from pydantic import BaseModel

from app.config import settings
from app.core.models import StressParameters, UnderwritingDecision
from app.core.sie4_parser import parse_sie4
from app.core.underwriting_engine import underwrite_sie_data
from app.integrations.fortnox_client import FortnoxAPIError, FortnoxClient
from app.integrations.fortnox_oauth import FortnoxOAuthError, FortnoxOAuthService

router = APIRouter(prefix="/api/fortnox", tags=["fortnox"])


class FortnoxSyncRequest(BaseModel):
    financial_year_id: int | None = None
    sandbox_profile: str = "healthy_saas"


class SandboxConnectRequest(BaseModel):
    sandbox_profile: str = "healthy_saas"


def _get_oauth(request: Request) -> FortnoxOAuthService:
    return request.app.state.fortnox_oauth


def _get_client(request: Request) -> FortnoxClient:
    return request.app.state.fortnox_client


@router.get("/auth-url")
async def get_auth_url(request: Request) -> dict[str, str]:
    """Generate Fortnox OAuth2 Authorization URL with CSRF state token."""
    oauth = _get_oauth(request)
    origin = str(request.base_url).rstrip("/")
    return await oauth.build_authorization_url(request_origin=origin)


@router.get("/callback")
async def oauth_callback(
    request: Request,
    code: str = Query(...),
    state: str = Query(...),
) -> RedirectResponse:
    """Exchange Fortnox authorization code for access + rotating refresh tokens and redirect to UI."""
    oauth = _get_oauth(request)
    client = _get_client(request)
    origin = str(request.base_url).rstrip("/")
    try:
        token = await oauth.exchange_code(code=code, state=state, request_origin=origin)
        # Enrich stored connection with company name & org.nr
        try:
            info = await client.fetch_company_info()
            ci = info.get("CompanyInformation", {})
            await request.app.state.store.upsert_oauth_token(
                provider="fortnox",
                access_token=token.access_token,
                refresh_token=token.refresh_token,
                token_type=token.token_type,
                scope=token.scope,
                company_name=ci.get("CompanyName"),
                org_nr=ci.get("OrganizationNumber"),
                mode=token.mode,
            )
        except Exception:
            pass
    except FortnoxOAuthError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    redirect_target = f"{settings.effective_frontend_url}/?fortnox=connected"
    return RedirectResponse(url=redirect_target, status_code=302)


@router.get("/status")
async def get_fortnox_status(request: Request) -> dict:
    """Return current Fortnox OAuth2 connection state and mode (live_oauth2 vs demo_sandbox)."""
    store = request.app.state.store
    token = await store.get_oauth_token("fortnox")
    return {
        "connected": token is not None,
        "fortnox_mode": settings.fortnox_mode,
        "fortnox_configured": settings.fortnox_configured,
        "connection_mode": token.mode if token else None,
        "company_name": token.company_name if token else None,
        "org_nr": token.org_nr if token else None,
        "scope": token.scope if token else "bookkeeping companyinformation",
        "expires_at": token.expires_at if token else None,
        "refresh_expires_at": token.refresh_expires_at if token else None,
        "updated_at": token.updated_at if token else None,
    }


@router.post("/connect-sandbox")
async def connect_sandbox(
    request: Request,
    body: SandboxConnectRequest | None = None,
) -> dict:
    """Connect a simulated Fortnox OAuth2 session when live API credentials are unconfigured."""
    oauth = _get_oauth(request)
    profile = body.sandbox_profile if body else "healthy_saas"
    company_map = {
        "healthy_saas": ("NordicFlow SaaS AB", "559214-8821"),
        "liquidity_strain": ("SveaBygg Entreprenad AB", "556842-3190"),
        "tax_kbr_distress": ("SnabbHandel Retail AB", "559103-7745"),
    }
    cname, org = company_map.get(profile, company_map["healthy_saas"])
    token = await oauth.connect_demo_sandbox(company_name=cname, org_nr=org)
    return {
        "connected": True,
        "fortnox_mode": settings.fortnox_mode,
        "connection_mode": token.mode,
        "company_name": token.company_name,
        "org_nr": token.org_nr,
        "expires_at": token.expires_at,
        "refresh_expires_at": token.refresh_expires_at,
    }


@router.post("/disconnect")
async def disconnect_fortnox(request: Request) -> dict:
    """Remove stored Fortnox OAuth2 tokens."""
    await request.app.state.store.delete_oauth_token("fortnox")
    return {"connected": False, "fortnox_mode": settings.fortnox_mode}


@router.post("/sync", response_model=UnderwritingDecision)
async def sync_fortnox_sie4(
    request: Request,
    body: FortnoxSyncRequest | None = None,
) -> UnderwritingDecision:
    """Fetch fresh SIE4 bytes from Fortnox (GET /3/sie/4) and run deterministic underwriting."""
    client = _get_client(request)
    store = request.app.state.store
    req = body or FortnoxSyncRequest()

    try:
        raw_sie, source_tag = await client.fetch_sie4(
            financial_year_id=req.financial_year_id,
            sandbox_profile=req.sandbox_profile,
        )
    except (FortnoxOAuthError, FortnoxAPIError) as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    sie = parse_sie4(raw_sie)
    decision = underwrite_sie_data(
        sie,
        data_source=source_tag,  # type: ignore[arg-type]
        source_filename=f"fortnox_sie4_{sie.header.org_nr or 'sync'}.se",
        stress_params=StressParameters(policy_max_limit_sek=settings.policy_max_limit_sek),
    )
    await store.save_audit(decision)
    return decision
