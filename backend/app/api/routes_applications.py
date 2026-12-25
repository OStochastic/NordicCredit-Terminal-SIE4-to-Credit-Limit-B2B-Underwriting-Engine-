"""Credit Institution & Customer Application workflow routes (/api/applications).

Connects two institutional workflows over the same deterministic BAS underwriting engine:
1. Customer Credit Application Portal (/apply):
   - Applicants submit company/contact details, requested limit, and GDPR/Fortnox consent
   - Applicants authenticate with Fortnox via OAuth2 (live or sandbox) so the credit institution
     gains persistent read-only bookkeeping access (`bookkeeping companyinformation`)
   - Applicants view their real-time preliminary or final credit decision
2. Credit Institution Officer Terminal (/):
   - Review incoming applications in a live underwriting queue
   - Inspect full BAS statements, Altman Z'', KBR (ABL 25:13), Skattekonto 1630, and limit waterfall
   - Re-sync fresh SIE4 data anytime using the customer's stored rotating Fortnox refresh token
   - Record final Credit Committee sign-off (Approve / Counter-Offer / Decline)
"""

from __future__ import annotations

import secrets
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, File, HTTPException, Query, Request, UploadFile
from pydantic import BaseModel, Field

from app.config import settings
from app.core.models import (
    ApplicantPublicStatus,
    ApplicationStatus,
    CreditApplicationDetail,
    CreditApplicationSummary,
    FortnoxConnectionMeta,
    OfficerDecisionType,
    ProductType,
    StressParameters,
    UnderwritingDecision,
)
from app.core.sie4_parser import parse_sie4
from app.core.underwriting_engine import underwrite_sie_data
from app.db.store import SQLiteStore
from app.integrations.fortnox_client import SANDBOX_FIXTURE_MAP, FortnoxAPIError, FortnoxClient
from app.integrations.fortnox_oauth import (
    FortnoxOAuthError,
    FortnoxOAuthService,
    fortnox_provider_key,
)

router = APIRouter(prefix="/api/applications", tags=["applications"])


class CreateApplicationRequest(BaseModel):
    applicant_name: str = Field(..., min_length=2, max_length=120)
    applicant_email: str = Field(..., min_length=4, max_length=160)
    applicant_phone: str = Field(default="", max_length=40)
    applicant_role: str = Field(default="VD / Firmatecknare", max_length=80)
    company_name: str = Field(default="", max_length=160)
    org_nr: str = Field(default="", max_length=32)
    product_type: ProductType = "CORPORATE_CARD"
    requested_limit_sek: int = Field(..., ge=10_000, le=5_000_000)
    purpose: str = Field(default="", max_length=400)
    consent_accepted: bool = True


class SandboxAuthorizeRequest(BaseModel):
    sandbox_profile: Literal["healthy_saas", "liquidity_strain", "tax_kbr_distress"] = "healthy_saas"


class OfficerDecisionRequest(BaseModel):
    decision: OfficerDecisionType
    approved_limit_sek: int = Field(default=0, ge=0, le=5_000_000)
    officer_name: str = Field(default="Kreditkommitté · A. Bergström", min_length=2, max_length=120)
    officer_notes: str = Field(default="", max_length=800)


class ResyncRequest(BaseModel):
    financial_year_id: int | None = None


def _fmt_sek_sv(amount: int | float | None) -> str:
    if amount is None:
        return "0 kr"
    return f"{int(round(amount)):,} kr".replace(",", " ")


def _generate_application_id() -> str:
    year = datetime.now(timezone.utc).year
    suffix = secrets.token_hex(3).upper()
    return f"APP-{year}-{suffix}"


