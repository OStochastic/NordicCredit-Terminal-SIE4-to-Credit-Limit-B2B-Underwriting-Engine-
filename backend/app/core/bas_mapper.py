"""Swedish BAS 2024/2026 Chart of Accounts mapper and RR/BR statement reconstructor.

Key Swedish credit underwriting standards enforced here:
- Uses #UB (year 0) if present, else computes #IB (year 0) + sum(#TRANS) so live mid-year SIE4 works seamlessly.
- Uses #RES (year 0) if present, else sums #TRANS on accounts 3000-8999.
- Reclassifies credit (negative) balance on account 1630 (Skattekonto) from Current Assets to Short-Term Tax Liabilities.
- Splits Untaxed Reserves (Obeskattade reserver 2100-2199) per Swedish corporate tax rate (20.6%):
    - 79.4% -> Adjusted Equity (Justerat eget kapital)
    - 20.6% -> Deferred Tax Liability (Uppskjuten skatteskuld)
- Automatically handles both closed (2099/8999 booked) and unclosed (mid-year) books while maintaining exact
  Assets == Adjusted Equity + Adjusted Total Liabilities balance integrity.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import date

from app.core.models import (
    AccountLine,
    BalanceSheet,
    FinancialStatements,
    IncomeStatement,
    MonthlyPoint,
    SIEData,
)

UNTAXED_EQUITY_RATIO = 0.794
UNTAXED_DEFERRED_TAX_RATIO = 0.206

# Accounts classified as Tax, VAT & Payroll Liabilities (excluding 1630 handled separately)
TAX_VAT_PAYROLL_ACCOUNTS = {2510, 2650, 2710, 2730}

# Shareholder / related-party loan accounts monitored under ABL 21 kap. 1 § (Låneförbud)
SHAREHOLDER_LOAN_ACCOUNTS = {1385, 1680, 1684}


def _parse_yyyymmdd(val: str) -> date | None:
    if len(val) >= 8 and val[:8].isdigit():
        try:
            return date(int(val[0:4]), int(val[4:6]), int(val[6:8]))
        except ValueError:
            return None
    return None


def _month_range(start_ym: str, end_ym: str) -> list[str]:
    """Generate inclusive list of YYYY-MM strings from start_ym to end_ym."""
    sy, sm = int(start_ym[:4]), int(start_ym[5:7])
    ey, em = int(end_ym[:4]), int(end_ym[5:7])
    months: list[str] = []
    y, m = sy, sm
    while (y, m) <= (ey, em):
        months.append(f"{y:04d}-{m:02d}")
        m += 1
        if m > 12:
            m = 1
            y += 1
    return months


def _compute_months_covered(
    fy_start: str, fy_end: str, monthly_series: list[MonthlyPoint]
) -> float:
    """Compute effective operating months covered by the SIE4 dataset."""
    if monthly_series:
        return float(max(len(monthly_series), 1))
    d_start = _parse_yyyymmdd(fy_start)
    d_end = _parse_yyyymmdd(fy_end)
    if d_start and d_end and d_end >= d_start:
        days = (d_end - d_start).days + 1
        return max(round(days / 30.4375, 2), 1.0)
    return 12.0


def _build_monthly_series(
    sie: SIEData,
    ib_year0: dict[int, float],
    fy_start: str,
    fy_end: str,
) -> tuple[list[MonthlyPoint], float | None, float | None, float | None]:
    """Build chronological monthly cash/revenue/OPEX/short-term-debt series from #VER dates."""
    # Filter vouchers belonging to current fiscal year window when RAR 0 is known
    monthly_trans: dict[str, dict[int, float]] = defaultdict(lambda: defaultdict(float))
    valid_months: set[str] = set()

    for v in sie.vouchers:
        vdate = v.date.strip()
        if len(vdate) < 6 or not vdate[:6].isdigit():
            continue
        if fy_start and vdate < fy_start:
            continue
        if fy_end and vdate > fy_end:
            continue
        ym = f"{vdate[0:4]}-{vdate[4:6]}"
        valid_months.add(ym)
        for t in v.transactions:
            monthly_trans[ym][t.account] += t.amount

    if not valid_months:
        return [], None, None, None

    start_ym = f"{fy_start[0:4]}-{fy_start[4:6]}" if len(fy_start) >= 6 else min(valid_months)
    end_ym = max(valid_months)
    if start_ym > end_ym:
        start_ym = min(valid_months)

    timeline = _month_range(start_ym, end_ym)

    # Running balances starting from #IB 0
    running: dict[int, float] = defaultdict(float)
    for acct, amt in ib_year0.items():
        running[acct] = amt

    series: list[MonthlyPoint] = []
    for ym in timeline:
        delta = monthly_trans.get(ym, {})
        rev = 0.0
        cogs = 0.0
        opex_payroll = 0.0
        cash_flow = 0.0

        for acct, amt in delta.items():
            running[acct] += amt
            if 3000 <= acct <= 3799:
                rev += -amt
            elif 4000 <= acct <= 4999:
                cogs += amt
            elif 5000 <= acct <= 7699:
                opex_payroll += amt
            elif 1900 <= acct <= 1999:
                cash_flow += amt

        ending_cash = sum(val for a, val in running.items() if 1900 <= a <= 1999)
        st_24_29 = sum(-val for a, val in running.items() if 2400 <= a <= 2999)
        tax_1630_debt = -running[1630] if running.get(1630, 0.0) < 0 else 0.0
        ending_st_debt = st_24_29 + tax_1630_debt
        ending_ap = -running.get(2440, 0.0)

        series.append(
            MonthlyPoint(
                month=ym,
                revenue=round(rev, 2),
                cogs=round(cogs, 2),
                opex_and_payroll=round(opex_payroll, 2),
                net_cash_flow=round(cash_flow, 2),
                ending_cash=round(ending_cash, 2),
                ending_short_term_debt=round(ending_st_debt, 2),
                ending_accounts_payable=round(ending_ap, 2),
            )
        )

    # Trend metrics over the last 3 months (for FLAG_SURGING_ST_DEBT)
    st_debt_3m_growth: float | None = None
    rev_3m_growth: float | None = None
    ap_2440_3m_growth: float | None = None

    if len(series) >= 4:
        st_before = series[-4].ending_short_term_debt
        st_now = series[-1].ending_short_term_debt
        if st_before > 1.0:
            st_debt_3m_growth = round(((st_now - st_before) / st_before) * 100.0, 2)

        ap_before = series[-4].ending_accounts_payable
        ap_now = series[-1].ending_accounts_payable
        if ap_before > 1.0:
            ap_2440_3m_growth = round(((ap_now - ap_before) / ap_before) * 100.0, 2)

        recent_3m_rev = sum(p.revenue for p in series[-3:]) / 3.0
        prior_slice = series[-6:-3] if len(series) >= 6 else series[:-3]
        prior_3m_rev = sum(p.revenue for p in prior_slice) / max(len(prior_slice), 1)
        if prior_3m_rev > 1.0:
            rev_3m_growth = round(((recent_3m_rev - prior_3m_rev) / prior_3m_rev) * 100.0, 2)

    return series, st_debt_3m_growth, rev_3m_growth, ap_2440_3m_growth


