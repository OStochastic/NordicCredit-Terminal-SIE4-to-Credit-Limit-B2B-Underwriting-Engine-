"""Underwriting ingestion, demo fixtures, live stress-testing, and audit log routes."""

from __future__ import annotations

from fastapi import APIRouter, File, HTTPException, Query, Request, UploadFile
from pydantic import BaseModel, Field

from app.config import settings
from app.core.models import ProductType, StressParameters, UnderwritingDecision
from app.core.sie4_parser import parse_sie4
from app.core.underwriting_engine import evaluate_underwriting, underwrite_sie_data
from app.core.verification import VerificationBundle
from app.db.store import SQLiteStore
from app.integrations.external_checks import (
    fetch_bureau_snapshot,
    fetch_psd2_bank_snapshot,
    fetch_sandbox_fortnox_ar,
)

router = APIRouter(prefix="/api/underwrite", tags=["underwriting"])

DEMO_FIXTURES: dict[str, dict[str, str]] = {
    "healthy_saas": {
        "id": "healthy_saas",
        "filename": "healthy_saas_ab.se",
        "label": "NordicFlow SaaS AB",
        "tag": "APPROVED · AA",
        "description": "High solidity (~58%), quick ratio ~242%, clean 1630 tax account, PSD2 matched, Altman Z'' > 4.0.",
    },
    "liquidity_strain": {
        "id": "liquidity_strain",
        "filename": "liquidity_strain_bygg_ab.se",
        "label": "SveaBygg Entreprenad AB",
        "tag": "REVIEW · B",
        "description": "Profitable on paper, Q4 AP surge (+66%), AR concentration 58%, >60d overdue AR, Joint Signatory.",
    },
    "tax_kbr_distress": {
        "id": "tax_kbr_distress",
        "filename": "tax_kbr_distress_ab.se",
        "label": "SnabbHandel Retail AB",
        "tag": "DECLINED · D",
        "description": "Equity eroded below 50% of 2081 Aktiekapital (KBR), unpaid 1630/2650/2710 tax arrears & Kronofogden.",
    },
    "fraud_cash_mismatch": {
        "id": "fraud_cash_mismatch",
        "filename": "fraud_cash_mismatch_ab.se",
        "label": "SkuggTech Konsult AB",
        "tag": "FRAUD KO · D",
        "description": "Healthy SIE4 on paper, caught by PSD2 cash tampering vs BAS 1930 & ABL 21:1 shareholder loan (1680).",
    },
}


class SimulateRequest(BaseModel):
    audit_id: str
    revenue_shock_pct: float = Field(default=0.0, ge=-50.0, le=20.0)
    st_debt_shock_pct: float = Field(default=0.0, ge=0.0, le=50.0)
    policy_cap_pct: float = Field(default=100.0, ge=10.0, le=200.0)
    product_type: ProductType | None = None


def _get_store(request: Request) -> SQLiteStore:
    return request.app.state.store


@router.get("/demos")
async def list_demos() -> list[dict[str, str]]:
    """List available synthetic Swedish SIE4 demo companies."""
    return list(DEMO_FIXTURES.values())


@router.post("/upload", response_model=UnderwritingDecision)
async def upload_sie4(
    request: Request,
    file: UploadFile = File(...),
    product_type: ProductType = Query(default="CORPORATE_CARD"),
) -> UnderwritingDecision:
    """Ingest a raw Swedish SIE4 (.se / .si) file, underwrite deterministically, and persist audit log."""
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Uploaded SIE4 file is empty.")

    sie = parse_sie4(raw)
    decision = underwrite_sie_data(
        sie,
        data_source="FILE_UPLOAD",
        source_filename=file.filename or "uploaded.se",
        product_type=product_type,
        stress_params=StressParameters(policy_max_limit_sek=settings.policy_max_limit_sek),
    )
    store = _get_store(request)
    await store.save_audit(decision)
    return decision