async def sync_application_from_fortnox(
    *,
    store: SQLiteStore,
    client: FortnoxClient,
    application_id: str,
    sandbox_profile: str = "healthy_saas",
    financial_year_id: int | None = None,
    preserve_officer_decision: bool = False,
) -> tuple[CreditApplicationSummary, UnderwritingDecision]:
    """Fetch company info + SIE4 via an applicant's Fortnox OAuth2 token, run underwriting, and update application."""
    provider = fortnox_provider_key(application_id)
    token = await store.get_oauth_token(provider)
    if token is None:
        raise FortnoxOAuthError(
            f"Ingen aktiv Fortnox-koppling finns för ansökan {application_id}."
        )

    # 1. Fetch verified company information from Fortnox (/3/companyinformation)
    company_name: str | None = token.company_name
    org_nr: str | None = token.org_nr
    try:
        info = await client.fetch_company_info(
            provider=provider,
            sandbox_profile=sandbox_profile,
        )
        ci = info.get("CompanyInformation", {})
        company_name = ci.get("CompanyName") or company_name
        org_nr = ci.get("OrganizationNumber") or org_nr
        await store.upsert_oauth_token(
            provider=provider,
            access_token=token.access_token,
            refresh_token=token.refresh_token,
            token_type=token.token_type,
            scope=token.scope,
            company_name=company_name,
            org_nr=org_nr,
            mode=token.mode,
        )
    except Exception:
        # Non-fatal: SIE4 header (#FNAMN/#ORGNR) will still populate company identity
        pass

    # 2. Fetch raw SIE4 bytes (/3/sie/4) using the applicant's scoped token
    raw_sie, source_tag = await client.fetch_sie4(
        financial_year_id=financial_year_id,
        provider=provider,
        sandbox_profile=sandbox_profile,
    )

    # 3. Deterministic SIE4 parsing + BAS reconstruction + Credit Policy evaluation
    sie = parse_sie4(raw_sie)
    decision = underwrite_sie_data(
        sie,
        data_source=source_tag,  # type: ignore[arg-type]
        source_filename=f"fortnox_{application_id}_{sie.header.org_nr or 'sie4'}.se",
        stress_params=StressParameters(policy_max_limit_sek=settings.policy_max_limit_sek),
    )
    await store.save_audit(decision)

    updated = await store.update_application_underwriting(
        application_id=application_id,
        decision=decision,
        fortnox_connected=True,
        fortnox_connection_mode="live_oauth2" if token.mode == "live_oauth2" else "demo_sandbox",
        fortnox_sandbox_profile=sandbox_profile if token.mode == "demo_sandbox" else None,
        preserve_officer_decision=preserve_officer_decision,
    )
    assert updated is not None
    return updated, decision


async def build_application_detail(
    store: SQLiteStore,
    summary: CreditApplicationSummary,
) -> CreditApplicationDetail:
    """Hydrate CreditApplicationSummary with its Fortnox OAuth metadata and latest UnderwritingDecision."""
    provider = fortnox_provider_key(summary.application_id)
    token = await store.get_oauth_token(provider)
    decision = await store.get_audit(summary.latest_audit_id) if summary.latest_audit_id else None

    fx_meta = FortnoxConnectionMeta(
        connected=bool(summary.fortnox_connected and token is not None),
        connection_mode=summary.fortnox_connection_mode,
        sandbox_profile=summary.fortnox_sandbox_profile,
        company_name=(token.company_name if token else None) or summary.company_name or None,
        org_nr=(token.org_nr if token else None) or summary.org_nr or None,
        scope=token.scope if token else "bookkeeping companyinformation",
        expires_at=token.expires_at if token else None,
        refresh_expires_at=token.refresh_expires_at if token else None,
        last_synced_at=summary.fortnox_last_synced_at,
    )
    return CreditApplicationDetail(
        **summary.model_dump(),
        fortnox=fx_meta,
        decision=decision,
    )


