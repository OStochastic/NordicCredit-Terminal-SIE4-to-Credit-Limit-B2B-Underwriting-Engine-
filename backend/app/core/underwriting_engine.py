"""Deterministic B2B corporate card underwriting rules engine and credit limit calculator.

100% deterministic, stateless, and I/O-free:
- Every Knock-Out rule, Soft Flag haircut, Risk Grade, and SEK of monthly credit limit
  is directly traceable to explicit BAS chart-of-accounts figures and institutional thresholds.
"""

from __future__ import annotations

import math
from datetime import datetime, timezone
from typing import Literal
from uuid import uuid4

from app.core.bas_mapper import map_sie_to_statements
from app.core.models import (
    CreditRatios,
    FinancialStatements,
    LimitWaterfallStep,
    ParsingAnomaly,
    RuleEvaluation,
    SIEData,
    StressParameters,
    UnderwritingDecision,
)
from app.core.ratios import compute_credit_ratios

GRADE_MULTIPLIERS: dict[str, float] = {
    "AAA": 1.00,
    "AA": 0.90,
    "A": 0.75,
    "B": 0.50,
    "C": 0.25,
    "D": 0.00,
}

LIMIT_ROUNDING_INCREMENT_SEK = 5_000


def _fmt_sek(amount: float) -> str:
    return f"{amount:,.0f} SEK".replace(",", " ")


def apply_stress_to_statements(
    statements: FinancialStatements,
    stress: StressParameters,
) -> FinancialStatements:
    """Return a deterministically stressed copy of FinancialStatements while preserving BR balance."""
    if abs(stress.revenue_shock_pct) < 1e-6 and abs(stress.st_debt_shock_pct) < 1e-6:
        return statements.model_copy(deep=True)

    stressed = statements.model_copy(deep=True)
    bs = stressed.balance_sheet
    pl = stressed.income_statement

    # 1. Revenue Shock (-50% to +20%): scales Net Revenue & variable COGS;
    #    Gross Margin delta impacts EBIT, EBITDA, Net Income, Cash (or ST debt if cash floors at 0), and Equity.
    if abs(stress.revenue_shock_pct) >= 1e-6:
        rev_factor = stress.revenue_shock_pct / 100.0
        delta_rev = round(pl.net_revenue * rev_factor, 2)
        delta_cogs = round(pl.cogs * rev_factor, 2)
        delta_gross_profit = round(delta_rev - delta_cogs, 2)

        pl.net_revenue = round(max(pl.net_revenue + delta_rev, 0.0), 2)
        pl.total_operating_income = round(pl.net_revenue + pl.other_operating_income, 2)
        pl.cogs = round(max(pl.cogs + delta_cogs, 0.0), 2)
        pl.gross_profit = round(pl.total_operating_income - pl.cogs, 2)
        pl.ebitda = round(pl.gross_profit - pl.opex - pl.personnel_costs - pl.other_operating_expenses, 2)
        pl.ebit = round(pl.ebitda - pl.depreciation_amortization, 2)
        pl.profit_before_appropriations = round(pl.ebit + pl.financial_income - pl.financial_expenses, 2)
        pl.net_income = round(pl.profit_before_appropriations + pl.appropriations - pl.income_tax, 2)

        # Flow operating shock through Cash & Equity (keeping Assets == Equity + Liabilities)
        if bs.cash_and_bank + delta_gross_profit >= 0.0:
            bs.cash_and_bank = round(bs.cash_and_bank + delta_gross_profit, 2)
        else:
            # Cash exhausts to 0; remaining deficit becomes short-term liquidity bridge liability
            cash_drop = bs.cash_and_bank
            st_bridge = abs(delta_gross_profit) - cash_drop
            bs.cash_and_bank = 0.0
            bs.other_short_term_liabilities = round(bs.other_short_term_liabilities + st_bridge, 2)

        bs.retained_earnings_and_other_equity = round(
            bs.retained_earnings_and_other_equity + delta_gross_profit, 2
        )

        # Update monthly series revenue proportionally for charts
        for pt in stressed.monthly_series:
            pt.revenue = round(max(pt.revenue * (1.0 + rev_factor), 0.0), 2)
            pt.ending_cash = round(max(pt.ending_cash + (delta_gross_profit / max(len(stressed.monthly_series), 1)), 0.0), 2)

    # 2. Short-Term Debt Shock (0% to +50%): simulates unrecorded short-term supplier/accrued liabilities
    #    eroding equity (expense/payable shock), directly stressing Liquidity, Solidity, and Altman Z''.
    if abs(stress.st_debt_shock_pct) >= 1e-6:
        debt_factor = stress.st_debt_shock_pct / 100.0
        delta_st_debt = round(bs.total_short_term_liabilities * debt_factor, 2)
        bs.accounts_payable = round(bs.accounts_payable + delta_st_debt, 2)
        bs.retained_earnings_and_other_equity = round(
            bs.retained_earnings_and_other_equity - delta_st_debt, 2
        )

        if stressed.st_debt_3m_growth_pct is not None:
            stressed.st_debt_3m_growth_pct = round(
                stressed.st_debt_3m_growth_pct + stress.st_debt_shock_pct, 2
            )
        for idx, pt in enumerate(stressed.monthly_series):
            # Ramp debt shock across Q4 / trailing months
            weight = (idx + 1) / max(len(stressed.monthly_series), 1)
            pt.ending_short_term_debt = round(pt.ending_short_term_debt + delta_st_debt * weight, 2)

    # Recompute all Balance Sheet totals deterministically
    bs.total_current_assets = round(
        bs.inventory
        + bs.accounts_receivable
        + bs.tax_account_asset
        + bs.other_short_term_receivables
        + bs.cash_and_bank,
        2,
    )
    bs.total_assets = round(bs.fixed_assets + bs.total_current_assets, 2)
    bs.reported_equity = round(
        bs.share_capital + bs.retained_earnings_and_other_equity + bs.unclosed_net_income,
        2,
    )
    bs.adjusted_equity = round(bs.reported_equity + bs.untaxed_reserves_equity_part, 2)
    bs.tax_vat_payroll_total = round(
        bs.vat_payroll_tax_liabilities + bs.tax_account_liability_1630, 2
    )
    bs.total_short_term_liabilities = round(
        bs.accounts_payable + bs.tax_vat_payroll_total + bs.other_short_term_liabilities, 2
    )
    bs.reported_total_liabilities = round(
        bs.provisions + bs.long_term_liabilities + bs.total_short_term_liabilities, 2
    )
    bs.adjusted_total_liabilities = round(
        bs.reported_total_liabilities + bs.untaxed_reserves_deferred_tax_part, 2
    )
    bs.total_equity_and_liabilities = round(
        bs.adjusted_equity + bs.adjusted_total_liabilities, 2
    )
    bs.balance_check_diff = round(bs.total_assets - bs.total_equity_and_liabilities, 2)

    return stressed


