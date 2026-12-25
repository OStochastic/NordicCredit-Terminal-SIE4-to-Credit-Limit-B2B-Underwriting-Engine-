"""Deterministic institutional credit ratio and Altman Z''-score calculator."""

from __future__ import annotations

from app.core.models import AltmanZBreakdown, CreditRatios, FinancialStatements


def compute_credit_ratios(
    statements: FinancialStatements,
    *,
    overdue_60d_ar_sek: float = 0.0,
) -> CreditRatios:
    """Compute Swedish institutional credit ratios and Altman Z''-score from FinancialStatements.

    When Fortnox /3/invoices reports overdue (>60d) accounts receivable, `overdue_60d_ar_sek`
    is deducted from liquid current assets when computing adjusted Kassalikviditet (Quick Ratio).
    """
    bs = statements.balance_sheet
    pl = statements.income_statement
    months = max(statements.months_covered, 1.0)
    annualize_factor = 12.0 / months

    overdue_deduction = round(max(overdue_60d_ar_sek, 0.0), 2)

    # 1. Kassalikviditet (Quick Ratio) = (Current Assets - Inventory - Overdue >60d AR) / ST Liabilities (%)
    quick_assets = max(bs.total_current_assets - bs.inventory - overdue_deduction, 0.0)
    if bs.total_short_term_liabilities > 0.01:
        quick_ratio_pct: float | None = round(
            (quick_assets / bs.total_short_term_liabilities) * 100.0, 2
        )
    else:
        quick_ratio_pct = None

    # 2. Soliditet (Equity Ratio) = Adjusted Equity / Total Assets (%)
    if bs.total_assets > 0.01:
        solidity_pct = round((bs.adjusted_equity / bs.total_assets) * 100.0, 2)
    else:
        solidity_pct = 0.0

    # 3. Skuldsättningsgrad (Debt-to-Equity) = Adjusted Total Liabilities / Adjusted Equity
    if bs.adjusted_equity > 0.01:
        debt_to_equity: float | None = round(
            bs.adjusted_total_liabilities / bs.adjusted_equity, 2
        )
    else:
        debt_to_equity = None

    # 4. Räntetäckningsgrad (ICR) = (EBIT + Financial Income) / abs(Financial Expenses)
    # Zero interest expense is cleanly returned as None ("Debt-free")
    if abs(pl.financial_expenses) >= 0.01:
        icr: float | None = round(
            (pl.ebit + pl.financial_income) / abs(pl.financial_expenses), 2
        )
    else:
        icr = None

    # 5. Revenue, Margins, Monthly Burn, and Runway
    rev_base = pl.net_revenue if pl.net_revenue > 0.01 else pl.total_operating_income
    ebitda_margin_pct: float | None = (
        round((pl.ebitda / rev_base) * 100.0, 2) if rev_base > 0.01 else None
    )
    gross_margin_pct: float | None = (
        round((pl.gross_profit / rev_base) * 100.0, 2) if rev_base > 0.01 else None
    )

    monthly_avg_revenue = round(rev_base / months, 2)
    monthly_avg_opex = round((pl.opex + pl.personnel_costs) / months, 2)

    # Operating cash flow proxy: EBITDA + Financial Income - Financial Expenses
    operating_cash_surplus = pl.ebitda + pl.financial_income - pl.financial_expenses
    if operating_cash_surplus < -0.01:
        monthly_avg_burn = round(abs(operating_cash_surplus) / months, 2)
        cash_runway_months: float | None = round(
            max(bs.cash_and_bank, 0.0) / monthly_avg_burn, 2
        )
    else:
        monthly_avg_burn = 0.0
        cash_runway_months = None

    cash_to_opex: float | None = (
        round(bs.cash_and_bank / monthly_avg_opex, 2)
        if monthly_avg_opex > 0.01
        else None
    )

    equity_to_share_cap_pct: float | None = (
        round((bs.adjusted_equity / bs.share_capital) * 100.0, 2)
        if bs.share_capital > 0.01
        else None
    )

    # 6. Altman Z''-Score (Private / Non-Manufacturing Model)
    # Z'' = 6.56*X1 + 3.26*X2 + 6.72*X3 + 1.05*X4
    if bs.total_assets > 0.01:
        working_capital = bs.total_current_assets - bs.total_short_term_liabilities
        x1 = working_capital / bs.total_assets
        retained_earnings = bs.adjusted_equity - bs.share_capital
        x2 = retained_earnings / bs.total_assets
        annualized_ebit = pl.ebit * annualize_factor
        x3 = annualized_ebit / bs.total_assets
        if bs.adjusted_total_liabilities > 0.01:
            x4 = bs.adjusted_equity / bs.adjusted_total_liabilities
        else:
            x4 = 10.0 if bs.adjusted_equity >= 0 else -10.0
    else:
        x1 = x2 = x3 = x4 = 0.0

    z_score = 6.56 * x1 + 3.26 * x2 + 6.72 * x3 + 1.05 * x4
    if z_score > 2.60:
        zone = "SAFE"
    elif z_score >= 1.10:
        zone = "GREY"
    else:
        zone = "DISTRESS"

    altman = AltmanZBreakdown(
        x1_working_capital_ta=round(x1, 4),
        x2_retained_earnings_ta=round(x2, 4),
        x3_ebit_ta=round(x3, 4),
        x4_equity_liabilities=round(x4, 4),
        z_double_prime=round(z_score, 2),
        zone=zone,
    )

    return CreditRatios(
        quick_ratio_pct=quick_ratio_pct,
        overdue_60d_ar_deducted_sek=overdue_deduction,
        solidity_pct=solidity_pct,
        debt_to_equity=debt_to_equity,
        interest_coverage_ratio=icr,
        ebitda=round(pl.ebitda, 2),
        ebitda_margin_pct=ebitda_margin_pct,
        gross_margin_pct=gross_margin_pct,
        monthly_avg_revenue=monthly_avg_revenue,
        monthly_avg_opex=monthly_avg_opex,
        monthly_avg_burn=monthly_avg_burn,
        cash_runway_months=cash_runway_months,
        cash_to_monthly_opex_ratio=cash_to_opex,
        equity_to_share_capital_pct=equity_to_share_cap_pct,
        altman_z=altman,
    )
