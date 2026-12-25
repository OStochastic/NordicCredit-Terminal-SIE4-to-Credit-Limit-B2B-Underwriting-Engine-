"""Credit Institution & Customer Application workflow routes (/api/applications).

Institutional v5 Lifecycle (Two-Stage BankID, Bolagsverket Signatory, KYC/AML,
Open Banking PSD2, UC/Skatteverket Bureau, Fortnox AR, Product Formulas, Four-Eyes Dual-Control):

State Machine:
  DRAFT_KYC
    -> AWAITING_DATA (after Stage 1 Upfront BankID + Bolagsverket + KYC/AML)
    -> UNDER_REVIEW (after Fortnox OAuth2 SIE4 sync or Manual SIE4 upload)
    -> AWAITING_SECOND_APPROVAL (only when approved limit > 250 000 SEK: Four-Eyes Dual Control)
    -> APPROVED_AWAITING_SIGNATURE | COUNTER_OFFER_PENDING | DECLINED_FINAL
    -> AWAITING_CO_SIGNER (only if Bolagsverket rule == JOINT_SIGNATORY / "Två i förening")
    -> ACTIVE_SIGNED
"""

from __future__ import annotations

import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Literal

from fastapi import APIRouter, File, HTTPException, Query, Request, UploadFile
from pydantic import BaseModel, Field

from app.config import settings
from app.core.models import (
    FOUR_EYES_THRESHOLD_SEK,
    ApplicantPublicStatus,
    ApplicationStatus,
    CreditAgreementSummary,
    CreditApplicationDetail,
    CreditApplicationSummary,
    FortnoxConnectionMeta,
    FourEyesReview,
    KYCPayload,
    OfficerDecisionType,
    ProductType,
    StressParameters,
    UnderwritingDecision,
)
from app.core.sie4_parser import parse_sie4
from app.core.underwriting_engine import evaluate_underwriting, underwrite_sie_data
from app.core.verification import SignatoryAuthority, VerificationBundle
from app.db.store import SQLiteStore
from app.integrations.external_checks import (
    create_bankid_receipt,
    fetch_bureau_snapshot,
    fetch_psd2_bank_snapshot,
    generate_credit_agreement,
    lookup_bolagsverket_signatory,
    mask_personal_number,
    screen_kyc_sanctions,
)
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


class UpfrontBankIDRequest(BaseModel):
    signer_name: str = Field(..., min_length=2, max_length=120)
    personal_number: str = Field(..., min_length=8, max_length=20)
    auth_method: Literal["QR_CODE", "SAME_DEVICE"] = "QR_CODE"
    org_nr: str = Field(default="", max_length=32)
    company_name: str = Field(default="", max_length=160)
    authority_override: SignatoryAuthority | None = None


class KYCSubmissionRequest(BaseModel):
    beneficial_owner_name: str = Field(..., min_length=2, max_length=160)
    beneficial_owner_ownership_pct: float = Field(default=100.0, ge=0.0, le=100.0)
    pep_exposed: bool = False
    pep_details: str = Field(default="", max_length=300)
    source_of_funds: str = Field(default="Löpande rörelseintäkter (B2B)", min_length=2, max_length=200)
    credit_purpose: str = Field(default="", max_length=400)


class PSD2ConnectRequest(BaseModel):
    bank_name: str = Field(default="SEB", min_length=2, max_length=60)
    sandbox_profile: Literal[
        "healthy_saas", "liquidity_strain", "tax_kbr_distress", "fraud_cash_mismatch"
    ] | None = None
    verified_balance_override_sek: float | None = Field(default=None, ge=0.0)


class SandboxAuthorizeRequest(BaseModel):
    sandbox_profile: Literal[
        "healthy_saas", "liquidity_strain", "tax_kbr_distress", "fraud_cash_mismatch"
    ] = "healthy_saas"


class OfficerDecisionRequest(BaseModel):
    decision: OfficerDecisionType
    approved_limit_sek: int = Field(default=0, ge=0, le=5_000_000)
    officer_name: str = Field(default="Kreditanalytiker · E. Lindqvist", min_length=2, max_length=120)
    officer_notes: str = Field(default="", max_length=800)


class FourEyesApproveRequest(BaseModel):
    approver_name: str = Field(..., min_length=2, max_length=120)
    decision: OfficerDecisionType | None = None
    approved_limit_sek: int | None = Field(default=None, ge=0, le=5_000_000)
    approver_notes: str = Field(default="", max_length=800)


class ContractBankIDSignRequest(BaseModel):
    signer_name: str = Field(..., min_length=2, max_length=120)
    personal_number: str = Field(..., min_length=8, max_length=20)
    auth_method: Literal["QR_CODE", "SAME_DEVICE"] = "QR_CODE"


class ResyncRequest(BaseModel):
    financial_year_id: int | None = None


def _fmt_sek_sv(amount: int | float | None) -> str:
    if amount is None:
        return "0 kr"
    return f"{int(round(amount)):,} kr".replace(",", " ")


def _fmt_sek_en(amount: int | float | None) -> str:
    if amount is None:
        return "0 SEK"
    return f"{int(round(amount)):,} SEK".replace(",", " ")


def _generate_application_id() -> str:
    year = datetime.now(timezone.utc).year
    suffix = secrets.token_hex(3).upper()
    return f"APP-{year}-{suffix}"


def _build_verification_bundle(
    *,
    summary: CreditApplicationSummary,
    blobs: dict[str, Any],
    org_nr: str,
    company_name: str,
) -> VerificationBundle:
    """Assemble deterministic VerificationBundle from persisted snapshots + Bureau lookup."""
    bureau = blobs.get("bureau_snapshot")
    if bureau is None or (org_nr and bureau.org_nr != org_nr):
        bureau = fetch_bureau_snapshot(
            org_nr or summary.org_nr,
            company_name=company_name or summary.company_name,
            signatory_override=summary.signatory_authority,
        )
    elif summary.signatory_authority is not None and bureau.signatory_rule != summary.signatory_authority:
        bureau = bureau.model_copy(update={"signatory_rule": summary.signatory_authority})

    sig_auth: SignatoryAuthority | None = summary.signatory_authority or bureau.signatory_rule
    return VerificationBundle(
        psd2=blobs.get("psd2_snapshot"),
        bureau=bureau,
        fortnox_ar=blobs.get("fortnox_ar_snapshot"),
        signatory_authority=sig_auth,
    )