def build_public_status(
    summary: CreditApplicationSummary,
    decision: UnderwritingDecision | None,
) -> ApplicantPublicStatus:
    """Build a clear Swedish customer-facing status payload for the /apply portal."""
    highlights: list[str] = []

    if summary.status == "AWAITING_FORTNOX":
        headline = "Anslut Fortnox för att slutföra din kreditansökan"
        message = (
            "Logga in med ert Fortnox-konto så hämtar vi automatiskt bokföringsdata (SIE4) "
            "och ger er ett preliminärt kreditbesked inom några sekunder."
        )
    elif summary.officer_decision == "APPROVED_FINAL":
        approved = summary.officer_approved_limit_sek or 0
        headline = f"Kreditansökan beviljad — {_fmt_sek_sv(approved)}/mån"
        message = (
            f"Vår kreditkommitté har slutligt godkänt er ansökan med en månadskreditlimit på "
            f"{_fmt_sek_sv(approved)}. Avtal och företagskort aktiveras så snart ni signerar."
        )
        highlights.append(f"Slutligt beslut fattat av {summary.officer_name or 'Kreditkommittén'}")
        if summary.officer_notes:
            highlights.append(f"Villkor / kommentar: {summary.officer_notes}")
    elif summary.officer_decision == "COUNTER_OFFER":
        approved = summary.officer_approved_limit_sek or 0
        headline = f"Kreditförslag (motbud) — {_fmt_sek_sv(approved)}/mån"
        message = (
            f"Baserat på er bokföring från Fortnox kan vi erbjuda en justerad månadslimit på "
            f"{_fmt_sek_sv(approved)} (istället för begärda {_fmt_sek_sv(summary.requested_limit_sek)})."
        )
        highlights.append(f"Handläggare: {summary.officer_name or 'Kreditkommittén'}")
        if summary.officer_notes:
            highlights.append(f"Motivering / villkor: {summary.officer_notes}")
    elif summary.officer_decision == "DECLINED_FINAL":
        headline = "Kreditansökan avslogs"
        message = (
            "Efter genomgång av bolagets bokföringsunderlag från Fortnox kan vi tyvärr inte "
            "bevilja kredit vid detta tillfälle."
        )
        if summary.officer_notes:
            highlights.append(f"Motivering: {summary.officer_notes}")
    elif summary.engine_verdict == "APPROVED":
        rec = summary.engine_recommended_limit_sek or 0
        capped_msg = (
            f" ({_fmt_sek_sv(summary.requested_limit_sek)} begärt)"
            if summary.requested_limit_sek != rec
            else ""
        )
        headline = f"Preliminärt godkänd — upp till {_fmt_sek_sv(rec)}/mån"
        message = (
            f"Er bokföring har verifierats via Fortnox och klarar samtliga automatiska kreditkrav. "
            f"Indikativ månadslimit är {_fmt_sek_sv(rec)}{capped_msg}. Ärendet ligger nu för slutsignering hos vår kreditavdelning."
        )
        highlights.append("Verifierad balans- och resultaträkning enligt BAS 2024/2026")
        highlights.append("Inga anmärkningar på skattekonto (1630) eller kontrollbalansräkning (ABL 25:13)")
    elif summary.engine_verdict == "MANUAL_REVIEW":
        rec = summary.engine_recommended_limit_sek or 0
        headline = "Under manuell kreditprövning"
        message = (
            "Tack! Vi har hämtat er bokföring från Fortnox. Vår automatiska analys indikerar en möjlig "
            f"kreditlimit runt {_fmt_sek_sv(rec)}/mån, men ärendet kräver manuell bedömning av vår kreditkommitté "
            "(svar vanligtvis inom 2 timmar)."
        )
        if decision:
            for r in decision.rules:
                if r.triggered and r.category == "SOFT_FLAG":
                    highlights.append(r.title_sv)
    else:
        headline = "Preliminärt avslag enligt kreditpolicy"
        message = (
            "Vår automatiska kreditkontroll på bolagets bokföring från Fortnox identifierade avvikelser "
            "mot våra grundkrav för företagskredit. Ärendet granskas slutligt av handläggare."
        )
        if decision:
            for r in decision.rules:
                if r.triggered and r.category == "HARD_STOP":
                    highlights.append(r.title_sv)

    return ApplicantPublicStatus(
        application_id=summary.application_id,
        created_at=summary.created_at,
        updated_at=summary.updated_at,
        applicant_name=summary.applicant_name,
        applicant_email=summary.applicant_email,
        applicant_role=summary.applicant_role,
        company_name=summary.company_name,
        org_nr=summary.org_nr,
        product_type=summary.product_type,
        requested_limit_sek=summary.requested_limit_sek,
        purpose=summary.purpose,
        status=summary.status,
        fortnox_connected=summary.fortnox_connected,
        fortnox_connection_mode=summary.fortnox_connection_mode,
        fortnox_last_synced_at=summary.fortnox_last_synced_at,
        preliminary_verdict=summary.engine_verdict,
        indicative_limit_sek=summary.engine_recommended_limit_sek,
        final_approved_limit_sek=summary.officer_approved_limit_sek,
        officer_decision=summary.officer_decision,
        officer_name=summary.officer_name,
        officer_notes=summary.officer_notes,
        officer_decided_at=summary.officer_decided_at,
        customer_headline_sv=headline,
        customer_message_sv=message,
        key_highlights_sv=highlights,
        latest_audit_id=summary.latest_audit_id,
    )


