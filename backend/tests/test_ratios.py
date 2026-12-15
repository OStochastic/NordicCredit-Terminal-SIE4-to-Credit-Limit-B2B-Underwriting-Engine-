"""Unit tests verifying credit ratios and Altman Z''-score against hand-calculated values."""

from __future__ import annotations

import pytest

from app.core.models import BalanceSheet, FinancialStatements, IncomeStatement
from app.core.ratios import compute_credit_ratios


def test_hand_calculated_ratios_and_altman_z() -> None:
    """Verify every ratio and Altman Z'' term against exact closed-form hand calculations."""
    # Constructed balanced company:
    # Total Assets = 2,000,000 (Fixed 600k + Inventory 200k + AR 500k + Cash 700k -> Current = 1,400k)
    # Adjusted Equity = 1,000,000 (Share Capital 200k + Retained/Other 800k)
    # Adjusted Total Liabilities = 1,000,000 (LT 300k + ST 700k)
    # Revenue = 4,800,000/yr (400k/mo), OPEX+Personnel = 2,400,000/yr (200k/mo)
    # EBITDA = 600,000, D&A = 100,000 -> EBIT = 500,000
    # Financial Income = 20,000, Financial Expenses = 100,000
    bs = BalanceSheet(
        fixed_assets=600_000.0,
        inventory=200_000.0,
        accounts_receivable=500_000.0,
        cash_and_bank=700_000.0,
        total_current_assets=1_400_000.0,
        total_assets=2_000_000.0,
        share_capital=200_000.0,
        retained_earnings_and_other_equity=800_000.0,
        reported_equity=1_000_000.0,
        adjusted_equity=1_000_000.0,
        long_term_liabilities=300_000.0,
        total_short_term_liabilities=700_000.0,
        reported_total_liabilities=1_000_000.0,
        adjusted_total_liabilities=1_000_000.0,
        total_equity_and_liabilities=2_000_000.0,
    )
    pl = IncomeStatement(
        net_revenue=4_800_000.0,
        total_operating_income=4_800_000.0,
        cogs=1_800_000.0,
        gross_profit=3_000_000.0,
        opex=1_000_000.0,
        personnel_costs=1_400_000.0,
        depreciation_amortization=100_000.0,
        ebitda=600_000.0,
        ebit=500_000.0,
        financial_income=20_000.0,
        financial_expenses=100_000.0,
        net_income=334_000.0,
    )
    stmts = FinancialStatements(
        company_name="HandCalc AB",
        org_nr="556123-4567",
        months_covered=12.0,
        balance_sheet=bs,
        income_statement=pl,
    )

    ratios = compute_credit_ratios(stmts)

    # Quick Ratio = (1,400,000 - 200,000) / 700,000 * 100 = 171.43%
    assert ratios.quick_ratio_pct == pytest.approx(171.43, abs=0.01)
    # Solidity = 1,000,000 / 2,000,000 * 100 = 50.0%
    assert ratios.solidity_pct == pytest.approx(50.0, abs=0.01)
    # Debt/Equity = 1,000,000 / 1,000,000 = 1.00
    assert ratios.debt_to_equity == pytest.approx(1.0, abs=0.01)
    # ICR = (500,000 + 20,000) / 100,000 = 5.20
    assert ratios.interest_coverage_ratio == pytest.approx(5.20, abs=0.01)
    # EBITDA Margin = 600,000 / 4,800,000 * 100 = 12.5%
    assert ratios.ebitda_margin_pct == pytest.approx(12.5, abs=0.01)
    # Monthly Avg Rev = 400k, OPEX = 200k, Cash/OPEX = 3.5x, Zero burn -> Runway None
    assert ratios.monthly_avg_revenue == 400_000.0
    assert ratios.monthly_avg_opex == 200_000.0
    assert ratios.cash_to_monthly_opex_ratio == 3.5
    assert ratios.monthly_avg_burn == 0.0
    assert ratios.cash_runway_months is None

    # Altman Z'':
    # X1 = (1,400k - 700k) / 2,000k = 0.35
    # X2 = (1,000k - 200k) / 2,000k = 0.40
    # X3 = 500k / 2,000k = 0.25
    # X4 = 1,000k / 1,000k = 1.00
    # Z'' = 6.56*0.35 + 3.26*0.40 + 6.72*0.25 + 1.05*1.00 = 2.296 + 1.304 + 1.68 + 1.05 = 6.33
    assert ratios.altman_z.x1_working_capital_ta == pytest.approx(0.35, abs=1e-4)
    assert ratios.altman_z.x2_retained_earnings_ta == pytest.approx(0.40, abs=1e-4)
    assert ratios.altman_z.x3_ebit_ta == pytest.approx(0.25, abs=1e-4)
    assert ratios.altman_z.x4_equity_liabilities == pytest.approx(1.00, abs=1e-4)
    assert ratios.altman_z.z_double_prime == pytest.approx(6.33, abs=0.01)
    assert ratios.altman_z.zone == "SAFE"


def test_debt_free_icr_and_cash_burn_runway() -> None:
    bs = BalanceSheet(
        cash_and_bank=300_000.0,
        total_current_assets=400_000.0,
        total_assets=500_000.0,
        share_capital=100_000.0,
        adjusted_equity=300_000.0,
        total_short_term_liabilities=200_000.0,
        adjusted_total_liabilities=200_000.0,
        total_equity_and_liabilities=500_000.0,
    )
    pl = IncomeStatement(
        net_revenue=600_000.0,
        total_operating_income=600_000.0,
        opex=480_000.0,
        personnel_costs=720_000.0,
        ebitda=-600_000.0,
        ebit=-600_000.0,
        financial_expenses=0.0,
    )
    stmts = FinancialStatements(
        company_name="BurnStartup AB",
        org_nr="559000-1111",
        months_covered=12.0,
        balance_sheet=bs,
        income_statement=pl,
    )
    ratios = compute_credit_ratios(stmts)
    assert ratios.interest_coverage_ratio is None  # Debt-free handled cleanly
    assert ratios.monthly_avg_burn == 50_000.0
    assert ratios.cash_runway_months == 6.0
