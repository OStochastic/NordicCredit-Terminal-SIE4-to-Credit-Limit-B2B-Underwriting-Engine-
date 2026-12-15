"""Institutional Credit Memo generator (structured JSON + print-ready A4 HTML)."""

from __future__ import annotations

from jinja2 import BaseLoader, Environment

from app.core.models import UnderwritingDecision


def _fmt_sek(val: float | int | None) -> str:
    if val is None:
        return "—"
    return f"{val:,.0f} SEK".replace(",", " ")


def _fmt_pct(val: float | None) -> str:
    if val is None:
        return "—"
    return f"{val:.1f}%"


def _fmt_num(val: float | None, suffix: str = "") -> str:
    if val is None:
        return "—"
    return f"{val:.2f}{suffix}"


CREDIT_MEMO_HTML_TEMPLATE = """<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Credit Memo — {{ d.statements.company_name }} ({{ d.statements.org_nr }})</title>
  <style>
    @page {
      size: A4;
      margin: 14mm 15mm 16mm 15mm;
      @bottom-right {
        content: "NordicCredit Terminal · Audit {{ d.audit_id[:8] }} · Page " counter(page) " of " counter(pages);
        font-size: 8px;
        color: #64748b;
        font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
      }
    }
    * { box-sizing: border-box; }
    body {
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      color: #0f172a;
      background: #ffffff;
      margin: 0;
      padding: 24px;
      font-size: 11px;
      line-height: 1.45;
    }
    .memo-shell {
      max-width: 900px;
      margin: 0 auto;
    }
    .topbar {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 12px;
      margin-bottom: 16px;
    }
    .brand {
      font-size: 9px;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: #475569;
      font-weight: 700;
    }
    h1 {
      font-size: 20px;
      margin: 4px 0 2px 0;
      letter-spacing: -0.02em;
    }
    .meta {
      font-size: 10px;
      color: #475569;
      font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, monospace;
    }
    .verdict-box {
      text-align: right;
    }
    .badge {
      display: inline-block;
      padding: 5px 12px;
      font-weight: 700;
      font-size: 11px;
      letter-spacing: 0.08em;
      border-radius: 4px;
      text-transform: uppercase;
    }
    .badge-APPROVED { background: #dcfce7; color: #166534; border: 1px solid #86efac; }
    .badge-MANUAL_REVIEW { background: #fef3c7; color: #92400e; border: 1px solid #fcd34d; }
    .badge-DECLINED { background: #fee2e2; color: #991b1b; border: 1px solid #fca5a5; }
    .limit-hero {
      font-size: 22px;
      font-weight: 800;
      font-family: 'JetBrains Mono', ui-monospace, monospace;
      margin-top: 6px;
      color: #0f172a;
    }
    .summary-strip {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 10px;
      margin-bottom: 18px;
    }
    .kpi {
      border: 1px solid #e2e8f0;
      background: #f8fafc;
      border-radius: 4px;
      padding: 9px 11px;
    }
    .kpi-label {
      font-size: 9px;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #64748b;
      font-weight: 600;
    }
    .kpi-value {
      font-size: 15px;
      font-weight: 700;
      font-family: 'JetBrains Mono', ui-monospace, monospace;
      margin-top: 2px;
      color: #0f172a;
    }
    .kpi-sub {
      font-size: 9px;
      color: #64748b;
      margin-top: 2px;
    }
    h2 {
      font-size: 12px;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #1e293b;
      border-bottom: 1px solid #cbd5e1;
      padding-bottom: 4px;
      margin: 18px 0 8px 0;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 12px;
      font-size: 10px;
    }
    th {
      text-align: left;
      background: #f1f5f9;
      color: #334155;
      font-weight: 700;
      text-transform: uppercase;
      font-size: 9px;
      letter-spacing: 0.05em;
      padding: 6px 8px;
      border-bottom: 1px solid #cbd5e1;
    }
    td {
      padding: 6px 8px;
      border-bottom: 1px solid #e2e8f0;
      vertical-align: top;
    }
    .num {
      text-align: right;
      font-family: 'JetBrains Mono', ui-monospace, monospace;
      white-space: nowrap;
    }
    .mono {
      font-family: 'JetBrains Mono', ui-monospace, monospace;
    }
    .pill-ko {
      background: #fee2e2; color: #991b1b; padding: 2px 6px; border-radius: 3px; font-weight: 700; font-size: 9px;
    }
    .pill-soft {
      background: #fef3c7; color: #92400e; padding: 2px 6px; border-radius: 3px; font-weight: 700; font-size: 9px;
    }
    .pill-pass {
      background: #ecfdf5; color: #065f46; padding: 2px 6px; border-radius: 3px; font-weight: 600; font-size: 9px;
    }
    .two-col {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 16px;
    }
    .total-row td {
      font-weight: 700;
      background: #f8fafc;
      border-top: 1px solid #94a3b8;
    }
    .footer-note {
      margin-top: 18px;
      padding-top: 10px;
      border-top: 1px solid #e2e8f0;
      font-size: 9px;
      color: #64748b;
    }
    .print-toolbar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      background: #0f172a;
      color: #e2e8f0;
      padding: 10px 14px;
      border-radius: 6px;
      margin-bottom: 18px;
      font-size: 11px;
    }
    .print-toolbar button {
      background: #0284c7;
      color: #ffffff;
      border: none;
      border-radius: 4px;
      padding: 6px 14px;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
    }
    .print-toolbar button:hover {
      background: #0369a1;
    }
    @media print {
      body { padding: 0; }
      .print-toolbar { display: none !important; }
    }
  </style>
</head>
<body>
<div class="memo-shell">
  <div class="print-toolbar">
    <span><strong>NordicCredit Terminal</strong> · Print-Ready A4 Institutional Credit Memo</span>
    <button type="button" onclick="window.print()">Print / Save as PDF</button>
  </div>
  <div class="topbar">
    <div>
      <div class="brand">NORDIC CREDIT TERMINAL // INSTITUTIONAL B2B UNDERWRITING MEMO</div>
      <h1>{{ d.statements.company_name }}</h1>
      <div class="meta">
        Org.nr: {{ d.statements.org_nr or "N/A" }} &nbsp;|&nbsp;
        FY: {{ d.statements.fiscal_year_start }} – {{ d.statements.fiscal_year_end }} ({{ "%.0f"|format(d.statements.months_covered) }} mos) &nbsp;|&nbsp;
        Source: {{ d.data_source }} ({{ d.encoding_detected|upper }})
      </div>
      <div class="meta">
        Audit ID: {{ d.audit_id }} &nbsp;|&nbsp; Generated: {{ d.created_at[:19] }} UTC &nbsp;|&nbsp;
        Vouchers: {{ d.total_vouchers }} (Unbalanced: {{ d.unbalanced_vouchers }}, Max Diff: {{ "%.2f"|format(d.max_voucher_diff) }} SEK)
      </div>
    </div>
    <div class="verdict-box">
      <span class="badge badge-{{ d.verdict }}">{{ d.verdict.replace("_", " ") }} · GRADE {{ d.risk_grade }}</span>
      <div class="limit-hero">{{ fmt_sek(d.recommended_limit_sek) }}</div>
      <div class="meta">Recommended Monthly Corporate Card Limit</div>
    </div>
  </div>

  <div class="summary-strip">
    <div class="kpi">
      <div class="kpi-label">Altman Z''-Score</div>
      <div class="kpi-value">{{ fmt_num(d.ratios.altman_z.z_double_prime) }}</div>
      <div class="kpi-sub">Zone: {{ d.ratios.altman_z.zone }} (Safe &gt; 2.60)</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Kassalikviditet (Quick)</div>
      <div class="kpi-value">{{ fmt_pct(d.ratios.quick_ratio_pct) }}</div>
      <div class="kpi-sub">Policy floor: 100.0%</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Soliditet (Solidity)</div>
      <div class="kpi-value">{{ fmt_pct(d.ratios.solidity_pct) }}</div>
      <div class="kpi-sub">Incl. 79.4% untaxed reserves</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Räntetäckningsgrad (ICR)</div>
      <div class="kpi-value">{{ fmt_num(d.ratios.interest_coverage_ratio, "x") if d.ratios.interest_coverage_ratio is not none else "Debt-free" }}</div>
      <div class="kpi-sub">Risk Score: {{ "%.1f"|format(d.risk_score) }} / 100</div>
    </div>
  </div>

  <h2>1. Credit Limit Waterfall (Deterministic Audit Trail)</h2>
  <table>
    <thead>
      <tr>
        <th>Step</th>
        <th>Rule / Component</th>
        <th>Adjustment</th>
        <th class="num">Delta (SEK)</th>
        <th class="num">Running Limit</th>
        <th>Rationale</th>
      </tr>
    </thead>
    <tbody>
      {% for step in d.limit_waterfall %}
      <tr class="{% if loop.last %}total-row{% endif %}">
        <td class="mono">{{ step.step_index }}</td>
        <td><strong>{{ step.label }}</strong><br /><span class="meta">{{ step.rule_code }}</span></td>
        <td class="mono">{% if step.adjustment_pct is not none %}{{ "%+.1f%%"|format(step.adjustment_pct) }}{% else %}—{% endif %}</td>
        <td class="num">{{ fmt_sek(step.delta_sek) }}</td>
        <td class="num">{{ fmt_sek(step.running_limit_sek) }}</td>
        <td>{{ step.explanation }}</td>
      </tr>
      {% endfor %}
    </tbody>
  </table>

  <h2>2. Underwriting Policy & BAS Rule Evaluation</h2>
  <table>
    <thead>
      <tr>
        <th>Status</th>
        <th>Rule Code &amp; Description</th>
        <th>BAS Accounts</th>
        <th>Observed vs. Threshold</th>
        <th class="num">Haircut</th>
      </tr>
    </thead>
    <tbody>
      {% for r in d.rules %}
      <tr>
        <td>
          {% if r.triggered and r.category == "HARD_STOP" %}
            <span class="pill-ko">HARD STOP</span>
          {% elif r.triggered %}
            <span class="pill-soft">SOFT FLAG</span>
          {% else %}
            <span class="pill-pass">PASSED</span>
          {% endif %}
        </td>
        <td>
          <strong>{{ r.code }}</strong> — {{ r.title }}<br />
          <span>{{ r.rationale_en }}</span><br />
          <span style="color:#64748b;font-style:italic;">SV: {{ r.rationale_sv }}</span>
        </td>
        <td class="mono">{{ r.bas_accounts|join(", ") }}</td>
        <td class="mono">{{ r.observed_value }}<br /><span style="color:#64748b;">Req: {{ r.threshold }}</span></td>
        <td class="num">{% if r.triggered and r.haircut_pct > 0 %}-{{ "%.0f%%"|format(r.haircut_pct) }}{% else %}0%{% endif %}</td>
      </tr>
      {% endfor %}
    </tbody>
  </table>

  <div class="two-col">
    <div>
      <h2>3. Reconstructed Income Statement (RR)</h2>
      <table>
        <tbody>
          <tr><td>Net Revenue (3000–3799)</td><td class="num">{{ fmt_sek(d.statements.income_statement.net_revenue) }}</td></tr>
          <tr><td>Other Operating Income (3800–3999)</td><td class="num">{{ fmt_sek(d.statements.income_statement.other_operating_income) }}</td></tr>
          <tr><td>COGS / Materials (4000–4999)</td><td class="num">-{{ fmt_sek(d.statements.income_statement.cogs) }}</td></tr>
          <tr class="total-row"><td>Gross Profit</td><td class="num">{{ fmt_sek(d.statements.income_statement.gross_profit) }}</td></tr>
          <tr><td>Other External OPEX (5000–6999)</td><td class="num">-{{ fmt_sek(d.statements.income_statement.opex) }}</td></tr>
          <tr><td>Personnel Costs (7000–7699)</td><td class="num">-{{ fmt_sek(d.statements.income_statement.personnel_costs) }}</td></tr>
          <tr class="total-row"><td>EBITDA ({{ fmt_pct(d.ratios.ebitda_margin_pct) }})</td><td class="num">{{ fmt_sek(d.statements.income_statement.ebitda) }}</td></tr>
          <tr><td>Depreciation &amp; Amortization (7700–7899)</td><td class="num">-{{ fmt_sek(d.statements.income_statement.depreciation_amortization) }}</td></tr>
          <tr class="total-row"><td>Operating Profit (EBIT)</td><td class="num">{{ fmt_sek(d.statements.income_statement.ebit) }}</td></tr>
          <tr><td>Financial Net (83xx / 84xx)</td><td class="num">{{ fmt_sek(d.statements.income_statement.financial_income - d.statements.income_statement.financial_expenses) }}</td></tr>
          <tr><td>Corporate Tax (8910–8989)</td><td class="num">-{{ fmt_sek(d.statements.income_statement.income_tax) }}</td></tr>
          <tr class="total-row"><td>Net Income (Årets resultat)</td><td class="num">{{ fmt_sek(d.statements.income_statement.net_income) }}</td></tr>
        </tbody>
      </table>
    </div>
    <div>
      <h2>4. Reconstructed Balance Sheet (BR)</h2>
      <table>
        <tbody>
          <tr><td>Fixed Assets (1000–1399)</td><td class="num">{{ fmt_sek(d.statements.balance_sheet.fixed_assets) }}</td></tr>
          <tr><td>Inventory &amp; WIP (1400–1499)</td><td class="num">{{ fmt_sek(d.statements.balance_sheet.inventory) }}</td></tr>
          <tr><td>Accounts Receivable (1500–1599)</td><td class="num">{{ fmt_sek(d.statements.balance_sheet.accounts_receivable) }}</td></tr>
          <tr><td>Tax Account Asset (1630+) &amp; Other Rec.</td><td class="num">{{ fmt_sek(d.statements.balance_sheet.tax_account_asset + d.statements.balance_sheet.other_short_term_receivables) }}</td></tr>
          <tr><td>Cash &amp; Bank (1900–1999)</td><td class="num">{{ fmt_sek(d.statements.balance_sheet.cash_and_bank) }}</td></tr>
          <tr class="total-row"><td>Total Assets (Summa tillgångar)</td><td class="num">{{ fmt_sek(d.statements.balance_sheet.total_assets) }}</td></tr>
          <tr><td>Share Capital / Aktiekapital (2081)</td><td class="num">{{ fmt_sek(d.statements.balance_sheet.share_capital) }}</td></tr>
          <tr><td>Adjusted Equity (incl. 79.4% of 21xx)</td><td class="num">{{ fmt_sek(d.statements.balance_sheet.adjusted_equity) }}</td></tr>
          <tr><td>Deferred Tax on Untaxed Reserves (20.6%)</td><td class="num">{{ fmt_sek(d.statements.balance_sheet.untaxed_reserves_deferred_tax_part) }}</td></tr>
          <tr><td>Long-Term Liabilities &amp; Provisions (22xx–23xx)</td><td class="num">{{ fmt_sek(d.statements.balance_sheet.long_term_liabilities + d.statements.balance_sheet.provisions) }}</td></tr>
          <tr><td>Accounts Payable (2440)</td><td class="num">{{ fmt_sek(d.statements.balance_sheet.accounts_payable) }}</td></tr>
          <tr><td>Tax, VAT &amp; Payroll Liab. (1630-/2510/2650/2710/2730)</td><td class="num">{{ fmt_sek(d.statements.balance_sheet.tax_vat_payroll_total) }}</td></tr>
          <tr><td>Other Short-Term Liabilities (24xx–29xx)</td><td class="num">{{ fmt_sek(d.statements.balance_sheet.other_short_term_liabilities) }}</td></tr>
          <tr class="total-row"><td>Total Equity &amp; Liabilities (Diff: {{ "%.2f"|format(d.statements.balance_sheet.balance_check_diff) }})</td><td class="num">{{ fmt_sek(d.statements.balance_sheet.total_equity_and_liabilities) }}</td></tr>
        </tbody>
      </table>
    </div>
  </div>

  <div class="footer-note">
    This Credit Memo was produced deterministically by NordicCredit Terminal from raw Swedish SIE4 bookkeeping records using BAS 2024/2026 rules.
    Untaxed reserves (2100–2199) are split 79.4% equity / 20.6% deferred tax per Swedish corporate credit underwriting convention.
    Credit balances on Skattekonto (1630) are reclassified as short-term tax liabilities.
  </div>
</div>
{% if auto_print %}
<script>window.addEventListener("load", function () { window.print(); });</script>
{% endif %}
</body>
</html>
"""

_jinja_env = Environment(loader=BaseLoader(), autoescape=True)
_memo_template = _jinja_env.from_string(CREDIT_MEMO_HTML_TEMPLATE)


def render_credit_memo_html(decision: UnderwritingDecision, *, auto_print: bool = False) -> str:
    """Render an institutional print-ready A4 HTML Credit Memo from UnderwritingDecision."""
    return _memo_template.render(
        d=decision,
        auto_print=auto_print,
        fmt_sek=_fmt_sek,
        fmt_pct=_fmt_pct,
        fmt_num=_fmt_num,
    )
