"""Unit tests for Swedish BAS 2024/2026 account grouping and RR/BR reconstruction."""

from __future__ import annotations

from pathlib import Path

from app.core.bas_mapper import map_sie_to_statements
from app.core.sie4_parser import parse_sie4

FIXTURES_DIR = Path(__file__).resolve().parents[2] / "fixtures"


def test_untaxed_reserves_split_and_balance_equality() -> None:
    raw = (FIXTURES_DIR / "healthy_saas_ab.se").read_bytes()
    sie = parse_sie4(raw)
    stmts = map_sie_to_statements(sie)
    bs = stmts.balance_sheet

    # Untaxed reserves (2110 = 250,000 SEK) must split 79.4% Equity / 20.6% Deferred Tax
    assert bs.untaxed_reserves == 250_000.0
    assert bs.untaxed_reserves_equity_part == 198_500.0
    assert bs.untaxed_reserves_deferred_tax_part == 51_500.0
    assert abs(bs.adjusted_equity - (bs.reported_equity + 198_500.0)) < 0.01

    # Strict balance equality: Assets == Adjusted Equity + Adjusted Total Liabilities
    assert abs(bs.balance_check_diff) < 0.01
    assert abs(bs.total_assets - bs.total_equity_and_liabilities) < 0.01

    # Positive 1630 stays on Asset side
    assert bs.tax_account_asset == 45_000.0
    assert bs.tax_account_liability_1630 == 0.0
    assert len(stmts.monthly_series) == 12


def test_negative_1630_reclassified_as_tax_liability() -> None:
    raw = (FIXTURES_DIR / "tax_kbr_distress_ab.se").read_bytes()
    sie = parse_sie4(raw)
    stmts = map_sie_to_statements(sie)
    bs = stmts.balance_sheet

    assert stmts.tax_account_1630_raw < -300_000.0
    assert bs.tax_account_asset == 0.0
    assert bs.tax_account_liability_1630 == round(abs(stmts.tax_account_1630_raw), 2)
    assert bs.tax_vat_payroll_total == round(
        bs.vat_payroll_tax_liabilities + bs.tax_account_liability_1630, 2
    )
    assert abs(bs.balance_check_diff) < 0.01


def test_mid_year_sie4_without_ub_or_res_computes_from_ib_and_trans() -> None:
    """Verify live mid-year SIE4 exports (no #UB and no #RES) reconstruct exact RR/BR from #IB + #TRANS."""
    mid_year = (
        '#FLAGGA 0\n'
        '#FORMAT PC8\n'
        '#SIETYP 4\n'
        '#FNAMN "Halvårsbolaget AB"\n'
        '#ORGNR 559111-2233\n'
        '#RAR 0 20250101 20251231\n'
        '#IB 0 1930 500000.00\n'
        '#IB 0 2081 -100000.00\n'
        '#IB 0 2091 -300000.00\n'
        '#IB 0 2110 -100000.00\n'
        '#VER A 1 20250115 "Jan revenue"\n'
        '{\n'
        '  #TRANS 1930 {} 200000.00\n'
        '  #TRANS 3011 {} -200000.00\n'
        '}\n'
        '#VER A 2 20250215 "Feb salary and unpaid tax"\n'
        '{\n'
        '  #TRANS 7010 {} 80000.00\n'
        '  #TRANS 1930 {} -50000.00\n'
        '  #TRANS 1630 {} -30000.00\n'
        '}\n'
    ).encode("cp437")

    sie = parse_sie4(mid_year)
    stmts = map_sie_to_statements(sie)
    bs = stmts.balance_sheet
    pl = stmts.income_statement

    assert bs.balance_source == "COMPUTED_IB_PLUS_TRANS"
    assert pl.result_source == "COMPUTED_TRANS"
    assert stmts.months_covered == 2.0
    assert pl.net_revenue == 200_000.0
    assert pl.personnel_costs == 80_000.0
    assert pl.net_income == 120_000.0
    assert bs.cash_and_bank == 650_000.0
    assert bs.tax_account_liability_1630 == 30_000.0
    assert bs.untaxed_reserves_equity_part == 79_400.0
    assert bs.untaxed_reserves_deferred_tax_part == 20_600.0
    assert abs(bs.balance_check_diff) < 0.01
