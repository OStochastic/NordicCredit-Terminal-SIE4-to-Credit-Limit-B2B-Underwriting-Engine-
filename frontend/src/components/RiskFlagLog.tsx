"use client";

import React, { useState } from "react";
import { AlertOctagon, AlertTriangle, CheckCircle2 } from "lucide-react";
import { RuleEvaluation } from "@/lib/api";

interface RiskFlagLogProps {
  rules: RuleEvaluation[];
  hardStopsTriggered: string[];
  softFlagsTriggered: string[];
}

export function RiskFlagLog({
  rules,
  hardStopsTriggered,
  softFlagsTriggered,
}: RiskFlagLogProps) {
  const [showPassed, setShowPassed] = useState(true);
  const [lang, setLang] = useState<"EN" | "SV" | "BOTH">("BOTH");

  const triggeredCount = hardStopsTriggered.length + softFlagsTriggered.length;
  const visibleRules = showPassed ? rules : rules.filter((r) => r.triggered);

  return (
    <section
      id="risk-flag-log"
      className="ramp-card flex flex-col overflow-hidden rounded-2xl"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-200 bg-white px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold tracking-[-0.015em] text-[#111111]">
            Risk- &amp; Knock-Out-kontroll
          </h2>
          <span className="rounded-full border border-zinc-200 bg-[#F7F7F5] px-2.5 py-0.5 font-mono text-[10px] font-medium text-zinc-600 tabular-nums">
            {triggeredCount} utlösta / {rules.length} regler
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-zinc-200 bg-[#F7F7F5] p-0.5 font-mono text-[10px]">
            {(["EN", "SV", "BOTH"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setLang(mode)}
                className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
                  lang === mode
                    ? "bg-white text-[#111111] shadow-sm"
                    : "text-zinc-500 hover:text-[#111111]"
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          <button
            id="toggle-passed-rules-btn"
            type="button"
            onClick={() => setShowPassed((p) => !p)}
            className="ramp-btn-secondary rounded-lg px-2.5 py-1 text-[11px]"
          >
            {showPassed ? "Visa endast utlösta" : "Visa alla regler"}
          </button>
        </div>
      </div>

      <div className="overflow-x-auto">
        {visibleRules.length === 0 ? (
          <div className="flex items-center justify-center gap-2 px-4 py-10 text-xs font-medium text-[#065F46]">
            <CheckCircle2 className="h-4 w-4" />
            <span>Inga riskflaggor eller knock-out-regler utlösta.</span>
          </div>
        ) : (
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-zinc-200 bg-[#F7F7F5] font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Regel &amp; Motivering</th>
                <th className="px-4 py-2.5">BAS / Källa</th>
                <th className="px-4 py-2.5">Utfall / Gräns</th>
                <th className="px-4 py-2.5 text-right">Påverkan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {visibleRules.map((rule) => {
                const isKO = rule.triggered && rule.category === "HARD_STOP";
                const isSoft = rule.triggered && rule.category === "SOFT_FLAG";

                return (
                  <tr
                    key={rule.code}
                    className={
                      isKO
                        ? "bg-[#FEF2F2]/70"
                        : isSoft
                        ? "bg-[#FFFBEB]/70"
                        : "hover:bg-zinc-50/70"
                    }
                  >
                    <td className="whitespace-nowrap px-4 py-3 align-top">
                      {isKO ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-0.5 font-mono text-[10px] font-bold text-[#991B1B]">
                          <AlertOctagon className="h-3 w-3" />
                          HARD STOP
                        </span>
                      ) : isSoft ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-0.5 font-mono text-[10px] font-bold text-[#92400E]">
                          <AlertTriangle className="h-3 w-3" />
                          SOFT FLAG
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#065F46]">
                          <CheckCircle2 className="h-3 w-3" />
                          PASS
                        </span>
                      )}
                    </td>

                    <td className="px-4 py-3 align-top">
                      <div className="flex flex-wrap items-center gap-2">
                        <code
                          className={`font-mono text-[11px] font-bold ${
                            isKO
                              ? "text-[#991B1B]"
                              : isSoft
                              ? "text-[#92400E]"
                              : "text-[#111111]"
                          }`}
                        >
                          {rule.code}
                        </code>
                        <span className="font-semibold text-[#111111]">{rule.title}</span>
                      </div>

                      {(lang === "SV" || lang === "BOTH") && (
                        <p className="mt-1 text-[11px] leading-relaxed text-zinc-700">
                          {rule.rationale_sv}
                        </p>
                      )}
                      {(lang === "EN" || lang === "BOTH") && (
                        <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-500">
                          {lang === "BOTH" && (
                            <span className="font-mono text-[10px] text-zinc-400">EN: </span>
                          )}
                          {rule.rationale_en}
                        </p>
                      )}
                    </td>

                    <td className="px-4 py-3 align-top">
                      <div className="flex flex-wrap gap-1">
                        {rule.bas_accounts.map((acc) => (
                          <span
                            key={acc}
                            className="rounded-md border border-zinc-200 bg-[#F7F7F5] px-1.5 py-0.5 font-mono text-[10px] text-zinc-700"
                          >
                            {acc}
                          </span>
                        ))}
                      </div>
                    </td>

                    <td className="px-4 py-3 align-top font-mono text-[11px] tabular-nums">
                      <div
                        className={
                          isKO
                            ? "font-semibold text-[#991B1B]"
                            : isSoft
                            ? "font-semibold text-[#92400E]"
                            : "text-[#111111]"
                        }
                      >
                        {rule.observed_value}
                      </div>
                      <div className="mt-0.5 text-[10px] text-zinc-400">
                        Krav: {rule.threshold}
                      </div>
                    </td>

                    <td className="whitespace-nowrap px-4 py-3 text-right align-top font-mono text-[11px] font-bold tabular-nums">
                      {isKO ? (
                        <span className="text-[#991B1B]">AVSLAG (0 SEK)</span>
                      ) : isSoft && rule.haircut_pct > 0 ? (
                        <span className="text-[#92400E]">-{rule.haircut_pct.toFixed(0)}%</span>
                      ) : (
                        <span className="text-zinc-300">0%</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