def _evaluate_rules(
    statements: FinancialStatements,
    ratios: CreditRatios,
    unbalanced_vouchers: int,
    max_voucher_diff: float,
) -> list[RuleEvaluation]:
    """Evaluate all Hard-Stop (Knock-Out) and Soft-Flag rules deterministically."""
    bs = statements.balance_sheet
    rules: list[RuleEvaluation] = []

    # ------------------------------------------------------------------
    # HARD STOPS (KNOCK-OUTS)
    # ------------------------------------------------------------------

    # 1. KO_KBR_RISK: Adjusted Equity < 50% of Share Capital (2081) (ABL 25 kap. 13 §)
    half_share_cap = 0.50 * bs.share_capital
    kbr_triggered = bs.share_capital > 0.01 and bs.adjusted_equity < half_share_cap
    eq_pct_of_cap = (
        f"{ratios.equity_to_share_capital_pct:.1f}%"
        if ratios.equity_to_share_capital_pct is not None
        else "N/A"
    )
    rules.append(
        RuleEvaluation(
            code="KO_KBR_RISK",
            category="HARD_STOP",
            triggered=kbr_triggered,
            severity="CRITICAL",
            title="Control Balance Sheet Trigger (ABL 25:13)",
            title_sv="Kontrollbalansräkning (ABL 25 kap. 13 §)",
            rationale_en=(
                f"Adjusted Equity ({_fmt_sek(bs.adjusted_equity)}) is below 50% of Share Capital "
                f"({_fmt_sek(bs.share_capital)}, threshold {_fmt_sek(half_share_cap)}), triggering mandatory "
                "control balance sheet (KBR) and personal board liability risk under Swedish Companies Act."
                if kbr_triggered
                else f"Adjusted Equity ({_fmt_sek(bs.adjusted_equity)}, {eq_pct_of_cap} of Share Capital) "
                f"comfortably exceeds the 50% ABL 25:13 statutory floor ({_fmt_sek(half_share_cap)})."
            ),
            rationale_sv=(
                f"Justerat eget kapital ({_fmt_sek(bs.adjusted_equity)}) understiger halva aktiekapitalet "
                f"({_fmt_sek(half_share_cap)}). Skyldighet att upprätta kontrollbalansräkning enligt ABL 25 kap. 13 §."
                if kbr_triggered
                else f"Justerat eget kapital ({eq_pct_of_cap} av aktiekapitalet) överstiger 50 %-gränsen."
            ),
            bas_accounts=["2081", "2080-2099", "2100-2199"],
            observed_value=f"{eq_pct_of_cap} ({_fmt_sek(bs.adjusted_equity)})",
            threshold=">= 50.0% of Share Capital (2081)",
            haircut_pct=100.0 if kbr_triggered else 0.0,
        )
    )

    # 2. KO_TAX_ARREARS: Severe Skattekonto debt (1630 credit > 15% monthly rev)
    #    OR elevated VAT/Payroll liabilities (2650+2710+2730 > 35% quarterly rev)
    monthly_rev = ratios.monthly_avg_revenue
    quarterly_rev = monthly_rev * 3.0
    credit_1630 = bs.tax_account_liability_1630  # > 0 when 1630 has credit (negative) balance
    vat_payroll_core = (
        statements.vat_2650_liability
        + statements.payroll_tax_2710_liability
        + statements.social_fees_2730_liability
    )

    thresh_1630 = 0.15 * monthly_rev
    thresh_2650_2730 = 0.35 * quarterly_rev

    cond_1630 = credit_1630 > 0.01 and (
        monthly_rev <= 0.01 or credit_1630 > thresh_1630
    )
    cond_vat_payroll = vat_payroll_core > 0.01 and (
        quarterly_rev > 0.01 and vat_payroll_core > thresh_2650_2730
    )
    tax_arrears_triggered = cond_1630 or cond_vat_payroll

    pct_1630 = (credit_1630 / monthly_rev * 100.0) if monthly_rev > 0.01 else 0.0
    pct_vat_payroll = (vat_payroll_core / quarterly_rev * 100.0) if quarterly_rev > 0.01 else 0.0

    rules.append(
        RuleEvaluation(
            code="KO_TAX_ARREARS",
            category="HARD_STOP",
            triggered=tax_arrears_triggered,
            severity="CRITICAL",
            title="Severe Tax & Payroll Arrears (Skatteverket)",
            title_sv="Skatteskulder & förfallna arbetsgivaravgifter",
            rationale_en=(
                f"Critical Swedish Tax Agency exposure detected: 1630 Skattekonto debt = {_fmt_sek(credit_1630)} "
                f"({pct_1630:.1f}% of monthly revenue, limit 15%) and 2650/2710/2730 VAT & payroll liabilities = "
                f"{_fmt_sek(vat_payroll_core)} ({pct_vat_payroll:.1f}% of quarterly revenue, limit 35%)."
                if tax_arrears_triggered
                else f"Tax account 1630 is clean ({_fmt_sek(statements.tax_account_1630_raw)}) and VAT/payroll "
                f"liabilities ({_fmt_sek(vat_payroll_core)}, {pct_vat_payroll:.1f}% of quarterly revenue) are within normal filing cycles."
            ),
            rationale_sv=(
                f"Allvarlig skatteskuld på skattekonto 1630 ({_fmt_sek(credit_1630)}, {pct_1630:.1f}% av månadsoms.) "
                f"och/eller ackumulerad moms/källskatt/arbetsgivaravgifter 2650/2710/2730 ({_fmt_sek(vat_payroll_core)}, "
                f"{pct_vat_payroll:.1f}% av kvartalsoms.)."
                if tax_arrears_triggered
                else f"Skattekonto 1630 ({_fmt_sek(statements.tax_account_1630_raw)}) samt 2650/2710/2730 ({pct_vat_payroll:.1f}% av kvartalsoms.) är utan anmärkning."
            ),
            bas_accounts=["1630", "2650", "2710", "2730"],
            observed_value=f"1630 debt: {_fmt_sek(credit_1630)} ({pct_1630:.1f}%) | 2650/2710/2730: {pct_vat_payroll:.1f}%",
            threshold="1630 debt <= 15% mo. rev AND 2650+2710+2730 <= 35% qtr. rev",
            haircut_pct=100.0 if tax_arrears_triggered else 0.0,
        )
    )

    # 3. KO_BOOKKEEPING_INTEGRITY: Unbalanced vouchers OR Total Assets <= 0
    integrity_triggered = unbalanced_vouchers > 0 or bs.total_assets <= 0.0
    rules.append(
        RuleEvaluation(
            code="KO_BOOKKEEPING_INTEGRITY",
            category="HARD_STOP",
            triggered=integrity_triggered,
            severity="CRITICAL",
            title="Bookkeeping & Trial Balance Integrity",
            title_sv="Bokföringsintegritet & balanskontroll",
            rationale_en=(
                f"SIE4 integrity violation: {unbalanced_vouchers} unbalanced #VER voucher(s) detected "
                f"(max diff {_fmt_sek(max_voucher_diff)}) or non-positive Total Assets ({_fmt_sek(bs.total_assets)})."
                if integrity_triggered
                else f"All #VER vouchers balance within 0.01 SEK (max diff {max_voucher_diff:.2f} SEK) "
                f"and Balance Sheet balances (Assets = {_fmt_sek(bs.total_assets)}, diff {bs.balance_check_diff:.2f} SEK)."
            ),
            rationale_sv=(
                f"Bristande bokföringsintegritet: {unbalanced_vouchers} obalanserade verifikationer "
                f"(max diff {max_voucher_diff:.2f} SEK) eller balansomslutning <= 0 SEK."
                if integrity_triggered
                else f"Samtliga verifikationer balanserar (diff {max_voucher_diff:.2f} SEK) och balansomslutningen är verifierad."
            ),
            bas_accounts=["1000-1999", "2000-2999", "#VER"],
            observed_value=f"Unbalanced: {unbalanced_vouchers} | Assets: {_fmt_sek(bs.total_assets)}",
            threshold="0 unbalanced vouchers AND Total Assets > 0 SEK",
            haircut_pct=100.0 if integrity_triggered else 0.0,
        )
    )

    # 4. KO_CRITICAL_INSOLVENCY: Negative Adjusted Equity AND Quick Ratio < 50%
    insolvency_triggered = (
        bs.adjusted_equity < 0.0
        and ratios.quick_ratio_pct is not None
        and ratios.quick_ratio_pct < 50.0
    )
    qr_str = f"{ratios.quick_ratio_pct:.1f}%" if ratios.quick_ratio_pct is not None else "N/A"
    rules.append(
        RuleEvaluation(
            code="KO_CRITICAL_INSOLVENCY",
            category="HARD_STOP",
            triggered=insolvency_triggered,
            severity="CRITICAL",
            title="Critical Technical Insolvency",
            title_sv="Kritisk obeståndsrisk (insolvens)",
            rationale_en=(
                f"Company exhibits negative Adjusted Equity ({_fmt_sek(bs.adjusted_equity)}) combined with "
                f"severe short-term illiquidity (Quick Ratio {qr_str} < 50%)."
                if insolvency_triggered
                else f"No combined technical insolvency detected (Adjusted Equity {_fmt_sek(bs.adjusted_equity)}, Quick Ratio {qr_str})."
            ),
            rationale_sv=(
                f"Negativt justerat eget kapital ({_fmt_sek(bs.adjusted_equity)}) kombinerat med akut likviditetsbrist (Kassalikviditet {qr_str} < 50 %)."
                if insolvency_triggered
                else f"Ej tekniskt insolvent (Justerat EK {_fmt_sek(bs.adjusted_equity)}, Kassalikviditet {qr_str})."
            ),
            bas_accounts=["1500-1999", "2080-2099", "2400-2999"],
            observed_value=f"Adj. Eq: {_fmt_sek(bs.adjusted_equity)} | QR: {qr_str}",
            threshold="Not (Adj. Equity < 0 AND Quick Ratio < 50%)",
            haircut_pct=100.0 if insolvency_triggered else 0.0,
        )
    )

    # ------------------------------------------------------------------
    # SOFT FLAGS (RISK HAIRCUTS + MANUAL REVIEW TRIGGERS)
    # ------------------------------------------------------------------

    # 5. FLAG_SURGING_ST_DEBT: Short-term liabilities (24xx-29xx) grew > 30% over last 3 months faster than revenue growth
    st_g = statements.st_debt_3m_growth_pct
    rev_g = statements.revenue_3m_growth_pct
    excess_st_growth = (st_g - (rev_g or 0.0)) if st_g is not None else None
    surging_debt_triggered = (
        st_g is not None and excess_st_growth is not None and st_g > 30.0 and excess_st_growth > 30.0
    )
    ap_note = (
        f" (2440 AP 3m: {statements.ap_2440_3m_growth_pct:+.1f}%)"
        if statements.ap_2440_3m_growth_pct is not None
        else ""
    )
    rules.append(
        RuleEvaluation(
            code="FLAG_SURGING_ST_DEBT",
            category="SOFT_FLAG",
            triggered=surging_debt_triggered,
            severity="HIGH",
            title="Surging Short-Term Liabilities vs. Revenue",
            title_sv="Snabbt ökande kortfristiga skulder",
            rationale_en=(
                f"Short-term liabilities (24xx–29xx) expanded by {st_g:+.1f}% over the trailing 3 months vs. "
                f"{(rev_g or 0.0):+.1f}% revenue growth (excess +{excess_st_growth:.1f} pp){ap_note}, indicating supplier payment stretching."
                if surging_debt_triggered and st_g is not None and excess_st_growth is not None
                else f"Trailing 3-month short-term debt trajectory ({st_g if st_g is not None else 0.0:+.1f}%) is aligned with revenue trend ({rev_g if rev_g is not None else 0.0:+.1f}%)."
            ),
            rationale_sv=(
                f"Kortfristiga skulder (24xx–29xx) har ökat med {st_g:+.1f}% senaste 3 månaderna mot {(rev_g or 0.0):+.1f}% "
                f"omsättningstillväxt (+{excess_st_growth:.1f} procentenheter över omsättning){ap_note}."
                if surging_debt_triggered and st_g is not None and excess_st_growth is not None
                else "Kortfristiga skulder utvecklas i linje med omsättningen under senaste kvartalet."
            ),
            bas_accounts=["2400-2999", "2440", "3000-3799"],
            observed_value=(
                f"ST Debt 3m: {st_g:+.1f}% vs Rev: {(rev_g or 0.0):+.1f}%"
                if st_g is not None
                else "Insufficient history (<4 mos)"
            ),
            threshold="3m ST Debt growth - Rev growth <= +30.0 pp",
            haircut_pct=15.0 if surging_debt_triggered else 0.0,
        )
    )

    # 6. FLAG_LOW_LIQUIDITY: Quick Ratio < 100% (-25% limit haircut)
    low_liq_triggered = ratios.quick_ratio_pct is not None and ratios.quick_ratio_pct < 100.0
    rules.append(
        RuleEvaluation(
            code="FLAG_LOW_LIQUIDITY",
            category="SOFT_FLAG",
            triggered=low_liq_triggered,
            severity="HIGH",
            title="Sub-100% Quick Ratio (Kassalikviditet)",
            title_sv="Låg kassalikviditet (< 100 %)",
            rationale_en=(
                f"Quick Ratio is {qr_str} (< 100% institutional minimum), indicating liquid assets excluding inventory cannot fully cover short-term obligations."
                if low_liq_triggered
                else f"Quick Ratio of {qr_str} exceeds the 100% liquidity coverage threshold."
            ),
            rationale_sv=(
                f"Kassalikviditeten uppgår till {qr_str}, under riktmärket 100 %. Omsättningstillgångar exkl. lager täcker ej kortfristiga skulder."
                if low_liq_triggered
                else f"Kassalikviditeten ({qr_str}) uppfyller riktvärdet (>= 100 %)."
            ),
            bas_accounts=["1500-1999", "1400-1499", "2400-2999"],
            observed_value=qr_str,
            threshold=">= 100.0%",
            haircut_pct=25.0 if low_liq_triggered else 0.0,
        )
    )

    # 7. FLAG_WEAK_ICR: Interest Coverage Ratio < 1.5x (-20% limit haircut)
    weak_icr_triggered = (
        ratios.interest_coverage_ratio is not None and ratios.interest_coverage_ratio < 1.5
    )
    icr_str = (
        f"{ratios.interest_coverage_ratio:.2f}x"
        if ratios.interest_coverage_ratio is not None
        else "Debt-free (0 SEK interest)"
    )
    rules.append(
        RuleEvaluation(
            code="FLAG_WEAK_ICR",
            category="SOFT_FLAG",
            triggered=weak_icr_triggered,
            severity="MEDIUM",
            title="Weak Interest Coverage Ratio (ICR < 1.5x)",
            title_sv="Svag räntetäckningsgrad (< 1,5x)",
            rationale_en=(
                f"Interest Coverage Ratio is {icr_str} (< 1.50x), signaling constrained operating earnings relative to financing costs."
                if weak_icr_triggered
                else f"Interest Coverage Ratio ({icr_str}) provides strong coverage of financial expenses."
            ),
            rationale_sv=(
                f"Räntetäckningsgraden är {icr_str} (< 1,50x), vilket indikerar svag marginal mot räntekostnader."
                if weak_icr_triggered
                else f"Räntetäckningsgraden ({icr_str}) är betryggande."
            ),
            bas_accounts=["8300-8399", "8400-8499"],
            observed_value=icr_str,
            threshold=">= 1.50x (or Debt-free)",
            haircut_pct=20.0 if weak_icr_triggered else 0.0,
        )
    )

    # 8. FLAG_LOW_SOLIDITY: Solidity < 20% (-15% limit haircut)
    low_sol_triggered = ratios.solidity_pct < 20.0
    rules.append(
        RuleEvaluation(
            code="FLAG_LOW_SOLIDITY",
            category="SOFT_FLAG",
            triggered=low_sol_triggered,
            severity="MEDIUM",
            title="Low Equity Solidity (< 20%)",
            title_sv="Låg soliditet (< 20 %)",
            rationale_en=(
                f"Solidity is {ratios.solidity_pct:.1f}% (< 20% threshold), reflecting elevated balance-sheet leverage."
                if low_sol_triggered
                else f"Solidity of {ratios.solidity_pct:.1f}% indicates a healthy capitalization cushion."
            ),
            rationale_sv=(
                f"Soliditeten uppgår till {ratios.solidity_pct:.1f} %, under riktmärket 20 %, vilket innebär hög skuldsättning."
                if low_sol_triggered
                else f"Soliditeten ({ratios.solidity_pct:.1f} %) visar god långsiktig betalningsförmåga."
            ),
            bas_accounts=["2080-2099", "2100-2199", "1000-1999"],
            observed_value=f"{ratios.solidity_pct:.1f}%",
            threshold=">= 20.0%",
            haircut_pct=15.0 if low_sol_triggered else 0.0,
        )
    )

    # 9. FLAG_DISTRESS_ZSCORE: Altman Z'' < 1.10 (-30% limit haircut + MANUAL_REVIEW)
    distress_z_triggered = ratios.altman_z.z_double_prime < 1.10
    rules.append(
        RuleEvaluation(
            code="FLAG_DISTRESS_ZSCORE",
            category="SOFT_FLAG",
            triggered=distress_z_triggered,
            severity="HIGH",
            title="Altman Z'' Distress Zone (< 1.10)",
            title_sv="Altman Z'' i riskzon (< 1,10)",
            rationale_en=(
                f"Altman Z''-score is {ratios.altman_z.z_double_prime:.2f} (DISTRESS zone < 1.10), requiring mandatory credit officer review."
                if distress_z_triggered
                else f"Altman Z''-score is {ratios.altman_z.z_double_prime:.2f} ({ratios.altman_z.zone} zone)."
            ),
            rationale_sv=(
                f"Altman Z''-poäng uppgår till {ratios.altman_z.z_double_prime:.2f} (DISTRESS < 1,10), vilket kräver manuell kreditprövning."
                if distress_z_triggered
                else f"Altman Z''-poäng är {ratios.altman_z.z_double_prime:.2f} ({ratios.altman_z.zone})."
            ),
            bas_accounts=["1000-1999", "2080-2999", "3000-7999"],
            observed_value=f"{ratios.altman_z.z_double_prime:.2f} ({ratios.altman_z.zone})",
            threshold=">= 1.10 (Safe > 2.60)",
            haircut_pct=30.0 if distress_z_triggered else 0.0,
        )
    )

    # 10. FLAG_THIN_CASH_BUFFER: Cash (19xx) < 1.5x monthly OPEX (-20% limit haircut)
    thin_cash_triggered = (
        ratios.cash_to_monthly_opex_ratio is not None
        and ratios.cash_to_monthly_opex_ratio < 1.5
    )
    cash_opex_str = (
        f"{ratios.cash_to_monthly_opex_ratio:.2f}x ({_fmt_sek(bs.cash_and_bank)} vs {_fmt_sek(ratios.monthly_avg_opex)}/mo)"
        if ratios.cash_to_monthly_opex_ratio is not None
        else _fmt_sek(bs.cash_and_bank)
    )
    rules.append(
        RuleEvaluation(
            code="FLAG_THIN_CASH_BUFFER",
            category="SOFT_FLAG",
            triggered=thin_cash_triggered,
            severity="HIGH",
            title="Thin Cash Buffer (< 1.5x Monthly OPEX)",
            title_sv="Tunn kassabuffert (< 1,5x månads-OPEX)",
            rationale_en=(
                f"Cash & Bank (19xx: {_fmt_sek(bs.cash_and_bank)}) covers only {ratios.cash_to_monthly_opex_ratio:.2f}x monthly OPEX+payroll ({_fmt_sek(ratios.monthly_avg_opex)}), below the 1.50x buffer minimum."
                if thin_cash_triggered and ratios.cash_to_monthly_opex_ratio is not None
                else f"Cash & Bank ({_fmt_sek(bs.cash_and_bank)}) covers {cash_opex_str} monthly OPEX+payroll (>= 1.50x buffer)."
            ),
            rationale_sv=(
                f"Kassa och bank (19xx: {_fmt_sek(bs.cash_and_bank)}) motsvarar endast {ratios.cash_to_monthly_opex_ratio:.2f}x månads-OPEX & löner (< 1,50x)."
                if thin_cash_triggered and ratios.cash_to_monthly_opex_ratio is not None
                else f"Kassa och bank ({_fmt_sek(bs.cash_and_bank)}) ger tillräcklig buffert mot löpande OPEX."
            ),
            bas_accounts=["1900-1999", "5000-6999", "7000-7699"],
            observed_value=cash_opex_str,
            threshold=">= 1.50x monthly OPEX + payroll",
            haircut_pct=20.0 if thin_cash_triggered else 0.0,
        )
    )

    return rules


