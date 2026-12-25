"""Deterministic sandbox providers for Swedish institutional external checks:

- BankID (Two-Stage cryptographic receipt generation for upfront identity & final agreement signing)
- Bolagsverket (Company signatory authority lookup: SOLE_SIGNATORY / JOINT_SIGNATORY / UNAUTHORIZED)
- UC / Creditsafe / Skatteverket (F-skatt, VAT, Kronofogden arrears, payment remarks, company age)
- Open Banking PSD2 (Live bank balance & 90-day net inflow for BAS 1930 reconciliation)
- Fortnox /3/invoices AR aging & top customer concentration
- Sanctions & PEP screening
"""

from __future__ import annotations

import re
import secrets
from datetime import datetime, timezone
from typing import Literal

from app.core.models import BankIDReceipt, CreditAgreementSummary, KYCPayload, ProductType
from app.core.verification import (
    BureauVerificationSnapshot,
    FortnoxARSnapshot,
    PSD2BankSnapshot,
    SignatoryAuthority,
    compute_sha256_dict,
)

# Deterministic registry profiles keyed by Swedish Org.nr
BUREAU_PROFILES_BY_ORG: dict[str, dict] = {
    "559214-8821": {
        "company_name": "NordicFlow SaaS AB",
        "f_skatt_active": True,
        "vat_registered": True,
        "kronofogden_debt_sek": 0.0,
        "payment_remarks_count": 0,
        "board_recent_bankruptcies": 0,
        "company_age_months": 54,
        "signatory_rule": "SOLE_SIGNATORY",
        "authorized_signatories": ["Karin Lindström (VD)", "Oskar Wallin (Styrelseordf.)"],
        "psd2_bank": "SEB",
        "psd2_iban": "SE45 5000 **** **** 8821",
        "psd2_balance_sek": 2_955_000.0,  # Matches BAS 1930 (~2,966,000 SEK)
        "psd2_net_inflow_90d_sek": 490_000.0,
        "ar_total_open_sek": 840_000.0,
        "ar_overdue_60d_sek": 0.0,
        "ar_top_customer_name": "NordicTel Enterprise AB",
        "ar_top_customer_share_pct": 14.5,
        "ar_invoice_count": 48,
    },
    "556842-3190": {
        "company_name": "SveaBygg Entreprenad AB",
        "f_skatt_active": True,
        "vat_registered": True,
        "kronofogden_debt_sek": 0.0,
        "payment_remarks_count": 0,
        "board_recent_bankruptcies": 0,
        "company_age_months": 96,
        "signatory_rule": "JOINT_SIGNATORY",  # Två i förening!
        "authorized_signatories": [
            "Henrik Sjöberg (CFO / Firmatecknare)",
            "Eva Holm (VD / Firmatecknare)",
        ],
        "psd2_bank": "Handelsbanken",
        "psd2_iban": "SE72 6000 **** **** 3190",
        "psd2_balance_sek": 502_000.0,  # Matches BAS 1930 (~507,750 SEK)
        "psd2_net_inflow_90d_sek": -125_000.0,
        "ar_total_open_sek": 1_815_000.0,
        "ar_overdue_60d_sek": 285_000.0,  # >60d overdue deducted from liquid assets & eligible AR
        "ar_top_customer_name": "Storstad Fastigheter AB",
        "ar_top_customer_share_pct": 58.0,  # Triggers FLAG_CUSTOMER_CONCENTRATION (>50%)
        "ar_invoice_count": 19,
    },
    "559103-7745": {
        "company_name": "SnabbHandel Retail AB",
        "f_skatt_active": True,
        "vat_registered": True,
        "kronofogden_debt_sek": 142_500.0,  # Triggers KO_KRONOFOGDEN_ARREARS
        "payment_remarks_count": 3,
        "board_recent_bankruptcies": 0,
        "company_age_months": 42,
        "signatory_rule": "SOLE_SIGNATORY",
        "authorized_signatories": ["Marcus Holm (VD)"],
        "psd2_bank": "Nordea",
        "psd2_iban": "SE18 3000 **** **** 7745",
        "psd2_balance_sek": 212_000.0,  # Matches BAS 1930 (~218,550 SEK)
        "psd2_net_inflow_90d_sek": -240_000.0,
        "ar_total_open_sek": 458_750.0,
        "ar_overdue_60d_sek": 95_000.0,
        "ar_top_customer_name": "CityGalleria Drift AB",
        "ar_top_customer_share_pct": 18.0,
        "ar_invoice_count": 31,
    },
    "559418-6602": {
        "company_name": "SkuggTech Konsult AB",
        "f_skatt_active": True,
        "vat_registered": True,
        "kronofogden_debt_sek": 0.0,
        "payment_remarks_count": 0,
        "board_recent_bankruptcies": 0,
        "company_age_months": 30,
        "signatory_rule": "SOLE_SIGNATORY",
        "authorized_signatories": ["Viktor Lind (VD)"],
        "psd2_bank": "SEB",
        "psd2_iban": "SE91 5000 **** **** 6602",
        "psd2_balance_sek": 420_000.0,  # BAS 1930 reports ~2,450,000 SEK -> KO_CASH_TAMPERING_SUSPECTED!
        "psd2_net_inflow_90d_sek": -180_000.0,
        "ar_total_open_sek": 690_000.0,
        "ar_overdue_60d_sek": 40_000.0,
        "ar_top_customer_name": "Nordic Digital Partners AB",
        "ar_top_customer_share_pct": 31.0,
        "ar_invoice_count": 22,
    },
}

