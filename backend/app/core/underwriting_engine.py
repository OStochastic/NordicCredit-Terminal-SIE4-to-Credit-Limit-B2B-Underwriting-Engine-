"""Deterministic B2B institutional underwriting rules engine and product-specific limit calculator.

100% deterministic, stateless, and I/O-free (Policy Version 2026.2):
- Every Hard Stop, Soft Flag haircut, Risk Grade, and SEK of monthly credit limit is traceable
  to exact BAS 2024/2026 accounts, #VER voucher dates, or structured external verification payloads.
"""

from __future__ import annotations

import math
from datetime import date, datetime, timezone
from typing import Literal
from uuid import uuid4

from app.core.bas_mapper import map_sie_to_statements
from app.core.models import (
    POLICY_VERSION,
    CreditRatios,
    DataSourceType,
    FinancialStatements,
    LimitWaterfallStep,
    ParsingAnomaly,
    ProductType,
    RuleEvaluation,
    SIEData,
    StressParameters,
    UnderwritingDecision,
)
from app.core.ratios import compute_credit_ratios
from app.core.verification import (
    CashReconciliationResult,
    VerificationBundle,
    compute_ledger_age_days,
    compute_verification_snapshot_hash,
    reconcile_psd2_vs_bas1930,
)

GRADE_MULTIPLIERS: dict[str, float] = {
    "AAA": 1.00,
    "AA": 0.90,
    "A": 0.75,
    "B": 0.50,
    "C": 0.25,
    "D": 0.00,
}

LIMIT_ROUNDING_INCREMENT_SEK = 5_000
SHAREHOLDER_LOAN_KO_THRESHOLD_SEK = 10_000.0
STALE_LEDGER_SOFT_DAYS = 61
STALE_LEDGER_KO_DAYS = 150

MANUAL_REVIEW_FORCING_FLAGS = {
    "FLAG_DISTRESS_ZSCORE",
    "FLAG_STALE_BOOKKEEPING",
    "FLAG_MANUAL_SIE4_UNVERIFIED",
    "FLAG_YOUNG_COMPANY",
}