def _interp_piecewise(val: float, points: list[tuple[float, float]]) -> float:
    """Deterministic piecewise-linear interpolation clamped to endpoint values."""
    if val <= points[0][0]:
        return points[0][1]
    for (x0, y0), (x1, y1) in zip(points, points[1:]):
        if val <= x1:
            t = (val - x0) / (x1 - x0)
            return y0 + t * (y1 - y0)
    return points[-1][1]


def _compute_grade_and_score(
    ratios: CreditRatios,
    hard_stops: list[RuleEvaluation],
    soft_flags: list[RuleEvaluation],
) -> tuple[Literal["AAA", "AA", "A", "B", "C", "D"], float]:
    """Compute a transparent, deterministic 0-100 risk score and institutional credit grade."""
    if hard_stops:
        return "D", 0.0

    # Concave institutional credit scoring bands (max 100 pts):
    # - Solidity (0..25 pts)
    sol_pts = _interp_piecewise(
        ratios.solidity_pct,
        [(0.0, 0.0), (15.0, 9.0), (25.0, 15.0), (45.0, 21.0), (65.0, 25.0)],
    )
    # - Quick Ratio / Kassalikviditet (0..25 pts)
    qr_val = ratios.quick_ratio_pct if ratios.quick_ratio_pct is not None else 250.0
    qr_pts = _interp_piecewise(
        qr_val,
        [(0.0, 0.0), (70.0, 9.0), (100.0, 14.5), (180.0, 21.0), (300.0, 25.0)],
    )
    # - Altman Z''-Score (0..25 pts)
    z_pts = _interp_piecewise(
        ratios.altman_z.z_double_prime,
        [(0.0, 0.0), (1.10, 8.0), (2.60, 17.5), (4.50, 22.5), (6.00, 25.0)],
    )
    # - Operating Profitability / EBITDA margin (0..12 pts)
    ebitda_m = ratios.ebitda_margin_pct if ratios.ebitda_margin_pct is not None else 0.0
    prof_pts = _interp_piecewise(
        ebitda_m,
        [(0.0, 0.0), (4.0, 5.5), (10.0, 9.5), (18.0, 12.0)],
    )
    # - Interest Coverage Ratio (0..8 pts)
    icr_val = ratios.interest_coverage_ratio if ratios.interest_coverage_ratio is not None else 10.0
    icr_pts = _interp_piecewise(
        icr_val,
        [(0.0, 0.0), (1.5, 4.0), (3.5, 6.2), (8.0, 8.0)],
    )
    # - Cash Buffer vs Monthly OPEX (0..5 pts)
    cb_val = ratios.cash_to_monthly_opex_ratio if ratios.cash_to_monthly_opex_ratio is not None else 3.5
    cb_pts = _interp_piecewise(
        cb_val,
        [(0.0, 0.0), (1.0, 2.2), (1.5, 3.5), (3.5, 5.0)],
    )

    raw_score = sol_pts + qr_pts + z_pts + prof_pts + icr_pts + cb_pts

    # Deduct for triggered soft flags (4.5 pts per HIGH flag, 2.5 pts per MEDIUM flag)
    penalty = sum(4.5 if f.severity == "HIGH" else 2.5 for f in soft_flags)
    score = round(max(0.0, min(100.0, raw_score - penalty)), 1)

    # Strict AAA requires fortress fundamentals & 0 soft flags
    if (
        not soft_flags
        and score >= 95.0
        and ratios.solidity_pct >= 65.0
        and qr_val >= 300.0
        and ratios.altman_z.z_double_prime >= 5.5
    ):
        return "AAA", score
    if not soft_flags and score >= 80.0:
        return "AA", score
    if score >= 68.0 and len(soft_flags) <= 1:
        return "A", score
    if score >= 42.0:
        return "B", score
    return "C", score


