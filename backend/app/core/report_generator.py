"""Institutional Credit Memo generator (structured JSON + print-ready bilingual A4 HTML).

Pure & deterministic inside app.core: takes UnderwritingDecision (and optional CreditApplicationDetail)
and produces a print-ready A4 HTML Credit Memo with cryptographic audit hashes (SIE4 SHA-256,
Verification Snapshot SHA-256, BankID receipt hashes, Four-Eyes governance, and Product Formula).
"""

from __future__ import annotations

from jinja2 import BaseLoader, Environment

from app.core.models import CreditApplicationDetail, UnderwritingDecision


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


def _short_hash(val: str | None, length: int = 16) -> str:
    if not val:
        return "—"
    return f"{val[:length]}…" if len(val) > length else val


PRODUCT_LABELS: dict[str, tuple[str, str]] = {
    "CORPORATE_CARD": ("Corporate Card", "Företagskort"),
    "INVOICE_CREDIT": ("Invoice Credit", "Fakturakredit"),
    "CREDIT_LINE": ("Revolving Credit Line", "Rörelsekredit"),
}

SIGNATORY_LABELS: dict[str, tuple[str, str]] = {
    "SOLE_SIGNATORY": ("Sole Signatory (Ensam firmatecknare)", "Verified"),
    "JOINT_SIGNATORY": ("Joint Signatory (Två i förening — Co-Signer Required)", "Dual Sig"),
    "UNAUTHORIZED": ("Unauthorized Signatory (Ej behörig firmatecknare)", "Blocked"),
}