async def sync_application_from_fortnox(
    *,
    store: SQLiteStore,
    client: FortnoxClient,
    application_id: str,
    sandbox_profile: str = "healthy_saas",
    financial_year_id: int | None = None,
    preserve_officer_decision: bool = False,
) -> tuple[CreditApplicationSummary, UnderwritingDecision]:
    """Fetch company info + SIE4 + /3/invoices AR via Fortnox OAuth2 token, underwrite, and persist."""
    provider = fortnox_provider_key(application_id)
    token = await store.get_oauth_token(provider)
    if token is None:
        raise FortnoxOAuthError(
            f"Ingen aktiv Fortnox-koppling finns för ansökan {application_id}."
        )

    app_row = await store.get_application_row(application_id)
    if app_row is None:
        raise HTTPException(status_code=404, detail=f"Ansökan '{application_id}' hittades inte.")
    summary, blobs = app_row

    # 1. Verified company information from Fortnox (/3/companyinformation)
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
        pass

    # 2. Fetch raw SIE4 bytes (/3/sie/4)
    raw_sie, source_tag = await client.fetch_sie4(
        financial_year_id=financial_year_id,
        provider=provider,
        sandbox_profile=sandbox_profile,
    )
    sie = parse_sie4(raw_sie)
    effective_org = sie.header.org_nr or org_nr or summary.org_nr
    effective_company = sie.header.company_name or company_name or summary.company_name

    # 3. Fetch Fortnox /3/invoices AR metrics + UC/Skatteverket/Bolagsverket bureau snapshot
    ar_snapshot = None
    try:
        ar_snapshot = await client.fetch_ar_metrics(
            provider=provider,
            sandbox_profile=sandbox_profile,
            org_nr=effective_org,
        )
    except Exception:
        ar_snapshot = blobs.get("fortnox_ar_snapshot")

    bureau_snapshot = fetch_bureau_snapshot(
        effective_org,
        company_name=effective_company,
        signatory_override=summary.signatory_authority,
    )
    await store.save_verification_snapshots(
        application_id=application_id,
        bureau=bureau_snapshot,
        fortnox_ar=ar_snapshot,
        signatory_authority=summary.signatory_authority or bureau_snapshot.signatory_rule,
    )

    # Reload updated row blobs before underwriting
    refreshed_row = await store.get_application_row(application_id)
    assert refreshed_row is not None
    refreshed_summary, refreshed_blobs = refreshed_row

    bundle = _build_verification_bundle(
        summary=refreshed_summary,
        blobs=refreshed_blobs,
        org_nr=effective_org,
        company_name=effective_company,
    )

    # Map Fortnox data source tag cleanly
    effective_source = "FORTNOX_OAUTH" if token.mode == "live_oauth2" else source_tag

    # 4. Deterministic SIE4 + BAS + External Verification + Product-Specific underwriting
    decision = underwrite_sie_data(
        sie,
        data_source=effective_source,  # type: ignore[arg-type]
        source_filename=f"fortnox_{application_id}_{effective_org or 'sie4'}.se",
        product_type=refreshed_summary.product_type,
        verification_bundle=bundle,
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
    *,
    blobs: dict[str, Any] | None = None,
) -> CreditApplicationDetail:
    """Hydrate CreditApplicationSummary with Fortnox, BankID, KYC, PSD2, Bureau, AR, Four-Eyes & Decision."""
    if blobs is None:
        row = await store.get_application_row(summary.application_id)
        blobs = row[1] if row else {}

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
        applicant_bankid_receipt=blobs.get("applicant_bankid_receipt"),
        kyc_payload=blobs.get("kyc_payload"),
        psd2_snapshot=blobs.get("psd2_snapshot"),
        bureau_snapshot=blobs.get("bureau_snapshot"),
        fortnox_ar_snapshot=blobs.get("fortnox_ar_snapshot"),
        four_eyes=blobs.get("four_eyes")
        or FourEyesReview(requires_dual_control=summary.requires_four_eyes),
        credit_agreement=blobs.get("credit_agreement"),
        decision=decision,
    )


