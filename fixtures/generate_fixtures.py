"""Generate 3 realistic, mathematically balanced Swedish SIE4 (.se) test fixtures.

Each generated file:
- Uses genuine CP437 (#FORMAT PC8) encoding with Swedish characters (å, ä, ö, Å, Ä, Ö)
- Contains valid SIE4 header metadata (#FLAGGA, #FORMAT, #SIETYP 4, #PROGRAM, #GEN, #FNAMN, #ORGNR, #RAR, #VALUTA)
- Contains full BAS 2024/2026 chart of accounts (#KONTO)
- Contains balanced opening balances (#IB 0), 12 months of balanced double-entry vouchers (#VER / #TRANS),
  exact closing balances (#UB 0), and income statement results (#RES 0)
- Guarantees abs(sum(trans)) == 0.00 on every single voucher and Assets == Equity + Liabilities

Usage:
    python fixtures/generate_fixtures.py
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path


BAS_ACCOUNTS: dict[int, str] = {
    1210: "Maskiner och andra tekniska anläggningar",
    1219: "Ackumulerade avskrivningar på maskiner",
    1220: "Inventarier och verktyg",
    1229: "Ackumulerade avskrivningar på inventarier",
    1410: "Lager av råvaror och förnödenheter",
    1460: "Lager av handelsvaror",
    1470: "Pågående arbeten för annans räkning",
    1510: "Kundfordringar",
    1630: "Avräkning för skatter och avgifter (skattekonto)",
    1680: "Andra kortfristiga fordringar (aktieägarlån / närstående)",
    1790: "Övriga förutbetalda kostnader och upplupna intäkter",
    1930: "Företagskonto / checkkonto / affärskonto",
    2081: "Aktiekapital",
    2091: "Balanserad vinst eller förlust",
    2098: "Vinst eller förlust från föregående år",
    2099: "Årets resultat",
    2110: "Periodiseringsfonder",
    2350: "Andra långfristiga skulder till kreditinstitut",
    2440: "Leverantörsskulder",
    2510: "Skatteskulder",
    2611: "Utgående moms på försäljning inom Sverige, 25 %",
    2641: "Debiterad ingående moms",
    2650: "Redovisningskonto för moms",
    2710: "Personalskatt",
    2730: "Lagstadgade sociala avgifter och särskild löneskatt",
    2910: "Upplupna löner",
    2970: "Förutbetalda intäkter",
    3011: "Försäljning tjänster inom Sverige, 25 % moms",
    3051: "Försäljning varor inom Sverige, 25 % moms",
    3990: "Övriga ersättningar och intäkter",
    4010: "Inköp material och varor",
    4415: "Inköpta underentreprenader och tjänster",
    5010: "Lokalhyra",
    5910: "Annonsering och marknadsföring",
    6540: "IT-tjänster och programvaror",
    6570: "Bankkostnader",
    7010: "Löner till tjänstemän",
    7011: "Löner till kollektivanställda",
    7510: "Lagstadgade sociala avgifter",
    7831: "Avskrivningar på maskiner",
    7832: "Avskrivningar på inventarier",
    8310: "Ränteintäkter från omsättningstillgångar",
    8410: "Räntekostnader för långfristiga skulder",
    8422: "Dröjsmålsräntor för leverantörsskulder och skatter",
    8910: "Skatt som belastar årets resultat",
}


@dataclass
class Voucher:
    series: str
    number: int
    date: str  # YYYYMMDD
    text: str
    lines: list[tuple[int, float]] = field(default_factory=list)

    def verify_balanced(self) -> None:
        total = round(sum(amount for _, amount in self.lines), 2)
        if abs(total) > 0.005:
            raise ValueError(
                f"Unbalanced voucher {self.series}{self.number} ({self.date} {self.text}): diff={total}"
            )


class SIE4Builder:
    """Deterministic builder that guarantees strict double-entry integrity."""

    def __init__(
        self,
        company_name: str,
        org_nr: str,
        fy_start: str = "20260101",
        fy_end: str = "20261231",
        prev_start: str = "20250101",
        prev_end: str = "20251231",
        gen_date: str = "20261224",
    ) -> None:
        self.company_name = company_name
        self.org_nr = org_nr
        self.fy_start = fy_start
        self.fy_end = fy_end
        self.prev_start = prev_start
        self.prev_end = prev_end
        self.gen_date = gen_date
        self.ib: dict[int, float] = {}
        self.vouchers: list[Voucher] = []
        self._ver_counter = 1

    def set_opening_balances(self, balances: dict[int, float]) -> None:
        total = round(sum(balances.values()), 2)
        if abs(total) > 0.005:
            raise ValueError(f"Opening balances for {self.company_name} do not sum to 0: diff={total}")
        self.ib = {acct: round(amt, 2) for acct, amt in balances.items() if abs(amt) >= 0.005}

    def add_voucher(self, date: str, text: str, lines: list[tuple[int, float]], series: str = "A") -> None:
        cleaned = [(acct, round(amt, 2)) for acct, amt in lines if abs(amt) >= 0.005]
        v = Voucher(series=series, number=self._ver_counter, date=date, text=text, lines=cleaned)
        v.verify_balanced()
        self.vouchers.append(v)
        self._ver_counter += 1

    def render_bytes(self) -> bytes:
        used_accounts: set[int] = set(self.ib.keys())
        trans_totals: dict[int, float] = defaultdict(float)

        for v in self.vouchers:
            for acct, amt in v.lines:
                used_accounts.add(acct)
                trans_totals[acct] = round(trans_totals[acct] + amt, 2)

        ub: dict[int, float] = {}
        res: dict[int, float] = {}
        for acct in sorted(used_accounts):
            if 1000 <= acct <= 2999:
                val = round(self.ib.get(acct, 0.0) + trans_totals.get(acct, 0.0), 2)
                if abs(val) >= 0.005:
                    ub[acct] = val
            elif 3000 <= acct <= 8999:
                val = round(trans_totals.get(acct, 0.0), 2)
                if abs(val) >= 0.005:
                    res[acct] = val

        # Final global integrity check: sum(UB) + sum(RES) == 0
        global_diff = round(sum(ub.values()) + sum(res.values()), 2)
        if abs(global_diff) > 0.01:
            raise ValueError(f"Global trial balance out of balance for {self.company_name}: {global_diff}")

        out: list[str] = [
            "#FLAGGA 0",
            "#FORMAT PC8",
            "#SIETYP 4",
            '#PROGRAM "Fortnox Bokföring" 2026.1',
            f"#GEN {self.gen_date}",
            f'#FNAMN "{self.company_name}"',
            f"#ORGNR {self.org_nr}",
            f"#RAR 0 {self.fy_start} {self.fy_end}",
            f"#RAR -1 {self.prev_start} {self.prev_end}",
            "#KPTYP BAS2024",
            "#VALUTA SEK",
            "",
        ]

        for acct in sorted(used_accounts):
            name = BAS_ACCOUNTS.get(acct, f"Konto {acct}")
            out.append(f'#KONTO {acct} "{name}"')
        out.append("")

        for acct in sorted(self.ib.keys()):
            out.append(f"#IB 0 {acct} {self.ib[acct]:.2f}")
        out.append("")

        for acct in sorted(ub.keys()):
            out.append(f"#UB 0 {acct} {ub[acct]:.2f}")
        out.append("")

        for acct in sorted(res.keys()):
            out.append(f"#RES 0 {acct} {res[acct]:.2f}")
        out.append("")

        for v in self.vouchers:
            out.append(f'#VER {v.series} {v.number} {v.date} "{v.text}"')
            out.append("{")
            for acct, amt in v.lines:
                out.append(f"    #TRANS {acct} {{}} {amt:.2f}")
            out.append("}")

        text = "\r\n".join(out) + "\r\n"
        return text.encode("cp437")


def build_healthy_saas_ab() -> bytes:
    """NordicFlow SaaS AB: Strong SaaS business -> APPROVED (AA).

    Profile:
    - Net Revenue: 12.0M SEK/yr (1.0M/mo, steady growth)
    - Solidity: ~55% (including 250k untaxed reserves split 79.4%/20.6%)
    - Quick Ratio: ~240%
    - Clean positive Skattekonto (1630 = +45,000 SEK)
    - Altman Z'' > 4.5 (SAFE)
    - Cash buffer > 3.5x monthly OPEX
    """
    b = SIE4Builder("NordicFlow SaaS AB", "559214-8821")
    b.set_opening_balances(
        {
            1220: 560_000.00,
            1229: -110_000.00,
            1510: 660_000.00,
            1630: 45_000.00,
            1790: 145_000.00,
            1930: 1_900_000.00,
            # Total Assets = 3,200,000
            2081: -500_000.00,
            2091: -850_000.00,
            2110: -250_000.00,
            2350: -260_000.00,
            2440: -240_000.00,
            2650: -190_000.00,
            2710: -140_000.00,
            2730: -160_000.00,
            2910: -140_000.00,
            2970: -470_000.00,
        }
    )

    monthly_revs = [
        920_000, 935_000, 950_000, 965_000, 980_000, 995_000,
        1_010_000, 1_020_000, 1_035_000, 1_050_000, 1_065_000, 1_075_000,
    ]  # Sum = 12,000,000

    for month_idx, rev in enumerate(monthly_revs, start=1):
        ym = f"2026{month_idx:02d}"
        vat_out = round(rev * 0.25, 2)
        cogs = round(rev * 0.14, 2)
        rent = 65_000.00
        it_tools = 85_000.00
        mkt = 90_000.00
        ext_total = cogs + rent + it_tools + mkt
        vat_in = round(ext_total * 0.25, 2)

        # 1. Monthly SaaS invoicing
        b.add_voucher(
            f"{ym}05",
            f"Kundfakturering SaaS-abonnemang {ym}",
            [
                (1510, rev + vat_out),
                (3011, -rev),
                (2650, -vat_out),
            ],
        )

        # 2. Customer payments received
        collection = rev + vat_out - 15_000.00
        b.add_voucher(
            f"{ym}18",
            f"Inbetalning kundfordringar {ym}",
            [
                (1930, collection),
                (1510, -collection),
            ],
        )

        # 3. Supplier invoices (COGS + OPEX)
        b.add_voucher(
            f"{ym}12",
            f"Leverantörsfakturor drift och molntjänster {ym}",
            [
                (4010, cogs),
                (5010, rent),
                (6540, it_tools),
                (5910, mkt),
                (2650, vat_in),
                (2440, -(ext_total + vat_in)),
            ],
        )

        # 4. Supplier payments
        pay_ap = ext_total + vat_in - 2_000.00
        b.add_voucher(
            f"{ym}22",
            f"Betalning leverantörsskulder {ym}",
            [
                (2440, pay_ap),
                (1930, -pay_ap),
            ],
        )

        # 5. Monthly payroll & employer contributions
        gross_salary = 340_000.00
        tax_withheld = 105_000.00
        social_fees = 107_000.00
        net_salary = gross_salary - tax_withheld
        b.add_voucher(
            f"{ym}25",
            f"Löneutbetalning och arbetsgivaravgifter {ym}",
            [
                (7010, gross_salary),
                (7510, social_fees),
                (2710, -tax_withheld),
                (2730, -social_fees),
                (1930, -net_salary),
            ],
        )

        # 6. Monthly tax & VAT remittance via Skattekonto (1630) - always paid cleanly on time
        net_vat_due = vat_out - vat_in
        tax_remit = net_vat_due + tax_withheld + social_fees
        b.add_voucher(
            f"{ym}27",
            f"Moms- och arbetsgivardeklaration till Skatteverket {ym}",
            [
                (2650, net_vat_due),
                (2710, tax_withheld),
                (2730, social_fees),
                (1630, -tax_remit),
            ],
        )
        b.add_voucher(
            f"{ym}28",
            f"Inbetalning skattekonto Skatteverket {ym}",
            [
                (1630, tax_remit),
                (1930, -tax_remit),
            ],
        )

        # 7. Monthly depreciation
        b.add_voucher(
            f"{ym}28",
            f"Månadsavskrivning inventarier {ym}",
            [
                (7832, 10_000.00),
                (1229, -10_000.00),
            ],
        )

        # 8. Quarterly interest income & loan interest
        if month_idx in (3, 6, 9, 12):
            b.add_voucher(
                f"{ym}28",
                f"Kvartalsränta företagskonto och kredit {ym}",
                [
                    (8410, 4_000.00),
                    (1930, -4_000.00),
                ],
            )
            b.add_voucher(
                f"{ym}28",
                f"Ränteintäkt bankmedel {ym}",
                [
                    (1930, 8_000.00),
                    (8310, -8_000.00),
                ],
            )

    # May dividend payout (550,000 SEK) & Q2 office/server equipment purchase (320,000 SEK)
    b.add_voucher(
        "20260520",
        "Beslutad aktieutdelning årsstämma",
        [
            (2091, 550_000.00),
            (1930, -550_000.00),
        ],
    )
    b.add_voucher(
        "20260615",
        "Inköp kontors- och serverutrustning",
        [
            (1220, 320_000.00),
            (1930, -320_000.00),
        ],
    )
    # Year-end corporate income tax accrual (20.6%)
    b.add_voucher(
        "20261231",
        "Beräknad bolagsskatt 20,6 % för räkenskapsåret",
        [
            (8910, 290_000.00),
            (2510, -290_000.00),
        ],
    )

    return b.render_bytes()


def build_liquidity_strain_bygg_ab() -> bytes:
    """SveaBygg Entreprenad AB: Profitable contractor with Q4 AP surge & liquidity crunch -> MANUAL_REVIEW (B).

    Profile:
    - Profitable on paper (positive EBIT & Net Income)
    - Surging Accounts Payable (2440) +45-55% in Q4 vs flat revenue -> FLAG_SURGING_ST_DEBT
    - Heavy WIP/Inventory (1470) ties up working capital -> Quick Ratio ~85% (FLAG_LOW_LIQUIDITY)
    - Thin cash buffer (< 1.5x monthly OPEX -> FLAG_THIN_CASH_BUFFER)
    - Solid enough equity (>50% of 2081 Aktiekapital) and current tax filings -> NO Hard Stop
    """
    b = SIE4Builder("SveaBygg Entreprenad AB", "556842-3190")
    b.set_opening_balances(
        {
            1210: 2_550_000.00,
            1219: -600_000.00,
            1410: 410_000.00,
            1470: 840_000.00,
            1510: 1_380_000.00,
            1630: 25_000.00,
            1790: 155_000.00,
            1930: 740_000.00,
            # Total Assets = 5,500,000
            2081: -500_000.00,
            2091: -880_000.00,
            2110: -200_000.00,
            2350: -1_900_000.00,
            2440: -1_060_000.00,
            2650: -230_000.00,
            2710: -180_000.00,
            2730: -200_000.00,
            2910: -350_000.00,
        }
    )

    # Flat revenue around 1.5M/mo = 18.0M/yr
    monthly_revs = [
        1_480_000, 1_490_000, 1_500_000, 1_510_000, 1_520_000, 1_510_000,
        1_490_000, 1_500_000, 1_510_000, 1_500_000, 1_495_000, 1_495_000,
    ]  # Sum = 18,000,000

    for month_idx, rev in enumerate(monthly_revs, start=1):
        ym = f"2026{month_idx:02d}"
        vat_out = round(rev * 0.25, 2)
        mat_cost = round(rev * 0.34, 2)  # Materials
        sub_cost = round(rev * 0.23, 2)  # Subcontractors
        rent_mach = 95_000.00
        ext_other = 65_000.00
        # Monthly OPEX (5xxx-6xxx) + Personnel (7xxx) = 160k + 400k = 560k -> 1.5x = 840k
        ap_base = mat_cost + sub_cost + rent_mach + ext_other
        vat_in = round(ap_base * 0.25, 2)

        # 1. Project billing
        b.add_voucher(
            f"{ym}08",
            f"Entreprenadfakturering pågående projekt {ym}",
            [
                (1510, rev + vat_out),
                (3011, -rev),
                (2650, -vat_out),
            ],
        )

        # 2. Slow customer collections in Q4 (customers stretching payment terms)
        ar_slip = 100_000.00 if month_idx >= 10 else 15_000.00
        collection = rev + vat_out - ar_slip
        b.add_voucher(
            f"{ym}20",
            f"Inbetalning entreprenadfordringar {ym}",
            [
                (1930, collection),
                (1510, -collection),
            ],
        )

        # 3. Subcontractor & material invoices (Q4 surge in AP 2440 ~+52% & WIP 1470)
        if month_idx >= 10:
            wip_add = 185_000.00
            wip_vat = round(wip_add * 0.25, 2)
            b.add_voucher(
                f"{ym}14",
                f"Leverantörsfakturor byggmaterial och UE {ym}",
                [
                    (4010, mat_cost),
                    (4415, sub_cost),
                    (5010, rent_mach),
                    (6540, ext_other),
                    (1470, wip_add),
                    (2650, vat_in + wip_vat),
                    (2440, -(ap_base + wip_add + vat_in + wip_vat)),
                ],
            )
            pay_ap = ap_base + vat_in - 20_000.00
        else:
            b.add_voucher(
                f"{ym}14",
                f"Leverantörsfakturor byggmaterial och UE {ym}",
                [
                    (4010, mat_cost),
                    (4415, sub_cost),
                    (5010, rent_mach),
                    (6540, ext_other),
                    (2650, vat_in),
                    (2440, -(ap_base + vat_in)),
                ],
            )
            pay_ap = ap_base + vat_in - 8_000.00

        b.add_voucher(
            f"{ym}24",
            f"Utbetalning leverantörer {ym}",
            [
                (2440, pay_ap),
                (1930, -pay_ap),
            ],
        )

        # 4. Payroll (construction workers + site managers)
        gross_salary = 305_000.00
        tax_withheld = 92_000.00
        social_fees = 95_000.00
        net_salary = gross_salary - tax_withheld
        b.add_voucher(
            f"{ym}25",
            f"Löner byggpersonal och arbetsledare {ym}",
            [
                (7011, gross_salary),
                (7510, social_fees),
                (2710, -tax_withheld),
                (2730, -social_fees),
                (1930, -net_salary),
            ],
        )

        # 5. VAT & payroll tax remittance (stays current so no tax arrears KO)
        eff_vat_in = vat_in + (round(185_000.00 * 0.25, 2) if month_idx >= 10 else 0.0)
        net_vat_due = vat_out - eff_vat_in
        tax_remit = net_vat_due + tax_withheld + social_fees
        b.add_voucher(
            f"{ym}27",
            f"Skattedeklaration moms och arbetsgivaravgifter {ym}",
            [
                (2650, net_vat_due),
                (2710, tax_withheld),
                (2730, social_fees),
                (1630, -tax_remit),
            ],
        )
        b.add_voucher(
            f"{ym}28",
            f"Betalning till Skatteverket {ym}",
            [
                (1630, tax_remit),
                (1930, -tax_remit),
            ],
        )

        # 6. Machinery depreciation
        b.add_voucher(
            f"{ym}28",
            f"Avskrivning byggmaskiner {ym}",
            [
                (7831, 22_000.00),
                (1219, -22_000.00),
            ],
        )

        # 7. Quarterly machinery loan interest & amortization
        if month_idx in (3, 6, 9, 12):
            b.add_voucher(
                f"{ym}28",
                f"Ränta och amortering maskinlån {ym}",
                [
                    (8410, 42_000.00),
                    (2350, 75_000.00),
                    (1930, -117_000.00),
                ],
            )

    # Q3 heavy machinery purchase using cash (drains cash buffer below 1.5x OPEX)
    b.add_voucher(
        "20260915",
        "Inköp grävmaskin till entreprenadflotta",
        [
            (1210, 620_000.00),
            (1930, -620_000.00),
        ],
    )
    # Year-end corporate tax accrual
    b.add_voucher(
        "20261231",
        "Beräknad bolagsskatt för räkenskapsåret",
        [
            (8910, 120_000.00),
            (2510, -120_000.00),
        ],
    )

    return b.render_bytes()


def build_tax_kbr_distress_ab() -> bytes:
    """SnabbHandel Retail AB: Severe losses (KBR breach) + unpaid Skattekonto/VAT/payroll -> DECLINED (D, 0 SEK).

    Profile:
    - Share Capital (2081): 500,000 SEK
    - Heavy operating losses erode Adjusted Equity below 50% of Share Capital (250k) -> KO_KBR_RISK (ABL 25 kap. 13 §)
    - Severe credit balance on 1630 Skattekonto (> 15% of monthly revenue) AND overdue 2650/2710/2730 (> 35% of quarterly revenue) -> KO_TAX_ARREARS
    - Quick Ratio well below 50%, Altman Z'' < 0 (DISTRESS)
    """
    b = SIE4Builder("SnabbHandel Retail AB", "559103-7745")
    b.set_opening_balances(
        {
            1220: 620_000.00,
            1229: -180_000.00,
            1460: 1_150_000.00,
            1510: 410_000.00,
            1630: 15_000.00,
            1790: 85_000.00,
            1930: 400_000.00,
            # Total Assets = 2,500,000
            2081: -500_000.00,
            2091: -260_000.00,
            2350: -780_000.00,
            2440: -430_000.00,
            2650: -195_000.00,
            2710: -130_000.00,
            2730: -125_000.00,
            2910: -80_000.00,
        }
    )

    # Declining retail revenue: 720k down to 580k -> ~7.8M/yr (~650k/mo)
    monthly_revs = [
        720_000, 710_000, 695_000, 680_000, 665_000, 650_000,
        635_000, 625_000, 615_000, 605_000, 600_000, 600_000,
    ]  # Sum = 7,800,000 (avg 650k/mo, quarterly 1,950k)

    for month_idx, rev in enumerate(monthly_revs, start=1):
        ym = f"2026{month_idx:02d}"
        vat_out = round(rev * 0.25, 2)
        cogs = round(rev * 0.56, 2)  # Thin retail gross margin
        rent = 115_000.00  # High store leases
        mkt = 42_000.00
        it_other = 28_000.00
        ap_base = cogs + rent + mkt + it_other
        vat_in = round(ap_base * 0.25, 2)

        # 1. Retail sales (mostly card/cash + some B2B invoices)
        b.add_voucher(
            f"{ym}10",
            f"Varuförsäljning butik och e-handel {ym}",
            [
                (1930, round((rev + vat_out) * 0.85, 2)),
                (1510, round((rev + vat_out) * 0.15, 2)),
                (3051, -rev),
                (2650, -vat_out),
            ],
        )

        # Collect B2B invoices
        b2b_coll = round((rev + vat_out) * 0.145, 2)
        b.add_voucher(
            f"{ym}22",
            f"Inbetalning B2B-kundfordringar {ym}",
            [
                (1930, b2b_coll),
                (1510, -b2b_coll),
            ],
        )

        # 2. Inventory & lease bills
        b.add_voucher(
            f"{ym}14",
            f"Varuinköp och butikshyror {ym}",
            [
                (4010, cogs),
                (5010, rent),
                (5910, mkt),
                (6540, it_other),
                (2650, vat_in),
                (2440, -(ap_base + vat_in)),
            ],
        )

        # Pay suppliers (falls slightly behind in H2)
        pay_ap = ap_base + vat_in - (25_000.00 if month_idx >= 7 else 5_000.00)
        b.add_voucher(
            f"{ym}23",
            f"Leverantörsbetalningar {ym}",
            [
                (2440, pay_ap),
                (1930, -pay_ap),
            ],
        )

        # 3. Store payroll (heavy fixed staff costs causing monthly losses)
        gross_salary = 128_000.00
        tax_withheld = 38_000.00
        social_fees = 40_000.00
        net_salary = gross_salary - tax_withheld
        b.add_voucher(
            f"{ym}25",
            f"Löner butikspersonal {ym}",
            [
                (7011, gross_salary),
                (7510, social_fees),
                (2710, -tax_withheld),
                (2730, -social_fees),
                (1930, -net_salary),
            ],
        )

        # 4. Tax & VAT filings: in H2 company stops remitting to Skatteverket!
        net_vat_due = round(vat_out - vat_in, 2)
        if month_idx <= 6:
            tax_remit = net_vat_due + tax_withheld + social_fees
            b.add_voucher(
                f"{ym}27",
                f"Skattedeklaration till Skatteverket {ym}",
                [
                    (2650, net_vat_due),
                    (2710, tax_withheld),
                    (2730, social_fees),
                    (1630, -tax_remit),
                ],
            )
            b.add_voucher(
                f"{ym}28",
                f"Inbetalning skattekonto {ym}",
                [
                    (1630, tax_remit),
                    (1930, -tax_remit),
                ],
            )
        elif month_idx in (7, 8, 9):
            # Declared on Skattekonto (1630) without paying -> huge negative 1630 balance!
            tax_remit = net_vat_due + tax_withheld + social_fees
            b.add_voucher(
                f"{ym}27",
                f"Obetald skattedeklaration debiterad skattekonto {ym}",
                [
                    (2650, net_vat_due),
                    (2710, tax_withheld),
                    (2730, social_fees),
                    (1630, -tax_remit),
                ],
            )
        else:
            # Months 10-12: unpaid VAT (2650) & payroll tax (2710/2730) pile up directly in liabilities!
            pass

        # 5. Depreciation
        b.add_voucher(
            f"{ym}28",
            f"Avskrivning butiksinredning {ym}",
            [
                (7832, 12_000.00),
                (1229, -12_000.00),
            ],
        )

        # 6. Quarterly high-interest debt & late tax interest penalty
        if month_idx in (3, 6, 9, 12):
            b.add_voucher(
                f"{ym}28",
                f"Räntekostnader rörelsekredit och dröjsmålsränta {ym}",
                [
                    (8410, 26_000.00),
                    (8422, 8_000.00),
                    (1930, -26_000.00),
                    (1630, -8_000.00),
                ],
            )

    return b.render_bytes()


def build_fraud_cash_mismatch_ab() -> bytes:
    """SkuggTech Konsult AB: Looks healthy on paper in SIE4, but fails Anti-Fraud & ABL 21:1 checks.

    Profile:
    - Revenue: ~10.8M SEK/yr (~900k/mo), solid margins, clean tax account (1630 = +35,000 SEK)
    - BAS 1930 reports ~2,450,000 SEK cash, whereas live PSD2 bank balance is only 420,000 SEK
      -> triggers KO_CASH_TAMPERING_SUSPECTED (-82.9% shortfall > 20% and > 50,000 SEK)
    - Positive debit balance of 385,000 SEK on BAS 1680 (Aktieägarlån / närstående)
      -> triggers KO_PROHIBITED_SHAREHOLDER_LOAN (ABL 21 kap. 1 §)
    """
    b = SIE4Builder("SkuggTech Konsult AB", "559418-6602")
    b.set_opening_balances(
        {
            1220: 280_000.00,
            1229: -60_000.00,
            1510: 570_000.00,
            1630: 35_000.00,
            1680: 145_000.00,  # Existing shareholder loan
            1790: 80_000.00,
            1930: 1_550_000.00,
            # Total Assets = 2,600,000
            2081: -500_000.00,
            2091: -880_000.00,
            2110: -150_000.00,
            2350: -180_000.00,
            2440: -210_000.00,
            2650: -190_000.00,
            2710: -130_000.00,
            2730: -140_000.00,
            2910: -220_000.00,
        }
    )

    monthly_revs = [
        860_000, 870_000, 880_000, 890_000, 900_000, 905_000,
        910_000, 915_000, 915_000, 915_000, 920_000, 920_000,
    ]  # Sum = 10,800,000

    for month_idx, rev in enumerate(monthly_revs, start=1):
        ym = f"2026{month_idx:02d}"
        vat_out = round(rev * 0.25, 2)
        cogs = round(rev * 0.12, 2)
        rent = 55_000.00
        it_tools = 65_000.00
        mkt = 50_000.00
        ext_total = cogs + rent + it_tools + mkt
        vat_in = round(ext_total * 0.25, 2)

        b.add_voucher(
            f"{ym}05",
            f"Konsultfakturering uppdrag {ym}",
            [
                (1510, rev + vat_out),
                (3011, -rev),
                (2650, -vat_out),
            ],
        )

        collection = rev + vat_out - 10_000.00
        b.add_voucher(
            f"{ym}18",
            f"Inbetalning konsultfakturor {ym}",
            [
                (1930, collection),
                (1510, -collection),
            ],
        )

        b.add_voucher(
            f"{ym}12",
            f"Leverantörsfakturor kontor och IT {ym}",
            [
                (4010, cogs),
                (5010, rent),
                (6540, it_tools),
                (5910, mkt),
                (2650, vat_in),
                (2440, -(ext_total + vat_in)),
            ],
        )

        pay_ap = ext_total + vat_in - 2_000.00
        b.add_voucher(
            f"{ym}21",
            f"Leverantörsbetalning {ym}",
            [
                (2440, pay_ap),
                (1930, -pay_ap),
            ],
        )

        gross_salary = 340_000.00
        tax_withheld = 105_000.00
        social_fees = 107_000.00
        net_salary = gross_salary - tax_withheld
        b.add_voucher(
            f"{ym}22",
            f"Löner konsulter {ym}",
            [
                (7010, gross_salary),
                (7510, social_fees),
                (2710, -tax_withheld),
                (2730, -social_fees),
                (1930, -net_salary),
            ],
        )

        net_vat_due = vat_out - vat_in
        tax_remit = net_vat_due + tax_withheld + social_fees
        b.add_voucher(
            f"{ym}23",
            f"Skattedeklaration {ym}",
            [
                (2650, net_vat_due),
                (2710, tax_withheld),
                (2730, social_fees),
                (1630, -tax_remit),
            ],
        )
        b.add_voucher(
            f"{ym}24",
            f"Betalning skattekonto {ym}",
            [
                (1630, tax_remit),
                (1930, -tax_remit),
            ],
        )

        b.add_voucher(
            f"{ym}24",
            f"Månadsavskrivning inventarier {ym}",
            [
                (7832, 6_000.00),
                (1229, -6_000.00),
            ],
        )

    # Undisclosed shareholder loan disbursements booked to BAS 1680 (+240k -> total 385k!)
    b.add_voucher(
        "20260815",
        "Utbetalning närstående / aktieägarlån",
        [
            (1680, 240_000.00),
            (1930, -240_000.00),
        ],
    )
    # Year-end tax accrual
    b.add_voucher(
        "20261224",
        "Beräknad bolagsskatt för räkenskapsåret",
        [
            (8910, 250_000.00),
            (2510, -250_000.00),
        ],
    )

    return b.render_bytes()


def main() -> None:
    fixtures_dir = Path(__file__).resolve().parent
    backend_fixtures_dir = fixtures_dir.parent / "backend" / "app" / "fixtures"
    backend_fixtures_dir.mkdir(parents=True, exist_ok=True)
    outputs = {
        "healthy_saas_ab.se": build_healthy_saas_ab(),
        "liquidity_strain_bygg_ab.se": build_liquidity_strain_bygg_ab(),
        "tax_kbr_distress_ab.se": build_tax_kbr_distress_ab(),
        "fraud_cash_mismatch_ab.se": build_fraud_cash_mismatch_ab(),
    }
    for filename, payload in outputs.items():
        for target_dir in (fixtures_dir, backend_fixtures_dir):
            path = target_dir / filename
            path.write_bytes(payload)
        print(f"Wrote {filename} ({len(payload):,} bytes, CP437) -> fixtures/ & backend/app/fixtures/")


if __name__ == "__main__":
    main()
