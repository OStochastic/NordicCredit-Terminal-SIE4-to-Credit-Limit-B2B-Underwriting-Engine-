"""Pure, deterministic, I/O-free anti-fraud cross-verification and cryptographic audit helpers.

Evaluates:
- Open Banking (PSD2) bank balance reconciliation against Swedish BAS 1930 (Kassa & Bank)
- Ledger freshness (days between latest #VER voucher date and evaluation date)
- Canonical SHA-256 digests for raw SIE4 payloads and structured verification snapshots
"""

from __future__ import annotations

import hashlib
import json
from datetime import date
from typing import Literal

from pydantic import BaseModel, Field

SignatoryAuthority = Literal["SOLE_SIGNATORY", "JOINT_SIGNATORY", "UNAUTHORIZED"]

CASH_TAMPERING_SHORTFALL_PCT_THRESHOLD = 20.0
CASH_TAMPERING_SHORTFALL_SEK_THRESHOLD = 50_000.0


class PSD2BankSnapshot(BaseModel):
    provider: str = "OpenBanking PSD2 Sandbox"
    bank_name: str = "SEB"
    iban_masked: str = "SE45 5000 **** **** 8821"
    verified_balance_sek: float
    net_inflow_90d_sek: float = 0.0
    fetched_at: str = ""


class BureauVerificationSnapshot(BaseModel):
    org_nr: str
    company_name: str = ""
    f_skatt_active: bool = True
    vat_registered: bool = True
    kronofogden_debt_sek: float = 0.0
    payment_remarks_count: int = 0
    board_recent_bankruptcies: int = 0
    company_age_months: int = 36
    signatory_rule: SignatoryAuthority = "SOLE_SIGNATORY"
    authorized_signatories: list[str] = Field(default_factory=list)
    checked_at: str = ""


class FortnoxARSnapshot(BaseModel):
    total_open_ar_sek: float = 0.0
    overdue_60d_ar_sek: float = 0.0
    top_customer_name: str = ""
    top_customer_share_pct: float = 0.0
    invoice_count: int = 0
    fetched_at: str = ""


class VerificationBundle(BaseModel):
    signatory_authority: SignatoryAuthority | None = None
    psd2: PSD2BankSnapshot | None = None
    bureau: BureauVerificationSnapshot | None = None
    fortnox_ar: FortnoxARSnapshot | None = None


class CashReconciliationResult(BaseModel):
    bas_1930_sek: float = 0.0
    psd2_balance_sek: float | None = None
    diff_sek: float | None = None  # psd2 - bas_1930 (negative = PSD2 shortfall)
    shortfall_sek: float = 0.0  # max(bas_1930 - psd2, 0)
    shortfall_pct: float | None = None  # shortfall_sek / bas_1930 * 100
    tampering_suspected: bool = False
    status: Literal["MATCHED", "DISCREPANCY_WARNING", "TAMPERING_SUSPECTED", "UNVERIFIED"] = (
        "UNVERIFIED"
    )


def compute_sie4_sha256(raw_bytes: bytes) -> str:
    """Compute deterministic SHA-256 hex digest of a raw SIE4 byte payload."""
    return hashlib.sha256(raw_bytes).hexdigest()


def compute_verification_snapshot_hash(bundle: VerificationBundle | None) -> str:
    """Compute canonical SHA-256 hex digest of the structured verification payload."""
    payload = bundle.model_dump(mode="json") if bundle is not None else {}
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def compute_sha256_dict(data: dict) -> str:
    """Compute canonical SHA-256 hex digest of any JSON-serializable dictionary."""
    canonical = json.dumps(data, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def reconcile_psd2_vs_bas1930(
    bas_1930_sek: float,
    psd2: PSD2BankSnapshot | None,
) -> CashReconciliationResult:
    """Deterministically compare Open Banking (PSD2) live bank balance against BAS 1930.

    Tampering trigger (KO_CASH_TAMPERING_SUSPECTED):
    PSD2 bank balance is lower than BAS 1930 by MORE THAN 20% AND MORE THAN 50,000 SEK.
    """
    if psd2 is None:
        return CashReconciliationResult(
            bas_1930_sek=round(bas_1930_sek, 2),
            status="UNVERIFIED",
        )

    diff = round(psd2.verified_balance_sek - bas_1930_sek, 2)
    shortfall = round(max(bas_1930_sek - psd2.verified_balance_sek, 0.0), 2)
    shortfall_pct: float | None = (
        round((shortfall / bas_1930_sek) * 100.0, 2) if bas_1930_sek > 0.01 else 0.0
    )

    tampering = (
        shortfall > CASH_TAMPERING_SHORTFALL_SEK_THRESHOLD
        and shortfall_pct is not None
        and shortfall_pct > CASH_TAMPERING_SHORTFALL_PCT_THRESHOLD
    )

    if tampering:
        status: Literal["MATCHED", "DISCREPANCY_WARNING", "TAMPERING_SUSPECTED", "UNVERIFIED"] = (
            "TAMPERING_SUSPECTED"
        )
    elif shortfall_pct is not None and shortfall_pct > 10.0 and shortfall > 15_000.0:
        status = "DISCREPANCY_WARNING"
    else:
        status = "MATCHED"

    return CashReconciliationResult(
        bas_1930_sek=round(bas_1930_sek, 2),
        psd2_balance_sek=round(psd2.verified_balance_sek, 2),
        diff_sek=diff,
        shortfall_sek=shortfall,
        shortfall_pct=shortfall_pct,
        tampering_suspected=tampering,
        status=status,
    )


def compute_ledger_age_days(
    latest_voucher_date: str | None,
    as_of_date: date | None = None,
) -> int | None:
    """Return non-negative age in days between latest #VER YYYYMMDD date and as_of_date."""
    if not latest_voucher_date or len(latest_voucher_date) < 8 or not latest_voucher_date[:8].isdigit():
        return None
    try:
        vdate = date(
            int(latest_voucher_date[0:4]),
            int(latest_voucher_date[4:6]),
            int(latest_voucher_date[6:8]),
        )
    except ValueError:
        return None
    ref = as_of_date or date.today()
    return max((ref - vdate).days, 0)