def build_public_status(
    summary: CreditApplicationSummary,
    decision: UnderwritingDecision | None,
    blobs: dict[str, Any] | None = None,
) -> ApplicantPublicStatus:
    """Build bilingual SV/EN customer-facing status payload for the /apply portal."""
    blobs = blobs or {}
    agreement: CreditAgreementSummary | None = blobs.get("credit_agreement")
    psd2 = blobs.get("psd2_snapshot")
    upfront_receipt = blobs.get("applicant_bankid_receipt")

    highlights_sv: list[str] = []
    highlights_en: list[str] = []

    if summary.status == "DRAFT_KYC":
        headline_sv = "Steg 1: Legitimering med BankID & Kundkännedom (KYC/AML)"
        headline_en = "Step 1: Upfront BankID Verification & KYC/AML"
        message_sv = (
            "Verifiera er identitet och firmateckningsrätt (Bolagsverket) med BankID samt "
            "slutför kundkännedomsfrågorna innan ni ansluter Fortnox."
        )
        message_en = (
            "Verify your identity and Bolagsverket signatory authority via BankID and complete "
            "the KYC/AML questionnaire before connecting Fortnox."
        )
        if summary.bankid_upfront_verified:
            highlights_sv.append("BankID-legitimering & Bolagsverket-kontroll slutförd")
            highlights_en.append("Upfront BankID & Bolagsverket signatory check complete")
        if summary.kyc_completed:
            highlights_sv.append("KYC/AML-deklaration inskickad")
            highlights_en.append("KYC/AML declaration submitted")

    elif summary.status == "AWAITING_DATA":
        headline_sv = "Anslut Fortnox & Open Banking (PSD2) för kreditprövning"
        headline_en = "Connect Fortnox & Open Banking (PSD2) for Underwriting"
        message_sv = (
            "Identitet och KYC är verifierade. Logga in med Fortnox för automatisk SIE4- och "
            "kundreskontrahämtning samt verifiera kassa (1930) via Open Banking (PSD2)."
        )
        message_en = (
            "Identity and KYC verified. Log in with Fortnox for automated SIE4 & AR invoice ingestion "
            "and verify bank cash (BAS 1930) via Open Banking (PSD2)."
        )
        if summary.psd2_verified and psd2:
            highlights_sv.append(f"Open Banking verifierat via {psd2.bank_name}")
            highlights_en.append(f"Open Banking verified via {psd2.bank_name}")

    elif summary.status == "AWAITING_SECOND_APPROVAL":
        four_eyes: FourEyesReview | None = blobs.get("four_eyes")
        rec = (
            (four_eyes.analyst_recommended_limit_sek if four_eyes else None)
            or summary.engine_recommended_limit_sek
            or 0
        )
        headline_sv = f"Under kreditkommitténs slutgodkännande (Four-Eyes) — {_fmt_sek_sv(rec)}/mån"
        headline_en = f"Awaiting Second Credit Committee Sign-Off (Four-Eyes) — {_fmt_sek_en(rec)}/mo"
        message_sv = (
            f"Kreditanalytiker har tillstyrkt {_fmt_sek_sv(rec)}/mån. Då limiten överstiger "
            f"250 000 kr krävs enligt vår styrningspolicy godkännande av ytterligare en beslutsfattare."
        )
        message_en = (
            f"Analyst recommended {_fmt_sek_en(rec)}/mo. Because the limit exceeds 250,000 SEK, "
            f"institutional Four-Eyes governance requires a second Credit Committee approver."
        )
        highlights_sv.append("Första handläggaren har tillstyrkt ansökan")
        highlights_en.append("First analyst sign-off completed; awaiting Committee Approver")

    elif summary.status == "APPROVED_AWAITING_SIGNATURE":
        approved = summary.officer_approved_limit_sek or 0
        headline_sv = f"Kredit beviljad — Signera kreditavtal med BankID ({_fmt_sek_sv(approved)}/mån)"
        headline_en = f"Credit Approved — Sign Agreement with BankID ({_fmt_sek_en(approved)}/mo)"
        message_sv = (
            f"Kreditkommittén har beviljat en kreditlimit på {_fmt_sek_sv(approved)}/mån. "
            f"Granska kreditavtalet nedan och signera med BankID för aktivering."
        )
        message_en = (
            f"The Credit Committee has approved a limit of {_fmt_sek_en(approved)}/mo. "
            f"Review the credit agreement below and complete final BankID signing to activate."
        )
        if summary.signatory_authority == "JOINT_SIGNATORY":
            highlights_sv.append("Firmateckning: Två i förening (2 separata BankID-signaturer krävs)")
            highlights_en.append("Joint Signatory (Bolagsverket): 2 distinct BankID signatures required")
        if summary.officer_notes:
            highlights_sv.append(f"Villkor: {summary.officer_notes}")
            highlights_en.append(f"Conditions: {summary.officer_notes}")

    elif summary.status == "AWAITING_CO_SIGNER":
        approved = summary.officer_approved_limit_sek or 0
        headline_sv = f"Inväntar medsignering (Två i förening) — {_fmt_sek_sv(approved)}/mån"
        headline_en = f"Awaiting Second Signatory (Joint Signatory) — {_fmt_sek_en(approved)}/mo"
        message_sv = (
            "Första firmatecknaren har signerat kreditavtalet via BankID. Enligt Bolagsverket "
            "krävs signatur från ytterligare en behörig firmatecknare innan krediten aktiveras."
        )
        message_en = (
            "The primary signatory has signed the credit agreement via BankID. Per Bolagsverket "
            "Joint Signatory rules, a second authorized signatory must co-sign to activate."
        )
        if agreement and agreement.primary_signature:
            highlights_sv.append(
                f"Signatur 1/2: {agreement.primary_signature.signer_name} (verifierad)"
            )
            highlights_en.append(
                f"Signature 1/2: {agreement.primary_signature.signer_name} (verified)"
            )

    elif summary.status == "ACTIVE_SIGNED":
        approved = summary.officer_approved_limit_sek or 0
        headline_sv = f"Kreditavtal aktivt & signerat — {_fmt_sek_sv(approved)}/mån"
        headline_en = f"Credit Facility Active & Signed — {_fmt_sek_en(approved)}/mo"
        message_sv = (
            f"Kreditavtalet är fullständigt signerat via BankID och ert kreditutrymme på "
            f"{_fmt_sek_sv(approved)}/mån är nu aktivt med löpande Fortnox-kovenantuppföljning."
        )
        message_en = (
            f"The credit agreement is fully executed via BankID and your {_fmt_sek_en(approved)}/mo "
            f"facility is now active with continuous Fortnox covenant monitoring."
        )
        if agreement and agreement.primary_signature:
            highlights_sv.append(
                f"BankID-kvitto #1: {agreement.primary_signature.receipt_sha256[:16]}…"
            )
            highlights_en.append(
                f"BankID Receipt #1: {agreement.primary_signature.receipt_sha256[:16]}…"
            )
        if agreement and agreement.co_signer_signature:
            highlights_sv.append(
                f"BankID-kvitto #2 (medsignering): {agreement.co_signer_signature.receipt_sha256[:16]}…"
            )
            highlights_en.append(
                f"BankID Co-Signer Receipt #2: {agreement.co_signer_signature.receipt_sha256[:16]}…"
            )

    elif summary.status == "COUNTER_OFFER_PENDING":
        approved = summary.officer_approved_limit_sek or 0
        headline_sv = f"Kreditförslag (motbud) — {_fmt_sek_sv(approved)}/mån"
        headline_en = f"Credit Counter-Offer — {_fmt_sek_en(approved)}/mo"
        message_sv = (
            f"Baserat på verifierad bokföring erbjuder vår kreditkommitté {_fmt_sek_sv(approved)}/mån "
            f"(istället för begärda {_fmt_sek_sv(summary.requested_limit_sek)}). Acceptera förslaget "
            f"nedan för att gå vidare till BankID-signering."
        )
        message_en = (
            f"Based on verified financials, our Credit Committee offers {_fmt_sek_en(approved)}/mo "
            f"(vs. requested {_fmt_sek_en(summary.requested_limit_sek)}). Accept below to proceed to BankID signing."
        )
        if summary.officer_notes:
            highlights_sv.append(f"Motivering / villkor: {summary.officer_notes}")
            highlights_en.append(f"Rationale / conditions: {summary.officer_notes}")

    elif summary.status == "DECLINED_FINAL":
        headline_sv = "Kreditansökan avslogs"
        headline_en = "Credit Application Declined"
        message_sv = (
            "Efter genomgång av bolagets bokföringsunderlag och externa registerkontroller kan "
            "vi tyvärr inte bevilja kredit vid detta tillfälle."
        )
        message_en = (
            "Following review of your accounting records and external verification checks, "
            "we are unable to approve credit at this time."
        )
        if summary.officer_notes:
            highlights_sv.append(f"Motivering: {summary.officer_notes}")
            highlights_en.append(f"Rationale: {summary.officer_notes}")

    elif summary.engine_verdict == "APPROVED":
        rec = summary.engine_recommended_limit_sek or 0
        headline_sv = f"Preliminärt godkänd — upp till {_fmt_sek_sv(rec)}/mån"
        headline_en = f"Preliminary Approval — up to {_fmt_sek_en(rec)}/mo"
        message_sv = (
            f"Er bokföring har verifierats och klarar samtliga automatiska kreditkrav. "
            f"Indikativ kreditlimit är {_fmt_sek_sv(rec)}/mån. Ärendet granskas nu av vår kreditavdelning."
        )
        message_en = (
            f"Your financials passed all automated institutional checks with an indicative limit of "
            f"{_fmt_sek_en(rec)}/mo. Our Credit Committee is now conducting final review."
        )
        highlights_sv.append("Verifierad balans- och resultaträkning enligt BAS 2024/2026")
        highlights_en.append("Verified Balance Sheet & Income Statement per BAS 2024/2026")
        if summary.psd2_verified:
            highlights_sv.append("Kassa & Bank (1930) avstämd mot Open Banking (PSD2)")
            highlights_en.append("Cash & Bank (BAS 1930) reconciled against Open Banking (PSD2)")

    elif summary.engine_verdict == "MANUAL_REVIEW":
        rec = summary.engine_recommended_limit_sek or 0
        headline_sv = "Under manuell kreditprövning"
        headline_en = "Under Manual Credit Committee Review"
        message_sv = (
            f"Tack! Vi har hämtat ert bokföringsunderlag. Vår modell indikerar en möjlig limit runt "
            f"{_fmt_sek_sv(rec)}/mån men ärendet kräver manuell genomgång av kreditkommittén."
        )
        message_en = (
            f"Thank you! Your accounting data has been analyzed. Indicative capacity is around "
            f"{_fmt_sek_en(rec)}/mo, subject to manual review by our Credit Committee."
        )
        if decision:
            for r in decision.rules:
                if r.triggered and r.category == "SOFT_FLAG":
                    highlights_sv.append(r.title_sv)
                    highlights_en.append(r.title)
    else:
        headline_sv = "Preliminärt avslag enligt kreditpolicy"
        headline_en = "Preliminary Policy Decline"
        message_sv = (
            "Vår automatiska kredit- och bedrägerikontroll identifierade avvikelser mot våra "
            "grundkrav för företagskredit. Ärendet granskas slutligt av handläggare."
        )
        message_en = (
            "Our automated credit and anti-fraud controls identified hard-stop policy breaches. "
            "The application is queued for final officer review."
        )
        if decision:
            for r in decision.rules:
                if r.triggered and r.category == "HARD_STOP":
                    highlights_sv.append(r.title_sv)
                    highlights_en.append(r.title)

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
        psd2_verified=summary.psd2_verified,
        psd2_bank_name=psd2.bank_name if psd2 else None,
        bankid_upfront_verified=summary.bankid_upfront_verified,
        applicant_bankid_receipt=upfront_receipt,
        kyc_completed=summary.kyc_completed,
        signatory_authority=summary.signatory_authority,
        preliminary_verdict=summary.engine_verdict,
        indicative_limit_sek=summary.engine_recommended_limit_sek,
        final_approved_limit_sek=summary.officer_approved_limit_sek,
        officer_decision=summary.officer_decision,
        officer_name=summary.officer_name,
        officer_notes=summary.officer_notes,
        officer_decided_at=summary.officer_decided_at,
        credit_agreement=agreement,
        customer_headline_sv=headline_sv,
        customer_headline_en=headline_en,
        customer_message_sv=message_sv,
        customer_message_en=message_en,
        key_highlights_sv=highlights_sv,
        key_highlights_en=highlights_en,
        latest_audit_id=summary.latest_audit_id,
    )


