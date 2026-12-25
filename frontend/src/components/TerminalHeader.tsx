"use client";

import React from "react";
import Link from "next/link";
import { ArrowUpRight, CheckCircle2 } from "lucide-react";
import { FortnoxStatus, UnderwritingDecision } from "@/lib/api";

export type DemoId =
  | "healthy_saas"
  | "liquidity_strain"
  | "tax_kbr_distress"
  | "fraud_cash_mismatch";

interface TerminalHeaderProps {
  decision: UnderwritingDecision | null;
  activeApplicationId: string | null;
  pendingCount: number;
  fortnoxStatus: FortnoxStatus | null;
}

export function NordicCreditMark({ subtitle = "Underwriting" }: { subtitle?: string }) {
  return (
    <div className="flex items-center gap-2.5 min-w-0">
      {/* Ramp-style geometric slash mark */}
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#111111] text-[#E4F629]">
        <svg
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M3 12.5L10.8 3.5H13.5L5.7 12.5H3Z"
            fill="currentColor"
          />
          <circle cx="11.5" cy="11.5" r="1.7" fill="currentColor" />
        </svg>
      </span>
      <div className="flex items-baseline gap-2 min-w-0">
        <span className="text-[17px] font-semibold tracking-[-0.03em] text-[#111111] whitespace-nowrap">
          NordicCredit
        </span>
        <span className="hidden sm:inline-block rounded-full border border-zinc-200 bg-[#F7F7F5] px-2 py-0.5 text-[11px] font-medium text-zinc-600 whitespace-nowrap">
          {subtitle}
        </span>
      </div>
    </div>
  );
}

export function TerminalHeader({
  decision,
  activeApplicationId,
  pendingCount,
  fortnoxStatus,
}: TerminalHeaderProps) {
  return (
    <header className="sticky top-0 z-30">
      {/* Slim #111111 Institutional Policy Announcement Strip */}
      <div className="bg-[#111111] text-white">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-3 px-4 py-1.5 text-[11px] sm:text-xs">
          <div className="flex items-center gap-2 min-w-0 truncate text-zinc-300">
            <span className="font-mono font-semibold text-[#E4F629] shrink-0">
              Policy {decision?.policy_version || "2026.2"}
            </span>
            <span className="hidden sm:inline text-zinc-600">·</span>
            <span className="hidden sm:inline truncate">BankID + PSD2 + Fortnox OAuth2</span>
            <span className="hidden md:inline text-zinc-600">·</span>
            <span className="hidden md:inline">BAS 2024/2026 &amp; ABL 25:13 / 21:1</span>
          </div>
          <Link
            href="/apply"
            className="shrink-0 font-medium text-white underline-offset-4 hover:text-[#E4F629] hover:underline whitespace-nowrap"
          >
            Kundportal →
          </Link>
        </div>
      </div>

      {/* Main White Sticky Navbar */}
      <div className="border-b border-zinc-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-3 px-4">
          <div className="flex items-center gap-4 min-w-0">
            <Link href="/" className="min-w-0">
              <NordicCreditMark subtitle="Underwriting Terminal" />
            </Link>

            {decision && (
              <div className="hidden lg:flex items-center gap-2 rounded-full border border-zinc-200 bg-[#F7F7F5] px-3 py-1 text-xs">
                {activeApplicationId && (
                  <span className="font-mono text-[11px] font-semibold text-zinc-500">
                    {activeApplicationId}
                  </span>
                )}
                <span className="font-semibold text-[#111111] truncate max-w-[200px]">
                  {decision.statements.company_name}
                </span>
                <span className="font-mono text-[11px] text-zinc-500 tabular-nums">
                  {decision.statements.org_nr || "N/A"}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <div className="hidden md:flex items-center gap-1.5 rounded-full border border-zinc-200 bg-[#F7F7F5] px-3 py-1 text-xs text-zinc-700">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
              <span className="font-medium">
                Fortnox{" "}
                {fortnoxStatus?.fortnox_mode === "live_oauth2" ? "Live" : "Sandbox"}
              </span>
              <span className="text-zinc-300">|</span>
              <span className="font-mono text-[11px] font-semibold text-[#111111] tabular-nums">
                {pendingCount} i kö
              </span>
            </div>

            <Link
              id="header-customer-apply-link"
              href="/apply"
              className="ramp-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs sm:text-[13px] whitespace-nowrap"
            >
              <span>Ansök med Fortnox</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </div>
    </header>
  );
}
