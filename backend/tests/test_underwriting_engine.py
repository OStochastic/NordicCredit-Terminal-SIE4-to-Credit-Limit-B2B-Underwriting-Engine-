"""Unit tests for the deterministic underwriting engine, knock-out rules, haircuts, and stress testing."""

from __future__ import annotations

from pathlib import Path

from app.core.models import StressParameters
from app.core.report_generator import render_credit_memo_html
from app.core.sie4_parser import parse_sie4
from app.core.underwriting_engine import evaluate_underwriting, underwrite_sie_data

FIXTURES_DIR = Path(__file__).resolve().parents[2] / "fixtures"


def test_healthy_saas_fixture_approved_aa() -> None:
    sie = parse_sie4((FIXTURES_DIR / "healthy_saas_ab.se").read_bytes())
    decision = underwrite_sie_data(sie, data_source="DEMO_FIXTURE")

    assert decision.verdict == "APPROVED"
    assert decision.risk_grade == "AA"
    assert decision.recommended_limit_sek > 0
    assert decision.recommended_limit_sek % 5_000 == 0
    assert decision.hard_stops_triggered == []
    assert decision.soft_flags_triggered == []
    assert decision.ratios.altman_z.zone == "SAFE"
    assert decision.ratios.altman_z.z_double_prime > 4.0
    assert decision.limit_waterfall[-1].running_limit_sek == decision.recommended_limit_sek


def test_liquidity_strain_bygg_fixture_manual_review_b() -> None:
    sie = parse_sie4((FIXTURES_DIR / "liquidity_strain_bygg_ab.se").read_bytes())
    decision = underwrite_sie_data(sie, data_source="DEMO_FIXTURE")

    assert decision.verdict == "MANUAL_REVIEW"
    assert decision.risk_grade == "B"
    assert decision.recommended_limit_sek > 0
    assert decision.recommended_limit_sek < decision.base_capacity_sek
    assert decision.hard_stops_triggered == []
    assert "FLAG_SURGING_ST_DEBT" in decision.soft_flags_triggered
    assert "FLAG_LOW_LIQUIDITY" in decision.soft_flags_triggered
    assert "FLAG_THIN_CASH_BUFFER" in decision.soft_flags_triggered


def test_tax_kbr_distress_fixture_declined_hard_stops() -> None:
    sie = parse_sie4((FIXTURES_DIR / "tax_kbr_distress_ab.se").read_bytes())
    decision = underwrite_sie_data(sie, data_source="DEMO_FIXTURE")

    assert decision.verdict == "DECLINED"
    assert decision.risk_grade == "D"
    assert decision.recommended_limit_sek == 0
    assert "KO_KBR_RISK" in decision.hard_stops_triggered
    assert "KO_TAX_ARREARS" in decision.hard_stops_triggered
    assert "KO_CRITICAL_INSOLVENCY" in decision.hard_stops_triggered


def test_unbalanced_sie4_triggers_bookkeeping_integrity_knockout() -> None:
    bad_sie = parse_sie4(
        (
            '#FLAGGA 0\n#FORMAT PC8\n#SIETYP 4\n#FNAMN "Obalans AB"\n#ORGNR 556000-9999\n'
            '#RAR 0 20250101 20251231\n'
            '#IB 0 1930 1000000.00\n#IB 0 2081 -100000.00\n#IB 0 2091 -900000.00\n'
            '#VER A 1 20250301 "Corrupt entry"\n{\n  #TRANS 1930 {} 50000.00\n  #TRANS 3011 {} -45000.00\n}\n'
        ).encode("cp437")
    )
    decision = underwrite_sie_data(bad_sie)
    assert decision.verdict == "DECLINED"
    assert decision.risk_grade == "D"
    assert decision.recommended_limit_sek == 0
    assert "KO_BOOKKEEPING_INTEGRITY" in decision.hard_stops_triggered


def test_stress_simulation_reduces_limit_and_keeps_balance_sheet_balanced() -> None:
    sie = parse_sie4((FIXTURES_DIR / "healthy_saas_ab.se").read_bytes())
    base = underwrite_sie_data(sie)

    stressed = evaluate_underwriting(
        base.statements,
        stress_params=StressParameters(
            revenue_shock_pct=-35.0,
            st_debt_shock_pct=40.0,
            policy_cap_pct=100.0,
        ),
        data_source="SIMULATION",
    )

    assert abs(stressed.statements.balance_sheet.balance_check_diff) < 0.01
    assert stressed.recommended_limit_sek < base.recommended_limit_sek
    assert stressed.ratios.altman_z.z_double_prime < base.ratios.altman_z.z_double_prime


def test_credit_memo_print_ready_html_generation() -> None:
    sie = parse_sie4((FIXTURES_DIR / "healthy_saas_ab.se").read_bytes())
    decision = underwrite_sie_data(sie)

    html = render_credit_memo_html(decision)
    assert "NordicFlow SaaS AB" in html
    assert "559214-8821" in html
    assert "APPROVED" in html
    assert "225 000 SEK" in html
    assert "Print / Save as PDF" in html
    assert "@media print" in html

    auto_print_html = render_credit_memo_html(decision, auto_print=True)
    assert "window.print()" in auto_print_html