@router.post("/demo/{demo_id}", response_model=UnderwritingDecision)
async def underwrite_demo(
    request: Request,
    demo_id: str,
    product_type: ProductType = Query(default="CORPORATE_CARD"),
) -> UnderwritingDecision:
    """Run one of the synthetic CP437 SIE4 fixtures through the exact production underwriting pipeline."""
    meta = DEMO_FIXTURES.get(demo_id)
    if not meta:
        raise HTTPException(
            status_code=404,
            detail=f"Unknown demo id '{demo_id}'. Valid options: {', '.join(DEMO_FIXTURES.keys())}",
        )

    fixture_path = settings.fixtures_dir / meta["filename"]
    if not fixture_path.exists():
        raise HTTPException(status_code=500, detail=f"Fixture file not found: {fixture_path}")

    raw = fixture_path.read_bytes()
    sie = parse_sie4(raw)

    verification_bundle: VerificationBundle | None = None
    if demo_id == "fraud_cash_mismatch":
        org = sie.header.org_nr
        bureau = fetch_bureau_snapshot(org, company_name=sie.header.company_name)
        verification_bundle = VerificationBundle(
            psd2=fetch_psd2_bank_snapshot(org_nr=org, sandbox_profile=demo_id),
            bureau=bureau,
            fortnox_ar=fetch_sandbox_fortnox_ar(org_nr=org, sandbox_profile=demo_id),
            signatory_authority=bureau.signatory_rule,
        )

    decision = underwrite_sie_data(
        sie,
        data_source="DEMO_FIXTURE",
        source_filename=meta["filename"],
        product_type=product_type,
        verification_bundle=verification_bundle,
        stress_params=StressParameters(policy_max_limit_sek=settings.policy_max_limit_sek),
    )
    store = _get_store(request)
    await store.save_audit(decision)
    return decision


@router.post("/simulate", response_model=UnderwritingDecision)
async def simulate_stress(request: Request, body: SimulateRequest) -> UnderwritingDecision:
    """Apply live revenue, short-term debt, policy-cap, and product formula shocks deterministically."""
    store = _get_store(request)
    base = await store.get_audit(body.audit_id)
    if base is None:
        raise HTTPException(status_code=404, detail=f"Audit record '{body.audit_id}' not found.")

    effective_product = body.product_type or base.product_type
    stress = StressParameters(
        revenue_shock_pct=body.revenue_shock_pct,
        st_debt_shock_pct=body.st_debt_shock_pct,
        policy_cap_pct=body.policy_cap_pct,
        policy_max_limit_sek=settings.policy_max_limit_sek,
    )
    is_stressed = (
        abs(body.revenue_shock_pct) > 1e-6
        or abs(body.st_debt_shock_pct) > 1e-6
        or abs(body.policy_cap_pct - 100.0) > 1e-6
        or effective_product != base.product_type
    )

    return evaluate_underwriting(
        statements=base.statements,
        encoding_detected=base.encoding_detected,
        sie4_sha256=base.sie4_sha256,
        total_vouchers=base.total_vouchers,
        unbalanced_vouchers=base.unbalanced_vouchers,
        max_voucher_diff=base.max_voucher_diff,
        parsing_anomalies=base.parsing_anomalies,
        data_source="SIMULATION" if is_stressed else base.data_source,
        source_filename=base.source_filename,
        product_type=effective_product,
        verification_bundle=base.verification_bundle,
        stress_params=stress,
        audit_id=base.audit_id,
    )


@router.get("/audits")
async def list_audits(request: Request, limit: int = 25) -> list[dict]:
    """Return recent immutable underwriting audit log records."""
    store = _get_store(request)
    return await store.list_audits(limit=min(max(limit, 1), 100))


@router.get("/audits/{audit_id}", response_model=UnderwritingDecision)
async def get_audit(request: Request, audit_id: str) -> UnderwritingDecision:
    """Fetch a historical underwriting decision by audit_id."""
    store = _get_store(request)
    decision = await store.get_audit(audit_id)
    if decision is None:
        raise HTTPException(status_code=404, detail=f"Audit record '{audit_id}' not found.")
    return decision