PROFILE_TO_ORG: dict[str, str] = {
    "healthy_saas": "559214-8821",
    "liquidity_strain": "556842-3190",
    "tax_kbr_distress": "559103-7745",
    "fraud_cash_mismatch": "559418-6602",
}

# Sandbox BankID persona shortcuts for unauthorized signatory testing
UNAUTHORIZED_PNR_MARKERS = {"19990101-0000", "199901010000"}


def mask_personal_number(pnr: str) -> str:
    """Mask last 4 digits of Swedish personnummer (YYYYMMDD-XXXX -> YYYYMMDD-****)."""
    digits = re.sub(r"\D", "", pnr)
    if len(digits) >= 8:
        return f"{digits[:8]}-****"
    return "19800101-****"


def create_bankid_receipt(
    *,
    stage: Literal["UPFRONT_IDENTITY", "CONTRACT_PRIMARY_SIGNER", "CONTRACT_CO_SIGNER"],
    signer_name: str,
    personal_number: str,
    auth_method: Literal["QR_CODE", "SAME_DEVICE"] = "QR_CODE",
    context_id: str,
    agreement_sha256: str = "",
) -> BankIDReceipt:
    """Generate a deterministic SHA-256 BankID signing receipt."""
    signed_at = datetime.now(timezone.utc).isoformat()
    masked = mask_personal_number(personal_number)
    receipt_id = f"BID-{secrets.token_hex(4).upper()}"
    receipt_hash = compute_sha256_dict(
        {
            "receipt_id": receipt_id,
            "stage": stage,
            "signer_name": signer_name.strip(),
            "personal_number_hash": compute_sha256_dict({"pnr": re.sub(r"\D", "", personal_number)}),
            "auth_method": auth_method,
            "context_id": context_id,
            "agreement_sha256": agreement_sha256,
            "signed_at": signed_at,
        }
    )
    return BankIDReceipt(
        receipt_id=receipt_id,
        stage=stage,
        signer_name=signer_name.strip(),
        personal_number_masked=masked,
        auth_method=auth_method,
        signed_at=signed_at,
        receipt_sha256=receipt_hash,
    )


def lookup_bolagsverket_signatory(
    *,
    org_nr: str,
    personal_number: str,
    signer_name: str = "",
    authority_override: SignatoryAuthority | None = None,
) -> tuple[SignatoryAuthority, list[str]]:
    """Deterministic Bolagsverket signatory authority lookup."""
    if authority_override is not None:
        prof = BUREAU_PROFILES_BY_ORG.get(org_nr.strip(), {})
        return authority_override, list(prof.get("authorized_signatories", [signer_name or "VD"]))

    cleaned_pnr = re.sub(r"\s+", "", personal_number)
    if cleaned_pnr in UNAUTHORIZED_PNR_MARKERS or "obehörig" in signer_name.lower() or "unauthorized" in signer_name.lower():
        prof = BUREAU_PROFILES_BY_ORG.get(org_nr.strip(), {})
        return "UNAUTHORIZED", list(prof.get("authorized_signatories", ["Registrerad VD"]))

    prof = BUREAU_PROFILES_BY_ORG.get(org_nr.strip())
    if prof:
        return prof["signatory_rule"], list(prof["authorized_signatories"])

    # Default for unknown valid Swedish AB org.nr in demo/custom uploads
    return "SOLE_SIGNATORY", [signer_name.strip() or "Registrerad firmatecknare"]


