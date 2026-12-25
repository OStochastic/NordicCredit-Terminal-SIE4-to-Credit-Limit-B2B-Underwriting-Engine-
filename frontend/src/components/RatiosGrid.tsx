"use client";

import React from "react";
import { CreditRatios, FinancialStatements, formatSEK } from "@/lib/api";

interface RatiosGridProps {
  ratios: CreditRatios;
  statements: FinancialStatements;
}

export function RatiosGrid({ ratios, statements }: RatiosGridProps) {
  const z = ratios.altman_z;
  // Map Altman Z'' from [-2, +6] onto [0%, 100%] gauge
  const zClamped = Math.max(-2, Math.min(6, z.z_double_prime));
  const zMarkerPct = ((zClamped + 2) / 8) * 100;
  // Distress < 1.10 -> (-2..1.10) = 3.1/8 = 38.75%
  // Grey 1.10..2.60 -> 1.5/8 = 18.75%
  // Safe > 2.60 -> 3.4/8 = 42.5%

  const zoneTone =
    z.zone === "SAFE"
      ? "text-emerald-400 bg-emerald-500/15 border-emerald-500/35"
      : z.zone === "GREY"
      ? "text-amber-400 bg-amber-500/15 border-amber-500/35"
      : "text-rose-400 bg-rose-500/15 border-rose-500/35";

  const qrTone =
    ratios.quick_ratio_pct === null || ratios.quick_ratio_pct >= 120
      ? "text-emerald-400"
      : ratios.quick_ratio_pct >= 100
      ? "text-sky-300"
      : ratios.quick_ratio_pct >= 50
      ? "text-amber-400"
      : "text-rose-400";

  const solTone =
    ratios.solidity_pct >= 30
      ? "text-emerald-400"
      : ratios.solidity_pct >= 20
      ? "text-sky-300"
      : ratios.solidity_pct >= 0
      ? "text-amber-400"
      : "text-rose-400";

  const icrTone =
    ratios.interest_coverage_ratio === null || ratios.interest_coverage_ratio >= 3
      ? "text-emerald-400"
      : ratios.interest_coverage_ratio >= 1.5
      ? "text-amber-400"
      : "text-rose-400";

  const cashTone =
    ratios.cash_to_monthly_opex_ratio === null || ratios.cash_to_monthly_opex_ratio >= 1.5
      ? "text-emerald-400"
      : "text-amber-400";

  return (
    <section
      aria-label="Institutional Credit Ratios Scorecard"
      className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
    >
      {/* 1. Altman Z''-Score with Zone Gauge */}
      <div className="terminal-panel rounded-md p-3.5 sm:col-span-2 xl:col-span-2">
        <div className="flex items-center justify-between">
          <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Altman Z&apos;&apos;-Score (Private)
          </span>
          <span
            className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold ${zoneTone}`}
          >
            {z.zone}
          </span>
        </div>
        <div className="mt-1.5 flex items-baseline justify-between">
          <span
            id="kpi-altman-z"
            className="font-mono text-2xl font-bold text-slate-50 tabular-nums"
          >
            {z.z_double_prime.toFixed(2)}
          </span>
          <span className="font-mono text-[10px] text-slate-500">
            Distress &lt; 1.10 · Safe &gt; 2.60
          </span>
        </div>

        {/* Horizontal Zone Gauge */}
        <div className="relative mt-2.5 h-2 w-full overflow-hidden rounded-sm bg-[#0B0F14]">
          <div className="flex h-full w-full">
            <div className="h-full bg-rose-500/45" style={{ width: "38.75%" }} />
            <div className="h-full bg-amber-500/45" style={{ width: "18.75%" }} />
            <div className="h-full bg-emerald-500/45" style={{ width: "42.5%" }} />
          </div>
          <div
            className="absolute top-0 bottom-0 w-1 bg-white shadow-[0_0_6px_rgba(255,255,255,0.9)] transition-all duration-300"
            style={{ left: `calc(${zMarkerPct}% - 2px)` }}
          />
        </div>

        {/* X1..X4 Decomposition */}
        <div className="mt-2.5 grid grid-cols-4 gap-1 border-t border-[#1E293B] pt-2 font-mono text-[10px] tabular-nums text-slate-400">
          <div>
            <span className="text-slate-500">X1 </span>
            {z.x1_working_capital_ta.toFixed(2)}
          </div>
          <div>
            <span className="text-slate-500">X2 </span>
            {z.x2_retained_earnings_ta.toFixed(2)}
          </div>
          <div>
            <span className="text-slate-500">X3 </span>
            {z.x3_ebit_ta.toFixed(2)}
          </div>
          <div>
            <span className="text-slate-500">X4 </span>
            {z.x4_equity_liabilities.toFixed(2)}
          </div>
        </div>
      </div>

      {/* 2. Kassalikviditet (Quick Ratio) */}
      <div className="terminal-panel rounded-md p-3.5">
        <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          Kassalikviditet
        </div>
        <div
          id="kpi-quick-ratio"
          className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${qrTone}`}
        >
          {ratios.quick_ratio_pct !== null ? `${ratios.quick_ratio_pct.toFixed(1)}%` : "N/A"}
        </div>
        <div className="mt-1 text-[11px] text-slate-400">
          {ratios.overdue_60d_ar_deducted_sek > 0
            ? `Excl. 14xx & ${formatSEK(ratios.overdue_60d_ar_deducted_sek, true)} >60d AR`
            : "Quick Ratio (excl. 14xx)"}
        </div>
        <div className="mt-2 border-t border-[#1E293B] pt-1.5 font-mono text-[10px] text-slate-500 tabular-nums">
          ST Debt: {formatSEK(statements.balance_sheet.total_short_term_liabilities, true)}
        </div>
      </div>

      {/* 3. Soliditet (Equity Ratio) */}
      <div className="terminal-panel rounded-md p-3.5">
        <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          Soliditet
        </div>
        <div
          id="kpi-solidity"
          className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${solTone}`}
        >
          {ratios.solidity_pct.toFixed(1)}%
        </div>
        <div className="mt-1 text-[11px] text-slate-400">
          Adj. Equity / Assets
        </div>
        <div className="mt-2 border-t border-[#1E293B] pt-1.5 font-mono text-[10px] text-slate-500 tabular-nums">
          Eq/2081:{" "}
          {ratios.equity_to_share_capital_pct !== null
            ? `${ratios.equity_to_share_capital_pct.toFixed(0)}%`
            : "—"}{" "}
          (D/E {ratios.debt_to_equity !== null ? `${ratios.debt_to_equity.toFixed(2)}x` : "Neg"})
        </div>
      </div>

      {/* 4. Räntetäckningsgrad (ICR) */}
      <div className="terminal-panel rounded-md p-3.5">
        <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          Räntetäckningsgrad
        </div>
        <div
          id="kpi-icr"
          className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${icrTone}`}
        >
          {ratios.interest_coverage_ratio !== null
            ? `${ratios.interest_coverage_ratio.toFixed(1)}x`
            : "Debt-free"}
        </div>
        <div className="mt-1 text-[11px] text-slate-400">
          ICR (EBIT + FinInc) / Int
        </div>
        <div className="mt-2 border-t border-[#1E293B] pt-1.5 font-mono text-[10px] text-slate-500 tabular-nums">
          EBITDA:{" "}
          {ratios.ebitda_margin_pct !== null ? `${ratios.ebitda_margin_pct.toFixed(1)}%` : "—"} (
          {formatSEK(ratios.ebitda, true)})
        </div>
      </div>

      {/* 5. Cash Runway & OPEX Buffer */}
      <div className="terminal-panel rounded-md p-3.5">
        <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          Cash Buffer &amp; Runway
        </div>
        <div
          id="kpi-runway"
          className={`mt-1.5 font-mono text-2xl font-bold tabular-nums ${cashTone}`}
        >
          {ratios.cash_runway_months !== null
            ? `${ratios.cash_runway_months.toFixed(1)} mo`
            : ratios.cash_to_monthly_opex_ratio !== null
            ? `${ratios.cash_to_monthly_opex_ratio.toFixed(2)}x`
            : "CF+"}
        </div>
        <div className="mt-1 text-[11px] text-slate-400">
          {ratios.cash_runway_months !== null
            ? `Burn ${formatSEK(ratios.monthly_avg_burn, true)}/mo`
            : "Cash-flow positive (19xx/OPEX)"}
        </div>
        <div className="mt-2 border-t border-[#1E293B] pt-1.5 font-mono text-[10px] text-slate-500 tabular-nums">
          19xx: {formatSEK(statements.balance_sheet.cash_and_bank, true)}
        </div>
      </div>
    </section>
  );
}
