"""Unit tests for CP437/UTF-8/Latin-1 encoding detection and Swedish SIE4 parsing."""

from __future__ import annotations

from pathlib import Path

from app.core.sie4_parser import detect_and_decode_sie, parse_sie4

FIXTURES_DIR = Path(__file__).resolve().parents[2] / "fixtures"


def test_cp437_swedish_chars_and_fixture_integrity() -> None:
    raw = (FIXTURES_DIR / "healthy_saas_ab.se").read_bytes()
    sie = parse_sie4(raw)

    assert sie.encoding_detected == "cp437"
    assert sie.header.company_name == "NordicFlow SaaS AB"
    assert sie.header.org_nr == "559214-8821"
    assert sie.header.sie_type == 4
    assert sie.header.currency == "SEK"
    # Verify Swedish characters å, ä, ö decoded cleanly from CP437
    assert "Företagskonto" in sie.accounts[1930]
    assert "Försäljning tjänster" in sie.accounts[3011]
    assert "Avräkning för skatter" in sie.accounts[1630]
    assert sie.total_vouchers > 80
    assert sie.unbalanced_vouchers == 0
    assert sie.max_voucher_diff == 0.0
    assert sie.anomalies == []


def test_utf8_and_cp1252_encoding_detection() -> None:
    sample_str = (
        '#FLAGGA 0\r\n'
        '#SIETYP 4\r\n'
        '#FNAMN "Ångbåtsbolaget Örnen AB"\r\n'
        '#ORGNR 556000-1234\r\n'
        '#KONTO 1930 "Företagskonto"\r\n'
        '#KONTO 3011 "Försäljning tjänster"\r\n'
        '#VER A 1 20250115 "Försäljning med åäöÅÄÖ"\r\n'
        '{\r\n'
        '  #TRANS 1930 {} 1000.00\r\n'
        '  #TRANS 3011 {} -1000.00\r\n'
        '}\r\n'
    )

    # UTF-8
    utf8_sie = parse_sie4(sample_str.encode("utf-8"))
    assert utf8_sie.encoding_detected == "utf-8"
    assert utf8_sie.header.company_name == "Ångbåtsbolaget Örnen AB"
    assert utf8_sie.unbalanced_vouchers == 0

    # CP1252 / Latin-1
    cp1252_sie = parse_sie4(sample_str.encode("cp1252"))
    assert cp1252_sie.encoding_detected == "cp1252"
    assert cp1252_sie.header.company_name == "Ångbåtsbolaget Örnen AB"
    assert cp1252_sie.accounts[1930] == "Företagskonto"


def test_unbalanced_voucher_and_rtrans_handling() -> None:
    sie_text = (
        '#FLAGGA 0\n'
        '#FORMAT PC8\n'
        '#SIETYP 4\n'
        '#FNAMN "Trasig Bokföring AB"\n'
        '#ORGNR 559999-0001\n'
        '#RAR 0 20250101 20251231\n'
        '#VER A 1 20250201 "Balanced with struck #RTRANS"\n'
        '{\n'
        '  #TRANS 1930 {1 "100"} 5000.00\n'
        '  #TRANS 3011 {} -5000.00\n'
        '  #RTRANS 3011 {} -9999.00\n'
        '}\n'
        '#VER A 2 20250202 "Intentionally unbalanced voucher"\n'
        '{\n'
        '  #TRANS 1930 {} 2500.00\n'
        '  #TRANS 3011 {} -2000.00\n'
        '}\n'
    ).encode("cp437")

    sie = parse_sie4(sie_text)
    assert sie.total_vouchers == 2
    assert sie.vouchers[0].is_balanced is True
    assert sie.vouchers[0].transactions[0].dimensions == {"1": "100"}
    assert sie.vouchers[1].is_balanced is False
    assert sie.vouchers[1].balance_diff == 500.0
    assert sie.unbalanced_vouchers == 1
    assert sie.max_voucher_diff == 500.0
    assert any(a.code == "UNBALANCED_VOUCHER" and a.voucher_ref == "A2" for a in sie.anomalies)


def test_corrupted_bytes_never_crash() -> None:
    corrupted = b'#FNAMN "Test \xff\xfe\x80 AB"\n#VER A 1 20250101 "ok"\n{\n#TRANS 1930 {} 10\n#TRANS 3011 {} -10\n}\n'
    decoded, enc = detect_and_decode_sie(corrupted)
    assert isinstance(decoded, str)
    assert enc in ("cp437", "cp1252", "latin-1", "utf-8")
    sie = parse_sie4(corrupted)
    assert sie.total_vouchers == 1
    assert sie.unbalanced_vouchers == 0