async def ensure_seed_applications(
    store: SQLiteStore,
    oauth: FortnoxOAuthService,
    client: FortnoxClient,
) -> None:
    """Seed 3 realistic Fortnox-linked B2B credit applications when the queue is empty."""
    if await store.count_applications() > 0:
        return

    now = datetime.now(timezone.utc)
    seeds = [
        {
            "application_id": "APP-2026-NF01",
            "profile": "healthy_saas",
            "applicant_name": "Karin Lindström",
            "applicant_email": "karin.lindstrom@nordicflow.se",
            "applicant_phone": "+46 70 412 88 21",
            "applicant_role": "VD / Firmatecknare",
            "product_type": "CORPORATE_CARD",
            "requested_limit_sek": 250_000,
            "purpose": "Företagskort för säljteam, AWS-hosting och SaaS-licenser.",
            "minutes_ago": 18,
        },
        {
            "application_id": "APP-2026-SB02",
            "profile": "liquidity_strain",
            "applicant_name": "Henrik Sjöberg",
            "applicant_email": "henrik@sveabygg.se",
            "applicant_phone": "+46 73 884 31 90",
            "applicant_role": "Ekonomichef (CFO)",
            "product_type": "CREDIT_LINE",
            "requested_limit_sek": 180_000,
            "purpose": "Kortfristig materialfinansiering och entreprenadkort under Q1-projekt.",
            "minutes_ago": 52,
        },
        {
            "application_id": "APP-2026-SH03",
            "profile": "tax_kbr_distress",
            "applicant_name": "Marcus Holm",
            "applicant_email": "marcus@snabbhandel.se",
            "applicant_phone": "+46 76 205 77 45",
            "applicant_role": "VD / Ägare",
            "product_type": "CORPORATE_CARD",
            "requested_limit_sek": 150_000,
            "purpose": "Inköpskort för butiksvaror och marknadsföring.",
            "minutes_ago": 135,
        },
    ]

    for item in seeds:
        _, cname, org = SANDBOX_FIXTURE_MAP[item["profile"]]
        created_ts = (now - timedelta(minutes=item["minutes_ago"])).isoformat()
        await store.create_application(
            application_id=item["application_id"],
            applicant_name=item["applicant_name"],
            applicant_email=item["applicant_email"],
            applicant_phone=item["applicant_phone"],
            applicant_role=item["applicant_role"],
            company_name=cname,
            org_nr=org,
            product_type=item["product_type"],  # type: ignore[arg-type]
            requested_limit_sek=item["requested_limit_sek"],
            purpose=item["purpose"],
            consent_accepted=True,
            created_at=created_ts,
        )
        provider = fortnox_provider_key(item["application_id"])
        await oauth.connect_demo_sandbox(
            company_name=cname,
            org_nr=org,
            provider=provider,
        )
        await sync_application_from_fortnox(
            store=store,
            client=client,
            application_id=item["application_id"],
            sandbox_profile=item["profile"],
        )


@router.post("", response_model=CreditApplicationDetail)
async def create_credit_application(
    request: Request,
    body: CreateApplicationRequest,
) -> CreditApplicationDetail:
    """Step 1 (Customer Portal): Submit a new B2B credit application awaiting Fortnox login."""
    if not body.consent_accepted:
        raise HTTPException(
            status_code=400,
            detail="Samtycke till bokföringsinhämtning via Fortnox och kreditprövning krävs.",
        )

    store: SQLiteStore = request.app.state.store
    app_id = _generate_application_id()
    summary = await store.create_application(
        application_id=app_id,
        applicant_name=body.applicant_name.strip(),
        applicant_email=body.applicant_email.strip(),
        applicant_phone=body.applicant_phone.strip(),
        applicant_role=body.applicant_role.strip() or "VD / Firmatecknare",
        company_name=body.company_name.strip(),
        org_nr=body.org_nr.strip(),
        product_type=body.product_type,
        requested_limit_sek=body.requested_limit_sek,
        purpose=body.purpose.strip(),
        consent_accepted=True,
    )
    return await build_application_detail(store, summary)


