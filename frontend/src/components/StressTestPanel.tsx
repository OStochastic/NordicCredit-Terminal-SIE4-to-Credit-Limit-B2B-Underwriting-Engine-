"use client";

import React from "react";
import { RotateCcw } from "lucide-react";
import { ProductType, UnderwritingDecision, formatSEK } from "@/lib/api";

interface StressTestPanelProps {
  decision: UnderwritingDecision;
  baselineDecision: UnderwritingDecision | null;
  revenueShockPct: number;
  stDebtShockPct: number;
  policyCapPct: number;
  productType: ProductType;
  simulating: boolean;
  onChangeRevenueShock: (val: number) => void;
  onChangeStDebtShock: (val: number) => void;
  onChangePolicyCap: (val: number) => void;
  onChangeProductType: (val: ProductType) => void;
  onReset: () => void;
}

export function StressTestPanel({
  decision,
  baselineDecision,
  revenueShockPct,
  stDebtShockPct,
  policyCapPct,
  productType,
  simulating,
  onChangeRevenueShock,
  onChangeStDebtShock,
  onChangePolicyCap,
  onChangeProductType,
  onReset,
}: StressTestPanelProps) {
  const isModified =
    revenueShockPct !== 0 ||
    stDebtShockPct !== 0 ||
    policyCapPct !== 100 ||
    (baselineDecision !== null && productType !== baselineDecision.product_type);

  const baseLimit = baselineDecision?.recommended_limit_sek ?? decision.recommended_limit_sek;
  const limitDiff = decision.recommended_limit_sek - baseLimit;
  const baseZ =
    baselineDecision?.ratios.altman_z.z_double_prime ??
    decision.ratios.altman_z.z_double_prime;
  const zDiff = decision.ratios.altman_z.z_double_prime - baseZ;

  return (
    <section
      id="stress-test-panel"
      className="ramp-card flex flex-col justify-between rounded-2xl p-5"
    >
      <div>
        <div className="flex items-start justify-between gap-2 border-b border-zinc-100 pb-3.5">
          <div>
            <h2 className="text-sm font-semibold tracking-[-0.015em] text-[#111111]">
              Stresstest &amp; Policy-labb
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500">
              Live deterministisk omräkning via{" "}
              <code className="font-mono text-[10px] text-zinc-700">/api/underwrite/simulate</code>
            </p>
          </div>

          <button
            id="stress-reset-btn"
            type="button"
            disabled={!isModified}
            onClick={onReset}
            className="ramp-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] disabled:opacity-40"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Återställ</span>
          </button>
        </div>

        <div className="mt-4 space-y-4">
          {/* Product Formula Selector */}
          <div>
            <div className="mb-1.5 text-[11px] font-medium text-zinc-600">
              Produktformel (kapacitetsmodell)
            </div>
            <div className="grid grid-cols-3 gap-1 rounded-xl border border-zinc-200 bg-[#F7F7F5] p-1">
              {(
                [
                  { id: "CORPORATE_CARD", label: "Kort" },
                  { id: "INVOICE_CREDIT", label: "Faktura" },
                  { id: "CREDIT_LINE", label: "Rörelse" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  id={`stress-product-${opt.id}`}
                  type="button"
                  onClick={() => onChangeProductType(opt.id)}
                  className={`rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors ${
                    productType === opt.id
                      ? "bg-[#111111] text-white"
                      : "text-zinc-600 hover:text-[#111111]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Slider 1: Revenue Shock */}
          <div>
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="slider-revenue-shock" className="font-medium text-zinc-700">
                Omsättningschock (3000–3799)
              </label>
              <span
                id="value-revenue-shock"
                className={`font-mono text-xs font-bold tabular-nums ${
                  revenueShockPct < 0
                    ? "text-[#991B1B]"
                    : revenueShockPct > 0
                    ? "text-[#065F46]"
                    : "text-[#111111]"
                }`}
              >
                {revenueShockPct > 0 ? "+" : ""}
                {revenueShockPct}%
              </span>
            </div>
            <input
              id="slider-revenue-shock"
              type="range"
              min={-50}
              max={20}
              step={5}
              value={revenueShockPct}
              onChange={(e) => onChangeRevenueShock(Number(e.target.value))}
              className="ramp-slider mt-2 w-full"
            />
            <div className="mt-1 flex justify-between font-mono text-[10px] text-zinc-400">
              <span>-50%</span>
              <span>0% Bas</span>
              <span>+20%</span>
            </div>
          </div>

          {/* Slider 2: Short-Term Debt Shock */}
          <div>
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="slider-st-debt-shock" className="font-medium text-zinc-700">
                Kortfristig skuldökning (24xx–29xx)
              </label>
              <span
                id="value-st-debt-shock"
                className={`font-mono text-xs font-bold tabular-nums ${
                  stDebtShockPct > 0 ? "text-[#92400E]" : "text-[#111111]"
                }`}
              >
                +{stDebtShockPct}%
              </span>
            </div>
            <input
              id="slider-st-debt-shock"
              type="range"
              min={0}
              max={50}
              step={5}
              value={stDebtShockPct}
              onChange={(e) => onChangeStDebtShock(Number(e.target.value))}
              className="ramp-slider mt-2 w-full"
            />
            <div className="mt-1 flex justify-between font-mono text-[10px] text-zinc-400">
              <span>0% Bas</span>
              <span>+25%</span>
              <span>+50%</span>
            </div>
          </div>

          {/* Slider 3: Policy Max Cap % */}
          <div>
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="slider-policy-cap" className="font-medium text-zinc-700">
                Policytak (% av 1M SEK)
              </label>
              <span
                id="value-policy-cap"
                className="font-mono text-xs font-bold text-[#111111] tabular-nums"
              >
                {policyCapPct}% ({formatSEK(1_000_000 * (policyCapPct / 100), true)})
              </span>
            </div>
            <input
              id="slider-policy-cap"
              type="range"
              min={10}
              max={150}
              step={5}
              value={policyCapPct}
              onChange={(e) => onChangePolicyCap(Number(e.target.value))}
              className="ramp-slider mt-2 w-full"
            />
            <div className="mt-1 flex justify-between font-mono text-[10px] text-zinc-400">
              <span>10% (100k)</span>
              <span>100% (1M)</span>
              <span>150% (1.5M)</span>
            </div>
          </div>
        </div>
      </div>

      {/* Simulated Delta Footer */}
      <div className="mt-4 rounded-xl border border-zinc-200 bg-[#F7F7F5] p-3">
        <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
          <span>Simulerad effekt mot bas</span>
          {simulating && <span className="font-mono text-[#111111]">RÄKNAR…</span>}
        </div>
        <div className="mt-2 grid grid-cols-3 gap-2 font-mono tabular-nums">
          <div>
            <div className="text-[10px] text-zinc-400">Limit Δ</div>
            <div
              id="stress-delta-limit"
              className={`text-xs font-bold ${
                limitDiff < 0
                  ? "text-[#991B1B]"
                  : limitDiff > 0
                  ? "text-[#065F46]"
                  : "text-[#111111]"
              }`}
            >
              {limitDiff > 0 ? "+" : ""}
              {formatSEK(limitDiff, true)}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-zinc-400">Altman Z&apos;&apos; Δ</div>
            <div
              id="stress-delta-z"
              className={`text-xs font-bold ${
                zDiff < -0.01
                  ? "text-[#991B1B]"
                  : zDiff > 0.01
                  ? "text-[#065F46]"
                  : "text-[#111111]"
              }`}
            >
              {zDiff > 0 ? "+" : ""}
              {zDiff.toFixed(2)}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-zinc-400">Betyg</div>
            <div id="stress-grade-shift" className="text-xs font-bold text-[#111111]">
              {baselineDecision && baselineDecision.risk_grade !== decision.risk_grade
                ? `${baselineDecision.risk_grade} → ${decision.risk_grade}`
                : `${decision.risk_grade}`}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
