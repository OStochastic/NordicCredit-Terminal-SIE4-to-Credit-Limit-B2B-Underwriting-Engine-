"""Credit Memo export routes: structured JSON and print-ready bilingual A4 HTML."""

from __future__ import annotations

import re

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import HTMLResponse, JSONResponse

from app.config import settings
from app.core.models import (
    CreditApplicationDetail,
    ProductType,
    StressParameters,
    UnderwritingDecision,
)
from app.core.report_generator import render_credit_memo_html
from app.core.underwriting_engine import evaluate_underwriting

router = APIRouter(prefix="/api/reports", tags=["reports"])


def _safe_slug(decision: UnderwritingDecision) -> str:
    raw = decision.statements.org_nr or decision.statements.company_name or decision.audit_id[:8]
    return re.sub(r"[^A-Za-z0-9_-]+", "_", raw).strip("_") or "credit_memo"


async def _resolve_decision(
    request: Request,
    audit_id: str,
    revenue_shock_pct: float,
    st_debt_shock_pct: float,
    policy_cap_pct: float,
    product_type: ProductType | None = None,
) -> UnderwritingDecision:
    base = await request.app.state.store.get_audit(audit_id)
    if base is None:
        raise HTTPException(status_code=404, detail=f"Audit record '{audit_id}' not found.")

    effective_product = product_type or base.product_type
    if (
        abs(revenue_shock_pct) < 1e-6
        and abs(st_debt_shock_pct) < 1e-6
        and abs(policy_cap_pct - 100.0) < 1e-6
        and effective_product == base.product_type
    ):
        return base

    stress = StressParameters(
        revenue_shock_pct=revenue_shock_pct,
        st_debt_shock_pct=st_debt_shock_pct,
        policy_cap_pct=policy_cap_pct,
        policy_max_limit_sek=settings.policy_max_limit_sek,
    )
    return evaluate_underwriting(
        statements=base.statements,
        encoding_detected=base.encoding_detected,
        sie4_sha256=base.sie4_sha256,
        total_vouchers=base.total_vouchers,
        unbalanced_vouchers=base.unbalanced_vouchers,
        max_voucher_diff=base.max_voucher_diff,
        parsing_anomalies=base.parsing_anomalies,
        data_source="SIMULATION",
        source_filename=base.source_filename,
        product_type=effective_product,
        verification_bundle=base.verification_bundle,
        stress_params=stress,
        audit_id=base.audit_id,
    )


async def _resolve_application_context(
    request: Request,
    application_id: str | None,
) -> CreditApplicationDetail | None:
    if not application_id:
        return None
    from app.api.routes_applications import build_application_detail

    store = request.app.state.store
    row = await store.get_application_row(application_id)
    if row is None:
        return None
    summary, blobs = row
    return await build_application_detail(store, summary, blobs=blobs)


@router.get("/{audit_id}/json")
async def export_json_memo(
    request: Request,
    audit_id: str,
    revenue_shock_pct: float = Query(default=0.0, ge=-50.0, le=20.0),
    st_debt_shock_pct: float = Query(default=0.0, ge=0.0, le=50.0),
    policy_cap_pct: float = Query(default=100.0, ge=10.0, le=200.0),
    product_type: ProductType | None = Query(default=None),
) -> JSONResponse:
    """Download structured UnderwritingDecision JSON Credit Memo with SHA-256 audit hashes."""
    decision = await _resolve_decision(
        request, audit_id, revenue_shock_pct, st_debt_shock_pct, policy_cap_pct, product_type
    )
    slug = _safe_slug(decision)
    return JSONResponse(
        content=decision.model_dump(mode="json"),
        headers={"Content-Disposition": f'attachment; filename="credit_memo_{slug}.json"'},
    )


@router.get("/{audit_id}/html", response_class=HTMLResponse)
async def export_html_memo(
    request: Request,
    audit_id: str,
    application_id: str | None = Query(default=None),
    download: bool = Query(default=False),
    revenue_shock_pct: float = Query(default=0.0, ge=-50.0, le=20.0),
    st_debt_shock_pct: float = Query(default=0.0, ge=0.0, le=50.0),
    policy_cap_pct: float = Query(default=100.0, ge=10.0, le=200.0),
    product_type: ProductType | None = Query(default=None),
) -> HTMLResponse:
    """Render institutional print-ready bilingual A4 HTML Credit Memo."""
    decision = await _resolve_decision(
        request, audit_id, revenue_shock_pct, st_debt_shock_pct, policy_cap_pct, product_type
    )
    application = await _resolve_application_context(request, application_id)
    html = render_credit_memo_html(decision, application=application)
    headers: dict[str, str] = {"X-Render-Mode": "print-ready-html"}
    if download:
        slug = _safe_slug(decision)
        headers["Content-Disposition"] = f'attachment; filename="credit_memo_{slug}.html"'
    return HTMLResponse(content=html, headers=headers)


@router.get("/{audit_id}/pdf", response_class=HTMLResponse)
async def export_print_ready_pdf_memo(
    request: Request,
    audit_id: str,
    application_id: str | None = Query(default=None),
    revenue_shock_pct: float = Query(default=0.0, ge=-50.0, le=20.0),
    st_debt_shock_pct: float = Query(default=0.0, ge=0.0, le=50.0),
    policy_cap_pct: float = Query(default=100.0, ge=10.0, le=200.0),
    product_type: ProductType | None = Query(default=None),
) -> HTMLResponse:
    """Serve print-ready HTML Credit Memo with auto-print dialog support (zero native WeasyPrint deps)."""
    decision = await _resolve_decision(
        request, audit_id, revenue_shock_pct, st_debt_shock_pct, policy_cap_pct, product_type
    )
    application = await _resolve_application_context(request, application_id)
    html = render_credit_memo_html(decision, application=application, auto_print=True)
    return HTMLResponse(
        content=html,
        headers={"X-Render-Mode": "print-ready-html"},
    )