@router.get("", response_model=list[CreditApplicationSummary])
async def list_credit_applications(
    request: Request,
    status: ApplicationStatus | None = Query(default=None),
    seed: bool = Query(default=True),
    limit: int = Query(default=50, ge=1, le=200),
) -> list[CreditApplicationSummary]:
    """Credit Institution Queue: List all incoming B2B credit applications."""
    store: SQLiteStore = request.app.state.store
    if seed:
        await ensure_seed_applications(
            store,
            request.app.state.fortnox_oauth,
            request.app.state.fortnox_client,
        )
    return await store.list_applications(status=status, limit=limit)


@router.get("/{application_id}", response_model=CreditApplicationDetail)
async def get_credit_application(
    request: Request,
    application_id: str,
) -> CreditApplicationDetail:
    """Credit Institution View: Fetch full application dossier, Fortnox token metadata, and BAS underwriting."""
    store: SQLiteStore = request.app.state.store
    summary = await store.get_application(application_id)
    if summary is None:
        raise HTTPException(status_code=404, detail=f"Ansökan '{application_id}' hittades inte.")
    return await build_application_detail(store, summary)


@router.get("/{application_id}/public-status", response_model=ApplicantPublicStatus)
async def get_applicant_public_status(
    request: Request,
    application_id: str,
) -> ApplicantPublicStatus:
    """Customer Portal View: Return customer-friendly application status and decision message."""
    store: SQLiteStore = request.app.state.store
    summary = await store.get_application(application_id)
    if summary is None:
        raise HTTPException(status_code=404, detail=f"Ansökan '{application_id}' hittades inte.")
    decision = await store.get_audit(summary.latest_audit_id) if summary.latest_audit_id else None
    return build_public_status(summary, decision)


@router.get("/{application_id}/fortnox/auth-url")
async def get_application_fortnox_auth_url(
    request: Request,
    application_id: str,
) -> dict[str, str]:
    """Step 2 (Customer Portal): Generate Fortnox OAuth2 login URL tied to this specific application_id."""
    store: SQLiteStore = request.app.state.store
    summary = await store.get_application(application_id)
    if summary is None:
        raise HTTPException(status_code=404, detail=f"Ansökan '{application_id}' hittades inte.")

    oauth: FortnoxOAuthService = request.app.state.fortnox_oauth
    origin = str(request.base_url).rstrip("/")
    return await oauth.build_authorization_url(
        request_origin=origin,
        application_id=application_id,
    )


@router.post("/{application_id}/fortnox/sandbox-authorize", response_model=CreditApplicationDetail)
async def authorize_application_fortnox_sandbox(
    request: Request,
    application_id: str,
    body: SandboxAuthorizeRequest,
) -> CreditApplicationDetail:
    """Step 2 (Sandbox Mode): Simulate applicant logging into Fortnox and granting read-only SIE4 access."""
    store: SQLiteStore = request.app.state.store
    summary = await store.get_application(application_id)
    if summary is None:
        raise HTTPException(status_code=404, detail=f"Ansökan '{application_id}' hittades inte.")

    oauth: FortnoxOAuthService = request.app.state.fortnox_oauth
    client: FortnoxClient = request.app.state.fortnox_client

    _, cname, org = SANDBOX_FIXTURE_MAP[body.sandbox_profile]
    provider = fortnox_provider_key(application_id)
    await oauth.connect_demo_sandbox(
        company_name=cname,
        org_nr=org,
        provider=provider,
    )
    updated, _ = await sync_application_from_fortnox(
        store=store,
        client=client,
        application_id=application_id,
        sandbox_profile=body.sandbox_profile,
    )
    return await build_application_detail(store, updated)