def screen_kyc_sanctions(kyc: KYCPayload) -> Literal["CLEAR", "REVIEW", "MATCH"]:
    """Deterministic KYC/AML sanctions & PEP screen."""
    name_l = kyc.beneficial_owner_name.lower()
    if any(marker in name_l for marker in ("sanction", "ofac", "terror", "blocked")):
        return "MATCH"
    if kyc.pep_exposed:
        return "REVIEW"
    return "CLEAR"


def fetch_bureau_snapshot(
    org_nr: str,
    *,
    company_name: str = "",
    signatory_override: SignatoryAuthority | None = None,
) -> BureauVerificationSnapshot:
    """Return structured deterministic UC / Skatteverket / Bolagsverket bureau check per org_nr."""
    now = datetime.now(timezone.utc).isoformat()
    prof = BUREAU_PROFILES_BY_ORG.get(org_nr.strip())
    if prof:
        return BureauVerificationSnapshot(
            org_nr=org_nr.strip(),
            company_name=company_name or prof["company_name"],
            f_skatt_active=prof["f_skatt_active"],
            vat_registered=prof["vat_registered"],
            kronofogden_debt_sek=prof["kronofogden_debt_sek"],
            payment_remarks_count=prof["payment_remarks_count"],
            board_recent_bankruptcies=prof["board_recent_bankruptcies"],
            company_age_months=prof["company_age_months"],
            signatory_rule=signatory_override or prof["signatory_rule"],
            authorized_signatories=list(prof["authorized_signatories"]),
            checked_at=now,
        )

    return BureauVerificationSnapshot(
        org_nr=org_nr.strip() or "559000-0000",
        company_name=company_name or "Svenskt Aktiebolag",
        f_skatt_active=True,
        vat_registered=True,
        kronofogden_debt_sek=0.0,
        payment_remarks_count=0,
        board_recent_bankruptcies=0,
        company_age_months=36,
        signatory_rule=signatory_override or "SOLE_SIGNATORY",
        authorized_signatories=["Registrerad firmatecknare"],
        checked_at=now,
    )


def fetch_psd2_bank_snapshot(
    *,
    org_nr: str = "",
    sandbox_profile: str | None = None,
    bank_name: str | None = None,
    fallback_bas_1930: float | None = None,
) -> PSD2BankSnapshot:
    """Fetch deterministic sandbox Open Banking (PSD2) live bank balance & 90d net inflow."""
    now = datetime.now(timezone.utc).isoformat()
    resolved_org = org_nr.strip() or PROFILE_TO_ORG.get(sandbox_profile or "", "")
    prof = BUREAU_PROFILES_BY_ORG.get(resolved_org)
    if prof:
        return PSD2BankSnapshot(
            provider="OpenBanking PSD2 (Tink / Aiia Sandbox)",
            bank_name=bank_name or prof["psd2_bank"],
            iban_masked=prof["psd2_iban"],
            verified_balance_sek=prof["psd2_balance_sek"],
            net_inflow_90d_sek=prof["psd2_net_inflow_90d_sek"],
            fetched_at=now,
        )

    bal = round(max(fallback_bas_1930 or 500_000.0, 0.0), 2)
    return PSD2BankSnapshot(
        provider="OpenBanking PSD2 (Tink / Aiia Sandbox)",
        bank_name=bank_name or "SEB",
        iban_masked="SE45 5000 **** **** 0001",
        verified_balance_sek=bal,
        net_inflow_90d_sek=round(bal * 0.12, 2),
        fetched_at=now,
    )


