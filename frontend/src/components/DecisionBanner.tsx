"use client";

import React, { useState } from "react";
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileJson,
  FileText,
  Scale,
} from "lucide-react";
import {
  UnderwritingDecision,
  formatSEK,
  getReportUrl,
} from "@/lib/api";

interface DecisionBannerProps {
  decision: UnderwritingDecision;
  baselineDecision: UnderwritingDecision | null;
  applicationId?: string | null;
  stressParams: {
    revenue_shock_pct: number;
    st_debt_shock_pct: number;
    policy_cap_pct: number;
    product_type?: UnderwritingDecision["product_type"];
  };
}

export function DecisionBanner({
  decision,
  baselineDecision,
  applicationId,
  stressParams,
}: DecisionBannerProps) {
  const [waterfallOpen, setWaterfallOpen] = useState(true);

  const verdictConfig = {
    APPROVED: {
      label: "APPROVED",
      sub: "Automated Institutional Underwriting Cleared",
      pill: "bg-emerald-500/15 text-emerald-300 border-emerald-500/40",
      stripe: "bg-emerald-500",
      gradeBg: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300",
      icon: CheckCircle2,
    },
    MANUAL_REVIEW: {
      label: "MANUAL REVIEW",
      sub: "Credit Committee Sign-Off Required (Soft Flags Triggered)",
      pill: "bg-amber-500/15 text-amber-300 border-amber-500/40",
      stripe: "bg-amber-500",
      gradeBg: "border-amber-500/35 bg-amber-500/10 text-amber-300",
      icon: AlertTriangle,
    },
    DECLINED: {
      label: "DECLINED",
      sub: "Automatic Knock-Out Hard Stop Triggered — 0 SEK Limit",
      pill: "bg-rose-500/15 text-rose-300 border-rose-500/40",
      stripe: "bg-rose-500",
      gradeBg: "border-rose-500/35 bg-rose-500/10 text-rose-300",
      icon: AlertOctagon,
    },
  }[decision.verdict];

  const VerdictIcon = verdictConfig.icon;
  const isStressed = decision.data_source === "SIMULATION";
  const limitDelta =
    isStressed && baselineDecision
      ? decision.recommended_limit_sek - baselineDecision.recommended_limit_sek
      : 0;

  const jsonUrl = getReportUrl(decision.audit_id, "json", stressParams, false, applicationId);
  const htmlDownloadUrl = getReportUrl(
    decision.audit_id,
    "html",
    stressParams,
    true,
    applicationId
  );
  const htmlPrintUrl = getReportUrl(
    decision.audit_id,
    "html",
    stressParams,
    false,
    applicationId
  );

  const maxWaterfallValue = Math.max(
    decision.base_capacity_sek,
    ...decision.limit_waterfall.map((s) => s.running_limit_sek),
    1
  );

  return (
    <section
      id="decision-banner"
      className="terminal-panel relative overflow-hidden rounded-md"
    >
      {/* Subtle 3px left semantic indicator bar */}
      <div className={`absolute inset-y-0 left-0 w-1 ${verdictConfig.stripe}`} />

      <div className="p-4 pl-5">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
          {/* Left: Verdict + Grade + Company */}
          <div className="flex flex-wrap items-center gap-4">
            {/* Risk Grade Box */}
            <div
              className={`flex h-16 w-16 flex-col items-center justify-center rounded border font-mono ${verdictConfig.gradeBg}`}
            >
              <span className="text-[9px] uppercase tracking-widest opacity-80">GRADE</span>
              <span id="decision-risk-grade" className="text-2xl font-extrabold leading-none">
                {decision.risk_grade}
              </span>
              <span className="mt-0.5 text-[9px] tabular-nums opacity-80">
                {decision.risk_score.toFixed(0)}/100
              </span>
            </div>

            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  id="decision-verdict-badge"
                  className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-0.5 font-mono text-xs font-bold tracking-wider ${verdictConfig.pill}`}
                >
                  <VerdictIcon className="h-3.5 w-3.5" />
                  {verdictConfig.label}
                </span>
                <span className="text-sm font-semibold text-slate-100">
                  {decision.statements.company_name}
                </span>
                <span className="font-mono text-xs text-slate-400 tabular-nums">
                  ({decision.statements.org_nr || "N/A"})
                </span>
                <span className="rounded border border-sky-500/35 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-300">
                  {decision.product_type}
                </span>
                {isStressed && (
                  <span className="rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
                    STRESS TEST ACTIVE
                  </span>
                )}
              </div>

              <p className="mt-1 text-xs text-slate-400">{verdictConfig.sub}</p>

              <div className="mt-1.5 flex flex-wrap items-center gap-3 font-mono text-[10px] text-slate-500">
                <span>POLICY v{decision.policy_version}</span>
                <span>•</span>
                <span>AUDIT {decision.audit_id.slice(0, 8).toUpperCase()}</span>
                {decision.sie4_sha256 && (
                  <>
                    <span>•</span>
                    <span title={decision.sie4_sha256}>
                      SIE4 SHA {decision.sie4_sha256.slice(0, 10)}…
                    </span>
                  </>
                )}
                <span>•</span>
                <span>
                  HARD STOPS:{" "}
                  <strong
                    className={
                      decision.hard_stops_triggered.length > 0
                        ? "text-rose-400"
                        : "text-emerald-400"
                    }
                  >
                    {decision.hard_stops_triggered.length}
                  </strong>
                </span>
                <span>•</span>
                <span>
                  SOFT FLAGS:{" "}
                  <strong
                    className={
                      decision.soft_flags_triggered.length > 0
                        ? "text-amber-400"
                        : "text-emerald-400"
                    }
                  >
                    {decision.soft_flags_triggered.length}
                  </strong>
                </span>
                <span>•</span>
                <span>BINDING CAP: {decision.binding_constraint}</span>
              </div>
            </div>
          </div>

          {/* Right: Recommended Limit Hero + Export Actions */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between xl:justify-end xl:gap-6">
            <div className="sm:text-right">
              <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
                Recommended Monthly Credit Limit
              </div>
              <div className="mt-0.5 flex items-baseline gap-2 sm:justify-end">
                <span
                  id="decision-recommended-limit"
                  className="font-mono text-3xl font-extrabold tracking-tight text-slate-50 tabular-nums"
                >
                  {formatSEK(decision.recommended_limit_sek)}
                </span>
                {isStressed && limitDelta !== 0 && (
                  <span
                    className={`font-mono text-xs font-semibold tabular-nums ${
                      limitDelta < 0 ? "text-rose-400" : "text-emerald-400"
                    }`}
                  >
                    ({limitDelta > 0 ? "+" : ""}
                    {formatSEK(limitDelta)})
                  </span>
                )}
              </div>
              <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                Base Capacity: {formatSEK(decision.base_capacity_sek)} ×{" "}
                {decision.grade_multiplier.toFixed(2)}x grade factor
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <a
                id="export-json-btn"
                href={jsonUrl}
                download
                className="flex items-center gap-1.5 rounded border border-[#334155] bg-[#0F151D] px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-sky-500/50 hover:text-sky-300"
              >
                <FileJson className="h-3.5 w-3.5 text-sky-400" />
                <span>Export JSON</span>
              </a>
              <a
                id="export-html-download-btn"
                href={htmlDownloadUrl}
                download
                className="flex items-center gap-1.5 rounded border border-[#334155] bg-[#0F151D] px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-sky-500/50 hover:text-sky-300"
              >
                <Download className="h-3.5 w-3.5 text-slate-400" />
                <span>Download HTML</span>
              </a>
              <a
                id="export-html-btn"
                href={htmlPrintUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 rounded border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-200 transition-colors hover:bg-sky-500/25"
              >
                <FileText className="h-3.5 w-3.5" />
                <span>Credit Memo (Print / PDF)</span>
              </a>
            </div>
          </div>
        </div>

        {/* Expandable Limit Waterfall */}
        <div className="mt-4 border-t border-[#1E293B] pt-3">
          <button
            id="toggle-waterfall-btn"
            type="button"
            onClick={() => setWaterfallOpen((prev) => !prev)}
            className="flex w-full items-center justify-between text-left"
          >
            <div className="flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-300">
              <Scale className="h-3.5 w-3.5 text-sky-400" />
              <span>Limit Calculation Waterfall ({decision.limit_waterfall.length} steps)</span>
            </div>
            <span className="flex items-center gap-1 font-mono text-[10px] text-slate-400">
              {waterfallOpen ? "HIDE TRACE" : "SHOW TRACE"}
              {waterfallOpen ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </span>
          </button>

          {waterfallOpen && (
            <div className="mt-2.5 space-y-2.5 overflow-x-auto">
              {/* Active Product Formula Banner (Bilingual EN / SV) */}
              {(decision.product_formula_en || decision.product_formula_sv) && (
                <div
                  id="active-product-formula"
                  className="rounded border border-sky-500/30 bg-sky-950/20 px-3 py-2 font-mono text-[10px]"
                >
                  <div className="text-sky-200">
                    <strong className="text-sky-400">ACTIVE FORMULA:</strong>{" "}
                    {decision.product_formula_en}
                  </div>
                  {decision.product_formula_sv && (
                    <div className="mt-0.5 text-slate-400">
                      <strong className="text-slate-300">SV:</strong> {decision.product_formula_sv}
                    </div>
                  )}
                </div>
              )}
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#1E293B] bg-[#0F151D] font-mono text-[10px] uppercase tracking-wider text-slate-400">
                    <th className="px-2.5 py-1.5">#</th>
                    <th className="px-2.5 py-1.5">Rule / Policy Step</th>
                    <th className="px-2.5 py-1.5 text-right">Factor</th>
                    <th className="px-2.5 py-1.5 text-right">Delta (SEK)</th>
                    <th className="px-2.5 py-1.5 text-right">Running Limit</th>
                    <th className="hidden md:table-cell px-2.5 py-1.5 w-36">Capacity Bar</th>
                    <th className="hidden lg:table-cell px-2.5 py-1.5">Deterministic Trace</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E293B]/60">
                  {decision.limit_waterfall.map((step, idx) => {
                    const isFinal = idx === decision.limit_waterfall.length - 1;
                    const barPct = Math.max(
                      0,
                      Math.min(100, (step.running_limit_sek / maxWaterfallValue) * 100)
                    );
                    const normDelta = Math.abs(step.delta_sek) < 0.5 ? 0 : step.delta_sek;
                    const isNegative = normDelta < 0;
                    return (
                      <tr
                        key={`${step.step_index}-${step.rule_code}`}
                        className={isFinal ? "bg-[#0F151D] font-semibold" : "hover:bg-[#0F151D]/50"}
                      >
                        <td className="px-2.5 py-1.5 font-mono text-[11px] text-slate-500">
                          {step.step_index}
                        </td>
                        <td className="px-2.5 py-1.5">
                          <span className="text-slate-100">{step.label}</span>
                          <span className="ml-2 font-mono text-[10px] text-slate-500">
                            {step.rule_code}
                          </span>
                        </td>
                        <td className="px-2.5 py-1.5 text-right font-mono text-[11px] tabular-nums text-slate-300">
                          {step.adjustment_pct !== null
                            ? `${step.adjustment_pct > 0 ? "+" : ""}${step.adjustment_pct.toFixed(1)}%`
                            : "—"}
                        </td>
                        <td
                          className={`whitespace-nowrap px-2.5 py-1.5 text-right font-mono text-[11px] tabular-nums ${
                            idx === 0
                              ? "text-sky-300"
                              : isNegative
                              ? "text-rose-400"
                              : "text-slate-400"
                          }`}
                        >
                          {idx === 0 || normDelta === 0
                            ? formatSEK(normDelta)
                            : `${normDelta > 0 ? "+" : ""}${formatSEK(normDelta)}`}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-1.5 text-right font-mono text-[11px] font-semibold tabular-nums text-slate-100">
                          {formatSEK(step.running_limit_sek)}
                        </td>
                        <td className="hidden md:table-cell px-2.5 py-1.5">
                          <div className="h-2 w-full overflow-hidden rounded-sm bg-[#0B0F14]">
                            <div
                              className={`h-full transition-all duration-300 ${
                                decision.verdict === "DECLINED"
                                  ? "bg-rose-500/80"
                                  : decision.verdict === "MANUAL_REVIEW"
                                  ? "bg-amber-500/80"
                                  : "bg-emerald-500/80"
                              }`}
                              style={{ width: `${barPct}%` }}
                            />
                          </div>
                        </td>
                        <td className="hidden lg:table-cell px-2.5 py-1.5 text-[11px] text-slate-400">
                          {step.explanation}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
