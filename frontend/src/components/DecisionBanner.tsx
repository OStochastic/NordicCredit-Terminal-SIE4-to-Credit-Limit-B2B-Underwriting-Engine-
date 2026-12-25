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
} from "lucide-react";
import {
  UnderwritingDecision,
  formatSEK,
  getReportUrl,
  productLabelSv,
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
      label: "Beviljas (Approved)",
      sub: "Samtliga automatiska BAS- och anti-bedrägeriregler godkända",
      pill: "bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]",
      gradeBox: "bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]",
      bar: "bg-[#111111]",
      icon: CheckCircle2,
    },
    MANUAL_REVIEW: {
      label: "Manuell prövning (Review)",
      sub: "Mjuka riskflaggor utlösta — kreditkommittébeslut krävs",
      pill: "bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]",
      gradeBox: "bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]",
      bar: "bg-amber-500",
      icon: AlertTriangle,
    },
    DECLINED: {
      label: "Avslag (Declined · KO)",
      sub: "Hårt policystopp (Knock-Out) utlöst — rekommenderad limit 0 SEK",
      pill: "bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]",
      gradeBox: "bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]",
      bar: "bg-rose-600",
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
      className="ramp-surface rounded-2xl p-5 sm:p-6"
    >
      <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
        {/* Left: Grade + Company + Verdict */}
        <div className="flex items-start gap-4 min-w-0">
          <div
            className={`flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-xl border font-mono ${verdictConfig.gradeBox}`}
          >
            <span className="text-[9px] font-semibold uppercase tracking-widest opacity-75">
              GRADE
            </span>
            <span id="decision-risk-grade" className="text-2xl font-bold leading-none">
              {decision.risk_grade}
            </span>
            <span className="mt-0.5 text-[10px] tabular-nums opacity-80">
              {decision.risk_score.toFixed(0)}/100
            </span>
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span
                id="decision-verdict-badge"
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${verdictConfig.pill}`}
              >
                <VerdictIcon className="h-3.5 w-3.5" />
                {verdictConfig.label}
              </span>
              <span className="rounded-full border border-zinc-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-zinc-700">
                {productLabelSv(decision.product_type)}
              </span>
              {isStressed && (
                <span className="rounded-full border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#92400E]">
                  STRESSTEST AKTIVT
                </span>
              )}
            </div>

            <h2 className="mt-2 text-xl sm:text-2xl font-semibold tracking-[-0.025em] text-[#111111] break-words">
              {decision.statements.company_name}{" "}
              <span className="font-mono text-sm font-normal text-zinc-500 tabular-nums">
                {decision.statements.org_nr || "N/A"}
              </span>
            </h2>
            <p className="mt-0.5 text-xs text-zinc-600">{verdictConfig.sub}</p>

            <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-zinc-500">
              <span>Policy v{decision.policy_version}</span>
              <span className="text-zinc-300">·</span>
              <span>Audit {decision.audit_id.slice(0, 8).toUpperCase()}</span>
              {decision.sie4_sha256 && (
                <>
                  <span className="text-zinc-300">·</span>
                  <span title={decision.sie4_sha256}>
                    SHA {decision.sie4_sha256.slice(0, 10)}…
                  </span>
                </>
              )}
              <span className="text-zinc-300">·</span>
              <span>
                KO:{" "}
                <strong
                  className={
                    decision.hard_stops_triggered.length > 0
                      ? "text-[#991B1B]"
                      : "text-[#065F46]"
                  }
                >
                  {decision.hard_stops_triggered.length}
                </strong>
              </span>
              <span className="text-zinc-300">·</span>
              <span>
                Flaggor:{" "}
                <strong
                  className={
                    decision.soft_flags_triggered.length > 0
                      ? "text-[#92400E]"
                      : "text-[#065F46]"
                  }
                >
                  {decision.soft_flags_triggered.length}
                </strong>
              </span>
            </div>
          </div>
        </div>

        {/* Right: Recommended Limit Hero + Clean Secondary Exports */}
        <div className="flex flex-col gap-3 lg:items-end shrink-0">
          <div className="lg:text-right">
            <div className="text-xs font-medium text-zinc-500">
              Rekommenderad månadslimit
            </div>
            <div className="mt-1 flex items-baseline gap-2 lg:justify-end">
              <span
                id="decision-recommended-limit"
                className="font-mono text-3xl sm:text-4xl font-bold tracking-[-0.03em] text-[#111111] tabular-nums"
              >
                {formatSEK(decision.recommended_limit_sek)}
              </span>
              {isStressed && limitDelta !== 0 && (
                <span
                  className={`font-mono text-xs font-semibold tabular-nums ${
                    limitDelta < 0 ? "text-[#991B1B]" : "text-[#065F46]"
                  }`}
                >
                  ({limitDelta > 0 ? "+" : ""}
                  {formatSEK(limitDelta)})
                </span>
              )}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-zinc-500 tabular-nums">
              Baskapacitet {formatSEK(decision.base_capacity_sek)} ×{" "}
              {decision.grade_multiplier.toFixed(2)}x · {decision.binding_constraint}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              id="export-json-btn"
              href={jsonUrl}
              download
              className="ramp-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs"
            >
              <FileJson className="h-3.5 w-3.5 text-zinc-600" />
              <span>JSON</span>
            </a>
            <a
              id="export-html-download-btn"
              href={htmlDownloadUrl}
              download
              className="ramp-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs"
            >
              <Download className="h-3.5 w-3.5 text-zinc-600" />
              <span>Ladda ner HTML</span>
            </a>
            <a
              id="export-html-btn"
              href={htmlPrintUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#111111] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-zinc-800"
            >
              <FileText className="h-3.5 w-3.5 text-[#E4F629]" />
              <span>A4 Kredit-PM (PDF)</span>
            </a>
          </div>
        </div>
      </div>

      {/* Expandable Limit Calculation Waterfall */}
      <div className="mt-5 border-t border-zinc-200 pt-4">
        <button
          id="toggle-waterfall-btn"
          type="button"
          onClick={() => setWaterfallOpen((prev) => !prev)}
          className="flex w-full items-center justify-between text-left"
        >
          <span className="text-xs font-semibold text-[#111111]">
            Limit Calculation Waterfall ({decision.limit_waterfall.length} deterministiska steg)
          </span>
          <span className="inline-flex items-center gap-1 font-mono text-[11px] text-zinc-500">
            {waterfallOpen ? "Dölj beräkning" : "Visa beräkning"}
            {waterfallOpen ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </span>
        </button>

        {waterfallOpen && (
          <div className="mt-3 space-y-3">
            {(decision.product_formula_en || decision.product_formula_sv) && (
              <div
                id="active-product-formula"
                className="rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 font-mono text-[11px]"
              >
                <div className="text-[#111111]">
                  <span className="font-semibold">Aktiv formel:</span>{" "}
                  {decision.product_formula_sv || decision.product_formula_en}
                </div>
                {decision.product_formula_en && decision.product_formula_sv && (
                  <div className="mt-0.5 text-[10px] text-zinc-500">
                    EN: {decision.product_formula_en}
                  </div>
                )}
              </div>
            )}

            <div className="overflow-x-auto rounded-xl border border-zinc-200 bg-white">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-zinc-200 bg-[#F7F7F5] font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                    <th className="px-3 py-2">#</th>
                    <th className="px-3 py-2">Regel / Steg</th>
                    <th className="px-3 py-2 text-right">Faktor</th>
                    <th className="px-3 py-2 text-right">Delta (SEK)</th>
                    <th className="px-3 py-2 text-right">Löpande limit</th>
                    <th className="hidden md:table-cell px-3 py-2 w-32">Kapacitet</th>
                    <th className="hidden lg:table-cell px-3 py-2">Spårning</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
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
                        className={isFinal ? "bg-[#F7F7F5] font-semibold" : "hover:bg-zinc-50/80"}
                      >
                        <td className="px-3 py-2 font-mono text-[11px] text-zinc-400">
                          {step.step_index}
                        </td>
                        <td className="px-3 py-2">
                          <span className="text-[#111111]">{step.label}</span>
                          <span className="ml-2 font-mono text-[10px] text-zinc-400">
                            {step.rule_code}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right font-mono text-[11px] tabular-nums text-zinc-600">
                          {step.adjustment_pct !== null
                            ? `${step.adjustment_pct > 0 ? "+" : ""}${step.adjustment_pct.toFixed(1)}%`
                            : "—"}
                        </td>
                        <td
                          className={`whitespace-nowrap px-3 py-2 text-right font-mono text-[11px] tabular-nums ${
                            idx === 0
                              ? "text-[#111111] font-medium"
                              : isNegative
                              ? "text-[#991B1B]"
                              : "text-zinc-500"
                          }`}
                        >
                          {idx === 0 || normDelta === 0
                            ? formatSEK(normDelta)
                            : `${normDelta > 0 ? "+" : ""}${formatSEK(normDelta)}`}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-[11px] font-semibold tabular-nums text-[#111111]">
                          {formatSEK(step.running_limit_sek)}
                        </td>
                        <td className="hidden md:table-cell px-3 py-2">
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-100">
                            <div
                              className={`h-full rounded-full transition-all duration-300 ${verdictConfig.bar}`}
                              style={{ width: `${barPct}%` }}
                            />
                          </div>
                        </td>
                        <td className="hidden lg:table-cell px-3 py-2 text-[11px] text-zinc-500">
                          {step.explanation}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
