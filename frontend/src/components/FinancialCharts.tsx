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
    <div className="rounded-xl border border-zinc-200 bg-white px-3.5 py-2.5 font-mono text-[11px] shadow-lg">
      <div className="mb-1.5 border-b border-zinc-100 pb-1 font-semibold text-[#111111]">
        {label}
      </div>
      <div className="space-y-1">
        {payload.map((entry) => (
          <div key={entry.name} className="flex items-center justify-between gap-4">
            <span className="flex items-center gap-1.5 text-zinc-600">
              <span
                className="inline-block h-2 w-2 rounded-full"
                style={{ backgroundColor: entry.color }}
              />
              {entry.name}
            </span>
            <span className="font-semibold text-[#111111] tabular-nums">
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
      className="ramp-card flex flex-col rounded-2xl p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-100 pb-3.5">
        <div>
          <h2 className="text-sm font-semibold tracking-[-0.015em] text-[#111111]">
            Månadsutveckling från huvudbok (#VER)
          </h2>
          <p className="mt-0.5 text-xs text-zinc-500">
            Kassa (19xx), omsättning (3xxx) och kortfristiga skulder (24xx–29xx) per månad
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {statements.st_debt_3m_growth_pct !== null && (
            <div className="hidden sm:flex items-center gap-2 rounded-full border border-zinc-200 bg-[#F7F7F5] px-3 py-1 font-mono text-[10px] tabular-nums">
              <span className="text-zinc-500">3M SKULD:</span>
              <span
                className={
                  statements.st_debt_3m_growth_pct > 30
                    ? "font-bold text-[#92400E]"
                    : "font-semibold text-[#111111]"
                }
              >
                {statements.st_debt_3m_growth_pct > 0 ? "+" : ""}
                {statements.st_debt_3m_growth_pct.toFixed(1)}%
              </span>
              {statements.ap_2440_3m_growth_pct !== null && (
                <>
                  <span className="text-zinc-300">|</span>
                  <span className="text-zinc-500">2440 AP:</span>
                  <span
                    className={
                      statements.ap_2440_3m_growth_pct > 30
                        ? "font-bold text-[#92400E]"
                        : "font-semibold text-[#111111]"
                    }
                  >
                    {statements.ap_2440_3m_growth_pct > 0 ? "+" : ""}
                    {statements.ap_2440_3m_growth_pct.toFixed(1)}%
                  </span>
                </>
              )}
            </div>
          )}

          <div className="flex rounded-xl border border-zinc-200 bg-[#F7F7F5] p-0.5 text-xs">
            <button
              id="chart-tab-liquidity"
              type="button"
              onClick={() => setChartTab("liquidity")}
              className={`rounded-lg px-3 py-1 text-[11px] font-medium transition-colors ${
                chartTab === "liquidity"
                  ? "bg-white text-[#111111] shadow-sm"
                  : "text-zinc-600 hover:text-[#111111]"
              }`}
            >
              Kassa vs. Skuld
            </button>
            <button
              id="chart-tab-pnl"
              type="button"
              onClick={() => setChartTab("pnl")}
              className={`rounded-lg px-3 py-1 text-[11px] font-medium transition-colors ${
                chartTab === "pnl"
                  ? "bg-white text-[#111111] shadow-sm"
                  : "text-zinc-600 hover:text-[#111111]"
              }`}
            >
              Intäkter vs. OPEX
            </button>
          </div>
        </div>
      </div>

      <div className="mt-4 h-[290px] w-full">
        {data.length === 0 ? (
          <div className="flex h-full items-center justify-center font-mono text-xs text-zinc-400">
            Inga månatliga #VER-verifikationer tillgängliga i denna SIE4-fil.
          </div>
        ) : chartTab === "liquidity" ? (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="cashFillLight" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#111111" stopOpacity={0.14} />
                  <stop offset="95%" stopColor="#111111" stopOpacity={0.01} />
                </linearGradient>
                <linearGradient id="stDebtFillLight" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#D97706" stopOpacity={0.16} />
                  <stop offset="95%" stopColor="#D97706" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="#F4F4F5" vertical={false} />
              <XAxis
                dataKey="month"
                stroke="#D4D4D8"
                tick={{ fill: "#71717A", fontSize: 10, fontFamily: "var(--font-jetbrains-mono)" }}
              />
              <YAxis
                tickFormatter={formatAxis}
                stroke="#D4D4D8"
                tick={{ fill: "#71717A", fontSize: 10, fontFamily: "var(--font-jetbrains-mono)" }}
                width={52}
              />
              <Tooltip content={<CustomTooltip />} />
              <Legend
                wrapperStyle={{ fontSize: "11px", fontFamily: "var(--font-jetbrains-mono)" }}
              />
              <Area
                type="monotone"
                dataKey="ending_cash"
                name="Kassa & Bank (19xx)"
                stroke="#111111"
                strokeWidth={2}
                fill="url(#cashFillLight)"
              />
              <Area
                type="monotone"
                dataKey="ending_short_term_debt"
                name="Kortfristiga skulder (24xx–29xx)"
                stroke="#D97706"
                strokeWidth={2}
                fill="url(#stDebtFillLight)"
              />
              <Line
                type="monotone"
                dataKey="ending_accounts_payable"
                name="Leverantörsskulder (2440)"
                stroke="#DC2626"
                strokeWidth={1.75}
                strokeDasharray="4 3"
                dot={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="#F4F4F5" vertical={false} />
              <XAxis
                dataKey="month"
                stroke="#D4D4D8"
                tick={{ fill: "#71717A", fontSize: 10, fontFamily: "var(--font-jetbrains-mono)" }}
              />
              <YAxis
                tickFormatter={formatAxis}
                stroke="#D4D4D8"
                tick={{ fill: "#71717A", fontSize: 10, fontFamily: "var(--font-jetbrains-mono)" }}
                width={52}
              />
              <Tooltip content={<CustomTooltip />} />
              <Legend
                wrapperStyle={{ fontSize: "11px", fontFamily: "var(--font-jetbrains-mono)" }}
              />
              <Bar
                dataKey="revenue"
                name="Månadsomsättning (3xxx)"
                fill="#111111"
                radius={[4, 4, 0, 0]}
                maxBarSize={24}
              />
              <Bar
                dataKey="opex_and_payroll"
                name="OPEX & Personal (5xxx–76xx)"
                fill="#D4D4D8"
                radius={[4, 4, 0, 0]}
                maxBarSize={24}
              />
              <Line
                type="monotone"
                dataKey="ending_cash"
                name="Kassa (19xx)"
                stroke="#65A30D"
                strokeWidth={2.25}
                dot={{ r: 2.5, fill: "#E4F629", stroke: "#111111", strokeWidth: 1.5 }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}
