"""Byte-level encoding detector and deterministic Swedish SIE4 parser.

Follows the official SIE4 specification (SIE-gruppen):
- Standard PC8 encoding is IBM CP437; UTF-8 and Windows-1252/Latin-1 variants are also safely supported.
- Sign convention: Debit = positive (+), Credit = negative (-).
- Every #VER voucher block is strictly validated for double-entry balance (abs(sum(trans)) < 0.01).
"""

from __future__ import annotations

import re

from app.core.models import (
    FiscalYear,
    ParsingAnomaly,
    SIEData,
    SIEHeader,
    SIETransaction,
    SIEVoucher,
)
from app.core.verification import compute_sie4_sha256

SWEDISH_CHARS = set("åäöÅÄÖéÉ")

# CP437 byte values for Swedish characters: å, ä, ö, Å, Ä, Ö
CP437_SWEDISH_BYTES = {0x86, 0x84, 0x94, 0x8F, 0x8E, 0x99}
# Latin-1 / CP1252 byte values for Swedish characters: å, ä, ö, Å, Ä, Ö
LATIN1_SWEDISH_BYTES = {0xE5, 0xE4, 0xF6, 0xC5, 0xC4, 0xD6}


def detect_and_decode_sie(raw: bytes) -> tuple[str, str]:
    """Safely detect encoding of a raw SIE4 byte payload and decode to str.

    Detection order:
    1. UTF-8 BOM (utf-8-sig)
    2. Strict UTF-8 check: if valid UTF-8 and contains non-ASCII Swedish chars, use utf-8.
       If pure ASCII, honor #FORMAT PC8 if declared, else utf-8.
    3. Compare CP437 vs Latin-1/CP1252 Swedish byte signatures (defaulting to cp437 when #FORMAT PC8).
    4. Fallback to cp1252 / latin-1 with replacement so parsing never crashes on mojibake.
    """
    if raw.startswith(b"\xef\xbb\xbf"):
        return raw.decode("utf-8-sig", errors="replace"), "utf-8-sig"

    has_pc8_marker = b"#FORMAT PC8" in raw[:2048].upper()

    # Pure ASCII check first
    if all(b < 128 for b in raw):
        return raw.decode("ascii"), ("cp437" if has_pc8_marker else "utf-8")

    # Try strict UTF-8
    try:
        decoded_utf8 = raw.decode("utf-8")
        # Valid UTF-8 containing non-ASCII characters (such as Swedish åäöÅÄÖ)
        if any(ch in SWEDISH_CHARS for ch in decoded_utf8) or not has_pc8_marker:
            return decoded_utf8, "utf-8"
        # Even if #FORMAT PC8 is present, valid multi-byte UTF-8 almost certainly means UTF-8
        return decoded_utf8, "utf-8"
    except UnicodeDecodeError:
        pass

    # Not valid UTF-8: distinguish CP437 (SIE standard PC8) vs CP1252/Latin-1
    cp437_hits = sum(1 for b in raw if b in CP437_SWEDISH_BYTES)
    latin1_hits = sum(1 for b in raw if b in LATIN1_SWEDISH_BYTES)

    if cp437_hits > latin1_hits:
        return raw.decode("cp437", errors="replace"), "cp437"
    if latin1_hits > cp437_hits:
        return raw.decode("cp1252", errors="replace"), "cp1252"
    if has_pc8_marker:
        return raw.decode("cp437", errors="replace"), "cp437"

    try:
        return raw.decode("cp1252"), "cp1252"
    except UnicodeDecodeError:
        return raw.decode("latin-1", errors="replace"), "latin-1"


def _tokenize_sie_line(line: str) -> list[str]:
    """Tokenize a single SIE4 record line respecting quoted strings and {dimension} blocks."""
    tokens: list[str] = []
    n = len(line)
    i = 0

    while i < n:
        ch = line[i]
        if ch in " \t\r\n":
            i += 1
            continue

        if ch == '"':
            i += 1
            buf: list[str] = []
            while i < n:
                if line[i] == "\\" and i + 1 < n and line[i + 1] in ('"', "\\"):
                    buf.append(line[i + 1])
                    i += 2
                elif line[i] == '"':
                    i += 1
                    break
                else:
                    buf.append(line[i])
                    i += 1
            tokens.append("".join(buf))
            continue

        if ch == "{":
            depth = 1
            start = i
            i += 1
            in_quote = False
            while i < n and depth > 0:
                c = line[i]
                if c == '"' and (i == 0 or line[i - 1] != "\\"):
                    in_quote = not in_quote
                elif not in_quote:
                    if c == "{":
                        depth += 1
                    elif c == "}":
                        depth -= 1
                i += 1
            tokens.append(line[start:i])
            continue

        start = i
        while i < n and line[i] not in ' \t\r\n"':
            if line[i] == "{" and i > start:
                break
            i += 1
        tokens.append(line[start:i])

    return tokens