CREDIT_MEMO_HTML_TEMPLATE = """<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Credit Memo — {{ d.statements.company_name }} ({{ d.statements.org_nr }})</title>
  <style>
    @page {
      size: A4;
      margin: 13mm 14mm 15mm 14mm;
      @bottom-right {
        content: "NordicCredit Institut · Policy {{ d.policy_version }} · Audit {{ d.audit_id[:8] }} · Page " counter(page) " of " counter(pages);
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
      padding: 22px;
      font-size: 10.5px;
      line-height: 1.42;
    }
    .memo-shell { max-width: 920px; margin: 0 auto; }
    .topbar {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      border-bottom: 2px solid #0f172a;
      padding-bottom: 11px;
      margin-bottom: 14px;
      gap: 16px;
    }
    .brand {
      font-size: 9px;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: #475569;
      font-weight: 700;
    }
    h1 {
      font-size: 19px;
      margin: 3px 0 2px 0;
      letter-spacing: -0.02em;
    }
    .meta {
      font-size: 9.5px;
      color: #475569;
      font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, monospace;
    }
    .verdict-box { text-align: right; flex-shrink: 0; }
    .badge {
      display: inline-block;
      padding: 5px 11px;
      font-weight: 700;
      font-size: 10.5px;
      letter-spacing: 0.08em;
      border-radius: 4px;
      text-transform: uppercase;
    }
    .badge-APPROVED { background: #dcfce7; color: #166534; border: 1px solid #86efac; }
    .badge-MANUAL_REVIEW { background: #fef3c7; color: #92400e; border: 1px solid #fcd34d; }
    .badge-DECLINED { background: #fee2e2; color: #991b1b; border: 1px solid #fca5a5; }
    .limit-hero {
      font-size: 21px;
      font-weight: 800;
      font-family: 'JetBrains Mono', ui-monospace, monospace;
      margin-top: 5px;
      color: #0f172a;
    }
    .summary-strip {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 9px;
      margin-bottom: 14px;
    }
    .trust-grid {
      display: grid;
      grid-template-columns: repeat(5, 1fr);
      gap: 8px;
      margin-bottom: 14px;
    }
    .kpi {
      border: 1px solid #e2e8f0;
      background: #f8fafc;
      border-radius: 4px;
      padding: 8px 10px;
    }
    .trust-card {
      border: 1px solid #cbd5e1;
      background: #ffffff;
      border-radius: 4px;
      padding: 7px 9px;
    }
    .trust-ok { border-left: 3px solid #16a34a; }
    .trust-warn { border-left: 3px solid #d97706; }
    .trust-fail { border-left: 3px solid #dc2626; }
    .trust-neutral { border-left: 3px solid #64748b; }
    .kpi-label {
      font-size: 8.5px;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #64748b;
      font-weight: 700;
    }
    .kpi-value {
      font-size: 14px;
      font-weight: 700;
      font-family: 'JetBrains Mono', ui-monospace, monospace;
      margin-top: 2px;
      color: #0f172a;
    }
    .trust-value {
      font-size: 11px;
      font-weight: 700;
      margin-top: 2px;
      color: #0f172a;
    }
    .kpi-sub {
      font-size: 8.5px;
      color: #64748b;
      margin-top: 2px;
    }
    .formula-banner {
      background: #f1f5f9;
      border: 1px solid #cbd5e1;
      border-left: 3px solid #0284c7;
      border-radius: 4px;
      padding: 7px 10px;
      margin-bottom: 8px;
      font-size: 9.5px;
    }
    h2 {
      font-size: 11.5px;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: #1e293b;
      border-bottom: 1px solid #cbd5e1;
      padding-bottom: 4px;
      margin: 15px 0 8px 0;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 11px;
      font-size: 9.5px;
    }
    th {
      text-align: left;
      background: #f1f5f9;
      color: #334155;
      font-weight: 700;
      text-transform: uppercase;
      font-size: 8.5px;
      letter-spacing: 0.05em;
      padding: 5px 7px;
      border-bottom: 1px solid #cbd5e1;
    }
    td {
      padding: 5px 7px;
      border-bottom: 1px solid #e2e8f0;
      vertical-align: top;
    }
    .num {
      text-align: right;
      font-family: 'JetBrains Mono', ui-monospace, monospace;
      white-space: nowrap;
    }
    .mono { font-family: 'JetBrains Mono', ui-monospace, monospace; }
    .pill-ko {
      background: #fee2e2; color: #991b1b; padding: 2px 5px; border-radius: 3px; font-weight: 700; font-size: 8.5px;
    }
    .pill-soft {
      background: #fef3c7; color: #92400e; padding: 2px 5px; border-radius: 3px; font-weight: 700; font-size: 8.5px;
    }
    .pill-pass {
      background: #ecfdf5; color: #065f46; padding: 2px 5px; border-radius: 3px; font-weight: 600; font-size: 8.5px;
    }
    .two-col {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 14px;
    }
    .total-row td {
      font-weight: 700;
      background: #f8fafc;
      border-top: 1px solid #94a3b8;
    }
    .crypto-footer {
      margin-top: 16px;
      padding: 10px 12px;
      border: 1px solid #cbd5e1;
      background: #f8fafc;
      border-radius: 4px;
      font-size: 8.5px;
      color: #475569;
    }
    .crypto-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 4px 16px;
      margin-top: 6px;
      font-family: 'JetBrains Mono', ui-monospace, monospace;
      font-size: 8px;
      color: #334155;
      word-break: break-all;
    }
    .print-toolbar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      background: #0f172a;
      color: #e2e8f0;
      padding: 9px 14px;
      border-radius: 6px;
      margin-bottom: 16px;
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
    .print-toolbar button:hover { background: #0369a1; }
    @media print {
      body { padding: 0; }
      .print-toolbar { display: none !important; }
    }
  </style>
</head>
<body>
<div class="memo-shell">
  <div class="print-toolbar">
    <span><strong>NordicCredit Institut</strong> · Print-Ready A4 Institutional Credit Memo / Kredit-PM (Policy {{ d.policy_version }})</span>
    <button type="button" onclick="window.print()">Print / Save as PDF (Skriv ut / PDF)</button>
  </div>

  <div class="topbar">
    <div>
      <div class="brand">NORDIC CREDIT INSTITUT // INSTITUTIONAL B2B CREDIT MEMO &middot; KREDIT-PM (POLICY {{ d.policy_version }})</div>
      <h1>{{ d.statements.company_name }}</h1>
      <div class="meta">
        Org.nr: {{ d.statements.org_nr or "N/A" }} &nbsp;|&nbsp;
        Product / Produkt: {{ product_en }} ({{ product_sv }}) &nbsp;|&nbsp;
        FY: {{ d.statements.fiscal_year_start }} – {{ d.statements.fiscal_year_end }} ({{ "%.0f"|format(d.statements.months_covered) }} mos)
      </div>
      <div class="meta">
        Source: {{ d.data_source }} ({{ d.encoding_detected|upper }}) &nbsp;|&nbsp;
        Vouchers: {{ d.total_vouchers }} (Unbalanced: {{ d.unbalanced_vouchers }}, Diff: {{ "%.2f"|format(d.max_voucher_diff) }} SEK) &nbsp;|&nbsp;
        Latest #VER: {{ d.ledger_latest_voucher_date or "N/A" }}{% if d.ledger_age_days is not none %} ({{ d.ledger_age_days }}d){% endif %}
      </div>
      {% if app %}
      <div class="meta">
        Application ID: {{ app.application_id }} &nbsp;|&nbsp;
        Requested: {{ fmt_sek(app.requested_limit_sek) }} &nbsp;|&nbsp;
        Lifecycle Status: {{ app.status }}
      </div>
      {% endif %}
    </div>
    <div class="verdict-box">
      <span class="badge badge-{{ d.verdict }}">{{ d.verdict.replace("_", " ") }} &middot; GRADE {{ d.risk_grade }}</span>
      <div class="limit-hero">{{ fmt_sek(d.recommended_limit_sek) }}</div>
      <div class="meta">Recommended Monthly Limit / Rekommenderad limit</div>
      {% if app and app.officer_approved_limit_sek is not none %}
      <div class="meta" style="color:#0f172a;font-weight:700;margin-top:2px;">
        Committee Decision: {{ app.officer_decision }} ({{ fmt_sek(app.officer_approved_limit_sek) }})
      </div>
      {% endif %}
    </div>
  </div>

  <!-- Verification & Trust Summary -->
  <h2>1. Verification, Identity &amp; Anti-Fraud Controls / Verifiering &amp; Bedrägerikontroll</h2>
  <div class="trust-grid">
    <!-- BankID & Bolagsverket -->
    {% set sig_auth = (app.signatory_authority if app and app.signatory_authority else (d.verification_bundle.signatory_authority if d.verification_bundle else None)) %}
    <div class="trust-card {% if sig_auth == 'UNAUTHORIZED' %}trust-fail{% elif sig_auth == 'JOINT_SIGNATORY' %}trust-warn{% elif sig_auth == 'SOLE_SIGNATORY' %}trust-ok{% else %}trust-neutral{% endif %}">
      <div class="kpi-label">BankID &amp; Bolagsverket</div>
      <div class="trust-value">{{ sig_auth or "Not Checked" }}</div>
      <div class="kpi-sub">
        {% if app and app.applicant_bankid_receipt %}
          {{ app.applicant_bankid_receipt.signer_name }}<br />
          <span class="mono">SHA: {{ short_hash(app.applicant_bankid_receipt.receipt_sha256, 12) }}</span>
        {% elif sig_auth %}
          Registry verified
        {% else %}
          Standalone SIE4 mode
        {% endif %}
      </div>
    </div>

    <!-- KYC / AML -->
    <div class="trust-card {% if app and app.kyc_payload and app.kyc_payload.sanctions_screen_status == 'MATCH' %}trust-fail{% elif app and app.kyc_payload and app.kyc_payload.pep_exposed %}trust-warn{% elif app and app.kyc_completed %}trust-ok{% else %}trust-neutral{% endif %}">
      <div class="kpi-label">KYC / AML</div>
      <div class="trust-value">
        {% if app and app.kyc_payload %}
          {{ app.kyc_payload.sanctions_screen_status }}{% if app.kyc_payload.pep_exposed %} · PEP{% endif %}
        {% else %}
          Not Submitted
        {% endif %}
      </div>
      <div class="kpi-sub">
        {% if app and app.kyc_payload %}
          UBO: {{ app.kyc_payload.beneficial_owner_name }} ({{ "%.0f"|format(app.kyc_payload.beneficial_owner_ownership_pct) }}%)
        {% else %}
          Standalone SIE4 mode
        {% endif %}
      </div>
    </div>

    <!-- Open Banking PSD2 vs 1930 -->
    {% set psd2_obj = (d.verification_bundle.psd2 if d.verification_bundle and d.verification_bundle.psd2 else (app.psd2_snapshot if app else None)) %}
    <div class="trust-card {% if d.cash_reconciliation.tampering_suspected %}trust-fail{% elif d.cash_reconciliation.status == 'MATCHED' %}trust-ok{% else %}trust-warn{% endif %}">
      <div class="kpi-label">Open Banking (1930)</div>
      <div class="trust-value">
        {% if d.cash_reconciliation.tampering_suspected %}
          MISMATCH ALERT
        {% elif d.cash_reconciliation.psd2_balance_sek is not none %}
          {{ d.cash_reconciliation.status }} ({{ psd2_obj.bank_name if psd2_obj else "PSD2" }})
        {% else %}
          Unverified
        {% endif %}
      </div>
      <div class="kpi-sub">
        {% if d.cash_reconciliation.psd2_balance_sek is not none %}
          PSD2: {{ fmt_sek(d.cash_reconciliation.psd2_balance_sek) }} vs 1930: {{ fmt_sek(d.cash_reconciliation.bas_1930_sek) }}
        {% else %}
          BAS 1930: {{ fmt_sek(d.cash_reconciliation.bas_1930_sek) }}
        {% endif %}
      </div>
    </div>

    <!-- UC / Skatteverket -->
    {% set bureau = (d.verification_bundle.bureau if d.verification_bundle and d.verification_bundle.bureau else (app.bureau_snapshot if app else None)) %}
    <div class="trust-card {% if bureau and (bureau.kronofogden_debt_sek > 0 or not bureau.f_skatt_active or not bureau.vat_registered or bureau.payment_remarks_count >= 2) %}trust-fail{% elif bureau and bureau.company_age_months < 12 %}trust-warn{% elif bureau %}trust-ok{% else %}trust-neutral{% endif %}">
      <div class="kpi-label">UC / Skatteverket</div>
      <div class="trust-value">
        {% if bureau %}
          {% if bureau.kronofogden_debt_sek > 0 %}KFM: {{ fmt_sek(bureau.kronofogden_debt_sek) }}{% elif not bureau.f_skatt_active %}No F-skatt{% else %}Clean · {{ bureau.company_age_months }}m{% endif %}
        {% else %}
          Not Queried
        {% endif %}
      </div>
      <div class="kpi-sub">
        {% if bureau %}
          F-skatt: {{ "Yes" if bureau.f_skatt_active else "NO" }} · Moms: {{ "Yes" if bureau.vat_registered else "NO" }} · Remarks: {{ bureau.payment_remarks_count }}
        {% else %}
          Standalone SIE4 mode
        {% endif %}
      </div>
    </div>

    <!-- Ledger Freshness -->
    <div class="trust-card {% if d.ledger_age_days is not none and d.ledger_age_days > 150 %}trust-fail{% elif d.ledger_age_days is not none and d.ledger_age_days >= 61 %}trust-warn{% elif d.ledger_age_days is not none %}trust-ok{% else %}trust-neutral{% endif %}">
      <div class="kpi-label">Ledger Freshness (#VER)</div>
      <div class="trust-value">{{ d.ledger_latest_voucher_date or "N/A" }}</div>
      <div class="kpi-sub">
        {% if d.ledger_age_days is not none %}
          Age: {{ d.ledger_age_days }} days (KO &gt; 150d)
        {% else %}
          No voucher dates
        {% endif %}
      </div>
    </div>
  </div>

  {% if app and (app.four_eyes.analyst_name or app.credit_agreement) %}
  <table>
    <thead>
      <tr>
        <th>Governance &amp; Signing Audit / Styrning &amp; BankID-signering</th>
        <th>Primary Officer / Signer</th>
        <th>Second Approver / Co-Signer</th>
        <th>Cryptographic Proof (SHA-256)</th>
      </tr>
    </thead>
    <tbody>
      {% if app.four_eyes.analyst_name or app.four_eyes.approver_name %}
      <tr>
        <td><strong>Four-Eyes Dual Control</strong>{% if app.four_eyes.requires_dual_control %} (&gt; 250 000 SEK){% endif %}</td>
        <td>
          {% if app.four_eyes.analyst_name %}
            Analyst: {{ app.four_eyes.analyst_name }} ({{ app.four_eyes.analyst_decision }} · {{ fmt_sek(app.four_eyes.analyst_recommended_limit_sek) }})
          {% else %}—{% endif %}
        </td>
        <td>
          {% if app.four_eyes.approver_name %}
            Committee: {{ app.four_eyes.approver_name }} ({{ app.four_eyes.approver_decision }} · {{ fmt_sek(app.four_eyes.approver_approved_limit_sek) }})
          {% elif app.four_eyes.requires_dual_control %}
            Pending Second Approver
          {% else %}
            Single-signoff tier
          {% endif %}
        </td>
        <td class="mono">{{ app.four_eyes.approver_signed_at or app.four_eyes.analyst_signed_at or "—" }}</td>
      </tr>
      {% endif %}
      {% if app.credit_agreement %}
      <tr>
        <td><strong>Credit Agreement (Kreditavtal)</strong><br /><span class="meta">{{ app.credit_agreement.agreement_id }} · {{ fmt_sek(app.credit_agreement.approved_limit_sek) }}</span></td>
        <td>
          {% if app.credit_agreement.primary_signature %}
            Signed: {{ app.credit_agreement.primary_signature.signer_name }} ({{ app.credit_agreement.primary_signature.personal_number_masked }})<br />
            <span class="mono">{{ short_hash(app.credit_agreement.primary_signature.receipt_sha256, 16) }}</span>
          {% else %}
            Awaiting Primary BankID Signature
          {% endif %}
        </td>
        <td>
          {% if app.credit_agreement.required_signatures == 2 %}
            {% if app.credit_agreement.co_signer_signature %}
              Co-Signed: {{ app.credit_agreement.co_signer_signature.signer_name }} ({{ app.credit_agreement.co_signer_signature.personal_number_masked }})<br />
              <span class="mono">{{ short_hash(app.credit_agreement.co_signer_signature.receipt_sha256, 16) }}</span>
            {% else %}
              Awaiting Co-Signer (Två i förening)
            {% endif %}
          {% else %}
            Single Signatory (1/1)
          {% endif %}
        </td>
        <td class="mono">AGR: {{ short_hash(app.credit_agreement.agreement_sha256, 20) }}</td>
      </tr>
      {% endif %}
    </tbody>
  </table>
  {% endif %}

  <div class="summary-strip">
    <div class="kpi">
      <div class="kpi-label">Altman Z''-Score</div>
      <div class="kpi-value">{{ fmt_num(d.ratios.altman_z.z_double_prime) }}</div>
      <div class="kpi-sub">Zone: {{ d.ratios.altman_z.zone }} (Safe &gt; 2.60)</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Kassalikviditet (Quick)</div>
      <div class="kpi-value">{{ fmt_pct(d.ratios.quick_ratio_pct) }}</div>
      <div class="kpi-sub">{% if d.ratios.overdue_60d_ar_deducted_sek > 0 %}Excl. {{ fmt_sek(d.ratios.overdue_60d_ar_deducted_sek) }} &gt;60d AR{% else %}Policy floor: 100.0%{% endif %}</div>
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

  <h2>2. Credit Limit Waterfall &amp; Product Formula / Kreditlimituträkning</h2>
  <div class="formula-banner">
    <strong>Active Product Formula (EN):</strong> {{ d.product_formula_en }}<br />
    <span style="color:#475569;"><strong>Aktiv produktformel (SV):</strong> {{ d.product_formula_sv }}</span>
  </div>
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

  <h2>3. Deterministic Policy &amp; Anti-Fraud Rule Evaluation (Policy {{ d.policy_version }})</h2>
  <table>
    <thead>
      <tr>
        <th>Status</th>
        <th>Rule Code &amp; Bilingual Rationale (EN / SV)</th>
        <th>BAS / Source</th>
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
          <strong>{{ r.code }}</strong> — {{ r.title }} / <em>{{ r.title_sv }}</em><br />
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
      <h2>4. Reconstructed Income Statement (RR)</h2>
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
      <h2>5. Reconstructed Balance Sheet (BR)</h2>
      <table>
        <tbody>
          <tr><td>Fixed Assets (1000–1399)</td><td class="num">{{ fmt_sek(d.statements.balance_sheet.fixed_assets) }}</td></tr>
          <tr><td>Inventory &amp; WIP (1400–1499)</td><td class="num">{{ fmt_sek(d.statements.balance_sheet.inventory) }}</td></tr>
          <tr><td>Accounts Receivable (1500–1599)</td><td class="num">{{ fmt_sek(d.statements.balance_sheet.accounts_receivable) }}</td></tr>
          <tr><td>Tax Account Asset (1630+) &amp; Other Rec.</td><td class="num">{{ fmt_sek(d.statements.balance_sheet.tax_account_asset + d.statements.balance_sheet.other_short_term_receivables) }}</td></tr>
          {% if d.statements.shareholder_loan_balance > 0 %}
          <tr style="background:#fef2f2;color:#991b1b;"><td><strong>Shareholder Loans (1385/1680/1684 · ABL 21:1)</strong></td><td class="num"><strong>{{ fmt_sek(d.statements.shareholder_loan_balance) }}</strong></td></tr>
          {% endif %}
          <tr><td>Cash &amp; Bank (1900–1999 · 1930: {{ fmt_sek(d.statements.cash_1930_balance) }})</td><td class="num">{{ fmt_sek(d.statements.balance_sheet.cash_and_bank) }}</td></tr>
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

  <div class="crypto-footer">
    <strong>Cryptographic Audit Trail &amp; Regulatory Basis / Kryptografisk revisionskedja:</strong>
    Produced deterministically by NordicCredit Institut (Policy {{ d.policy_version }}) from Swedish SIE4 records using BAS 2024/2026 rules.
    Untaxed reserves (2100–2199) are split 79.4% equity / 20.6% deferred tax. Credit balances on Skattekonto (1630) are reclassified as tax liabilities.
    Shareholder loans (1385/1680/1684) are evaluated against ABL 21 kap. 1 §.
    <div class="crypto-grid">
      <div><strong>Audit ID:</strong> {{ d.audit_id }}</div>
      <div><strong>Policy Version:</strong> {{ d.policy_version }} &middot; <strong>Generated:</strong> {{ d.created_at[:19] }} UTC</div>
      <div><strong>SIE4 SHA-256:</strong> {{ d.sie4_sha256 or "N/A" }}</div>
      <div><strong>Verification Snapshot SHA-256:</strong> {{ d.verification_snapshot_hash or "N/A" }}</div>
      {% if app and app.applicant_bankid_receipt %}
      <div><strong>Upfront BankID SHA-256:</strong> {{ app.applicant_bankid_receipt.receipt_sha256 }}</div>
      {% endif %}
      {% if app and app.credit_agreement %}
      <div><strong>Credit Agreement SHA-256:</strong> {{ app.credit_agreement.agreement_sha256 }}</div>
      {% endif %}
    </div>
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


def render_credit_memo_html(
    decision: UnderwritingDecision,
    *,
    application: CreditApplicationDetail | None = None,
    auto_print: bool = False,
) -> str:
    """Render an institutional print-ready bilingual A4 HTML Credit Memo."""
    product_en, product_sv = PRODUCT_LABELS.get(
        decision.product_type, ("Corporate Card", "Företagskort")
    )
    return _memo_template.render(
        d=decision,
        app=application,
        product_en=product_en,
        product_sv=product_sv,
        auto_print=auto_print,
        fmt_sek=_fmt_sek,
        fmt_pct=_fmt_pct,
        fmt_num=_fmt_num,
        short_hash=_short_hash,
    )
