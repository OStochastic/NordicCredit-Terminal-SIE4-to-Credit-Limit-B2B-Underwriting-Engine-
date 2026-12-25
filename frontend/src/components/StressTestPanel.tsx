"use client";

import React from "react";
import { RotateCcw, SlidersHorizontal } from "lucide-react";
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
      className="terminal-panel flex flex-col justify-between rounded-md p-4"
    >
      <div>
        <div className="flex items-center justify-between border-b border-[#1E293B] pb-3">
          <div>
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-4 w-4 text-sky-400" />
              <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-slate-100">
                Policy &amp; Stress-Test Lab
              </h2>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-400">
              Live deterministic recalculation via{" "}
              <code className="font-mono text-[10px] text-sky-300">/api/underwrite/simulate</code>
            </p>
          </div>

          <button
            id="stress-reset-btn"
            type="button"
            disabled={!isModified}
            onClick={onReset}
            className="flex items-center gap-1 rounded border border-[#1E293B] bg-[#0F151D] px-2 py-1 font-mono text-[10px] text-slate-300 transition-colors hover:border-sky-500/40 hover:text-sky-300 disabled:opacity-40"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Reset</span>
          </button>
        </div>

        <div className="mt-3.5 space-y-4">
          {/* Product Formula Simulator */}
          <div>
            <div className="mb-1.5 font-mono text-[10px] uppercase tracking-wider text-slate-400">
              Product Capacity Formula / Produktformel
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: "CORPORATE_CARD", label: "Företagskort" },
                  { id: "INVOICE_CREDIT", label: "Fakturakredit" },
                  { id: "CREDIT_LINE", label: "Rörelsekredit" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  id={`stress-product-${opt.id}`}
                  type="button"
                  onClick={() => onChangeProductType(opt.id)}
                  className={`rounded border px-2 py-1 font-mono text-[10px] font-semibold transition-colors ${
                    productType === opt.id
                      ? "border-sky-500/60 bg-sky-500/15 text-sky-200"
                      : "border-[#1E293B] bg-[#0F151D] text-slate-400 hover:text-slate-200"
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
              <label
                htmlFor="slider-revenue-shock"
                className="font-medium text-slate-200"
              >
                Revenue Shock (3000–3799)
              </label>
              <span
                id="value-revenue-shock"
                className={`font-mono text-xs font-bold tabular-nums ${
                  revenueShockPct < 0
                    ? "text-rose-400"
                    : revenueShockPct > 0
                    ? "text-emerald-400"
                    : "text-slate-300"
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
              className="terminal-slider mt-2 w-full"
            />
            <div className="mt-1 flex justify-between font-mono text-[10px] text-slate-500">
              <span>-50% Severe</span>
              <span>0% Base</span>
              <span>+20% Growth</span>
            </div>
          </div>

          {/* Slider 2: Short-Term Debt Shock */}
          <div>
            <div className="flex items-center justify-between text-xs">
              <label
                htmlFor="slider-st-debt-shock"
                className="font-medium text-slate-200"
              >
                Short-Term Debt Shock (24xx–29xx)
              </label>
              <span
                id="value-st-debt-shock"
                className={`font-mono text-xs font-bold tabular-nums ${
                  stDebtShockPct > 0 ? "text-amber-400" : "text-slate-300"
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
              className="terminal-slider mt-2 w-full"
            />
            <div className="mt-1 flex justify-between font-mono text-[10px] text-slate-500">
              <span>0% Base</span>
              <span>+25% Crunch</span>
              <span>+50% Surge</span>
            </div>
          </div>

          {/* Slider 3: Policy Max Cap % */}
          <div>
            <div className="flex items-center justify-between text-xs">
              <label
                htmlFor="slider-policy-cap"
                className="font-medium text-slate-200"
              >
                Policy Limit Cap (% of 1M SEK)
              </label>
              <span
                id="value-policy-cap"
                className="font-mono text-xs font-bold text-sky-300 tabular-nums"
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
              className="terminal-slider mt-2 w-full"
            />
            <div className="mt-1 flex justify-between font-mono text-[10px] text-slate-500">
              <span>10% (100k)</span>
              <span>100% (1M)</span>
              <span>150% (1.5M)</span>
            </div>
          </div>
        </div>
      </div>

      {/* Live Stress Delta Readout */}
      <div className="terminal-subpanel mt-4 rounded p-3">
        <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-slate-400">
          <span>Simulated Impact vs. Baseline</span>
          {simulating && <span className="text-sky-400">COMPUTING...</span>}
        </div>
        <div className="mt-2 grid grid-cols-3 gap-2 font-mono tabular-nums">
          <div>
            <div className="text-[10px] text-slate-500">Limit Δ</div>
            <div
              id="stress-delta-limit"
              className={`text-xs font-bold ${
                limitDiff < 0
                  ? "text-rose-400"
                  : limitDiff > 0
                  ? "text-emerald-400"
                  : "text-slate-300"
              }`}
            >
              {limitDiff > 0 ? "+" : ""}
              {formatSEK(limitDiff, true)}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">Altman Z&apos;&apos; Δ</div>
            <div
              id="stress-delta-z"
              className={`text-xs font-bold ${
                zDiff < -0.01
                  ? "text-rose-400"
                  : zDiff > 0.01
                  ? "text-emerald-400"
                  : "text-slate-300"
              }`}
            >
              {zDiff > 0 ? "+" : ""}
              {zDiff.toFixed(2)}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500">Grade Shift</div>
            <div id="stress-grade-shift" className="text-xs font-bold text-slate-100">
              {baselineDecision && baselineDecision.risk_grade !== decision.risk_grade
                ? `${baselineDecision.risk_grade} → ${decision.risk_grade}`
                : `${decision.risk_grade} (unchanged)`}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