def fetch_sandbox_fortnox_ar(
    *,
    org_nr: str = "",
    sandbox_profile: str | None = None,
) -> FortnoxARSnapshot:
    """Return summarized Fortnox /3/invoices AR aging and top-customer concentration metrics."""
    now = datetime.now(timezone.utc).isoformat()
    resolved_org = org_nr.strip() or PROFILE_TO_ORG.get(sandbox_profile or "", "")
    prof = BUREAU_PROFILES_BY_ORG.get(resolved_org)
    if prof:
        return FortnoxARSnapshot(
            total_open_ar_sek=prof["ar_total_open_sek"],
            overdue_60d_ar_sek=prof["ar_overdue_60d_sek"],
            top_customer_name=prof["ar_top_customer_name"],
            top_customer_share_pct=prof["ar_top_customer_share_pct"],
            invoice_count=prof["ar_invoice_count"],
            fetched_at=now,
        )
    return FortnoxARSnapshot(
        total_open_ar_sek=350_000.0,
        overdue_60d_ar_sek=0.0,
        top_customer_name="Diversifierad kundbas",
        top_customer_share_pct=18.0,
        invoice_count=20,
        fetched_at=now,
    )


def generate_credit_agreement(
    *,
    application_id: str,
    company_name: str,
    org_nr: str,
    product_type: ProductType,
    approved_limit_sek: int,
    signatory_rule: SignatoryAuthority,
    officer_notes: str = "",
) -> CreditAgreementSummary:
    """Generate a deterministic bilingual Swedish/English credit agreement ready for Stage 2 BankID signing."""
    now = datetime.now(timezone.utc).isoformat()
    agreement_id = f"AGR-{application_id}"
    req_sigs = 2 if signatory_rule == "JOINT_SIGNATORY" else 1
    product_sv = {
        "CORPORATE_CARD": "Företagskort (30 dagars fakturakredit)",
        "CREDIT_LINE": "Rörelsekredit (revolverande)",
        "INVOICE_CREDIT": "Fakturakredit (kundreskontrabelåning)",
    }[product_type]
    product_en = {
        "CORPORATE_CARD": "Corporate Card (30-day revolving billing)",
        "CREDIT_LINE": "Revolving Credit Line",
        "INVOICE_CREDIT": "Invoice Credit Facility",
    }[product_type]

    sig_clause_sv = (
        "Avtalet kräver firmateckning i förening (två behöriga firmatecknare via BankID)."
        if req_sigs == 2
        else "Avtalet signeras av behörig firmatecknare via BankID."
    )
    sig_clause_en = (
        "Joint signatory authority required per Bolagsverket (two distinct BankID signatures)."
        if req_sigs == 2
        else "Signed by sole authorized signatory via BankID."
    )

    notes_sv = f" Särskilda villkor: {officer_notes}" if officer_notes else ""
    notes_en = f" Special conditions: {officer_notes}" if officer_notes else ""

    conditions_sv = (
        f"Kreditavtal för {product_sv} upp till {approved_limit_sek:,} SEK/mån med löpande "
        f"Fortnox-kovenantuppföljning (ABL 25:13 KBR & skattekonto 1630). {sig_clause_sv}{notes_sv}"
    ).replace(",", " ")
    conditions_en = (
        f"Credit agreement for {product_en} up to {approved_limit_sek:,} SEK/mo with ongoing "
        f"Fortnox covenant monitoring (ABL 25:13 KBR & Skattekonto 1630). {sig_clause_en}{notes_en}"
    ).replace(",", " ")

    agreement_hash = compute_sha256_dict(
        {
            "agreement_id": agreement_id,
            "application_id": application_id,
            "company_name": company_name,
            "org_nr": org_nr,
            "product_type": product_type,
            "approved_limit_sek": approved_limit_sek,
            "signatory_rule": signatory_rule,
            "required_signatures": req_sigs,
            "conditions_sv": conditions_sv,
            "generated_at": now,
        }
    )

    return CreditAgreementSummary(
        agreement_id=agreement_id,
        generated_at=now,
        company_name=company_name,
        org_nr=org_nr,
        product_type=product_type,
        approved_limit_sek=approved_limit_sek,
        signatory_rule=signatory_rule,
        required_signatures=req_sigs,
        conditions_sv=conditions_sv,
        conditions_en=conditions_en,
        agreement_sha256=agreement_hash,
    )