def _parse_dimensions(brace_token: str) -> dict[str, str]:
    """Parse SIE4 object list token like '{1 \"100\" 6 \"P1\"}' or '{}'."""
    inner = brace_token.strip()
    if inner.startswith("{") and inner.endswith("}"):
        inner = inner[1:-1].strip()
    if not inner:
        return {}
    parts = _tokenize_sie_line(inner)
    dims: dict[str, str] = {}
    for idx in range(0, len(parts) - 1, 2):
        dims[parts[idx]] = parts[idx + 1]
    return dims


def _parse_float(raw: str) -> float:
    cleaned = raw.strip().replace(" ", "").replace(",", ".")
    return float(cleaned)


def _parse_int_account(raw: str) -> int | None:
    cleaned = raw.strip()
    if re.fullmatch(r"\d{3,6}", cleaned):
        return int(cleaned)
    return None


def parse_sie4(raw_bytes: bytes) -> SIEData:
    """Parse a raw SIE4 (.se/.si) byte stream into structured, verified SIEData."""
    if not raw_bytes or not raw_bytes.strip():
        return SIEData(
            encoding_detected="utf-8",
            header=SIEHeader(),
            anomalies=[
                ParsingAnomaly(
                    code="EMPTY_FILE",
                    severity="ERROR",
                    message="Uploaded SIE4 file is empty.",
                )
            ],
        )

    text, encoding_detected = detect_and_decode_sie(raw_bytes)
    lines = text.splitlines()

    header = SIEHeader()
    accounts: dict[int, str] = {}
    ib: dict[int, dict[int, float]] = {}
    ub: dict[int, dict[int, float]] = {}
    res: dict[int, dict[int, float]] = {}
    vouchers: list[SIEVoucher] = []
    anomalies: list[ParsingAnomaly] = []

    current_voucher: SIEVoucher | None = None
    in_voucher_block = False

    for line_no, raw_line in enumerate(lines, start=1):
        stripped = raw_line.strip()
        if not stripped:
            continue

        if stripped == "{":
            if current_voucher is not None:
                in_voucher_block = True
            continue

        if stripped == "}":
            if current_voucher is not None:
                diff = round(sum(t.amount for t in current_voucher.transactions), 2)
                current_voucher.balance_diff = diff
                current_voucher.is_balanced = abs(diff) < 0.01
                if not current_voucher.is_balanced:
                    vref = f"{current_voucher.series}{current_voucher.number}".strip()
                    anomalies.append(
                        ParsingAnomaly(
                            code="UNBALANCED_VOUCHER",
                            severity="ERROR",
                            message=(
                                f"Voucher {vref} ({current_voucher.date}) is out of balance by "
                                f"{diff:,.2f} SEK."
                            ),
                            voucher_ref=vref,
                            amount_diff=diff,
                        )
                    )
                vouchers.append(current_voucher)
                current_voucher = None
                in_voucher_block = False
            continue

        tokens = _tokenize_sie_line(stripped)
        if not tokens:
            continue

        tag = tokens[0].upper()

        # Inside a #VER block: handle transactions (#TRANS, #BTRANS; skip #RTRANS deleted entries)
        if current_voucher is not None and tag in ("#TRANS", "#BTRANS", "#RTRANS"):
            if tag == "#RTRANS":
                # #RTRANS denotes a struck/removed transaction per SIE4 specification
                continue
            try:
                acct = _parse_int_account(tokens[1]) if len(tokens) > 1 else None
                if acct is None:
                    anomalies.append(
                        ParsingAnomaly(
                            code="INVALID_ACCOUNT",
                            severity="WARNING",
                            message=f"Line {line_no}: Could not parse account in {tag}: {stripped}",
                        )
                    )
                    continue

                # Standard SIE4 #TRANS format:
                # #TRANS <account> {<dimensions>} <amount> [<transdate>] [<transtext>] [<quantity>] [<sign>]
                idx = 2
                dims: dict[str, str] = {}
                if idx < len(tokens) and tokens[idx].startswith("{"):
                    dims = _parse_dimensions(tokens[idx])
                    idx += 1

                if idx >= len(tokens):
                    anomalies.append(
                        ParsingAnomaly(
                            code="MISSING_AMOUNT",
                            severity="WARNING",
                            message=f"Line {line_no}: Missing transaction amount in {stripped}",
                        )
                    )
                    continue

                amount = _parse_float(tokens[idx])
                idx += 1
                trans_date = tokens[idx] if idx < len(tokens) and tokens[idx] else None
                idx += 1
                trans_text = tokens[idx] if idx < len(tokens) and tokens[idx] else None

                current_voucher.transactions.append(
                    SIETransaction(
                        account=acct,
                        amount=amount,
                        dimensions=dims,
                        trans_date=trans_date,
                        text=trans_text,
                    )
                )
            except (ValueError, IndexError) as exc:
                anomalies.append(
                    ParsingAnomaly(
                        code="TRANS_PARSE_ERROR",
                        severity="WARNING",
                        message=f"Line {line_no}: Failed to parse transaction ({exc})",
                    )
                )
            continue

        # Header & Chart of Accounts & Balances & Voucher starts
        if tag == "#FNAMN" and len(tokens) >= 2:
            header.company_name = tokens[1].strip() or header.company_name
        elif tag == "#ORGNR" and len(tokens) >= 2:
            header.org_nr = tokens[1].strip()
        elif tag == "#SIETYP" and len(tokens) >= 2:
            try:
                header.sie_type = int(tokens[1])
            except ValueError:
                pass
        elif tag == "#FORMAT" and len(tokens) >= 2:
            header.format_tag = tokens[1].strip()
        elif tag == "#PROGRAM" and len(tokens) >= 2:
            header.program = " ".join(tokens[1:]).strip()
        elif tag == "#GEN" and len(tokens) >= 2:
            header.gen_date = tokens[1].strip()
        elif tag == "#VALUTA" and len(tokens) >= 2:
            header.currency = tokens[1].strip().upper() or "SEK"
        elif tag == "#KPTYP" and len(tokens) >= 2:
            header.chart_type = tokens[1].strip()
        elif tag == "#RAR" and len(tokens) >= 4:
            try:
                header.fiscal_years.append(
                    FiscalYear(
                        year_index=int(tokens[1]),
                        start_date=tokens[2].strip(),
                        end_date=tokens[3].strip(),
                    )
                )
            except ValueError:
                anomalies.append(
                    ParsingAnomaly(
                        code="INVALID_RAR",
                        severity="WARNING",
                        message=f"Line {line_no}: Invalid #RAR record: {stripped}",
                    )
                )
        elif tag == "#KONTO" and len(tokens) >= 3:
            acct = _parse_int_account(tokens[1])
            if acct is not None:
                accounts[acct] = tokens[2].strip()
        elif tag in ("#IB", "#UB", "#RES") and len(tokens) >= 4:
            try:
                year_idx = int(tokens[1])
                acct = _parse_int_account(tokens[2])
                amount = _parse_float(tokens[3])
                if acct is None:
                    continue
                target_map = ib if tag == "#IB" else (ub if tag == "#UB" else res)
                target_map.setdefault(year_idx, {})[acct] = round(amount, 2)
            except ValueError as exc:
                anomalies.append(
                    ParsingAnomaly(
                        code="BALANCE_PARSE_ERROR",
                        severity="WARNING",
                        message=f"Line {line_no}: Invalid {tag} record ({exc})",
                    )
                )
        elif tag == "#VER":
            # Flush any unclosed prior voucher defensively
            if current_voucher is not None:
                anomalies.append(
                    ParsingAnomaly(
                        code="UNCLOSED_VOUCHER",
                        severity="ERROR",
                        message=f"Line {line_no}: Prior voucher {current_voucher.series}{current_voucher.number} was never closed with '}}'.",
                        voucher_ref=f"{current_voucher.series}{current_voucher.number}",
                    )
                )
                vouchers.append(current_voucher)

            # #VER <series> <verno> <verdate> [<vertext>] [<regdate>] [<sign>]
            series = tokens[1] if len(tokens) > 1 else ""
            number = tokens[2] if len(tokens) > 2 else ""
            ver_date = tokens[3] if len(tokens) > 3 else ""
            ver_text = tokens[4] if len(tokens) > 4 else ""

            current_voucher = SIEVoucher(
                series=series,
                number=number,
                date=ver_date,
                text=ver_text,
            )
            # Handle rare single-line '{' appended at end of #VER line
            in_voucher_block = stripped.endswith("{")

    # Handle EOF with unclosed voucher
    if current_voucher is not None and in_voucher_block:
        diff = round(sum(t.amount for t in current_voucher.transactions), 2)
        current_voucher.balance_diff = diff
        current_voucher.is_balanced = abs(diff) < 0.01
        anomalies.append(
            ParsingAnomaly(
                code="UNCLOSED_VOUCHER_EOF",
                severity="ERROR",
                message=f"Voucher {current_voucher.series}{current_voucher.number} reached EOF without closing '}}'.",
                voucher_ref=f"{current_voucher.series}{current_voucher.number}",
                amount_diff=diff,
            )
        )
        vouchers.append(current_voucher)

    unbalanced_count = sum(1 for v in vouchers if not v.is_balanced)
    max_diff = max((abs(v.balance_diff) for v in vouchers), default=0.0)
    valid_ver_dates = [
        v.date.strip()[:8]
        for v in vouchers
        if len(v.date.strip()) >= 8 and v.date.strip()[:8].isdigit()
    ]
    latest_voucher_date = max(valid_ver_dates) if valid_ver_dates else None

    return SIEData(
        encoding_detected=encoding_detected,
        sie4_sha256=compute_sie4_sha256(raw_bytes),
        header=header,
        accounts=accounts,
        ib=ib,
        ub=ub,
        res=res,
        vouchers=vouchers,
        anomalies=anomalies,
        total_vouchers=len(vouchers),
        unbalanced_vouchers=unbalanced_count,
        max_voucher_diff=round(max_diff, 2),
        latest_voucher_date=latest_voucher_date,
    )