PRODUCT_FORMULA_DESCRIPTIONS: dict[ProductType, tuple[str, str]] = {
    "CORPORATE_CARD": (
        "Corporate Card (Företagskort): min(25% Monthly Rev, 35% Verified Cash 19xx, 40% Adj. Equity, Policy Cap)",
        "Företagskort: min(25 % månadsoms., 35 % verifierad kassa 19xx, 40 % just. EK, policytak)",
    ),
    "INVOICE_CREDIT": (
        "Invoice Credit (Fakturakredit): min(75% Eligible AR 1510 excl. >60d, 50% Monthly Rev, 60% Adj. Equity, Policy Cap)",
        "Fakturakredit: min(75 % godkända kundfordr. 1510 exkl. >60d, 50 % månadsoms., 60 % just. EK, policytak)",
    ),
    "CREDIT_LINE": (
        "Revolving Credit Line (Rörelsekredit): min(35% Monthly Rev, 50% Adj. Equity, 2.5x Monthly EBITDA, Policy Cap)",
        "Rörelsekredit: min(35 % månadsoms., 50 % just. EK, 2,5x månads-EBITDA, policytak)",
    ),
}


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
        pl.ebitda = round(
            pl.gross_profit - pl.opex - pl.personnel_costs - pl.other_operating_expenses, 2
        )
        pl.ebit = round(pl.ebitda - pl.depreciation_amortization, 2)
        pl.profit_before_appropriations = round(
            pl.ebit + pl.financial_income - pl.financial_expenses, 2
        )
        pl.net_income = round(
            pl.profit_before_appropriations + pl.appropriations - pl.income_tax, 2
        )

        # Flow operating shock through Cash & Equity (keeping Assets == Equity + Liabilities)
        if bs.cash_and_bank + delta_gross_profit >= 0.0:
            bs.cash_and_bank = round(bs.cash_and_bank + delta_gross_profit, 2)
            stressed.cash_1930_balance = round(
                max(stressed.cash_1930_balance + delta_gross_profit, 0.0), 2
            )
        else:
            cash_drop = bs.cash_and_bank
            st_bridge = abs(delta_gross_profit) - cash_drop
            bs.cash_and_bank = 0.0
            stressed.cash_1930_balance = 0.0
            bs.other_short_term_liabilities = round(
                bs.other_short_term_liabilities + st_bridge, 2
            )

        bs.retained_earnings_and_other_equity = round(
            bs.retained_earnings_and_other_equity + delta_gross_profit, 2
        )

        for pt in stressed.monthly_series:
            pt.revenue = round(max(pt.revenue * (1.0 + rev_factor), 0.0), 2)
            pt.ending_cash = round(
                max(
                    pt.ending_cash + (delta_gross_profit / max(len(stressed.monthly_series), 1)),
                    0.0,
                ),
                2,
            )

    # 2. Short-Term Debt Shock (0% to +50%)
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
            weight = (idx + 1) / max(len(stressed.monthly_series), 1)
            pt.ending_short_term_debt = round(
                pt.ending_short_term_debt + delta_st_debt * weight, 2
            )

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
    data_source: DataSourceType,
    psd2_verified: bool,
    cash_recon: CashReconciliationResult,
    verification: VerificationBundle | None,
    ledger_age_days: int | None,
) -> list[RuleEvaluation]:
    """Evaluate all Hard-Stop (Knock-Out) and Soft-Flag institutional underwriting rules."""
    bs = statements.balance_sheet
    rules: list[RuleEvaluation] = []
    bureau = verification.bureau if verification else None
    fortnox_ar = verification.fortnox_ar if verification else None
    signatory = (
        verification.signatory_authority
        if verification and verification.signatory_authority is not None
        else (bureau.signatory_rule if bureau else None)
    )

    # ------------------------------------------------------------------
    # HARD STOPS (KNOCK-OUTS) — 10 Deterministic Institutional Rules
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

    # 2. KO_TAX_ARREARS: Severe Skattekonto debt or elevated VAT/Payroll liabilities
    monthly_rev = ratios.monthly_avg_revenue
    quarterly_rev = monthly_rev * 3.0
    credit_1630 = bs.tax_account_liability_1630
    vat_payroll_core = (
        statements.vat_2650_liability
        + statements.payroll_tax_2710_liability
        + statements.social_fees_2730_liability
    )

    thresh_1630 = 0.15 * monthly_rev
    thresh_2650_2730 = 0.35 * quarterly_rev

    cond_1630 = credit_1630 > 0.01 and (monthly_rev <= 0.01 or credit_1630 > thresh_1630)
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

    # 3. KO_BOOKKEEPING_INTEGRITY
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

    # 4. KO_CRITICAL_INSOLVENCY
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

    # 5. KO_UNAUTHORIZED_SIGNATORY (Bolagsverket)
    unauth_sig_triggered = signatory == "UNAUTHORIZED"
    sig_display = signatory or "Not checked"
    rules.append(
        RuleEvaluation(
            code="KO_UNAUTHORIZED_SIGNATORY",
            category="HARD_STOP",
            triggered=unauth_sig_triggered,
            severity="CRITICAL",
            title="Unauthorized Signatory (Bolagsverket)",
            title_sv="Obehörig firmatecknare (Bolagsverket)",
            rationale_en=(
                "BankID-authenticated applicant is not listed as an authorized company signatory (firmatecknare) in Bolagsverket records."
                if unauth_sig_triggered
                else f"Signatory authority verified via Bolagsverket: {sig_display}."
                if signatory
                else "No unauthorized signatory flag detected (pending Bolagsverket check)."
            ),
            rationale_sv=(
                "Sökanden som legitimerade sig med BankID saknar firmateckningsrätt enligt Bolagsverkets register."
                if unauth_sig_triggered
                else f"Firmateckningsrätt verifierad mot Bolagsverket: {sig_display}."
                if signatory
                else "Ingen obehörig firmatecknare registrerad."
            ),
            bas_accounts=["Bolagsverket", "BankID"],
            observed_value=sig_display,
            threshold="SOLE_SIGNATORY or JOINT_SIGNATORY",
            haircut_pct=100.0 if unauth_sig_triggered else 0.0,
        )
    )

    # 6. KO_KRONOFOGDEN_ARREARS (UC / Kronofogden)
    kfm_debt = bureau.kronofogden_debt_sek if bureau else 0.0
    remarks = bureau.payment_remarks_count if bureau else 0
    kfm_triggered = bureau is not None and (kfm_debt > 0.01 or remarks >= 2)
    rules.append(
        RuleEvaluation(
            code="KO_KRONOFOGDEN_ARREARS",
            category="HARD_STOP",
            triggered=kfm_triggered,
            severity="CRITICAL",
            title="Kronofogden Debt / Payment Remarks (UC)",
            title_sv="Skuldsaldo hos Kronofogden / Betalningsanmärkningar",
            rationale_en=(
                f"External bureau (UC/Kronofogden) reports active enforcement debt of {_fmt_sek(kfm_debt)} and {remarks} recent payment remark(s)."
                if kfm_triggered
                else f"Clean UC/Kronofogden check: 0 SEK enforcement debt, {remarks} payment remark(s)."
                if bureau
                else "No external bureau enforcement arrears reported."
            ),
            rationale_sv=(
                f"Kreditupplysning (UC/Kronofogden) visar aktivt skuldsaldo ({_fmt_sek(kfm_debt)}) och/eller {remarks} betalningsanmärkningar."
                if kfm_triggered
                else f"Ren UC/Kronofogden-kontroll: 0 SEK skuldsaldo, {remarks} betalningsanmärkningar."
                if bureau
                else "Inga Kronofogden-skulder rapporterade."
            ),
            bas_accounts=["UC", "Kronofogden"],
            observed_value=(
                f"KFM: {_fmt_sek(kfm_debt)} | Remarks: {remarks}"
                if bureau
                else "Not queried"
            ),
            threshold="KFM debt == 0 SEK AND remarks < 2",
            haircut_pct=100.0 if kfm_triggered else 0.0,
        )
    )

    # 7. KO_NO_F_SKATT (Skatteverket)
    no_fskatt_triggered = bureau is not None and (
        not bureau.f_skatt_active or not bureau.vat_registered
    )
    rules.append(
        RuleEvaluation(
            code="KO_NO_F_SKATT",
            category="HARD_STOP",
            triggered=no_fskatt_triggered,
            severity="CRITICAL",
            title="Missing F-Skatt or VAT Registration",
            title_sv="Saknar F-skatt eller momsregistrering",
            rationale_en=(
                f"Skatteverket registry check failed: F-skatt active={bureau.f_skatt_active}, VAT registered={bureau.vat_registered}."
                if no_fskatt_triggered and bureau
                else "Active F-skatt and VAT registration verified with Skatteverket."
                if bureau
                else "No F-skatt / VAT disqualification reported."
            ),
            rationale_sv=(
                f"Skatteverkets registerkontroll underkänd: F-skatt={bureau.f_skatt_active}, Momsregistrerad={bureau.vat_registered}."
                if no_fskatt_triggered and bureau
                else "Godkänd för F-skatt och momsregistrerad hos Skatteverket."
                if bureau
                else "Ingen avregistrering från F-skatt/moms."
            ),
            bas_accounts=["Skatteverket", "2650"],
            observed_value=(
                f"F-skatt: {'Yes' if bureau.f_skatt_active else 'No'} | VAT: {'Yes' if bureau.vat_registered else 'No'}"
                if bureau
                else "Not queried"
            ),
            threshold="F-skatt active AND VAT registered",
            haircut_pct=100.0 if no_fskatt_triggered else 0.0,
        )
    )

    # 8. KO_CASH_TAMPERING_SUSPECTED (PSD2 vs BAS 1930)
    tampering_triggered = cash_recon.tampering_suspected
    rules.append(
        RuleEvaluation(
            code="KO_CASH_TAMPERING_SUSPECTED",
            category="HARD_STOP",
            triggered=tampering_triggered,
            severity="CRITICAL",
            title="Suspected Cash Manipulation (PSD2 vs. BAS 1930)",
            title_sv="Misstänkt kassamanipulation (PSD2 mot BAS 1930)",
            rationale_en=(
                f"Open Banking (PSD2) live bank balance ({_fmt_sek(cash_recon.psd2_balance_sek or 0)}) is "
                f"{cash_recon.shortfall_pct:.1f}% ({_fmt_sek(cash_recon.shortfall_sek)}) lower than BAS 1930 "
                f"({_fmt_sek(cash_recon.bas_1930_sek)}), breaching the >20% AND >50 000 SEK anti-fraud threshold."
                if tampering_triggered and cash_recon.shortfall_pct is not None
                else (
                    f"PSD2 live balance ({_fmt_sek(cash_recon.psd2_balance_sek or 0)}) reconciles with BAS 1930 "
                    f"({_fmt_sek(cash_recon.bas_1930_sek)}, status: {cash_recon.status})."
                    if cash_recon.psd2_balance_sek is not None
                    else f"PSD2 not connected; BAS 1930 reports {_fmt_sek(cash_recon.bas_1930_sek)}."
                )
            ),
            rationale_sv=(
                f"Realtidssaldo via Open Banking (PSD2: {_fmt_sek(cash_recon.psd2_balance_sek or 0)}) understiger "
                f"bokfört BAS 1930 ({_fmt_sek(cash_recon.bas_1930_sek)}) med {cash_recon.shortfall_pct:.1f}% "
                f"({_fmt_sek(cash_recon.shortfall_sek)}), vilket överskrider bedrägerigränsen (>20 % och >50 000 kr)."
                if tampering_triggered and cash_recon.shortfall_pct is not None
                else (
                    f"PSD2-banksaldo ({_fmt_sek(cash_recon.psd2_balance_sek or 0)}) stämmer överens med BAS 1930 ({_fmt_sek(cash_recon.bas_1930_sek)})."
                    if cash_recon.psd2_balance_sek is not None
                    else f"PSD2 ej anslutet; bokfört saldo på BAS 1930 är {_fmt_sek(cash_recon.bas_1930_sek)}."
                )
            ),
            bas_accounts=["1930", "PSD2"],
            observed_value=(
                f"PSD2: {_fmt_sek(cash_recon.psd2_balance_sek)} vs 1930: {_fmt_sek(cash_recon.bas_1930_sek)} "
                f"(-{cash_recon.shortfall_pct:.1f}%)"
                if cash_recon.psd2_balance_sek is not None and cash_recon.shortfall_pct is not None
                else f"Unverified (1930: {_fmt_sek(cash_recon.bas_1930_sek)})"
            ),
            threshold="Shortfall <= 20% OR <= 50 000 SEK",
            haircut_pct=100.0 if tampering_triggered else 0.0,
        )
    )

    # 9. KO_PROHIBITED_SHAREHOLDER_LOAN (ABL 21 kap. 1 § on 1385, 1680, 1684)
    sh_loan_triggered = statements.shareholder_loan_balance > SHAREHOLDER_LOAN_KO_THRESHOLD_SEK
    sh_accts_str = (
        ", ".join(str(a) for a in statements.shareholder_loan_accounts)
        if statements.shareholder_loan_accounts
        else "1385/1680/1684"
    )
    rules.append(
        RuleEvaluation(
            code="KO_PROHIBITED_SHAREHOLDER_LOAN",
            category="HARD_STOP",
            triggered=sh_loan_triggered,
            severity="CRITICAL",
            title="Prohibited Shareholder Loan Risk (ABL 21:1)",
            title_sv="Misstänkt förbjudet aktieägarlån (ABL 21 kap. 1 §)",
            rationale_en=(
                f"Positive debit balance of {_fmt_sek(statements.shareholder_loan_balance)} detected on "
                f"related-party/shareholder loan account(s) {sh_accts_str} (> 10 000 SEK), flagging potential "
                "violation of the Swedish Companies Act lending prohibition (ABL 21 kap. 1 §)."
                if sh_loan_triggered
                else f"No prohibited shareholder/related-party loan balances > 10 000 SEK on BAS 1385/1680/1684 ({_fmt_sek(statements.shareholder_loan_balance)})."
            ),
            rationale_sv=(
                f"Debetsaldo på {_fmt_sek(statements.shareholder_loan_balance)} på närstående-/aktieägarlånekonto "
                f"{sh_accts_str} (> 10 000 kr) indikerar risk för olagligt lån enligt ABL 21 kap. 1 §."
                if sh_loan_triggered
                else f"Inga förbjudna aktieägarlån > 10 000 kr upptäckta på BAS 1385/1680/1684 ({_fmt_sek(statements.shareholder_loan_balance)})."
            ),
            bas_accounts=["1385", "1680", "1684"],
            observed_value=f"{_fmt_sek(statements.shareholder_loan_balance)} ({sh_accts_str})",
            threshold="<= 10 000 SEK debit on 1385/1680/1684",
            haircut_pct=100.0 if sh_loan_triggered else 0.0,
        )
    )

    # 10. KO_CRITICALLY_STALE_LEDGER (> 150 days since latest #VER)
    crit_stale_triggered = ledger_age_days is not None and ledger_age_days > STALE_LEDGER_KO_DAYS
    ver_date_str = statements.latest_voucher_date or "N/A"
    rules.append(
        RuleEvaluation(
            code="KO_CRITICALLY_STALE_LEDGER",
            category="HARD_STOP",
            triggered=crit_stale_triggered,
            severity="CRITICAL",
            title="Critically Stale Bookkeeping Ledger (> 150 Days)",
            title_sv="Kraftigt inaktuell bokföring (> 150 dagar)",
            rationale_en=(
                f"Latest #VER voucher date ({ver_date_str}) is {ledger_age_days} days old (> 150-day hard stop), "
                "indicating abandoned or severely lagging bookkeeping unsuitable for credit underwriting."
                if crit_stale_triggered
                else (
                    f"Latest #VER voucher ({ver_date_str}) is {ledger_age_days} day(s) old (within 150-day hard limit)."
                    if ledger_age_days is not None
                    else "No voucher dates available for freshness check."
                )
            ),
            rationale_sv=(
                f"Senaste bokförda verifikation ({ver_date_str}) är {ledger_age_days} dagar gammal (> 150 dagar), vilket utlöser direkt avslag."
                if crit_stale_triggered
                else (
                    f"Senaste verifikation ({ver_date_str}) är {ledger_age_days} dagar gammal (inom 150-dagarsgränsen)."
                    if ledger_age_days is not None
                    else "Inga verifikationsdatum för aktualitetskontroll."
                )
            ),
            bas_accounts=["#VER"],
            observed_value=(
                f"{ledger_age_days}d old (latest {ver_date_str})"
                if ledger_age_days is not None
                else "N/A"
            ),
            threshold="<= 150 days since latest #VER",
            haircut_pct=100.0 if crit_stale_triggered else 0.0,
        )
    )

    # ------------------------------------------------------------------
    # SOFT FLAGS (RISK HAIRCUTS + MANUAL REVIEW TRIGGERS) — 10 Rules
    # ------------------------------------------------------------------

    # 11. FLAG_SURGING_ST_DEBT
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

    # 12. FLAG_LOW_LIQUIDITY
    low_liq_triggered = ratios.quick_ratio_pct is not None and ratios.quick_ratio_pct < 100.0
    ar_adj_note = (
        f" (after deducting {_fmt_sek(ratios.overdue_60d_ar_deducted_sek)} >60d overdue AR)"
        if ratios.overdue_60d_ar_deducted_sek > 0
        else ""
    )
    rules.append(
        RuleEvaluation(
            code="FLAG_LOW_LIQUIDITY",
            category="SOFT_FLAG",
            triggered=low_liq_triggered,
            severity="HIGH",
            title="Sub-100% Quick Ratio (Kassalikviditet)",
            title_sv="Låg kassalikviditet (< 100 %)",
            rationale_en=(
                f"Quick Ratio is {qr_str}{ar_adj_note} (< 100% institutional minimum), indicating liquid assets excluding inventory cannot fully cover short-term obligations."
                if low_liq_triggered
                else f"Quick Ratio of {qr_str}{ar_adj_note} exceeds the 100% liquidity coverage threshold."
            ),
            rationale_sv=(
                f"Kassalikviditeten uppgår till {qr_str}{ar_adj_note}, under riktmärket 100 %. Likvida tillgångar täcker ej kortfristiga skulder."
                if low_liq_triggered
                else f"Kassalikviditeten ({qr_str}) uppfyller riktvärdet (>= 100 %)."
            ),
            bas_accounts=["1500-1999", "1400-1499", "2400-2999"],
            observed_value=qr_str,
            threshold=">= 100.0%",
            haircut_pct=25.0 if low_liq_triggered else 0.0,
        )
    )

    # 13. FLAG_WEAK_ICR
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

    # 14. FLAG_LOW_SOLIDITY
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

    # 15. FLAG_DISTRESS_ZSCORE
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

    # 16. FLAG_THIN_CASH_BUFFER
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

    # 17. FLAG_STALE_BOOKKEEPING (61–150 days since latest #VER -> -15% + MANUAL_REVIEW)
    stale_soft_triggered = (
        ledger_age_days is not None
        and STALE_LEDGER_SOFT_DAYS <= ledger_age_days <= STALE_LEDGER_KO_DAYS
    )
    rules.append(
        RuleEvaluation(
            code="FLAG_STALE_BOOKKEEPING",
            category="SOFT_FLAG",
            triggered=stale_soft_triggered,
            severity="HIGH",
            title="Lagging Bookkeeping (61–150 Days Old)",
            title_sv="Eftersläpande bokföring (61–150 dagar)",
            rationale_en=(
                f"Latest #VER voucher ({ver_date_str}) is {ledger_age_days} days old (61–150d window), requiring manual freshness check and -15% limit haircut."
                if stale_soft_triggered
                else (
                    f"Bookkeeping is up to date (latest #VER {ver_date_str}, {ledger_age_days}d old)."
                    if ledger_age_days is not None and ledger_age_days < STALE_LEDGER_SOFT_DAYS
                    else f"Latest #VER {ver_date_str} ({ledger_age_days}d old)."
                    if ledger_age_days is not None
                    else "No voucher dates available."
                )
            ),
            rationale_sv=(
                f"Senaste verifikation ({ver_date_str}) är {ledger_age_days} dagar gammal (61–150 dagar), vilket medför -15 % haircut och manuell granskning."
                if stale_soft_triggered
                else (
                    f"Löpande bokföring är aktuell (senaste #VER {ver_date_str}, {ledger_age_days} dagar gammal)."
                    if ledger_age_days is not None and ledger_age_days < STALE_LEDGER_SOFT_DAYS
                    else f"Senaste #VER {ver_date_str} ({ledger_age_days} dagar)."
                    if ledger_age_days is not None
                    else "Inga verifikationsdatum tillgängliga."
                )
            ),
            bas_accounts=["#VER"],
            observed_value=(
                f"{ledger_age_days}d old ({ver_date_str})"
                if ledger_age_days is not None
                else "N/A"
            ),
            threshold="<= 60 days since latest #VER",
            haircut_pct=15.0 if stale_soft_triggered else 0.0,
        )
    )

    # 18. FLAG_MANUAL_SIE4_UNVERIFIED (MANUAL_SIE4_UPLOAD without PSD2 -> -10% + MANUAL_REVIEW)
    manual_unverified_triggered = (
        data_source == "MANUAL_SIE4_UPLOAD" and not psd2_verified
    )
    rules.append(
        RuleEvaluation(
            code="FLAG_MANUAL_SIE4_UNVERIFIED",
            category="SOFT_FLAG",
            triggered=manual_unverified_triggered,
            severity="MEDIUM",
            title="Manual SIE4 Upload Without PSD2 Verification",
            title_sv="Manuell SIE4 utan PSD2-bankverifiering",
            rationale_en=(
                "Applicant uploaded a manual SIE4 file instead of live Fortnox OAuth2 without PSD2 Open Banking cash verification (-10% haircut + manual review)."
                if manual_unverified_triggered
                else f"Ledger ingestion verified ({data_source}, PSD2 verified={psd2_verified})."
            ),
            rationale_sv=(
                "Sökanden har laddat upp en manuell SIE4-fil utan Fortnox OAuth2 eller PSD2-bankverifiering (-10 % haircut + manuell granskning)."
                if manual_unverified_triggered
                else f"Verifierad datakälla ({data_source}, PSD2 verifierad={psd2_verified})."
            ),
            bas_accounts=["#SIETYP", "1930", "PSD2"],
            observed_value=f"{data_source} | PSD2: {'Yes' if psd2_verified else 'No'}",
            threshold="Fortnox OAuth2 OR PSD2 bank verification",
            haircut_pct=10.0 if manual_unverified_triggered else 0.0,
        )
    )

    # 19. FLAG_CUSTOMER_CONCENTRATION (Top customer > 50% of revenue from AR invoices -> -15%)
    top_cust_pct = fortnox_ar.top_customer_share_pct if fortnox_ar else 0.0
    top_cust_name = fortnox_ar.top_customer_name if fortnox_ar else ""
    conc_triggered = fortnox_ar is not None and top_cust_pct > 50.0
    rules.append(
        RuleEvaluation(
            code="FLAG_CUSTOMER_CONCENTRATION",
            category="SOFT_FLAG",
            triggered=conc_triggered,
            severity="HIGH",
            title="High Customer Concentration (> 50% Revenue)",
            title_sv="Hög kundkoncentration (> 50 % av omsättning)",
            rationale_en=(
                f"Fortnox /3/invoices AR analysis shows top customer ({top_cust_name or 'Single Debtor'}) represents "
                f"{top_cust_pct:.1f}% of revenue (> 50% concentration ceiling), applying -15% haircut."
                if conc_triggered
                else (
                    f"Diversified AR customer base: largest customer is {top_cust_pct:.1f}% (<= 50% limit)."
                    if fortnox_ar
                    else "No AR customer concentration data provided."
                )
            ),
            rationale_sv=(
                f"Fakturaanalys (/3/invoices) visar att största kunden ({top_cust_name or 'Enskild kund'}) står för "
                f"{top_cust_pct:.1f} % av omsättningen (> 50 %), vilket ger -15 % haircut."
                if conc_triggered
                else (
                    f"God kundspridning i kundreskontran: största kund utgör {top_cust_pct:.1f} % (<= 50 %)."
                    if fortnox_ar
                    else "Ingen kundkoncentrationsdata inläst."
                )
            ),
            bas_accounts=["1510", "3000-3799", "/3/invoices"],
            observed_value=(
                f"Top customer: {top_cust_pct:.1f}% ({top_cust_name})"
                if fortnox_ar
                else "Not queried"
            ),
            threshold="<= 50.0% top customer share",
            haircut_pct=15.0 if conc_triggered else 0.0,
        )
    )

    # 20. FLAG_YOUNG_COMPANY (Company age < 12 months -> -20% + MANUAL_REVIEW)
    age_months = bureau.company_age_months if bureau else None
    young_triggered = age_months is not None and age_months < 12
    rules.append(
        RuleEvaluation(
            code="FLAG_YOUNG_COMPANY",
            category="SOFT_FLAG",
            triggered=young_triggered,
            severity="HIGH",
            title="Young Operating History (< 12 Months)",
            title_sv="Kort verksamhetshistorik (< 12 månader)",
            rationale_en=(
                f"Company operating age per Bolagsverket is {age_months} months (< 12-month policy maturity), applying -20% haircut and manual review."
                if young_triggered
                else (
                    f"Established operating history: {age_months} months (>= 12-month minimum)."
                    if age_months is not None
                    else "Company age not queried."
                )
            ),
            rationale_sv=(
                f"Bolagets ålder enligt Bolagsverket är endast {age_months} månader (< 12 månader), vilket medför -20 % haircut och manuell granskning."
                if young_triggered
                else (
                    f"Etablerad bolagshistorik: {age_months} månader (>= 12 månader)."
                    if age_months is not None
                    else "Bolagsålder ej inhämtad."
                )
            ),
            bas_accounts=["Bolagsverket"],
            observed_value=f"{age_months} months" if age_months is not None else "Not queried",
            threshold=">= 12 months operating history",
            haircut_pct=20.0 if young_triggered else 0.0,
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

    sol_pts = _interp_piecewise(
        ratios.solidity_pct,
        [(0.0, 0.0), (15.0, 9.0), (25.0, 15.0), (45.0, 21.0), (65.0, 25.0)],
    )
    qr_val = ratios.quick_ratio_pct if ratios.quick_ratio_pct is not None else 250.0
    qr_pts = _interp_piecewise(
        qr_val,
        [(0.0, 0.0), (70.0, 9.0), (100.0, 14.5), (180.0, 21.0), (300.0, 25.0)],
    )
    z_pts = _interp_piecewise(
        ratios.altman_z.z_double_prime,
        [(0.0, 0.0), (1.10, 8.0), (2.60, 17.5), (4.50, 22.5), (6.00, 25.0)],
    )
    ebitda_m = ratios.ebitda_margin_pct if ratios.ebitda_margin_pct is not None else 0.0
    prof_pts = _interp_piecewise(
        ebitda_m,
        [(0.0, 0.0), (4.0, 5.5), (10.0, 9.5), (18.0, 12.0)],
    )
    icr_val = (
        ratios.interest_coverage_ratio if ratios.interest_coverage_ratio is not None else 10.0
    )
    icr_pts = _interp_piecewise(
        icr_val,
        [(0.0, 0.0), (1.5, 4.0), (3.5, 6.2), (8.0, 8.0)],
    )
    cb_val = (
        ratios.cash_to_monthly_opex_ratio
        if ratios.cash_to_monthly_opex_ratio is not None
        else 3.5
    )
    cb_pts = _interp_piecewise(
        cb_val,
        [(0.0, 0.0), (1.0, 2.2), (1.5, 3.5), (3.5, 5.0)],
    )

    raw_score = sol_pts + qr_pts + z_pts + prof_pts + icr_pts + cb_pts
    penalty = sum(4.5 if f.severity == "HIGH" else 2.5 for f in soft_flags)
    score = round(max(0.0, min(100.0, raw_score - penalty)), 1)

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


def _compute_product_base_capacity(
    *,
    product_type: ProductType,
    statements: FinancialStatements,
    ratios: CreditRatios,
    verified_cash: float,
    overdue_60d_ar_sek: float,
    effective_policy_max: float,
) -> tuple[float, str, str]:
    """Compute product-specific Base Capacity, binding constraint label, and transparent formula trace."""
    bs = statements.balance_sheet
    pl = statements.income_statement
    months = max(statements.months_covered, 1.0)
    mo_rev = max(ratios.monthly_avg_revenue, 0.0)
    adj_eq = max(bs.adjusted_equity, 0.0)

    if product_type == "INVOICE_CREDIT":
        eligible_ar = round(max(bs.accounts_receivable - max(overdue_60d_ar_sek, 0.0), 0.0), 2)
        ar_cap = round(0.75 * eligible_ar, 2)
        rev_cap = round(0.50 * mo_rev, 2)
        eq_cap = round(0.60 * adj_eq, 2)
        candidates = [
            ("75% of Eligible AR 1510 (excl. >60d overdue)", ar_cap),
            ("50% of Monthly Avg Revenue (3000-3799)", rev_cap),
            ("60% of Adjusted Equity (2080-2199)", eq_cap),
            (f"Policy Maximum Cap ({_fmt_sek(effective_policy_max)})", effective_policy_max),
        ]
        binding_label, base_capacity = min(candidates, key=lambda x: x[1])
        trace = (
            f"[Fakturakredit] min(75% Eligible AR={_fmt_sek(ar_cap)}, 50% Mo.Rev={_fmt_sek(rev_cap)}, "
            f"60% Adj.Eq={_fmt_sek(eq_cap)}, Policy Cap={_fmt_sek(effective_policy_max)}) "
            f"-> bound by {binding_label}."
        )
    elif product_type == "CREDIT_LINE":
        monthly_ebitda = round(max((pl.ebitda * (12.0 / months)) / 12.0, 0.0), 2)
        rev_cap = round(0.35 * mo_rev, 2)
        eq_cap = round(0.50 * adj_eq, 2)
        ebitda_cap = round(2.5 * monthly_ebitda, 2)
        candidates = [
            ("35% of Monthly Avg Revenue (3000-3799)", rev_cap),
            ("50% of Adjusted Equity (2080-2199)", eq_cap),
            ("2.5x Monthly Annualized EBITDA", ebitda_cap),
            (f"Policy Maximum Cap ({_fmt_sek(effective_policy_max)})", effective_policy_max),
        ]
        binding_label, base_capacity = min(candidates, key=lambda x: x[1])
        trace = (
            f"[Rörelsekredit] min(35% Mo.Rev={_fmt_sek(rev_cap)}, 50% Adj.Eq={_fmt_sek(eq_cap)}, "
            f"2.5x Mo.EBITDA={_fmt_sek(ebitda_cap)}, Policy Cap={_fmt_sek(effective_policy_max)}) "
            f"-> bound by {binding_label}."
        )
    else:
        # CORPORATE_CARD (Företagskort)
        rev_cap = round(0.25 * mo_rev, 2)
        cash_cap = round(0.35 * max(verified_cash, 0.0), 2)
        eq_cap = round(0.40 * adj_eq, 2)
        candidates = [
            ("25% of Monthly Avg Revenue (3000-3799)", rev_cap),
            ("35% of Verified Cash & Bank (1900-1999)", cash_cap),
            ("40% of Adjusted Equity (2080-2199)", eq_cap),
            (f"Policy Maximum Cap ({_fmt_sek(effective_policy_max)})", effective_policy_max),
        ]
        binding_label, base_capacity = min(candidates, key=lambda x: x[1])
        trace = (
            f"[Företagskort] min(25% Mo.Rev={_fmt_sek(rev_cap)}, 35% Verified Cash={_fmt_sek(cash_cap)}, "
            f"40% Adj.Eq={_fmt_sek(eq_cap)}, Policy Cap={_fmt_sek(effective_policy_max)}) "
            f"-> bound by {binding_label}."
        )

    return round(max(base_capacity, 0.0), 2), binding_label, trace


def evaluate_underwriting(
    statements: FinancialStatements,
    *,
    encoding_detected: str = "cp437",
    sie4_sha256: str = "",
    total_vouchers: int = 0,
    unbalanced_vouchers: int = 0,
    max_voucher_diff: float = 0.0,
    parsing_anomalies: list[ParsingAnomaly] | None = None,
    data_source: DataSourceType = "FILE_UPLOAD",
    source_filename: str | None = None,
    product_type: ProductType = "CORPORATE_CARD",
    verification_bundle: VerificationBundle | None = None,
    stress_params: StressParameters | None = None,
    as_of_date: date | None = None,
    audit_id: str | None = None,
) -> UnderwritingDecision:
    """Execute the full deterministic underwriting policy and build the product-specific limit waterfall."""
    stress = stress_params or StressParameters()
    effective_statements = apply_stress_to_statements(statements, stress)

    psd2 = verification_bundle.psd2 if verification_bundle else None
    fortnox_ar = verification_bundle.fortnox_ar if verification_bundle else None
    psd2_verified = psd2 is not None
    overdue_60d = fortnox_ar.overdue_60d_ar_sek if fortnox_ar else 0.0

    ratios = compute_credit_ratios(effective_statements, overdue_60d_ar_sek=overdue_60d)

    cash_recon = reconcile_psd2_vs_bas1930(effective_statements.cash_1930_balance, psd2)
    ledger_age_days = compute_ledger_age_days(
        effective_statements.latest_voucher_date, as_of_date=as_of_date
    )

    rules = _evaluate_rules(
        statements=effective_statements,
        ratios=ratios,
        unbalanced_vouchers=unbalanced_vouchers,
        max_voucher_diff=max_voucher_diff,
        data_source=data_source,
        psd2_verified=psd2_verified,
        cash_recon=cash_recon,
        verification=verification_bundle,
        ledger_age_days=ledger_age_days,
    )

    hard_stops = [r for r in rules if r.category == "HARD_STOP" and r.triggered]
    soft_flags = [r for r in rules if r.category == "SOFT_FLAG" and r.triggered]
    severe_soft_flags = [f for f in soft_flags if f.severity in ("HIGH", "CRITICAL")]

    risk_grade, risk_score = _compute_grade_and_score(ratios, hard_stops, soft_flags)
    grade_multiplier = GRADE_MULTIPLIERS[risk_grade]

    if hard_stops:
        verdict: Literal["APPROVED", "MANUAL_REVIEW", "DECLINED"] = "DECLINED"
    elif (
        any(f.code in MANUAL_REVIEW_FORCING_FLAGS for f in soft_flags)
        or len(severe_soft_flags) >= 2
        or len(soft_flags) >= 2
        or risk_grade == "C"
    ):
        verdict = "MANUAL_REVIEW"
    else:
        verdict = "APPROVED"

    effective_policy_max = round(
        max(0.0, stress.policy_max_limit_sek * (stress.policy_cap_pct / 100.0)), 2
    )

    bs = effective_statements.balance_sheet
    verified_cash = (
        min(max(bs.cash_and_bank, 0.0), max(psd2.verified_balance_sek, 0.0))
        if psd2 is not None
        else max(bs.cash_and_bank, 0.0)
    )

    base_capacity, binding_label, base_trace = _compute_product_base_capacity(
        product_type=product_type,
        statements=effective_statements,
        ratios=ratios,
        verified_cash=verified_cash,
        overdue_60d_ar_sek=overdue_60d,
        effective_policy_max=effective_policy_max,
    )

    formula_en, formula_sv = PRODUCT_FORMULA_DESCRIPTIONS[product_type]

    waterfall: list[LimitWaterfallStep] = []
    step_idx = 1

    waterfall.append(
        LimitWaterfallStep(
            step_index=step_idx,
            label=f"Base Capacity ({product_type.replace('_', ' ').title()})",
            rule_code=f"BASE_CAPACITY_{product_type}",
            adjustment_pct=None,
            delta_sek=base_capacity,
            running_limit_sek=base_capacity,
            explanation=base_trace,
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
                explanation="Final recommended monthly credit limit rounded down to nearest 5,000 SEK increment.",
            )
        )
        final_limit_sek = rounded_limit

    verification_hash = compute_verification_snapshot_hash(verification_bundle)

    return UnderwritingDecision(
        audit_id=audit_id or str(uuid4()),
        created_at=datetime.now(timezone.utc).isoformat(),
        policy_version=POLICY_VERSION,
        sie4_sha256=sie4_sha256,
        verification_snapshot_hash=verification_hash,
        product_type=product_type,
        product_formula_en=formula_en,
        product_formula_sv=formula_sv,
        data_source=data_source,
        psd2_verified=psd2_verified,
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
        ledger_latest_voucher_date=effective_statements.latest_voucher_date,
        ledger_age_days=ledger_age_days,
        parsing_anomalies=parsing_anomalies or [],
        cash_reconciliation=cash_recon,
        verification_bundle=verification_bundle,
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
    data_source: DataSourceType = "FILE_UPLOAD",
    source_filename: str | None = None,
    product_type: ProductType = "CORPORATE_CARD",
    verification_bundle: VerificationBundle | None = None,
    stress_params: StressParameters | None = None,
    as_of_date: date | None = None,
) -> UnderwritingDecision:
    """End-to-end deterministic pipeline: SIEData -> BAS Statements -> Ratios -> UnderwritingDecision."""
    statements = map_sie_to_statements(sie)
    return evaluate_underwriting(
        statements=statements,
        encoding_detected=sie.encoding_detected,
        sie4_sha256=sie.sie4_sha256,
        total_vouchers=sie.total_vouchers,
        unbalanced_vouchers=sie.unbalanced_vouchers,
        max_voucher_diff=sie.max_voucher_diff,
        parsing_anomalies=sie.anomalies,
        data_source=data_source,
        source_filename=source_filename,
        product_type=product_type,
        verification_bundle=verification_bundle,
        stress_params=stress_params,
        as_of_date=as_of_date,
    )