async def ensure_seed_applications(
    store: SQLiteStore,
    oauth: FortnoxOAuthService,
    client: FortnoxClient,
) -> None:
    """Seed 4 institutional Fortnox + PSD2 + BankID/KYC applications when the queue is empty."""
    if await store.count_applications() > 0:
        return

    now = datetime.now(timezone.utc)
    seeds = [
        {
            "application_id": "APP-2026-NF01",
            "profile": "healthy_saas",
            "applicant_name": "Karin Lindström",
            "applicant_pnr": "19820415-4120",
            "applicant_email": "karin.lindstrom@nordicflow.se",
            "applicant_phone": "+46 70 412 88 21",
            "applicant_role": "VD / Ensam firmatecknare",
            "product_type": "CORPORATE_CARD",
            "requested_limit_sek": 250_000,
            "purpose": "Företagskort för säljteam, AWS-hosting och SaaS-licenser.",
            "ubo_name": "Karin Lindström",
            "ubo_pct": 68.0,
            "source_of_funds": "Löpande B2B SaaS-abonnemangsintäkter",
            "bank_name": "SEB",
            "minutes_ago": 14,
        },
        {
            "application_id": "APP-2026-SB02",
            "profile": "liquidity_strain",
            "applicant_name": "Henrik Sjöberg",
            "applicant_pnr": "19771108-6315",
            "applicant_email": "henrik@sveabygg.se",
            "applicant_phone": "+46 73 884 31 90",
            "applicant_role": "CFO / Firmatecknare (Två i förening)",
            "product_type": "INVOICE_CREDIT",
            "requested_limit_sek": 300_000,
            "purpose": "Fakturakredit för byggentreprenadfordringar (1510) och materialinköp Q1.",
            "ubo_name": "Henrik Sjöberg & Eva Holm",
            "ubo_pct": 100.0,
            "source_of_funds": "Entreprenadintäkter mot fastighetsbolag",
            "bank_name": "Handelsbanken",
            "minutes_ago": 42,
        },
        {
            "application_id": "APP-2026-SH03",
            "profile": "tax_kbr_distress",
            "applicant_name": "Marcus Holm",
            "applicant_pnr": "19860922-2219",
            "applicant_email": "marcus@snabbhandel.se",
            "applicant_phone": "+46 76 205 77 45",
            "applicant_role": "VD / Ägare",
            "product_type": "CORPORATE_CARD",
            "requested_limit_sek": 150_000,
            "purpose": "Inköpskort för butiksvaror och marknadsföring.",
            "ubo_name": "Marcus Holm",
            "ubo_pct": 100.0,
            "source_of_funds": "Detaljhandelsförsäljning",
            "bank_name": "Nordea",
            "minutes_ago": 95,
        },
        {
            "application_id": "APP-2026-FR04",
            "profile": "fraud_cash_mismatch",
            "applicant_name": "Viktor Lind",
            "applicant_pnr": "19890311-5513",
            "applicant_email": "viktor@skuggtech.se",
            "applicant_phone": "+46 72 991 44 10",
            "applicant_role": "VD / Firmatecknare",
            "product_type": "CREDIT_LINE",
            "requested_limit_sek": 450_000,
            "purpose": "Rörelsekredit för påstådd konsultexpansion och internationell rekrytering.",
            "ubo_name": "Viktor Lind",
            "ubo_pct": 100.0,
            "source_of_funds": "IT-konsultarvoden",
            "bank_name": "SEB",
            "minutes_ago": 8,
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
            initial_status="DRAFT_KYC",
            created_at=created_ts,
        )

        # Stage 1 Upfront BankID + Bolagsverket signatory lookup
        receipt = create_bankid_receipt(
            stage="UPFRONT_IDENTITY",
            signer_name=item["applicant_name"],
            personal_number=item["applicant_pnr"],
            auth_method="QR_CODE",
            context_id=item["application_id"],
        )
        sig_auth, _ = lookup_bolagsverket_signatory(
            org_nr=org,
            personal_number=item["applicant_pnr"],
            signer_name=item["applicant_name"],
        )
        bureau = fetch_bureau_snapshot(org, company_name=cname, signatory_override=sig_auth)
        await store.save_upfront_bankid(
            application_id=item["application_id"],
            receipt=receipt,
            signatory_authority=sig_auth,
            org_nr=org,
            company_name=cname,
            bureau_snapshot=bureau,
        )

        # Stage 1 KYC/AML payload
        kyc = KYCPayload(
            beneficial_owner_name=item["ubo_name"],
            beneficial_owner_ownership_pct=item["ubo_pct"],
            pep_exposed=False,
            sanctions_screen_status="CLEAR",
            source_of_funds=item["source_of_funds"],
            credit_purpose=item["purpose"],
            submitted_at=created_ts,
        )
        await store.save_kyc_payload(application_id=item["application_id"], kyc=kyc)

        # Open Banking PSD2 cash snapshot
        psd2 = fetch_psd2_bank_snapshot(
            org_nr=org,
            sandbox_profile=item["profile"],
            bank_name=item["bank_name"],
        )
        await store.save_verification_snapshots(
            application_id=item["application_id"],
            psd2=psd2,
            bureau=bureau,
            signatory_authority=sig_auth,
        )

        # Fortnox OAuth2 Sandbox + live SIE4 & AR sync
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
    """Step 1 (Customer Portal): Initialize credit application in DRAFT_KYC state."""
    if not body.consent_accepted:
        raise HTTPException(
            status_code=400,
            detail="Samtycke till BankID, KYC/AML, bokföringsinhämtning och kreditprövning krävs.",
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
        initial_status="DRAFT_KYC",
    )
    return await build_application_detail(store, summary)


@router.post("/{application_id}/bankid/verify-upfront", response_model=CreditApplicationDetail)
async def verify_upfront_bankid(
    request: Request,
    application_id: str,
    body: UpfrontBankIDRequest,
) -> CreditApplicationDetail:
    """Stage 1 Gate: Upfront BankID authentication + deterministic Bolagsverket signatory lookup."""
    store: SQLiteStore = request.app.state.store
    existing = await store.get_application(application_id)
    if existing is None:
        raise HTTPException(status_code=404, detail=f"Ansökan '{application_id}' hittades inte.")

    target_org = body.org_nr.strip() or existing.org_nr
    target_company = body.company_name.strip() or existing.company_name

    receipt = create_bankid_receipt(
        stage="UPFRONT_IDENTITY",
        signer_name=body.signer_name,
        personal_number=body.personal_number,
        auth_method=body.auth_method,
        context_id=application_id,
    )
    sig_auth, _ = lookup_bolagsverket_signatory(
        org_nr=target_org,
        personal_number=body.personal_number,
        signer_name=body.signer_name,
        authority_override=body.authority_override,
    )
    bureau = fetch_bureau_snapshot(
        target_org,
        company_name=target_company,
        signatory_override=sig_auth,
    )

    updated = await store.save_upfront_bankid(
        application_id=application_id,
        receipt=receipt,
        signatory_authority=sig_auth,
        org_nr=target_org or bureau.org_nr,
        company_name=target_company or bureau.company_name,
        bureau_snapshot=bureau,
    )
    assert updated is not None
    return await build_application_detail(store, updated)


@router.post("/{application_id}/kyc", response_model=CreditApplicationDetail)
async def submit_application_kyc(
    request: Request,
    application_id: str,
    body: KYCSubmissionRequest,
) -> CreditApplicationDetail:
    """Stage 1 Gate: Submit KYC/AML declaration (beneficial owner, PEP, sanctions screen, source of funds)."""
    store: SQLiteStore = request.app.state.store
    existing = await store.get_application(application_id)
    if existing is None:
        raise HTTPException(status_code=404, detail=f"Ansökan '{application_id}' hittades inte.")

    kyc = KYCPayload(
        beneficial_owner_name=body.beneficial_owner_name.strip(),
        beneficial_owner_ownership_pct=body.beneficial_owner_ownership_pct,
        pep_exposed=body.pep_exposed,
        pep_details=body.pep_details.strip(),
        source_of_funds=body.source_of_funds.strip(),
        credit_purpose=body.credit_purpose.strip() or existing.purpose,
        submitted_at=datetime.now(timezone.utc).isoformat(),
    )
    kyc.sanctions_screen_status = screen_kyc_sanctions(kyc)

    updated = await store.save_kyc_payload(application_id=application_id, kyc=kyc)
    assert updated is not None
    return await build_application_detail(store, updated)


@router.post("/{application_id}/psd2/connect", response_model=CreditApplicationDetail)
async def connect_application_psd2(
    request: Request,
    application_id: str,
    body: PSD2ConnectRequest,
) -> CreditApplicationDetail:
    """Connect Open Banking (PSD2) bank account to verify live cash balance against BAS 1930."""
    store: SQLiteStore = request.app.state.store
    app_row = await store.get_application_row(application_id)
    if app_row is None:
        raise HTTPException(status_code=404, detail=f"Ansökan '{application_id}' hittades inte.")
    summary, blobs = app_row

    existing_decision = (
        await store.get_audit(summary.latest_audit_id) if summary.latest_audit_id else None
    )
    fallback_1930 = existing_decision.statements.cash_1930_balance if existing_decision else None

    psd2 = fetch_psd2_bank_snapshot(
        org_nr=summary.org_nr,
        sandbox_profile=body.sandbox_profile or summary.fortnox_sandbox_profile,
        bank_name=body.bank_name.strip(),
        fallback_bas_1930=fallback_1930,
    )
    if body.verified_balance_override_sek is not None:
        psd2 = psd2.model_copy(
            update={"verified_balance_sek": round(body.verified_balance_override_sek, 2)}
        )

    updated = await store.save_verification_snapshots(
        application_id=application_id,
        psd2=psd2,
    )
    assert updated is not None

    # If SIE4 was already ingested, deterministically re-run underwriting with the new PSD2 snapshot!
    if existing_decision is not None:
        refreshed_row = await store.get_application_row(application_id)
        assert refreshed_row is not None
        refreshed_summary, refreshed_blobs = refreshed_row
        bundle = _build_verification_bundle(
            summary=refreshed_summary,
            blobs=refreshed_blobs,
            org_nr=existing_decision.statements.org_nr or refreshed_summary.org_nr,
            company_name=existing_decision.statements.company_name or refreshed_summary.company_name,
        )
        re_decision = evaluate_underwriting(
            statements=existing_decision.statements,
            encoding_detected=existing_decision.encoding_detected,
            sie4_sha256=existing_decision.sie4_sha256,
            total_vouchers=existing_decision.total_vouchers,
            unbalanced_vouchers=existing_decision.unbalanced_vouchers,
            max_voucher_diff=existing_decision.max_voucher_diff,
            parsing_anomalies=existing_decision.parsing_anomalies,
            data_source=existing_decision.data_source,
            source_filename=existing_decision.source_filename,
            product_type=refreshed_summary.product_type,
            verification_bundle=bundle,
            stress_params=StressParameters(policy_max_limit_sek=settings.policy_max_limit_sek),
        )
        await store.save_audit(re_decision)
        updated = await store.update_application_underwriting(
            application_id=application_id,
            decision=re_decision,
            fortnox_connected=refreshed_summary.fortnox_connected,
            fortnox_connection_mode=refreshed_summary.fortnox_connection_mode,
            preserve_officer_decision=True,
        )
        assert updated is not None

    return await build_application_detail(store, updated)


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
    """Credit Institution View: Fetch full application dossier, verifications, Four-Eyes & BAS underwriting."""
    store: SQLiteStore = request.app.state.store
    row = await store.get_application_row(application_id)
    if row is None:
        raise HTTPException(status_code=404, detail=f"Ansökan '{application_id}' hittades inte.")
    summary, blobs = row
    return await build_application_detail(store, summary, blobs=blobs)


@router.get("/{application_id}/public-status", response_model=ApplicantPublicStatus)
async def get_applicant_public_status(
    request: Request,
    application_id: str,
) -> ApplicantPublicStatus:
    """Customer Portal View: Return bilingual customer-friendly status, agreement, and decision message."""
    store: SQLiteStore = request.app.state.store
    row = await store.get_application_row(application_id)
    if row is None:
        raise HTTPException(status_code=404, detail=f"Ansökan '{application_id}' hittades inte.")
    summary, blobs = row
    decision = await store.get_audit(summary.latest_audit_id) if summary.latest_audit_id else None
    return build_public_status(summary, decision, blobs=blobs)


@router.get("/{application_id}/fortnox/auth-url")
async def get_application_fortnox_auth_url(
    request: Request,
    application_id: str,
) -> dict[str, str]:
    """Generate Fortnox OAuth2 login URL tied to this specific application_id."""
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
    """Sandbox Mode: Simulate applicant logging into Fortnox and granting read-only SIE4 + AR access."""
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
    """Non-Fortnox Applicant: Upload raw Swedish SIE4 (.se) file (tracked as MANUAL_SIE4_UPLOAD)."""
    store: SQLiteStore = request.app.state.store
    app_row = await store.get_application_row(application_id)
    if app_row is None:
        raise HTTPException(status_code=404, detail=f"Ansökan '{application_id}' hittades inte.")
    summary, blobs = app_row

    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Uppladdad SIE4-fil är tom.")

    sie = parse_sie4(raw)
    effective_org = sie.header.org_nr or summary.org_nr
    effective_company = sie.header.company_name or summary.company_name

    bureau = fetch_bureau_snapshot(
        effective_org,
        company_name=effective_company,
        signatory_override=summary.signatory_authority,
    )
    await store.save_verification_snapshots(
        application_id=application_id,
        bureau=bureau,
        signatory_authority=summary.signatory_authority or bureau.signatory_rule,
    )
    refreshed_row = await store.get_application_row(application_id)
    assert refreshed_row is not None
    refreshed_summary, refreshed_blobs = refreshed_row

    bundle = _build_verification_bundle(
        summary=refreshed_summary,
        blobs=refreshed_blobs,
        org_nr=effective_org,
        company_name=effective_company,
    )

    decision = underwrite_sie_data(
        sie,
        data_source="MANUAL_SIE4_UPLOAD",
        source_filename=file.filename or f"{application_id}.se",
        product_type=refreshed_summary.product_type,
        verification_bundle=bundle,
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
    """Credit Institution Continuous Monitoring: Re-pull live SIE4 + AR from stored Fortnox OAuth token."""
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
    """Credit Officer / Analyst Decision.

    Enforces Four-Eyes Dual Control when an approved / counter-offer limit exceeds 250 000 SEK:
    - Limit <= 250 000 SEK (or DECLINED_FINAL): immediately releases offer / generates CreditAgreementSummary
      (or declines).
    - Limit > 250 000 SEK (APPROVED_FINAL or COUNTER_OFFER): records Analyst Recommendation and moves
      status to AWAITING_SECOND_APPROVAL until a second distinct Credit Committee Approver signs off via
      POST /{application_id}/approve-four-eyes.
    """
    store: SQLiteStore = request.app.state.store
    app_row = await store.get_application_row(application_id)
    if app_row is None:
        raise HTTPException(status_code=404, detail=f"Ansökan '{application_id}' hittades inte.")
    summary, blobs = app_row

    if body.decision in ("APPROVED_FINAL", "COUNTER_OFFER") and body.approved_limit_sek <= 0:
        raise HTTPException(
            status_code=400,
            detail="Beviljad kreditlimit måste överstiga 0 SEK vid godkännande eller motbud.",
        )

    now = datetime.now(timezone.utc).isoformat()
    officer_name = body.officer_name.strip()
    officer_notes = body.officer_notes.strip()
    effective_limit = 0 if body.decision == "DECLINED_FINAL" else body.approved_limit_sek
    needs_four_eyes = (
        body.decision in ("APPROVED_FINAL", "COUNTER_OFFER")
        and effective_limit > FOUR_EYES_THRESHOLD_SEK
    )

    sig_rule: SignatoryAuthority = summary.signatory_authority or "SOLE_SIGNATORY"

    if needs_four_eyes:
        four_eyes = FourEyesReview(
            requires_dual_control=True,
            threshold_sek=FOUR_EYES_THRESHOLD_SEK,
            analyst_name=officer_name,
            analyst_decision=body.decision,
            analyst_recommended_limit_sek=effective_limit,
            analyst_notes=officer_notes,
            analyst_signed_at=now,
        )
        updated = await store.save_officer_workflow_state(
            application_id=application_id,
            status="AWAITING_SECOND_APPROVAL",
            officer_decision=body.decision,
            approved_limit_sek=effective_limit,
            officer_name=officer_name,
            officer_notes=officer_notes,
            requires_four_eyes=True,
            four_eyes=four_eyes,
            agreement=None,
        )
    else:
        four_eyes = FourEyesReview(
            requires_dual_control=False,
            threshold_sek=FOUR_EYES_THRESHOLD_SEK,
            analyst_name=officer_name,
            analyst_decision=body.decision,
            analyst_recommended_limit_sek=effective_limit,
            analyst_notes=officer_notes,
            analyst_signed_at=now,
            approver_name=officer_name,
            approver_decision=body.decision,
            approver_approved_limit_sek=effective_limit,
            approver_notes=officer_notes,
            approver_signed_at=now,
        )
        agreement: CreditAgreementSummary | None = None
        if body.decision == "APPROVED_FINAL":
            next_status: ApplicationStatus = "APPROVED_AWAITING_SIGNATURE"
            agreement = generate_credit_agreement(
                application_id=application_id,
                company_name=summary.company_name or "Bolag",
                org_nr=summary.org_nr or "",
                product_type=summary.product_type,
                approved_limit_sek=effective_limit,
                signatory_rule=sig_rule,
                officer_notes=officer_notes,
            )
        elif body.decision == "COUNTER_OFFER":
            next_status = "COUNTER_OFFER_PENDING"
        else:
            next_status = "DECLINED_FINAL"

        updated = await store.save_officer_workflow_state(
            application_id=application_id,
            status=next_status,
            officer_decision=body.decision,
            approved_limit_sek=effective_limit,
            officer_name=officer_name,
            officer_notes=officer_notes,
            requires_four_eyes=False,
            four_eyes=four_eyes,
            agreement=agreement,
        )

    assert updated is not None
    return await build_application_detail(store, updated)


@router.post("/{application_id}/approve-four-eyes", response_model=CreditApplicationDetail)
async def approve_four_eyes_decision(
    request: Request,
    application_id: str,
    body: FourEyesApproveRequest,
) -> CreditApplicationDetail:
    """Four-Eyes Dual Control: Second distinct Credit Committee Approver releases offer > 250 000 SEK."""
    store: SQLiteStore = request.app.state.store
    app_row = await store.get_application_row(application_id)
    if app_row is None:
        raise HTTPException(status_code=404, detail=f"Ansökan '{application_id}' hittades inte.")
    summary, blobs = app_row

    four_eyes: FourEyesReview = blobs.get("four_eyes") or FourEyesReview(
        requires_dual_control=summary.requires_four_eyes
    )
    if summary.status != "AWAITING_SECOND_APPROVAL" or not four_eyes.analyst_name:
        raise HTTPException(
            status_code=400,
            detail="Ansökan inväntar inte Four-Eyes andragodkännande (AWAITING_SECOND_APPROVAL).",
        )

    approver_name = body.approver_name.strip()
    if approver_name.lower() == four_eyes.analyst_name.strip().lower():
        raise HTTPException(
            status_code=400,
            detail=(
                "Four-Eyes-principen kräver två separata beslutsfattare: "
                "Kreditkommitténs godkännare måste vara en annan person än kreditanalytikern."
            ),
        )

    final_decision: OfficerDecisionType = (
        body.decision or four_eyes.analyst_decision or "APPROVED_FINAL"
    )
    final_limit = (
        0
        if final_decision == "DECLINED_FINAL"
        else (
            body.approved_limit_sek
            if body.approved_limit_sek is not None
            else (four_eyes.analyst_recommended_limit_sek or summary.officer_approved_limit_sek or 0)
        )
    )
    if final_decision in ("APPROVED_FINAL", "COUNTER_OFFER") and final_limit <= 0:
        raise HTTPException(
            status_code=400,
            detail="Beviljad kreditlimit måste överstiga 0 SEK.",
        )

    now = datetime.now(timezone.utc).isoformat()
    combined_notes = body.approver_notes.strip() or summary.officer_notes or ""
    updated_four_eyes = four_eyes.model_copy(
        update={
            "approver_name": approver_name,
            "approver_decision": final_decision,
            "approver_approved_limit_sek": final_limit,
            "approver_notes": combined_notes,
            "approver_signed_at": now,
        }
    )

    sig_rule: SignatoryAuthority = summary.signatory_authority or "SOLE_SIGNATORY"
    agreement: CreditAgreementSummary | None = None
    if final_decision == "APPROVED_FINAL":
        next_status: ApplicationStatus = "APPROVED_AWAITING_SIGNATURE"
        agreement = generate_credit_agreement(
            application_id=application_id,
            company_name=summary.company_name or "Bolag",
            org_nr=summary.org_nr or "",
            product_type=summary.product_type,
            approved_limit_sek=final_limit,
            signatory_rule=sig_rule,
            officer_notes=combined_notes,
        )
    elif final_decision == "COUNTER_OFFER":
        next_status = "COUNTER_OFFER_PENDING"
    else:
        next_status = "DECLINED_FINAL"

    updated = await store.save_officer_workflow_state(
        application_id=application_id,
        status=next_status,
        officer_decision=final_decision,
        approved_limit_sek=final_limit,
        officer_name=f"{four_eyes.analyst_name} + {approver_name}",
        officer_notes=combined_notes,
        requires_four_eyes=True,
        four_eyes=updated_four_eyes,
        agreement=agreement,
    )
    assert updated is not None
    return await build_application_detail(store, updated)


@router.post("/{application_id}/counter-offer/accept", response_model=CreditApplicationDetail)
async def accept_counter_offer(
    request: Request,
    application_id: str,
) -> CreditApplicationDetail:
    """Customer Portal: Accept Credit Committee counter-offer -> generates agreement for Stage 2 BankID."""
    store: SQLiteStore = request.app.state.store
    app_row = await store.get_application_row(application_id)
    if app_row is None:
        raise HTTPException(status_code=404, detail=f"Ansökan '{application_id}' hittades inte.")
    summary, blobs = app_row

    if summary.status != "COUNTER_OFFER_PENDING":
        raise HTTPException(
            status_code=400,
            detail="Endast ett aktivt kreditförslag (COUNTER_OFFER_PENDING) kan accepteras.",
        )

    approved_limit = summary.officer_approved_limit_sek or 0
    sig_rule: SignatoryAuthority = summary.signatory_authority or "SOLE_SIGNATORY"
    agreement = generate_credit_agreement(
        application_id=application_id,
        company_name=summary.company_name or "Bolag",
        org_nr=summary.org_nr or "",
        product_type=summary.product_type,
        approved_limit_sek=approved_limit,
        signatory_rule=sig_rule,
        officer_notes=summary.officer_notes or "",
    )
    updated = await store.save_agreement_and_status(
        application_id=application_id,
        status="APPROVED_AWAITING_SIGNATURE",
        agreement=agreement,
        contract_signed=False,
    )
    assert updated is not None
    return await build_application_detail(store, updated)


@router.post("/{application_id}/bankid/sign-contract", response_model=CreditApplicationDetail)
async def sign_contract_with_bankid(
    request: Request,
    application_id: str,
    body: ContractBankIDSignRequest,
) -> CreditApplicationDetail:
    """Stage 2 Gate: Final binding BankID credit agreement signing.

    - SOLE_SIGNATORY: transitions APPROVED_AWAITING_SIGNATURE -> ACTIVE_SIGNED.
    - JOINT_SIGNATORY ("Två i förening"): first BankID signature transitions to AWAITING_CO_SIGNER;
      second signature from a distinct authorized personnummer transitions to ACTIVE_SIGNED.
    """
    store: SQLiteStore = request.app.state.store
    app_row = await store.get_application_row(application_id)
    if app_row is None:
        raise HTTPException(status_code=404, detail=f"Ansökan '{application_id}' hittades inte.")
    summary, blobs = app_row

    if summary.status not in ("APPROVED_AWAITING_SIGNATURE", "AWAITING_CO_SIGNER"):
        raise HTTPException(
            status_code=400,
            detail=(
                f"Kreditavtalet är inte redo för BankID-signering (aktuell status: {summary.status})."
            ),
        )

    if summary.signatory_authority == "UNAUTHORIZED":
        raise HTTPException(
            status_code=403,
            detail="Signering blockerad: Firmatecknare saknar behörighet enligt Bolagsverket.",
        )

    agreement: CreditAgreementSummary | None = blobs.get("credit_agreement")
    sig_rule: SignatoryAuthority = summary.signatory_authority or "SOLE_SIGNATORY"
    if agreement is None:
        agreement = generate_credit_agreement(
            application_id=application_id,
            company_name=summary.company_name or "Bolag",
            org_nr=summary.org_nr or "",
            product_type=summary.product_type,
            approved_limit_sek=summary.officer_approved_limit_sek or 0,
            signatory_rule=sig_rule,
            officer_notes=summary.officer_notes or "",
        )

    # Verify signer is not an explicitly unauthorized persona
    signer_auth, _ = lookup_bolagsverket_signatory(
        org_nr=summary.org_nr,
        personal_number=body.personal_number,
        signer_name=body.signer_name,
    )
    if signer_auth == "UNAUTHORIZED":
        raise HTTPException(
            status_code=403,
            detail="Obehörig firmatecknare enligt Bolagsverket kan inte signera kreditavtalet.",
        )

    if summary.status == "APPROVED_AWAITING_SIGNATURE":
        primary_sig = create_bankid_receipt(
            stage="CONTRACT_PRIMARY_SIGNER",
            signer_name=body.signer_name,
            personal_number=body.personal_number,
            auth_method=body.auth_method,
            context_id=agreement.agreement_id,
            agreement_sha256=agreement.agreement_sha256,
        )
        updated_agreement = agreement.model_copy(update={"primary_signature": primary_sig})
        if updated_agreement.required_signatures >= 2 or sig_rule == "JOINT_SIGNATORY":
            next_status: ApplicationStatus = "AWAITING_CO_SIGNER"
            fully_signed = False
        else:
            next_status = "ACTIVE_SIGNED"
            fully_signed = True

        updated = await store.save_agreement_and_status(
            application_id=application_id,
            status=next_status,
            agreement=updated_agreement,
            contract_signed=fully_signed,
        )
        assert updated is not None
        return await build_application_detail(store, updated)

    # AWAITING_CO_SIGNER: enforce distinct second signatory
    primary = agreement.primary_signature
    new_masked = mask_personal_number(body.personal_number)
    if primary is not None and (
        primary.signer_name.strip().lower() == body.signer_name.strip().lower()
        and primary.personal_number_masked == new_masked
    ):
        raise HTTPException(
            status_code=400,
            detail=(
                "Firmateckning i förening (Två i förening) kräver två olika behöriga firmatecknare. "
                "Samma person kan inte signera båda gångerna."
            ),
        )

    co_sig = create_bankid_receipt(
        stage="CONTRACT_CO_SIGNER",
        signer_name=body.signer_name,
        personal_number=body.personal_number,
        auth_method=body.auth_method,
        context_id=agreement.agreement_id,
        agreement_sha256=agreement.agreement_sha256,
    )
    updated_agreement = agreement.model_copy(update={"co_signer_signature": co_sig})
    updated = await store.save_agreement_and_status(
        application_id=application_id,
        status="ACTIVE_SIGNED",
        agreement=updated_agreement,
        contract_signed=True,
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