def map_sie_to_statements(sie: SIEData) -> FinancialStatements:
    """Reconstruct Swedish BAS Balance Sheet, Income Statement, and monthly series from SIEData."""
    fy0 = next((fy for fy in sie.header.fiscal_years if fy.year_index == 0), None)
    fy_start = fy0.start_date if fy0 else ""
    fy_end = fy0.end_date if fy0 else ""

    ib_year0 = sie.ib.get(0, {})
    ub_year0 = sie.ub.get(0, {})
    res_year0 = sie.res.get(0, {})

    # Sum voucher transactions for year 0 (filtered to FY0 if available)
    trans_totals: dict[int, float] = defaultdict(float)
    for v in sie.vouchers:
        vdate = v.date.strip()
        if fy_start and len(vdate) >= 8 and vdate < fy_start:
            continue
        if fy_end and len(vdate) >= 8 and vdate > fy_end:
            continue
        for t in v.transactions:
            trans_totals[t.account] += t.amount

    # Balance Sheet balances (1000-2999): prefer #UB 0 if present, else #IB 0 + sum(#TRANS)
    bs_balances: dict[int, float] = {}
    if ub_year0:
        balance_source = "UB_REPORTED"
        for acct, val in ub_year0.items():
            if 1000 <= acct <= 2999:
                bs_balances[acct] = round(val, 2)
    else:
        balance_source = "COMPUTED_IB_PLUS_TRANS"
        all_bs_accts = {a for a in ib_year0 if 1000 <= a <= 2999} | {
            a for a in trans_totals if 1000 <= a <= 2999
        }
        for acct in all_bs_accts:
            bs_balances[acct] = round(ib_year0.get(acct, 0.0) + trans_totals.get(acct, 0.0), 2)

    # Income Statement balances (3000-8999): prefer #RES 0 if present, else sum(#TRANS)
    pl_balances: dict[int, float] = {}
    if res_year0:
        result_source = "RES_REPORTED"
        for acct, val in res_year0.items():
            if 3000 <= acct <= 8999:
                pl_balances[acct] = round(val, 2)
    else:
        result_source = "COMPUTED_TRANS"
        for acct, val in trans_totals.items():
            if 3000 <= acct <= 8999:
                pl_balances[acct] = round(val, 2)

    def acct_name(acct: int) -> str:
        return sie.accounts.get(acct, f"BAS Konto {acct}")

    # ------------------------------------------------------------------
    # 1. Reconstruct Income Statement (Resultaträkning)
    # ------------------------------------------------------------------
    net_revenue = 0.0
    other_op_income = 0.0
    cogs = 0.0
    opex = 0.0
    personnel = 0.0
    da = 0.0
    other_op_exp = 0.0
    fin_income = 0.0
    fin_expenses = 0.0
    appropriations = 0.0
    income_tax = 0.0
    pl_lines: list[AccountLine] = []

    for acct in sorted(pl_balances.keys()):
        raw = pl_balances[acct]
        if abs(raw) < 0.005:
            continue

        if 3000 <= acct <= 3799:
            reported = -raw
            net_revenue += reported
            pl_lines.append(AccountLine(account=acct, name=acct_name(acct), raw_sie_balance=raw, reported_amount=round(reported, 2), category="Net Revenue (3000-3799)", section="INCOME"))
        elif 3800 <= acct <= 3999:
            reported = -raw
            other_op_income += reported
            pl_lines.append(AccountLine(account=acct, name=acct_name(acct), raw_sie_balance=raw, reported_amount=round(reported, 2), category="Other Operating Income (3800-3999)", section="INCOME"))
        elif 4000 <= acct <= 4999:
            reported = raw
            cogs += reported
            pl_lines.append(AccountLine(account=acct, name=acct_name(acct), raw_sie_balance=raw, reported_amount=round(reported, 2), category="COGS / Materials (4000-4999)", section="EXPENSE"))
        elif 5000 <= acct <= 6999:
            reported = raw
            opex += reported
            pl_lines.append(AccountLine(account=acct, name=acct_name(acct), raw_sie_balance=raw, reported_amount=round(reported, 2), category="Other External Costs / OPEX (5000-6999)", section="EXPENSE"))
        elif 7000 <= acct <= 7699:
            reported = raw
            personnel += reported
            pl_lines.append(AccountLine(account=acct, name=acct_name(acct), raw_sie_balance=raw, reported_amount=round(reported, 2), category="Personnel Costs (7000-7699)", section="EXPENSE"))
        elif 7700 <= acct <= 7899:
            reported = raw
            da += reported
            pl_lines.append(AccountLine(account=acct, name=acct_name(acct), raw_sie_balance=raw, reported_amount=round(reported, 2), category="Depreciation & Amortization (7700-7899)", section="EXPENSE"))
        elif 7900 <= acct <= 7999:
            reported = raw
            other_op_exp += reported
            pl_lines.append(AccountLine(account=acct, name=acct_name(acct), raw_sie_balance=raw, reported_amount=round(reported, 2), category="Other Operating Expenses (7900-7999)", section="EXPENSE"))
        elif 8000 <= acct <= 8399:
            reported = -raw
            fin_income += reported
            pl_lines.append(AccountLine(account=acct, name=acct_name(acct), raw_sie_balance=raw, reported_amount=round(reported, 2), category="Financial Income (8000-8399)", section="INCOME"))
        elif 8400 <= acct <= 8499:
            reported = raw
            fin_expenses += reported
            pl_lines.append(AccountLine(account=acct, name=acct_name(acct), raw_sie_balance=raw, reported_amount=round(reported, 2), category="Financial Expenses (8400-8499)", section="EXPENSE"))
        elif 8800 <= acct <= 8899:
            reported = -raw
            appropriations += reported
            pl_lines.append(AccountLine(account=acct, name=acct_name(acct), raw_sie_balance=raw, reported_amount=round(reported, 2), category="Appropriations (8800-8899)", section="INCOME" if reported >= 0 else "EXPENSE"))
        elif 8910 <= acct <= 8989:
            reported = raw
            income_tax += reported
            pl_lines.append(AccountLine(account=acct, name=acct_name(acct), raw_sie_balance=raw, reported_amount=round(reported, 2), category="Corporate Income Tax (8910-8989)", section="EXPENSE"))
        # Note: 8999 (Årets resultat closing entry) is excluded from P&L Net Income line items,
        # but naturally zeros out unclosed_net_income when books are already closed into 2099.

    total_op_income = net_revenue + other_op_income
    gross_profit = total_op_income - cogs
    ebitda = gross_profit - opex - personnel - other_op_exp
    ebit = ebitda - da
    profit_before_app = ebit + fin_income - fin_expenses
    net_income = profit_before_app + appropriations - income_tax

    # Unclosed P&L balance across 3000-8999 (including 8999):
    # - When unclosed (8999 == 0): equals net_income (transferred into Equity so BR balances!)
    # - When closed (8999 offsets P&L into 2099): equals 0.00 (already reflected in 2099)
    unclosed_net_income = round(-sum(pl_balances.values()), 2)

    income_stmt = IncomeStatement(
        net_revenue=round(net_revenue, 2),
        other_operating_income=round(other_op_income, 2),
        total_operating_income=round(total_op_income, 2),
        cogs=round(cogs, 2),
        gross_profit=round(gross_profit, 2),
        opex=round(opex, 2),
        personnel_costs=round(personnel, 2),
        depreciation_amortization=round(da, 2),
        other_operating_expenses=round(other_op_exp, 2),
        ebitda=round(ebitda, 2),
        ebit=round(ebit, 2),
        financial_income=round(fin_income, 2),
        financial_expenses=round(fin_expenses, 2),
        profit_before_appropriations=round(profit_before_app, 2),
        appropriations=round(appropriations, 2),
        income_tax=round(income_tax, 2),
        net_income=round(net_income, 2),
        result_source=result_source,
        account_lines=pl_lines,
    )

    # ------------------------------------------------------------------
    # 2. Reconstruct Balance Sheet (Balansräkning)
    # ------------------------------------------------------------------
    fixed_assets = 0.0
    inventory = 0.0
    ar = 0.0
    tax_acct_asset = 0.0
    tax_acct_liability = 0.0
    other_st_rec = 0.0
    cash_bank = 0.0

    share_capital = 0.0
    retained_other_equity = 0.0
    untaxed_reserves = 0.0
    provisions = 0.0
    lt_liabilities = 0.0
    ap_2440 = 0.0
    vat_payroll_liab = 0.0
    other_st_liab = 0.0

    tax_1630_raw = round(bs_balances.get(1630, 0.0), 2)
    vat_2650_liab = 0.0
    payroll_2710_liab = 0.0
    social_2730_liab = 0.0

    bs_lines: list[AccountLine] = []

    for acct in sorted(bs_balances.keys()):
        raw = bs_balances[acct]
        if abs(raw) < 0.005:
            continue

        # ASSETS (1000-1999)
        if 1000 <= acct <= 1399:
            fixed_assets += raw
            bs_lines.append(AccountLine(account=acct, name=acct_name(acct), raw_sie_balance=raw, reported_amount=round(raw, 2), category="Fixed Assets (1000-1399)", section="ASSET"))
        elif 1400 <= acct <= 1499:
            inventory += raw
            bs_lines.append(AccountLine(account=acct, name=acct_name(acct), raw_sie_balance=raw, reported_amount=round(raw, 2), category="Inventory & WIP (1400-1499)", section="ASSET"))
        elif 1500 <= acct <= 1599:
            ar += raw
            bs_lines.append(AccountLine(account=acct, name=acct_name(acct), raw_sie_balance=raw, reported_amount=round(raw, 2), category="Accounts Receivable (1500-1599)", section="ASSET"))
        elif acct == 1630:
            if raw >= 0:
                tax_acct_asset += raw
                bs_lines.append(AccountLine(account=acct, name=acct_name(acct), raw_sie_balance=raw, reported_amount=round(raw, 2), category="Tax Account Receivable (1630)", section="ASSET"))
            else:
                # Credit balance on 1630 is an unpaid tax debt at Skatteverket -> Short-Term Liability!
                debt_amt = -raw
                tax_acct_liability += debt_amt
                bs_lines.append(AccountLine(account=acct, name=f"{acct_name(acct)} [Reclassified Debt]", raw_sie_balance=raw, reported_amount=round(debt_amt, 2), category="Tax, VAT & Payroll Liabilities (1630/2510/2650/2710/2730)", section="LIABILITY"))
        elif 1600 <= acct <= 1899:
            other_st_rec += raw
            bs_lines.append(AccountLine(account=acct, name=acct_name(acct), raw_sie_balance=raw, reported_amount=round(raw, 2), category="Other Short-Term Receivables (1600-1899)", section="ASSET"))
        elif 1900 <= acct <= 1999:
            cash_bank += raw
            bs_lines.append(AccountLine(account=acct, name=acct_name(acct), raw_sie_balance=raw, reported_amount=round(raw, 2), category="Cash & Bank (1900-1999)", section="ASSET"))

        # EQUITY & UNTAXED RESERVES (2000-2199)
        elif acct == 2081:
            reported = -raw
            share_capital += reported
            bs_lines.append(AccountLine(account=acct, name=acct_name(acct), raw_sie_balance=raw, reported_amount=round(reported, 2), category="Share Capital / Aktiekapital (2081)", section="EQUITY"))
        elif 2000 <= acct <= 2099:
            reported = -raw
            retained_other_equity += reported
            bs_lines.append(AccountLine(account=acct, name=acct_name(acct), raw_sie_balance=raw, reported_amount=round(reported, 2), category="Retained Earnings & Equity (2080-2099)", section="EQUITY"))
        elif 2100 <= acct <= 2199:
            reported = -raw
            untaxed_reserves += reported
            bs_lines.append(AccountLine(account=acct, name=acct_name(acct), raw_sie_balance=raw, reported_amount=round(reported, 2), category="Untaxed Reserves (2100-2199) [79.4% Eq / 20.6% Tax]", section="UNTAXED_RESERVE"))

        # PROVISIONS & LONG-TERM LIABILITIES (2200-2399)
        elif 2200 <= acct <= 2299:
            reported = -raw
            provisions += reported
            bs_lines.append(AccountLine(account=acct, name=acct_name(acct), raw_sie_balance=raw, reported_amount=round(reported, 2), category="Provisions (2200-2299)", section="LIABILITY"))
        elif 2300 <= acct <= 2399:
            reported = -raw
            lt_liabilities += reported
            bs_lines.append(AccountLine(account=acct, name=acct_name(acct), raw_sie_balance=raw, reported_amount=round(reported, 2), category="Long-Term Liabilities (2300-2399)", section="LIABILITY"))

        # SHORT-TERM LIABILITIES (2400-2999)
        elif acct == 2440:
            reported = -raw
            ap_2440 += reported
            bs_lines.append(AccountLine(account=acct, name=acct_name(acct), raw_sie_balance=raw, reported_amount=round(reported, 2), category="Accounts Payable / Leverantörsskulder (2440)", section="LIABILITY"))
        elif acct in TAX_VAT_PAYROLL_ACCOUNTS:
            reported = -raw
            vat_payroll_liab += reported
            if acct == 2650:
                vat_2650_liab += reported
            elif acct == 2710:
                payroll_2710_liab += reported
            elif acct == 2730:
                social_2730_liab += reported
            bs_lines.append(AccountLine(account=acct, name=acct_name(acct), raw_sie_balance=raw, reported_amount=round(reported, 2), category="Tax, VAT & Payroll Liabilities (1630/2510/2650/2710/2730)", section="LIABILITY"))
        elif 2400 <= acct <= 2999:
            reported = -raw
            other_st_liab += reported
            bs_lines.append(AccountLine(account=acct, name=acct_name(acct), raw_sie_balance=raw, reported_amount=round(reported, 2), category="Other Short-Term Liabilities (2400-2999)", section="LIABILITY"))

    if abs(unclosed_net_income) >= 0.005:
        bs_lines.append(
            AccountLine(
                account=2099,
                name="Beräknat årsresultat (ej bokfört bokslut)",
                raw_sie_balance=round(-unclosed_net_income, 2),
                reported_amount=round(unclosed_net_income, 2),
                category="Retained Earnings & Equity (2080-2099)",
                section="EQUITY",
            )
        )

    total_current_assets = inventory + ar + tax_acct_asset + other_st_rec + cash_bank
    total_assets = fixed_assets + total_current_assets

    reported_equity = share_capital + retained_other_equity + unclosed_net_income
    untaxed_eq_part = untaxed_reserves * UNTAXED_EQUITY_RATIO
    untaxed_tax_part = untaxed_reserves * UNTAXED_DEFERRED_TAX_RATIO
    adjusted_equity = reported_equity + untaxed_eq_part

    tax_vat_payroll_total = vat_payroll_liab + tax_acct_liability
    total_st_liabilities = ap_2440 + tax_vat_payroll_total + other_st_liab
    reported_total_liabilities = provisions + lt_liabilities + total_st_liabilities
    adjusted_total_liabilities = reported_total_liabilities + untaxed_tax_part

    total_eq_and_liab = adjusted_equity + adjusted_total_liabilities
    balance_diff = total_assets - total_eq_and_liab

    balance_sheet = BalanceSheet(
        fixed_assets=round(fixed_assets, 2),
        inventory=round(inventory, 2),
        accounts_receivable=round(ar, 2),
        tax_account_asset=round(tax_acct_asset, 2),
        other_short_term_receivables=round(other_st_rec, 2),
        cash_and_bank=round(cash_bank, 2),
        total_current_assets=round(total_current_assets, 2),
        total_assets=round(total_assets, 2),
        share_capital=round(share_capital, 2),
        retained_earnings_and_other_equity=round(retained_other_equity, 2),
        unclosed_net_income=round(unclosed_net_income, 2),
        reported_equity=round(reported_equity, 2),
        untaxed_reserves=round(untaxed_reserves, 2),
        untaxed_reserves_equity_part=round(untaxed_eq_part, 2),
        untaxed_reserves_deferred_tax_part=round(untaxed_tax_part, 2),
        adjusted_equity=round(adjusted_equity, 2),
        provisions=round(provisions, 2),
        long_term_liabilities=round(lt_liabilities, 2),
        accounts_payable=round(ap_2440, 2),
        tax_account_liability_1630=round(tax_acct_liability, 2),
        vat_payroll_tax_liabilities=round(vat_payroll_liab, 2),
        tax_vat_payroll_total=round(tax_vat_payroll_total, 2),
        other_short_term_liabilities=round(other_st_liab, 2),
        total_short_term_liabilities=round(total_st_liabilities, 2),
        reported_total_liabilities=round(reported_total_liabilities, 2),
        adjusted_total_liabilities=round(adjusted_total_liabilities, 2),
        total_equity_and_liabilities=round(total_eq_and_liab, 2),
        balance_check_diff=round(balance_diff, 2),
        balance_source=balance_source,
        account_lines=bs_lines,
    )

    monthly_series, st_3m, rev_3m, ap_3m = _build_monthly_series(sie, ib_year0, fy_start, fy_end)
    months_covered = _compute_months_covered(fy_start, fy_end, monthly_series)

    # Extract specific BAS 1930 balance (for PSD2 Open Banking reconciliation)
    cash_1930_bal = round(bs_balances[1930], 2) if 1930 in bs_balances else round(cash_bank, 2)

    # Detect positive debit balances on shareholder/related-party loan accounts (1385, 1680, 1684)
    sh_loan_accts = sorted(
        acct
        for acct in SHAREHOLDER_LOAN_ACCOUNTS
        if bs_balances.get(acct, 0.0) > 0.01
    )
    sh_loan_total = round(sum(bs_balances[a] for a in sh_loan_accts), 2)

    return FinancialStatements(
        company_name=sie.header.company_name,
        org_nr=sie.header.org_nr,
        currency=sie.header.currency,
        fiscal_year_start=fy_start,
        fiscal_year_end=fy_end,
        months_covered=months_covered,
        balance_sheet=balance_sheet,
        income_statement=income_stmt,
        monthly_series=monthly_series,
        tax_account_1630_raw=tax_1630_raw,
        vat_2650_liability=round(vat_2650_liab, 2),
        payroll_tax_2710_liability=round(payroll_2710_liab, 2),
        social_fees_2730_liability=round(social_2730_liab, 2),
        cash_1930_balance=cash_1930_bal,
        shareholder_loan_balance=sh_loan_total,
        shareholder_loan_accounts=sh_loan_accts,
        latest_voucher_date=sie.latest_voucher_date,
        st_debt_3m_growth_pct=st_3m,
        revenue_3m_growth_pct=rev_3m,
        ap_2440_3m_growth_pct=ap_3m,
    )