@router.post("/{application_id}/upload-sie4", response_model=CreditApplicationDetail)
async def upload_application_sie4(
    request: Request,
    application_id: str,
    file: UploadFile = File(...),
) -> CreditApplicationDetail:
    """Alternative Step 2 (Non-Fortnox Applicant): Upload raw Swedish SIE4 (.se) file directly into application."""
    store: SQLiteStore = request.app.state.store
    summary = await store.get_application(application_id)
    if summary is None:
        raise HTTPException(status_code=404, detail=f"Ansökan '{application_id}' hittades inte.")

    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Uppladdad SIE4-fil är tom.")

    sie = parse_sie4(raw)
    decision = underwrite_sie_data(
        sie,
        data_source="FILE_UPLOAD",
        source_filename=file.filename or f"{application_id}.se",
        stress_params=StressParameters(policy_max_limit_sek=settings.policy_max_limit_sek),
    )
    await store.save_audit(decision)

    updated = await store.update_application_underwriting(
        application_id=application_id,
        decision=decision,
        fortnox_connected=False,
        fortnox_connection_mode="sie4_upload",
    )
    assert updated is not None
    return await build_application_detail(store, updated)


@router.post("/{application_id}/resync", response_model=CreditApplicationDetail)
async def resync_application_fortnox(
    request: Request,
    application_id: str,
    body: ResyncRequest | None = None,
) -> CreditApplicationDetail:
    """Credit Institution Continuous Monitoring: Re-pull live SIE4 from the customer's stored Fortnox OAuth token."""
    store: SQLiteStore = request.app.state.store
    summary = await store.get_application(application_id)
    if summary is None:
        raise HTTPException(status_code=404, detail=f"Ansökan '{application_id}' hittades inte.")

    client: FortnoxClient = request.app.state.fortnox_client
    req = body or ResyncRequest()
    try:
        updated, _ = await sync_application_from_fortnox(
            store=store,
            client=client,
            application_id=application_id,
            sandbox_profile=summary.fortnox_sandbox_profile or "healthy_saas",
            financial_year_id=req.financial_year_id,
            preserve_officer_decision=True,
        )
    except (FortnoxOAuthError, FortnoxAPIError) as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    return await build_application_detail(store, updated)


@router.post("/{application_id}/decision", response_model=CreditApplicationDetail)
async def record_credit_officer_decision(
    request: Request,
    application_id: str,
    body: OfficerDecisionRequest,
) -> CreditApplicationDetail:
    """Credit Committee Sign-Off: Approve, Counter-Offer, or Decline an application with final limit & conditions."""
    store: SQLiteStore = request.app.state.store
    summary = await store.get_application(application_id)
    if summary is None:
        raise HTTPException(status_code=404, detail=f"Ansökan '{application_id}' hittades inte.")

    if body.decision in ("APPROVED_FINAL", "COUNTER_OFFER") and body.approved_limit_sek <= 0:
        raise HTTPException(
            status_code=400,
            detail="Beviljad kreditlimit måste överstiga 0 SEK vid godkännande eller motbud.",
        )

    updated = await store.record_officer_decision(
        application_id=application_id,
        officer_decision=body.decision,
        approved_limit_sek=body.approved_limit_sek,
        officer_name=body.officer_name.strip(),
        officer_notes=body.officer_notes.strip(),
    )
    assert updated is not None
    return await build_application_detail(store, updated)


@router.post("/{application_id}/fortnox/revoke", response_model=CreditApplicationDetail)
async def revoke_application_fortnox_access(
    request: Request,
    application_id: str,
) -> CreditApplicationDetail:
    """Revoke stored Fortnox OAuth2 tokens for a specific customer application (GDPR / closed facility)."""
    store: SQLiteStore = request.app.state.store
    summary = await store.get_application(application_id)
    if summary is None:
        raise HTTPException(status_code=404, detail=f"Ansökan '{application_id}' hittades inte.")

    await store.delete_oauth_token(fortnox_provider_key(application_id))
    updated = await store.mark_application_fortnox_revoked(application_id)
    assert updated is not None
    return await build_application_detail(store, updated)
