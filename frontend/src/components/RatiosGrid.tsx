"use client";

import React from "react";
import { CreditRatios, FinancialStatements, formatSEK } from "@/lib/api";

interface RatiosGridProps {
  ratios: CreditRatios;
  statements: FinancialStatements;
}

export function RatiosGrid({ ratios, statements }: RatiosGridProps) {
  const z = ratios.altman_z;
  const zClamped = Math.max(-2, Math.min(6, z.z_double_prime));
  const zMarkerPct = ((zClamped + 2) / 8) * 100;

  const zonePill =
    z.zone === "SAFE"
      ? "bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]"
      : z.zone === "GREY"
      ? "bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]"
      : "bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]";

  const qrTone =
    ratios.quick_ratio_pct === null || ratios.quick_ratio_pct >= 100
      ? "text-[#111111]"
      : ratios.quick_ratio_pct >= 50
      ? "text-[#92400E]"
      : "text-[#991B1B]";

  const solTone =
    ratios.solidity_pct >= 20
      ? "text-[#111111]"
      : ratios.solidity_pct >= 0
      ? "text-[#92400E]"
      : "text-[#991B1B]";

  const icrTone =
    ratios.interest_coverage_ratio === null || ratios.interest_coverage_ratio >= 1.5
      ? "text-[#111111]"
      : "text-[#991B1B]";

  const cashTone =
    ratios.cash_to_monthly_opex_ratio === null || ratios.cash_to_monthly_opex_ratio >= 1.5
      ? "text-[#111111]"
      : "text-[#92400E]";

  return (
    <section
      aria-label="Institutional Credit Ratios Scorecard"
      className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
    >
      {/* 1. Altman Z''-Score with Zone Gauge */}
      <div className="ramp-card rounded-2xl p-4 sm:col-span-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-zinc-500">
            Altman Z&apos;&apos;-Score (Private)
          </span>
          <span
            className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${zonePill}`}
          >
            {z.zone}
          </span>
        </div>
        <div className="mt-1.5 flex items-baseline justify-between gap-2">
          <span
            id="kpi-altman-z"
            className="font-mono text-2xl font-bold tracking-tight text-[#111111] tabular-nums"
          >
            {z.z_double_prime.toFixed(2)}
          </span>
          <span className="font-mono text-[10px] text-zinc-400">
            Distress &lt; 1.10 · Safe &gt; 2.60
          </span>
        </div>

        {/* Light Zone Gauge */}
        <div className="relative mt-3 h-2 w-full overflow-hidden rounded-full bg-zinc-100">
          <div className="flex h-full w-full">
            <div className="h-full bg-rose-200" style={{ width: "38.75%" }} />
            <div className="h-full bg-amber-200" style={{ width: "18.75%" }} />
            <div className="h-full bg-emerald-200" style={{ width: "42.5%" }} />
          </div>
          <div
            className="absolute top-0 bottom-0 w-1.5 rounded-full bg-[#111111] transition-all duration-300"
            style={{ left: `calc(${zMarkerPct}% - 3px)` }}
          />
        </div>

        <div className="mt-3 grid grid-cols-4 gap-1 border-t border-zinc-100 pt-2 font-mono text-[10px] text-zinc-500 tabular-nums">
          <div>
            <span className="text-zinc-400">X1 </span>
            {z.x1_working_capital_ta.toFixed(2)}
          </div>
          <div>
            <span className="text-zinc-400">X2 </span>
            {z.x2_retained_earnings_ta.toFixed(2)}
          </div>
          <div>
            <span className="text-zinc-400">X3 </span>
            {z.x3_ebit_ta.toFixed(2)}
          </div>
          <div>
            <span className="text-zinc-400">X4 </span>
            {z.x4_equity_liabilities.toFixed(2)}
          </div>
        </div>
      </div>

      {/* 2. Kassalikviditet (Quick Ratio) */}
      <div className="ramp-card rounded-2xl p-4">
        <div className="text-xs font-medium text-zinc-500">Kassalikviditet</div>
        <div
          id="kpi-quick-ratio"
          className={`mt-1.5 font-mono text-2xl font-bold tracking-tight tabular-nums ${qrTone}`}
        >
          {ratios.quick_ratio_pct !== null ? `${ratios.quick_ratio_pct.toFixed(1)}%` : "N/A"}
        </div>
        <div className="mt-1 text-[11px] text-zinc-500">
          {ratios.overdue_60d_ar_deducted_sek > 0
            ? `Exkl. 14xx & ${formatSEK(ratios.overdue_60d_ar_deducted_sek, true)} >60d AR`
            : "Quick Ratio (exkl. 14xx)"}
        </div>
        <div className="mt-2.5 border-t border-zinc-100 pt-2 font-mono text-[10px] text-zinc-500 tabular-nums">
          Kort skuld: {formatSEK(statements.balance_sheet.total_short_term_liabilities, true)}
        </div>
      </div>

      {/* 3. Soliditet */}
      <div className="ramp-card rounded-2xl p-4">
        <div className="text-xs font-medium text-zinc-500">Soliditet</div>
        <div
          id="kpi-solidity"
          className={`mt-1.5 font-mono text-2xl font-bold tracking-tight tabular-nums ${solTone}`}
        >
          {ratios.solidity_pct.toFixed(1)}%
        </div>
        <div className="mt-1 text-[11px] text-zinc-500">Justerat EK / Tillgångar</div>
        <div className="mt-2.5 border-t border-zinc-100 pt-2 font-mono text-[10px] text-zinc-500 tabular-nums">
          EK/2081:{" "}
          {ratios.equity_to_share_capital_pct !== null
            ? `${ratios.equity_to_share_capital_pct.toFixed(0)}%`
            : "—"}{" "}
          · D/E {ratios.debt_to_equity !== null ? `${ratios.debt_to_equity.toFixed(2)}x` : "Neg"}
        </div>
      </div>

      {/* 4. Räntetäckningsgrad (ICR) */}
      <div className="ramp-card rounded-2xl p-4">
        <div className="text-xs font-medium text-zinc-500">Räntetäckning (ICR)</div>
        <div
          id="kpi-icr"
          className={`mt-1.5 font-mono text-2xl font-bold tracking-tight tabular-nums ${icrTone}`}
        >
          {ratios.interest_coverage_ratio !== null
            ? `${ratios.interest_coverage_ratio.toFixed(1)}x`
            : "Skuldfri"}
        </div>
        <div className="mt-1 text-[11px] text-zinc-500">(EBIT + Fin.int.) / Räntor</div>
        <div className="mt-2.5 border-t border-zinc-100 pt-2 font-mono text-[10px] text-zinc-500 tabular-nums">
          EBITDA{" "}
          {ratios.ebitda_margin_pct !== null ? `${ratios.ebitda_margin_pct.toFixed(1)}%` : "—"} (
          {formatSEK(ratios.ebitda, true)})
        </div>
      </div>

      {/* 5. Cash Runway & OPEX Buffer */}
      <div className="ramp-card rounded-2xl p-4">
        <div className="text-xs font-medium text-zinc-500">Kassabuffert &amp; Runway</div>
        <div
          id="kpi-runway"
          className={`mt-1.5 font-mono text-2xl font-bold tracking-tight tabular-nums ${cashTone}`}
        >
          {ratios.cash_runway_months !== null
            ? `${ratios.cash_runway_months.toFixed(1)} mån`
            : ratios.cash_to_monthly_opex_ratio !== null
            ? `${ratios.cash_to_monthly_opex_ratio.toFixed(2)}x`
            : "CF+"}
        </div>
        <div className="mt-1 text-[11px] text-zinc-500">
          {ratios.cash_runway_months !== null
            ? `Burn ${formatSEK(ratios.monthly_avg_burn, true)}/mån`
            : "Kassa / Månads-OPEX"}
        </div>
        <div className="mt-2.5 border-t border-zinc-100 pt-2 font-mono text-[10px] text-zinc-500 tabular-nums">
          19xx: {formatSEK(statements.balance_sheet.cash_and_bank, true)}
        </div>
      </div>
    </section>
  );
}
