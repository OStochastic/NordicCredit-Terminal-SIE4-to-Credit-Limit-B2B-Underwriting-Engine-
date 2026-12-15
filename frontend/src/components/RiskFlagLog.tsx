"use client";

import React, { useState } from "react";
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  ShieldAlert,
} from "lucide-react";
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
      className="terminal-panel flex flex-col rounded-md"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E293B] px-4 py-2.5">
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 text-sky-400" />
          <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-slate-100">
            Risk &amp; Knock-Out Rule Log
          </h2>
          <span className="rounded bg-[#0F151D] px-1.5 py-0.5 font-mono text-[10px] text-slate-400 tabular-nums">
            {triggeredCount} triggered / {rules.length} checks
          </span>
        </div>

        <div className="flex items-center gap-2">
          {/* Language Toggle */}
          <div className="flex rounded border border-[#1E293B] bg-[#0F151D] p-0.5 font-mono text-[10px]">
            {(["EN", "SV", "BOTH"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setLang(mode)}
                className={`rounded px-2 py-0.5 transition-colors ${
                  lang === mode
                    ? "bg-[#1E293B] text-slate-100"
                    : "text-slate-500 hover:text-slate-300"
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
            className={`rounded border px-2.5 py-1 font-mono text-[10px] font-semibold transition-colors ${
              showPassed
                ? "border-[#334155] bg-[#1E293B]/60 text-slate-200"
                : "border-[#1E293B] bg-[#0F151D] text-slate-400 hover:text-slate-200"
            }`}
          >
            {showPassed ? "Showing All Checks" : "Triggered Only"}
          </button>
        </div>
      </div>

      <div className="overflow-x-auto">
        {visibleRules.length === 0 ? (
          <div className="flex items-center justify-center gap-2 px-4 py-8 text-xs text-emerald-400">
            <CheckCircle2 className="h-4 w-4" />
            <span>Zero risk flags or knock-out triggers detected across all BAS policy checks.</span>
          </div>
        ) : (
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#1E293B] bg-[#0F151D] font-mono text-[10px] uppercase tracking-wider text-slate-400">
                <th className="px-3.5 py-2">Status</th>
                <th className="px-3.5 py-2">Rule &amp; Rationale</th>
                <th className="px-3.5 py-2">BAS Accounts</th>
                <th className="px-3.5 py-2">Observed / Threshold</th>
                <th className="px-3.5 py-2 text-right">Impact</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E293B]/60">
              {visibleRules.map((rule) => {
                const isKO = rule.triggered && rule.category === "HARD_STOP";
                const isSoft = rule.triggered && rule.category === "SOFT_FLAG";

                return (
                  <tr
                    key={rule.code}
                    className={
                      isKO
                        ? "bg-rose-950/20"
                        : isSoft
                        ? "bg-amber-950/15"
                        : "hover:bg-[#0F151D]/50"
                    }
                  >
                    <td className="whitespace-nowrap px-3.5 py-2.5 align-top">
                      {isKO ? (
                        <span className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-rose-300">
                          <AlertOctagon className="h-3 w-3" />
                          HARD STOP
                        </span>
                      ) : isSoft ? (
                        <span className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-300">
                          <AlertTriangle className="h-3 w-3" />
                          SOFT FLAG
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-400">
                          <CheckCircle2 className="h-3 w-3" />
                          PASS
                        </span>
                      )}
                    </td>

                    <td className="px-3.5 py-2.5 align-top">
                      <div className="flex flex-wrap items-center gap-2">
                        <code
                          className={`font-mono text-[11px] font-bold ${
                            isKO
                              ? "text-rose-300"
                              : isSoft
                              ? "text-amber-300"
                              : "text-slate-200"
                          }`}
                        >
                          {rule.code}
                        </code>
                        <span className="font-semibold text-slate-100">{rule.title}</span>
                      </div>

                      {(lang === "EN" || lang === "BOTH") && (
                        <p className="mt-1 text-[11px] leading-relaxed text-slate-300">
                          {rule.rationale_en}
                        </p>
                      )}
                      {(lang === "SV" || lang === "BOTH") && (
                        <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
                          <span className="font-mono text-[10px] text-slate-500">SV: </span>
                          {rule.rationale_sv}
                        </p>
                      )}
                    </td>

                    <td className="px-3.5 py-2.5 align-top">
                      <div className="flex flex-wrap gap-1">
                        {rule.bas_accounts.map((acc) => (
                          <span
                            key={acc}
                            className="rounded border border-[#1E293B] bg-[#0F151D] px-1.5 py-0.5 font-mono text-[10px] text-sky-300"
                          >
                            {acc}
                          </span>
                        ))}
                      </div>
                    </td>

                    <td className="px-3.5 py-2.5 align-top font-mono text-[11px] tabular-nums">
                      <div
                        className={
                          isKO
                            ? "font-semibold text-rose-300"
                            : isSoft
                            ? "font-semibold text-amber-300"
                            : "text-slate-200"
                        }
                      >
                        {rule.observed_value}
                      </div>
                      <div className="mt-0.5 text-[10px] text-slate-500">
                        Policy: {rule.threshold}
                      </div>
                    </td>

                    <td className="whitespace-nowrap px-3.5 py-2.5 text-right align-top font-mono text-[11px] font-bold tabular-nums">
                      {isKO ? (
                        <span className="text-rose-400">DECLINE (0 SEK)</span>
                      ) : isSoft && rule.haircut_pct > 0 ? (
                        <span className="text-amber-400">-{rule.haircut_pct.toFixed(0)}%</span>
                      ) : (
                        <span className="text-slate-600">0%</span>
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
