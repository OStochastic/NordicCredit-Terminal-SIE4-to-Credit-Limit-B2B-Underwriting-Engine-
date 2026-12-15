"use client";

import React, { useState } from "react";
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Activity } from "lucide-react";
import { FinancialStatements, formatSEK } from "@/lib/api";

interface FinancialChartsProps {
  statements: FinancialStatements;
}

function CustomTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: Array<{ name: string; value: number; color: string }>;
  label?: string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="rounded border border-[#334155] bg-[#0B0F14]/95 px-3 py-2 font-mono text-[11px] shadow-xl">
      <div className="mb-1 border-b border-[#1E293B] pb-1 font-bold text-slate-200">{label}</div>
      <div className="space-y-1">
        {payload.map((entry) => (
          <div key={entry.name} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-slate-300">
              <span
                className="inline-block h-2 w-2 rounded-sm"
                style={{ backgroundColor: entry.color }}
              />
              {entry.name}
            </span>
            <span className="font-semibold text-slate-100 tabular-nums">
              {formatSEK(entry.value)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function FinancialCharts({ statements }: FinancialChartsProps) {
  const [chartTab, setChartTab] = useState<"liquidity" | "pnl">("liquidity");
  const data = statements.monthly_series;

  const formatAxis = (val: number) => {
    const abs = Math.abs(val);
    if (abs >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
    if (abs >= 1_000) return `${Math.round(val / 1_000)}k`;
    return String(val);
  };

  return (
    <section
      id="financial-charts"
      className="terminal-panel flex flex-col rounded-md p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E293B] pb-3">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-sky-400" />
            <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-slate-100">
              Monthly Ledger Time Series (#VER)
            </h2>
          </div>
          <p className="mt-0.5 text-[11px] text-slate-400">
            Reconstructed directly from voucher dates — tracking Cash (19xx), Revenue (3xxx), and
            Short-Term Debt (24xx–29xx)
          </p>
        </div>

        <div className="flex items-center gap-3">
          {statements.st_debt_3m_growth_pct !== null && (
            <div className="hidden sm:flex items-center gap-2 font-mono text-[10px] tabular-nums">
              <span className="text-slate-500">3M ST DEBT:</span>
              <span
                className={
                  statements.st_debt_3m_growth_pct > 30
                    ? "font-bold text-amber-400"
                    : "text-slate-300"
                }
              >
                {statements.st_debt_3m_growth_pct > 0 ? "+" : ""}
                {statements.st_debt_3m_growth_pct.toFixed(1)}%
              </span>
              {statements.ap_2440_3m_growth_pct !== null && (
                <>
                  <span className="text-slate-700">|</span>
                  <span className="text-slate-500">2440 AP:</span>
                  <span
                    className={
                      statements.ap_2440_3m_growth_pct > 30
                        ? "font-bold text-amber-400"
                        : "text-slate-300"
                    }
                  >
                    {statements.ap_2440_3m_growth_pct > 0 ? "+" : ""}
                    {statements.ap_2440_3m_growth_pct.toFixed(1)}%
                  </span>
                </>
              )}
            </div>
          )}

          <div className="flex rounded border border-[#1E293B] bg-[#0F151D] p-0.5 font-mono text-[10px]">
            <button
              id="chart-tab-liquidity"
              type="button"
              onClick={() => setChartTab("liquidity")}
              className={`rounded px-2.5 py-1 transition-colors ${
                chartTab === "liquidity"
                  ? "bg-[#1E293B] text-slate-100"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Cash vs. ST Debt
            </button>
            <button
              id="chart-tab-pnl"
              type="button"
              onClick={() => setChartTab("pnl")}
              className={`rounded px-2.5 py-1 transition-colors ${
                chartTab === "pnl"
                  ? "bg-[#1E293B] text-slate-100"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Revenue vs. OPEX
            </button>
          </div>
        </div>
      </div>

      <div className="mt-4 h-[290px] w-full">
        {data.length === 0 ? (
          <div className="flex h-full items-center justify-center font-mono text-xs text-slate-500">
            No monthly #VER voucher dates available in this SIE4 file.
          </div>
        ) : chartTab === "liquidity" ? (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="cashFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#10B981" stopOpacity={0.28} />
                  <stop offset="95%" stopColor="#10B981" stopOpacity={0.02} />
                </linearGradient>
                <linearGradient id="stDebtFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#F59E0B" stopOpacity={0.22} />
                  <stop offset="95%" stopColor="#F59E0B" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="#1E293B" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="month"
                stroke="#64748B"
                tick={{ fill: "#94A3B8", fontSize: 10, fontFamily: "var(--font-jetbrains-mono)" }}
              />
              <YAxis
                tickFormatter={formatAxis}
                stroke="#64748B"
                tick={{ fill: "#94A3B8", fontSize: 10, fontFamily: "var(--font-jetbrains-mono)" }}
                width={52}
              />
              <Tooltip content={<CustomTooltip />} />
              <Legend
                wrapperStyle={{ fontSize: "11px", fontFamily: "var(--font-jetbrains-mono)" }}
              />
              <Area
                type="monotone"
                dataKey="ending_cash"
                name="Cash & Bank (19xx)"
                stroke="#10B981"
                strokeWidth={2}
                fill="url(#cashFill)"
              />
              <Area
                type="monotone"
                dataKey="ending_short_term_debt"
                name="Short-Term Debt (24xx-29xx)"
                stroke="#F59E0B"
                strokeWidth={2}
                fill="url(#stDebtFill)"
              />
              <Line
                type="monotone"
                dataKey="ending_accounts_payable"
                name="Accounts Payable (2440)"
                stroke="#EF4444"
                strokeWidth={1.75}
                strokeDasharray="4 3"
                dot={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="#1E293B" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="month"
                stroke="#64748B"
                tick={{ fill: "#94A3B8", fontSize: 10, fontFamily: "var(--font-jetbrains-mono)" }}
              />
              <YAxis
                tickFormatter={formatAxis}
                stroke="#64748B"
                tick={{ fill: "#94A3B8", fontSize: 10, fontFamily: "var(--font-jetbrains-mono)" }}
                width={52}
              />
              <Tooltip content={<CustomTooltip />} />
              <Legend
                wrapperStyle={{ fontSize: "11px", fontFamily: "var(--font-jetbrains-mono)" }}
              />
              <Bar
                dataKey="revenue"
                name="Monthly Revenue (3xxx)"
                fill="#38BDF8"
                radius={[2, 2, 0, 0]}
                maxBarSize={24}
              />
              <Bar
                dataKey="opex_and_payroll"
                name="OPEX & Payroll (5xxx-76xx)"
                fill="#64748B"
                radius={[2, 2, 0, 0]}
                maxBarSize={24}
              />
              <Line
                type="monotone"
                dataKey="ending_cash"
                name="Month-End Cash (19xx)"
                stroke="#10B981"
                strokeWidth={2}
                dot={{ r: 2 }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}
