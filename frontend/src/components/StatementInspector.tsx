"use client";

import React, { useState } from "react";
import { BookOpen, ChevronRight, FileSpreadsheet, History, Search } from "lucide-react";
import {
  AuditLogItem,
  UnderwritingDecision,
  formatSEK,
} from "@/lib/api";

interface StatementInspectorProps {
  decision: UnderwritingDecision;
  audits: AuditLogItem[];
  onLoadAudit: (auditId: string) => void;
}

type InspectorTab = "rr" | "br" | "accounts" | "audit";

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
    { id: "accounts", label: `BAS Drilldown (${bs.account_lines.length + pl.account_lines.length})`, icon: Search },
    { id: "audit", label: `Audit Log (${audits.length})`, icon: History },
  ];

  return (
    <section
      id="statement-inspector"
      className="terminal-panel rounded-md"
    >
      {/* Tab Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E293B] px-4 pt-2.5">
        <div className="flex flex-wrap items-center gap-1">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                id={`inspector-tab-${tab.id}`}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-1.5 border-b-2 px-3 py-2 font-mono text-[11px] font-semibold transition-colors ${
                  active
                    ? "border-sky-400 text-slate-100"
                    : "border-transparent text-slate-400 hover:text-slate-200"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="pb-2 font-mono text-[10px] text-slate-500 tabular-nums">
          BR Balance Check Diff:{" "}
          <span
            className={
              Math.abs(bs.balance_check_diff) < 0.01
                ? "text-emerald-400"
                : "text-rose-400"
            }
          >
            {bs.balance_check_diff.toFixed(2)} SEK
          </span>
        </div>
      </div>

      {/* Tab Bodies */}
      <div className="p-4">
        {activeTab === "br" && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Assets Table */}
            <div>
              <h3 className="mb-2 font-mono text-[11px] font-bold uppercase tracking-wider text-sky-400">
                Tillgångar (Assets · BAS 1000–1999)
              </h3>
              <table className="w-full border-collapse text-xs">
                <tbody className="divide-y divide-[#1E293B]/60">
                  <tr>
                    <td className="py-1.5 text-slate-300">
                      Anläggningstillgångar <span className="font-mono text-[10px] text-slate-500">(1000–1399)</span>
                    </td>
                    <td className="py-1.5 text-right font-mono tabular-nums text-slate-100">
                      {formatSEK(bs.fixed_assets)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1.5 text-slate-300">
                      Varulager &amp; Pågående arbeten <span className="font-mono text-[10px] text-slate-500">(1400–1499)</span>
                    </td>
                    <td className="py-1.5 text-right font-mono tabular-nums text-slate-100">
                      {formatSEK(bs.inventory)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1.5 text-slate-300">
                      Kundfordringar <span className="font-mono text-[10px] text-slate-500">(1500–1599)</span>
                    </td>
                    <td className="py-1.5 text-right font-mono tabular-nums text-slate-100">
                      {formatSEK(bs.accounts_receivable)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1.5 text-slate-300">
                      Skattekonto fordran <span className="font-mono text-[10px] text-slate-500">(1630 &gt; 0)</span>
                    </td>
                    <td className="py-1.5 text-right font-mono tabular-nums text-slate-100">
                      {formatSEK(bs.tax_account_asset)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1.5 text-slate-300">
                      Övriga kortfristiga fordringar <span className="font-mono text-[10px] text-slate-500">(1600–1899)</span>
                    </td>
                    <td className="py-1.5 text-right font-mono tabular-nums text-slate-100">
                      {formatSEK(bs.other_short_term_receivables)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1.5 font-medium text-emerald-300">
                      Kassa och bank <span className="font-mono text-[10px] text-slate-500">(1900–1999)</span>
                    </td>
                    <td className="py-1.5 text-right font-mono font-semibold tabular-nums text-emerald-300">
                      {formatSEK(bs.cash_and_bank)}
                    </td>
                  </tr>
                  <tr className="bg-[#0F151D]">
                    <td className="px-2 py-2 font-semibold text-slate-200">
                      Summa Omsättningstillgångar
                    </td>
                    <td className="px-2 py-2 text-right font-mono font-semibold tabular-nums text-slate-100">
                      {formatSEK(bs.total_current_assets)}
                    </td>
                  </tr>
                  <tr className="border-t-2 border-[#334155] bg-[#0F151D]">
                    <td className="px-2 py-2 font-bold text-slate-50">
                      SUMMA TILLGÅNGAR (Total Assets)
                    </td>
                    <td className="px-2 py-2 text-right font-mono font-bold tabular-nums text-slate-50">
                      {formatSEK(bs.total_assets)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {/* Equity & Liabilities Table */}
            <div>
              <h3 className="mb-2 font-mono text-[11px] font-bold uppercase tracking-wider text-sky-400">
                Eget Kapital &amp; Skulder (Equity &amp; Liabilities · BAS 2000–2999)
              </h3>
              <table className="w-full border-collapse text-xs">
                <tbody className="divide-y divide-[#1E293B]/60">
                  <tr>
                    <td className="py-1.5 text-slate-300">
                      Aktiekapital <span className="font-mono text-[10px] text-slate-500">(2081 · KBR 50% floor)</span>
                    </td>
                    <td className="py-1.5 text-right font-mono tabular-nums text-slate-100">
                      {formatSEK(bs.share_capital)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1.5 text-slate-300">
                      Balanserat resultat &amp; Årets resultat <span className="font-mono text-[10px] text-slate-500">(2080–2099)</span>
                    </td>
                    <td className="py-1.5 text-right font-mono tabular-nums text-slate-100">
                      {formatSEK(bs.retained_earnings_and_other_equity + bs.unclosed_net_income)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1.5 text-slate-300">
                      Obeskattade reserver · 79,4 % EK-del <span className="font-mono text-[10px] text-slate-500">(2100–2199)</span>
                    </td>
                    <td className="py-1.5 text-right font-mono tabular-nums text-sky-300">
                      {formatSEK(bs.untaxed_reserves_equity_part)}
                    </td>
                  </tr>
                  <tr className="bg-[#0F151D]">
                    <td className="px-2 py-1.5 font-semibold text-slate-100">
                      Justerat Eget Kapital (Adjusted Equity)
                    </td>
                    <td
                      className={`px-2 py-1.5 text-right font-mono font-semibold tabular-nums ${
                        bs.adjusted_equity < 0.5 * bs.share_capital
                          ? "text-rose-400"
                          : "text-emerald-300"
                      }`}
                    >
                      {formatSEK(bs.adjusted_equity)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1.5 text-slate-300">
                      Uppskjuten skatt på obeskattade reserver · 20,6 % <span className="font-mono text-[10px] text-slate-500">(21xx)</span>
                    </td>
                    <td className="py-1.5 text-right font-mono tabular-nums text-slate-300">
                      {formatSEK(bs.untaxed_reserves_deferred_tax_part)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1.5 text-slate-300">
                      Långfristiga skulder &amp; Avsättningar <span className="font-mono text-[10px] text-slate-500">(2200–2399)</span>
                    </td>
                    <td className="py-1.5 text-right font-mono tabular-nums text-slate-100">
                      {formatSEK(bs.long_term_liabilities + bs.provisions)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1.5 text-slate-300">
                      Leverantörsskulder <span className="font-mono text-[10px] text-slate-500">(2440)</span>
                    </td>
                    <td className="py-1.5 text-right font-mono tabular-nums text-slate-100">
                      {formatSEK(bs.accounts_payable)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-1.5 text-slate-300">
                      Skatte-, Moms- &amp; Personalskulder{" "}
                      <span className="font-mono text-[10px] text-slate-500">(2510/2650/2710/2730)</span>
                    </td>
                    <td className="py-1.5 text-right font-mono tabular-nums text-slate-100">
                      {formatSEK(bs.vat_payroll_tax_liabilities)}
                    </td>
                  </tr>
                  {bs.tax_account_liability_1630 > 0 && (
                    <tr className="bg-rose-950/25">
                      <td className="px-2 py-1.5 font-semibold text-rose-300">
                        Skattekonto skuld [Reclassified Credit 1630]
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono font-bold tabular-nums text-rose-400">
                        {formatSEK(bs.tax_account_liability_1630)}
                      </td>
                    </tr>
                  )}
                  <tr>
                    <td className="py-1.5 text-slate-300">
                      Övriga kortfristiga skulder <span className="font-mono text-[10px] text-slate-500">(2400–2999)</span>
                    </td>
                    <td className="py-1.5 text-right font-mono tabular-nums text-slate-100">
                      {formatSEK(bs.other_short_term_liabilities)}
                    </td>
                  </tr>
                  <tr className="border-t-2 border-[#334155] bg-[#0F151D]">
                    <td className="px-2 py-2 font-bold text-slate-50">
                      SUMMA EGET KAPITAL &amp; SKULDER
                    </td>
                    <td className="px-2 py-2 text-right font-mono font-bold tabular-nums text-slate-50">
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
            <h3 className="mb-2 font-mono text-[11px] font-bold uppercase tracking-wider text-sky-400">
              Resultaträkning (Income Statement · BAS 3000–8999 · {decision.statements.months_covered} Months)
            </h3>
            <table className="w-full border-collapse text-xs">
              <tbody className="divide-y divide-[#1E293B]/60">
                <tr>
                  <td className="py-2 text-slate-200">
                    Nettoomsättning (Net Revenue){" "}
                    <span className="font-mono text-[10px] text-slate-500">3000–3799</span>
                  </td>
                  <td className="py-2 text-right font-mono font-semibold tabular-nums text-slate-100">
                    {formatSEK(pl.net_revenue)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 text-slate-300">
                    Övriga rörelseintäkter{" "}
                    <span className="font-mono text-[10px] text-slate-500">3800–3999</span>
                  </td>
                  <td className="py-2 text-right font-mono tabular-nums text-slate-200">
                    {formatSEK(pl.other_operating_income)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 text-slate-300">
                    Råvaror, varor &amp; underentreprenader (COGS){" "}
                    <span className="font-mono text-[10px] text-slate-500">4000–4999</span>
                  </td>
                  <td className="py-2 text-right font-mono tabular-nums text-rose-300/90">
                    -{formatSEK(pl.cogs)}
                  </td>
                </tr>
                <tr className="bg-[#0F151D]">
                  <td className="px-2 py-2 font-semibold text-slate-100">
                    Bruttoresultat (Gross Profit ·{" "}
                    {decision.ratios.gross_margin_pct !== null
                      ? `${decision.ratios.gross_margin_pct.toFixed(1)}%`
                      : "—"}
                    )
                  </td>
                  <td className="px-2 py-2 text-right font-mono font-semibold tabular-nums text-slate-100">
                    {formatSEK(pl.gross_profit)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 text-slate-300">
                    Övriga externa kostnader (OPEX){" "}
                    <span className="font-mono text-[10px] text-slate-500">5000–6999</span>
                  </td>
                  <td className="py-2 text-right font-mono tabular-nums text-rose-300/90">
                    -{formatSEK(pl.opex)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 text-slate-300">
                    Personalkostnader (Personnel){" "}
                    <span className="font-mono text-[10px] text-slate-500">7000–7699</span>
                  </td>
                  <td className="py-2 text-right font-mono tabular-nums text-rose-300/90">
                    -{formatSEK(pl.personnel_costs)}
                  </td>
                </tr>
                <tr className="bg-[#0F151D]">
                  <td className="px-2 py-2 font-semibold text-sky-300">
                    EBITDA (
                    {decision.ratios.ebitda_margin_pct !== null
                      ? `${decision.ratios.ebitda_margin_pct.toFixed(1)}% margin`
                      : "—"}
                    )
                  </td>
                  <td className="px-2 py-2 text-right font-mono font-semibold tabular-nums text-sky-300">
                    {formatSEK(pl.ebitda)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 text-slate-300">
                    Avskrivningar &amp; nedskrivningar (D&amp;A){" "}
                    <span className="font-mono text-[10px] text-slate-500">7700–7899</span>
                  </td>
                  <td className="py-2 text-right font-mono tabular-nums text-rose-300/90">
                    -{formatSEK(pl.depreciation_amortization)}
                  </td>
                </tr>
                <tr className="bg-[#0F151D]">
                  <td className="px-2 py-2 font-semibold text-slate-100">
                    Rörelseresultat (EBIT)
                  </td>
                  <td
                    className={`px-2 py-2 text-right font-mono font-semibold tabular-nums ${
                      pl.ebit >= 0 ? "text-emerald-300" : "text-rose-400"
                    }`}
                  >
                    {formatSEK(pl.ebit)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 text-slate-300">
                    Finansiella intäkter{" "}
                    <span className="font-mono text-[10px] text-slate-500">8300–8399</span>
                  </td>
                  <td className="py-2 text-right font-mono tabular-nums text-emerald-300/90">
                    +{formatSEK(pl.financial_income)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 text-slate-300">
                    Finansiella kostnader{" "}
                    <span className="font-mono text-[10px] text-slate-500">8400–8499</span>
                  </td>
                  <td className="py-2 text-right font-mono tabular-nums text-rose-300/90">
                    -{formatSEK(pl.financial_expenses)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 text-slate-300">
                    Skatt på årets resultat{" "}
                    <span className="font-mono text-[10px] text-slate-500">8910–8989</span>
                  </td>
                  <td className="py-2 text-right font-mono tabular-nums text-slate-300">
                    -{formatSEK(pl.income_tax)}
                  </td>
                </tr>
                <tr className="border-t-2 border-[#334155] bg-[#0F151D]">
                  <td className="px-2 py-2.5 font-bold text-slate-50">
                    ÅRETS RESULTAT (Net Income)
                  </td>
                  <td
                    className={`px-2 py-2.5 text-right font-mono font-bold tabular-nums ${
                      pl.net_income >= 0 ? "text-emerald-400" : "text-rose-400"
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
            <div className="mb-3 flex items-center gap-2">
              <div className="relative flex-1 max-w-sm">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                <input
                  id="bas-search-input"
                  type="text"
                  value={accountFilter}
                  onChange={(e) => setAccountFilter(e.target.value)}
                  placeholder="Filter by BAS account (e.g. 1630, 2081, 2440) or name..."
                  className="w-full rounded border border-[#1E293B] bg-[#0F151D] py-1.5 pl-8 pr-3 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                />
              </div>
              <span className="font-mono text-[10px] text-slate-500">
                Showing {allAccounts.length} mapped BAS accounts
              </span>
            </div>

            <div className="max-h-96 overflow-auto rounded border border-[#1E293B]">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 bg-[#0F151D] font-mono text-[10px] uppercase tracking-wider text-slate-400">
                  <tr className="border-b border-[#1E293B]">
                    <th className="px-3 py-2">BAS</th>
                    <th className="px-3 py-2">Account Name (Swedish)</th>
                    <th className="px-3 py-2">Mapped Statement Bucket</th>
                    <th className="px-3 py-2 text-right">Raw SIE4 Sign</th>
                    <th className="px-3 py-2 text-right">Reported SEK</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E293B]/60">
                  {allAccounts.map((line, idx) => (
                    <tr key={`${line.account}-${line.section}-${idx}`} className="hover:bg-[#0F151D]/60">
                      <td className="px-3 py-1.5 font-mono font-bold text-sky-300">
                        {line.account}
                      </td>
                      <td className="px-3 py-1.5 text-slate-200">{line.name}</td>
                      <td className="px-3 py-1.5 text-[11px] text-slate-400">{line.category}</td>
                      <td className="px-3 py-1.5 text-right font-mono text-[11px] tabular-nums text-slate-400">
                        {line.raw_sie_balance.toLocaleString("sv-SE", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono text-[11px] font-semibold tabular-nums text-slate-100">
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
              <p className="py-6 text-center font-mono text-xs text-slate-500">
                No persisted underwriting audits yet.
              </p>
            ) : (
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#1E293B] bg-[#0F151D] font-mono text-[10px] uppercase tracking-wider text-slate-400">
                    <th className="px-3 py-2">Timestamp (UTC)</th>
                    <th className="px-3 py-2">Company &amp; Org.nr</th>
                    <th className="px-3 py-2">Source</th>
                    <th className="px-3 py-2">Verdict</th>
                    <th className="px-3 py-2 text-right">Limit</th>
                    <th className="px-3 py-2 text-right">Inspect</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E293B]/60">
                  {audits.map((a) => {
                    const isCurrent = a.audit_id === decision.audit_id;
                    return (
                      <tr
                        key={a.audit_id}
                        className={isCurrent ? "bg-sky-500/10" : "hover:bg-[#0F151D]/60"}
                      >
                        <td className="px-3 py-2 font-mono text-[11px] text-slate-400 tabular-nums">
                          {a.created_at.slice(0, 19).replace("T", " ")}
                        </td>
                        <td className="px-3 py-2">
                          <span className="font-semibold text-slate-100">{a.company_name}</span>
                          <span className="ml-2 font-mono text-[10px] text-slate-500">
                            {a.org_nr}
                          </span>
                        </td>
                        <td className="px-3 py-2 font-mono text-[10px] text-slate-400">
                          {a.data_source}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                              a.verdict === "APPROVED"
                                ? "bg-emerald-500/15 text-emerald-300"
                                : a.verdict === "MANUAL_REVIEW"
                                ? "bg-amber-500/15 text-amber-300"
                                : "bg-rose-500/15 text-rose-300"
                            }`}
                          >
                            {a.verdict} · {a.risk_grade}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right font-mono font-semibold tabular-nums text-slate-100">
                          {formatSEK(a.recommended_limit_sek)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => onLoadAudit(a.audit_id)}
                            className="inline-flex items-center gap-0.5 rounded border border-[#1E293B] bg-[#0F151D] px-2 py-1 font-mono text-[10px] text-sky-300 hover:border-sky-500/40"
                          >
                            <span>Load</span>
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
