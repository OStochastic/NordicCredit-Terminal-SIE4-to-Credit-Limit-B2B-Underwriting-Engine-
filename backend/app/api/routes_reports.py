"""Credit Memo export routes: JSON, print-ready HTML, and WeasyPrint PDF."""

from __future__ import annotations

import re

from fastapi import APIRouter, HTTPException, Query, Request, Response
from fastapi.responses import HTMLResponse, JSONResponse

from app.config import settings
from app.core.models import StressParameters, UnderwritingDecision
from app.core.report_generator import render_credit_memo_html, render_credit_memo_pdf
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
) -> UnderwritingDecision:
    base = await request.app.state.store.get_audit(audit_id)
    if base is None:
        raise HTTPException(status_code=404, detail=f"Audit record '{audit_id}' not found.")

    if (
        abs(revenue_shock_pct) < 1e-6
        and abs(st_debt_shock_pct) < 1e-6
        and abs(policy_cap_pct - 100.0) < 1e-6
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
        total_vouchers=base.total_vouchers,
        unbalanced_vouchers=base.unbalanced_vouchers,
        max_voucher_diff=base.max_voucher_diff,
        parsing_anomalies=base.parsing_anomalies,
        data_source="SIMULATION",
        source_filename=base.source_filename,
        stress_params=stress,
        audit_id=base.audit_id,
    )


@router.get("/{audit_id}/json")
async def export_json_memo(
    request: Request,
    audit_id: str,
    revenue_shock_pct: float = Query(default=0.0, ge=-50.0, le=20.0),
    st_debt_shock_pct: float = Query(default=0.0, ge=0.0, le=50.0),
    policy_cap_pct: float = Query(default=100.0, ge=10.0, le=200.0),
) -> JSONResponse:
    """Download structured UnderwritingDecision JSON Credit Memo."""
    decision = await _resolve_decision(
        request, audit_id, revenue_shock_pct, st_debt_shock_pct, policy_cap_pct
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
    revenue_shock_pct: float = Query(default=0.0, ge=-50.0, le=20.0),
    st_debt_shock_pct: float = Query(default=0.0, ge=0.0, le=50.0),
    policy_cap_pct: float = Query(default=100.0, ge=10.0, le=200.0),
) -> HTMLResponse:
    """Render institutional print-ready HTML Credit Memo."""
    decision = await _resolve_decision(
        request, audit_id, revenue_shock_pct, st_debt_shock_pct, policy_cap_pct
    )
    html = render_credit_memo_html(decision)
    return HTMLResponse(content=html)


@router.get("/{audit_id}/pdf")
async def export_pdf_memo(
    request: Request,
    audit_id: str,
    revenue_shock_pct: float = Query(default=0.0, ge=-50.0, le=20.0),
    st_debt_shock_pct: float = Query(default=0.0, ge=0.0, le=50.0),
    policy_cap_pct: float = Query(default=100.0, ge=10.0, le=200.0),
) -> Response:
    """Download institutional PDF Credit Memo generated via WeasyPrint (HTML fallback if unavailable)."""
    decision = await _resolve_decision(
        request, audit_id, revenue_shock_pct, st_debt_shock_pct, policy_cap_pct
    )
    slug = _safe_slug(decision)
    pdf_bytes = render_credit_memo_pdf(decision)
    if pdf_bytes is not None:
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="credit_memo_{slug}.pdf"'},
        )
    # Graceful print-ready HTML fallback
    html = render_credit_memo_html(decision)
    return HTMLResponse(
        content=html,
        headers={
            "X-PDF-Fallback": "html",
            "Content-Disposition": f'attachment; filename="credit_memo_{slug}.html"',
        },
    )
