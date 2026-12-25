"use client";

import React, { useState } from "react";
import { BookOpen, ChevronRight, FileSpreadsheet, History, Search } from "lucide-react";
import { AuditLogItem, UnderwritingDecision, formatSEK } from "@/lib/api";

interface StatementInspectorProps {
  decision: UnderwritingDecision;
  audits: AuditLogItem[];
  onLoadAudit: (auditId: string) => void;
}

type InspectorTab = "br" | "rr" | "accounts" | "audit";

export function StatementInspector({
  decision,
  audits,
  onLoadAudit,
}: StatementInspectorProps) {
  const [activeTab, setActiveTab] = useState<InspectorTab>("br");
  const [accountFilter, setAccountFilter] = useState("");

  const bs = decision.statements.balance_sheet;
  const pl = decision.statements.income_statement;

  const allAccounts = [...bs.account_lines, ...pl.account_lines].filter((line) => {
    if (!accountFilter.trim()) return true;
    const q = accountFilter.toLowerCase();
    return (
      String(line.account).includes(q) ||
      line.name.toLowerCase().includes(q) ||
      line.category.toLowerCase().includes(q)
    );
  });

  const tabs: { id: InspectorTab; label: string; icon: React.ElementType }[] = [
    { id: "br", label: "Balansräkning (BR)", icon: FileSpreadsheet },
    { id: "rr", label: "Resultaträkning (RR)", icon: BookOpen },
    {
      id: "accounts",
      label: `BAS-konton (${bs.account_lines.length + pl.account_lines.length})`,
      icon: Search,
    },
    { id: "audit", label: `Revisionslogg (${audits.length})`, icon: History },
  ];

  return (
    <section
      id="statement-inspector"
      className="ramp-card overflow-hidden rounded-2xl"
    >
      {/* Header Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 bg-[#F7F7F5] px-4 pt-2.5">
        <div className="flex items-center gap-1 overflow-x-auto">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                id={`inspector-tab-${tab.id}`}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2 text-xs font-medium transition-colors ${
                  active
                    ? "border-[#111111] text-[#111111] font-semibold"
                    : "border-transparent text-zinc-500 hover:text-[#111111]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="pb-2 font-mono text-[11px] text-zinc-500 tabular-nums">
          BR-balansdiff:{" "}
          <span
            className={
              Math.abs(bs.balance_check_diff) < 0.01
                ? "font-semibold text-[#065F46]"
                : "font-semibold text-[#991B1B]"
            }
          >
            {bs.balance_check_diff.toFixed(2)} SEK
          </span>
        </div>
      </div>

      {/* Tab Body */}
      <div className="p-5">
        {activeTab === "br" && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Assets */}
            <div>
              <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Tillgångar · BAS 1000–1999
              </h3>
              <table className="w-full border-collapse text-xs">
                <tbody className="divide-y divide-zinc-100">
                  <tr>
                    <td className="py-2 text-zinc-700">
                      Anläggningstillgångar{" "}
                      <span className="font-mono text-[10px] text-zinc-400">1000–1399</span>
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums text-[#111111]">
                      {formatSEK(bs.fixed_assets)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 text-zinc-700">
                      Varulager &amp; Pågående arbeten{" "}
                      <span className="font-mono text-[10px] text-zinc-400">1400–1499</span>
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums text-[#111111]">
                      {formatSEK(bs.inventory)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 text-zinc-700">
                      Kundfordringar{" "}
                      <span className="font-mono text-[10px] text-zinc-400">1500–1599</span>
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums text-[#111111]">
                      {formatSEK(bs.accounts_receivable)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 text-zinc-700">
                      Skattekonto fordran{" "}
                      <span className="font-mono text-[10px] text-zinc-400">1630 &gt; 0</span>
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums text-[#111111]">
                      {formatSEK(bs.tax_account_asset)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 text-zinc-700">
                      Övriga kortfristiga fordringar{" "}
                      <span className="font-mono text-[10px] text-zinc-400">1600–1899</span>
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums text-[#111111]">
                      {formatSEK(bs.other_short_term_receivables)}
                    </td>
                  </tr>
                  {decision.statements.shareholder_loan_balance > 0 && (
                    <tr className="bg-[#FEF2F2]">
                      <td className="px-2 py-2 font-semibold text-[#991B1B]">
                        Lån till närstående / aktieägare (ABL 21:1 ·{" "}
                        {decision.statements.shareholder_loan_accounts.join(", ")})
                      </td>
                      <td className="px-2 py-2 text-right font-mono font-bold tabular-nums text-[#991B1B]">
                        {formatSEK(decision.statements.shareholder_loan_balance)}
                      </td>
                    </tr>
                  )}
                  <tr>
                    <td className="py-2 font-semibold text-[#065F46]">
                      Kassa och bank{" "}
                      <span className="font-mono text-[10px] font-normal text-zinc-400">
                        1900–1999 (1930: {formatSEK(decision.statements.cash_1930_balance, true)})
                      </span>
                    </td>
                    <td className="py-2 text-right font-mono font-semibold tabular-nums text-[#065F46]">
                      {formatSEK(bs.cash_and_bank)}
                    </td>
                  </tr>
                  <tr className="bg-[#F7F7F5]">
                    <td className="px-2 py-2 font-semibold text-[#111111]">
                      Summa Omsättningstillgångar
                    </td>
                    <td className="px-2 py-2 text-right font-mono font-semibold tabular-nums text-[#111111]">
                      {formatSEK(bs.total_current_assets)}
                    </td>
                  </tr>
                  <tr className="border-t-2 border-zinc-300 bg-[#F7F7F5]">
                    <td className="px-2 py-2.5 font-bold text-[#111111]">SUMMA TILLGÅNGAR</td>
                    <td className="px-2 py-2.5 text-right font-mono font-bold tabular-nums text-[#111111]">
                      {formatSEK(bs.total_assets)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Equity & Liabilities */}
            <div>
              <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Eget kapital &amp; Skulder · BAS 2000–2999
              </h3>
              <table className="w-full border-collapse text-xs">
                <tbody className="divide-y divide-zinc-100">
                  <tr>
                    <td className="py-2 text-zinc-700">
                      Aktiekapital{" "}
                      <span className="font-mono text-[10px] text-zinc-400">2081 · KBR 50%</span>
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums text-[#111111]">
                      {formatSEK(bs.share_capital)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 text-zinc-700">
                      Balanserat &amp; årets resultat{" "}
                      <span className="font-mono text-[10px] text-zinc-400">2080–2099</span>
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums text-[#111111]">
                      {formatSEK(bs.retained_earnings_and_other_equity + bs.unclosed_net_income)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 text-zinc-700">
                      Obeskattade reserver · 79,4 % EK-del{" "}
                      <span className="font-mono text-[10px] text-zinc-400">2100–2199</span>
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums text-[#111111]">
                      {formatSEK(bs.untaxed_reserves_equity_part)}
                    </td>
                  </tr>
                  <tr className="bg-[#F7F7F5]">
                    <td className="px-2 py-2 font-semibold text-[#111111]">
                      Justerat Eget Kapital
                    </td>
                    <td
                      className={`px-2 py-2 text-right font-mono font-semibold tabular-nums ${
                        bs.adjusted_equity < 0.5 * bs.share_capital
                          ? "text-[#991B1B]"
                          : "text-[#065F46]"
                      }`}
                    >
                      {formatSEK(bs.adjusted_equity)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 text-zinc-700">
                      Uppskjuten skatt på obesk. reserver · 20,6 %{" "}
                      <span className="font-mono text-[10px] text-zinc-400">21xx</span>
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums text-zinc-600">
                      {formatSEK(bs.untaxed_reserves_deferred_tax_part)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 text-zinc-700">
                      Långfristiga skulder &amp; Avsättningar{" "}
                      <span className="font-mono text-[10px] text-zinc-400">2200–2399</span>
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums text-[#111111]">
                      {formatSEK(bs.long_term_liabilities + bs.provisions)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 text-zinc-700">
                      Leverantörsskulder{" "}
                      <span className="font-mono text-[10px] text-zinc-400">2440</span>
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums text-[#111111]">
                      {formatSEK(bs.accounts_payable)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 text-zinc-700">
                      Skatte-, Moms- &amp; Personalskulder{" "}
                      <span className="font-mono text-[10px] text-zinc-400">
                        2510/2650/2710/2730
                      </span>
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums text-[#111111]">
                      {formatSEK(bs.vat_payroll_tax_liabilities)}
                    </td>
                  </tr>
                  {bs.tax_account_liability_1630 > 0 && (
                    <tr className="bg-[#FEF2F2]">
                      <td className="px-2 py-2 font-semibold text-[#991B1B]">
                        Skattekonto skuld (Omklassificerad kredit 1630)
                      </td>
                      <td className="px-2 py-2 text-right font-mono font-bold tabular-nums text-[#991B1B]">
                        {formatSEK(bs.tax_account_liability_1630)}
                      </td>
                    </tr>
                  )}
                  <tr>
                    <td className="py-2 text-zinc-700">
                      Övriga kortfristiga skulder{" "}
                      <span className="font-mono text-[10px] text-zinc-400">2400–2999</span>
                    </td>
                    <td className="py-2 text-right font-mono tabular-nums text-[#111111]">
                      {formatSEK(bs.other_short_term_liabilities)}
                    </td>
                  </tr>
                  <tr className="border-t-2 border-zinc-300 bg-[#F7F7F5]">
                    <td className="px-2 py-2.5 font-bold text-[#111111]">
                      SUMMA EGET KAPITAL &amp; SKULDER
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono font-bold tabular-nums text-[#111111]">
                      {formatSEK(bs.total_equity_and_liabilities)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === "rr" && (
          <div className="mx-auto max-w-3xl">
            <h3 className="mb-2.5 text-xs font-semibold uppercase tracking-wider text-zinc-500">
              Resultaträkning · BAS 3000–8999 · {decision.statements.months_covered} månader
            </h3>
            <table className="w-full border-collapse text-xs">
              <tbody className="divide-y divide-zinc-100">
                <tr>
                  <td className="py-2 font-medium text-[#111111]">
                    Nettoomsättning{" "}
                    <span className="font-mono text-[10px] text-zinc-400">3000–3799</span>
                  </td>
                  <td className="py-2 text-right font-mono font-semibold tabular-nums text-[#111111]">
                    {formatSEK(pl.net_revenue)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 text-zinc-700">
                    Övriga rörelseintäkter{" "}
                    <span className="font-mono text-[10px] text-zinc-400">3800–3999</span>
                  </td>
                  <td className="py-2 text-right font-mono tabular-nums text-zinc-700">
                    {formatSEK(pl.other_operating_income)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 text-zinc-700">
                    Råvaror, varor &amp; underentreprenader (COGS){" "}
                    <span className="font-mono text-[10px] text-zinc-400">4000–4999</span>
                  </td>
                  <td className="py-2 text-right font-mono tabular-nums text-[#991B1B]">
                    -{formatSEK(pl.cogs)}
                  </td>
                </tr>
                <tr className="bg-[#F7F7F5]">
                  <td className="px-2 py-2 font-semibold text-[#111111]">
                    Bruttoresultat (
                    {decision.ratios.gross_margin_pct !== null
                      ? `${decision.ratios.gross_margin_pct.toFixed(1)}%`
                      : "—"}
                    )
                  </td>
                  <td className="px-2 py-2 text-right font-mono font-semibold tabular-nums text-[#111111]">
                    {formatSEK(pl.gross_profit)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 text-zinc-700">
                    Övriga externa kostnader (OPEX){" "}
                    <span className="font-mono text-[10px] text-zinc-400">5000–6999</span>
                  </td>
                  <td className="py-2 text-right font-mono tabular-nums text-[#991B1B]">
                    -{formatSEK(pl.opex)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 text-zinc-700">
                    Personalkostnader{" "}
                    <span className="font-mono text-[10px] text-zinc-400">7000–7699</span>
                  </td>
                  <td className="py-2 text-right font-mono tabular-nums text-[#991B1B]">
                    -{formatSEK(pl.personnel_costs)}
                  </td>
                </tr>
                <tr className="bg-[#F7F7F5]">
                  <td className="px-2 py-2 font-semibold text-[#111111]">
                    EBITDA (
                    {decision.ratios.ebitda_margin_pct !== null
                      ? `${decision.ratios.ebitda_margin_pct.toFixed(1)}% marginal`
                      : "—"}
                    )
                  </td>
                  <td className="px-2 py-2 text-right font-mono font-semibold tabular-nums text-[#111111]">
                    {formatSEK(pl.ebitda)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 text-zinc-700">
                    Avskrivningar &amp; nedskrivningar{" "}
                    <span className="font-mono text-[10px] text-zinc-400">7700–7899</span>
                  </td>
                  <td className="py-2 text-right font-mono tabular-nums text-[#991B1B]">
                    -{formatSEK(pl.depreciation_amortization)}
                  </td>
                </tr>
                <tr className="bg-[#F7F7F5]">
                  <td className="px-2 py-2 font-semibold text-[#111111]">Rörelseresultat (EBIT)</td>
                  <td
                    className={`px-2 py-2 text-right font-mono font-semibold tabular-nums ${
                      pl.ebit >= 0 ? "text-[#065F46]" : "text-[#991B1B]"
                    }`}
                  >
                    {formatSEK(pl.ebit)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 text-zinc-700">
                    Finansiella intäkter{" "}
                    <span className="font-mono text-[10px] text-zinc-400">8300–8399</span>
                  </td>
                  <td className="py-2 text-right font-mono tabular-nums text-[#065F46]">
                    +{formatSEK(pl.financial_income)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 text-zinc-700">
                    Finansiella kostnader{" "}
                    <span className="font-mono text-[10px] text-zinc-400">8400–8499</span>
                  </td>
                  <td className="py-2 text-right font-mono tabular-nums text-[#991B1B]">
                    -{formatSEK(pl.financial_expenses)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 text-zinc-700">
                    Skatt på årets resultat{" "}
                    <span className="font-mono text-[10px] text-zinc-400">8910–8989</span>
                  </td>
                  <td className="py-2 text-right font-mono tabular-nums text-zinc-600">
                    -{formatSEK(pl.income_tax)}
                  </td>
                </tr>
                <tr className="border-t-2 border-zinc-300 bg-[#F7F7F5]">
                  <td className="px-2 py-2.5 font-bold text-[#111111]">ÅRETS RESULTAT</td>
                  <td
                    className={`px-2 py-2.5 text-right font-mono font-bold tabular-nums ${
                      pl.net_income >= 0 ? "text-[#065F46]" : "text-[#991B1B]"
                    }`}
                  >
                    {formatSEK(pl.net_income)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        )}

        {activeTab === "accounts" && (
          <div>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <div className="relative flex-1 max-w-sm">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-zinc-400" />
                <input
                  id="bas-search-input"
                  type="text"
                  value={accountFilter}
                  onChange={(e) => setAccountFilter(e.target.value)}
                  placeholder="Filtrera BAS-konto (t.ex. 1630, 1680, 2081, 2440)..."
                  className="w-full rounded-lg border border-zinc-300 bg-white py-2 pl-8 pr-3 font-mono text-xs text-[#111111] placeholder:text-zinc-400 focus:border-[#111111] focus:outline-none"
                />
              </div>
              <span className="font-mono text-[11px] text-zinc-500">
                {allAccounts.length} mappade BAS-konton
              </span>
            </div>

            <div className="max-h-96 overflow-auto rounded-xl border border-zinc-200">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 bg-[#F7F7F5] font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                  <tr className="border-b border-zinc-200">
                    <th className="px-3 py-2">BAS</th>
                    <th className="px-3 py-2">Kontonamn</th>
                    <th className="px-3 py-2">Kategori</th>
                    <th className="px-3 py-2 text-right">Rått SIE4-tecken</th>
                    <th className="px-3 py-2 text-right">Rapporterat SEK</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {allAccounts.map((line, idx) => (
                    <tr key={`${line.account}-${line.section}-${idx}`} className="hover:bg-zinc-50">
                      <td className="px-3 py-2 font-mono font-bold text-[#111111]">
                        {line.account}
                      </td>
                      <td className="px-3 py-2 text-zinc-700">{line.name}</td>
                      <td className="px-3 py-2 text-[11px] text-zinc-500">{line.category}</td>
                      <td className="px-3 py-2 text-right font-mono text-[11px] tabular-nums text-zinc-500">
                        {line.raw_sie_balance.toLocaleString("sv-SE", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-[11px] font-semibold tabular-nums text-[#111111]">
                        {formatSEK(line.reported_amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {activeTab === "audit" && (
          <div className="overflow-x-auto">
            {audits.length === 0 ? (
              <p className="py-8 text-center font-mono text-xs text-zinc-400">
                Inga sparade kreditprövningar ännu.
              </p>
            ) : (
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-zinc-200 bg-[#F7F7F5] font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                    <th className="px-3 py-2">Tidpunkt (UTC)</th>
                    <th className="px-3 py-2">Bolag &amp; Org.nr</th>
                    <th className="px-3 py-2">Källa / SHA</th>
                    <th className="px-3 py-2">Utfall</th>
                    <th className="px-3 py-2 text-right">Limit</th>
                    <th className="px-3 py-2 text-right">Öppna</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {audits.map((a) => {
                    const isCurrent = a.audit_id === decision.audit_id;
                    return (
                      <tr
                        key={a.audit_id}
                        className={isCurrent ? "bg-[#F7F7F5]" : "hover:bg-zinc-50"}
                      >
                        <td className="px-3 py-2.5 font-mono text-[11px] text-zinc-500 tabular-nums">
                          {a.created_at.slice(0, 19).replace("T", " ")}
                        </td>
                        <td className="px-3 py-2.5">
                          <span className="font-semibold text-[#111111]">{a.company_name}</span>
                          <span className="ml-2 font-mono text-[10px] text-zinc-400">
                            {a.org_nr}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[10px] text-zinc-500">
                          {a.data_source}
                          {a.sie4_sha256 ? ` · ${a.sie4_sha256.slice(0, 8)}` : ""}
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                              a.verdict === "APPROVED"
                                ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]"
                                : a.verdict === "MANUAL_REVIEW"
                                ? "border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]"
                                : "border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]"
                            }`}
                          >
                            {a.verdict} · {a.risk_grade}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-[#111111]">
                          {formatSEK(a.recommended_limit_sek)}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => onLoadAudit(a.audit_id)}
                            className="ramp-btn-secondary inline-flex items-center gap-0.5 rounded-lg px-2.5 py-1 font-mono text-[10px]"
                          >
                            <span>Ladda</span>
                            <ChevronRight className="h-3 w-3" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