def evaluate_underwriting(
    statements: FinancialStatements,
    *,
    encoding_detected: str = "cp437",
    total_vouchers: int = 0,
    unbalanced_vouchers: int = 0,
    max_voucher_diff: float = 0.0,
    parsing_anomalies: list[ParsingAnomaly] | None = None,
    data_source: Literal[
        "FILE_UPLOAD",
        "FORTNOX_LIVE",
        "FORTNOX_SANDBOX",
        "DEMO_FIXTURE",
        "SIMULATION",
    ] = "FILE_UPLOAD",
    source_filename: str | None = None,
    stress_params: StressParameters | None = None,
    audit_id: str | None = None,
) -> UnderwritingDecision:
    """Execute the full deterministic underwriting policy and build the limit waterfall."""
    stress = stress_params or StressParameters()
    effective_statements = apply_stress_to_statements(statements, stress)
    ratios = compute_credit_ratios(effective_statements)

    rules = _evaluate_rules(
        statements=effective_statements,
        ratios=ratios,
        unbalanced_vouchers=unbalanced_vouchers,
        max_voucher_diff=max_voucher_diff,
    )

    hard_stops = [r for r in rules if r.category == "HARD_STOP" and r.triggered]
    soft_flags = [r for r in rules if r.category == "SOFT_FLAG" and r.triggered]
    severe_soft_flags = [f for f in soft_flags if f.severity in ("HIGH", "CRITICAL")]

    risk_grade, risk_score = _compute_grade_and_score(ratios, hard_stops, soft_flags)
    grade_multiplier = GRADE_MULTIPLIERS[risk_grade]

    # Verdict logic
    if hard_stops:
        verdict: Literal["APPROVED", "MANUAL_REVIEW", "DECLINED"] = "DECLINED"
    elif (
        any(f.code == "FLAG_DISTRESS_ZSCORE" for f in soft_flags)
        or len(severe_soft_flags) >= 2
        or len(soft_flags) >= 2
        or risk_grade == "C"
    ):
        verdict = "MANUAL_REVIEW"
    else:
        verdict = "APPROVED"

    # Effective Policy Cap
    effective_policy_max = round(
        max(0.0, stress.policy_max_limit_sek * (stress.policy_cap_pct / 100.0)), 2
    )

    # ------------------------------------------------------------------
    # Corporate Card Monthly Limit Formula & Transparent Waterfall
    # Base Capacity = min(0.25 * Monthly_Rev, 0.35 * Cash, 0.40 * max(Adj_Equity, 0), Policy_Max)
    # ------------------------------------------------------------------
    bs = effective_statements.balance_sheet
    rev_cap = round(0.25 * max(ratios.monthly_avg_revenue, 0.0), 2)
    cash_cap = round(0.35 * max(bs.cash_and_bank, 0.0), 2)
    eq_cap = round(0.40 * max(bs.adjusted_equity, 0.0), 2)

    candidates = [
        ("25% of Monthly Avg Revenue (3000-3799)", rev_cap),
        ("35% of Cash & Bank (1900-1999)", cash_cap),
        ("40% of Adjusted Equity (2080-2199)", eq_cap),
        (f"Policy Maximum Cap ({_fmt_sek(effective_policy_max)})", effective_policy_max),
    ]
    binding_label, base_capacity = min(candidates, key=lambda x: x[1])
    base_capacity = round(max(base_capacity, 0.0), 2)

    waterfall: list[LimitWaterfallStep] = []
    step_idx = 1

    waterfall.append(
        LimitWaterfallStep(
            step_index=step_idx,
            label="Base Card Capacity",
            rule_code="BASE_CAPACITY",
            adjustment_pct=None,
            delta_sek=base_capacity,
            running_limit_sek=base_capacity,
            explanation=(
                f"min(25% Rev={_fmt_sek(rev_cap)}, 35% Cash={_fmt_sek(cash_cap)}, "
                f"40% Adj.Eq={_fmt_sek(eq_cap)}, Policy Cap={_fmt_sek(effective_policy_max)}) "
                f"-> bound by {binding_label}."
            ),
        )
    )
    step_idx += 1

    running = base_capacity

    if hard_stops:
        ko_codes = ", ".join(r.code for r in hard_stops)
        ko_delta = 0.0 if abs(running) < 0.005 else round(-running, 2)
        waterfall.append(
            LimitWaterfallStep(
                step_index=step_idx,
                label="Hard-Stop Knock-Out Override (Grade D)",
                rule_code=hard_stops[0].code,
                adjustment_pct=-100.0,
                delta_sek=ko_delta,
                running_limit_sek=0.0,
                explanation=f"Automatic decline triggered by: {ko_codes}. Recommended limit forced to 0 SEK.",
            )
        )
        final_limit_sek = 0
    else:
        # Apply Risk Grade Multiplier
        after_grade = round(running * grade_multiplier, 2)
        grade_delta = round(after_grade - running, 2)
        waterfall.append(
            LimitWaterfallStep(
                step_index=step_idx,
                label=f"Credit Grade {risk_grade} Multiplier ({grade_multiplier:.2f}x)",
                rule_code=f"GRADE_{risk_grade}",
                adjustment_pct=round((grade_multiplier - 1.0) * 100.0, 1),
                delta_sek=grade_delta,
                running_limit_sek=after_grade,
                explanation=f"Deterministic risk grade {risk_grade} (score {risk_score}/100) applies {grade_multiplier:.2f}x capacity factor.",
            )
        )
        running = after_grade
        step_idx += 1

        # Apply each triggered Soft Flag haircut transparently
        for flag in soft_flags:
            if flag.haircut_pct <= 0.0:
                continue
            after_flag = round(running * (1.0 - flag.haircut_pct / 100.0), 2)
            flag_delta = round(after_flag - running, 2)
            waterfall.append(
                LimitWaterfallStep(
                    step_index=step_idx,
                    label=f"Haircut: {flag.title}",
                    rule_code=flag.code,
                    adjustment_pct=-flag.haircut_pct,
                    delta_sek=flag_delta,
                    running_limit_sek=after_flag,
                    explanation=f"{flag.code} (-{flag.haircut_pct:.0f}%): observed {flag.observed_value} vs threshold {flag.threshold}.",
                )
            )
            running = after_flag
            step_idx += 1

        # Round down to nearest 5,000 SEK increment
        rounded_limit = int(
            math.floor(max(running, 0.0) / LIMIT_ROUNDING_INCREMENT_SEK)
            * LIMIT_ROUNDING_INCREMENT_SEK
        )
        round_delta = round(rounded_limit - running, 2)
        waterfall.append(
            LimitWaterfallStep(
                step_index=step_idx,
                label="Institutional 5,000 SEK Floor Rounding",
                rule_code="POLICY_ROUNDING",
                adjustment_pct=None,
                delta_sek=round_delta,
                running_limit_sek=float(rounded_limit),
                explanation="Final recommended monthly corporate card limit rounded down to nearest 5,000 SEK increment.",
            )
        )
        final_limit_sek = rounded_limit

    return UnderwritingDecision(
        audit_id=audit_id or str(uuid4()),
        created_at=datetime.now(timezone.utc).isoformat(),
        data_source=data_source,
        source_filename=source_filename,
        verdict=verdict,
        risk_grade=risk_grade,
        risk_score=risk_score,
        grade_multiplier=grade_multiplier,
        recommended_limit_sek=final_limit_sek,
        base_capacity_sek=base_capacity,
        binding_constraint=binding_label,
        policy_max_limit_sek=effective_policy_max,
        encoding_detected=encoding_detected,
        total_vouchers=total_vouchers,
        unbalanced_vouchers=unbalanced_vouchers,
        max_voucher_diff=max_voucher_diff,
        parsing_anomalies=parsing_anomalies or [],
        statements=effective_statements,
        ratios=ratios,
        rules=rules,
        hard_stops_triggered=[r.code for r in hard_stops],
        soft_flags_triggered=[r.code for r in soft_flags],
        limit_waterfall=waterfall,
        stress_params=stress,
    )


def underwrite_sie_data(
    sie: SIEData,
    *,
    data_source: Literal[
        "FILE_UPLOAD",
        "FORTNOX_LIVE",
        "FORTNOX_SANDBOX",
        "DEMO_FIXTURE",
        "SIMULATION",
    ] = "FILE_UPLOAD",
    source_filename: str | None = None,
    stress_params: StressParameters | None = None,
) -> UnderwritingDecision:
    """End-to-end deterministic pipeline: SIEData -> BAS Statements -> Ratios -> UnderwritingDecision."""
    statements = map_sie_to_statements(sie)
    return evaluate_underwriting(
        statements=statements,
        encoding_detected=sie.encoding_detected,
        total_vouchers=sie.total_vouchers,
        unbalanced_vouchers=sie.unbalanced_vouchers,
        max_voucher_diff=sie.max_voucher_diff,
        parsing_anomalies=sie.anomalies,
        data_source=data_source,
        source_filename=source_filename,
        stress_params=stress_params,
    )
