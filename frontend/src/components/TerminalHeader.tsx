"use client";

import React from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Building2,
  Landmark,
  ShieldCheck,
} from "lucide-react";
import {
  FortnoxStatus,
  UnderwritingDecision,
  formatDateYYYYMMDD,
} from "@/lib/api";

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

const SOURCE_LABELS: Record<UnderwritingDecision["data_source"], { text: string; tone: string }> = {
  FILE_UPLOAD: { text: "FILE UPLOAD", tone: "bg-sky-500/15 text-sky-300 border-sky-500/30" },
  MANUAL_SIE4_UPLOAD: {
    text: "MANUAL SIE4",
    tone: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  },
  FORTNOX_OAUTH: {
    text: "FORTNOX OAUTH2",
    tone: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  },
  FORTNOX_LIVE: {
    text: "FORTNOX LIVE",
    tone: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  },
  FORTNOX_SANDBOX: {
    text: "FORTNOX OAUTH",
    tone: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  },
  DEMO_FIXTURE: {
    text: "DEMO FIXTURE",
    tone: "bg-slate-700/60 text-slate-300 border-slate-600/60",
  },
  SIMULATION: {
    text: "STRESS SIMULATION",
    tone: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  },
};

export function TerminalHeader({
  decision,
  activeApplicationId,
  pendingCount,
  fortnoxStatus,
}: TerminalHeaderProps) {
  const sourceStyle = decision ? SOURCE_LABELS[decision.data_source] : null;

  return (
    <header className="sticky top-0 z-30 border-b border-[#1E293B] bg-[#0B0F14]/95 backdrop-blur">
      <div className="mx-auto max-w-[1600px] px-4 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Brand + Active Company Pill */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded border border-sky-500/40 bg-sky-500/10 text-sky-400">
                <Landmark className="h-4 w-4" />
              </div>
              <div>
                <h1 className="font-mono text-xs font-bold tracking-[0.14em] text-slate-100">
                  NORDIC CREDIT INSTITUT <span className="text-slate-500">//</span>{" "}
                  <span className="text-sky-400">KREDITPRÖVNINGSTERMINAL</span>
                </h1>
                <div className="flex items-center gap-2 text-[10px] font-mono text-slate-400">
                  <span>POLICY {decision?.policy_version || "2026.2"}</span>
                  <span>•</span>
                  <span>BANKID + PSD2 + FORTNOX OAUTH2</span>
                  <span>•</span>
                  <span>BAS 2024/2026 &amp; ABL 25:13 / 21:1</span>
                </div>
              </div>
            </div>

            {decision && (
              <div className="hidden xl:flex items-center gap-2 rounded border border-[#1E293B] bg-[#131A22] px-2.5 py-1">
                <Building2 className="h-3.5 w-3.5 text-slate-400" />
                {activeApplicationId && (
                  <span className="font-mono text-[10px] font-bold text-sky-400">
                    {activeApplicationId}
                  </span>
                )}
                <span className="text-xs font-semibold text-slate-100">
                  {decision.statements.company_name}
                </span>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  {decision.statements.org_nr || "N/A"}
                </span>
                <span className="text-slate-600">|</span>
                <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                  FY {formatDateYYYYMMDD(decision.statements.fiscal_year_start)}–
                  {formatDateYYYYMMDD(decision.statements.fiscal_year_end)}
                </span>
                {sourceStyle && (
                  <span
                    className={`ml-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider ${sourceStyle.tone}`}
                  >
                    {sourceStyle.text}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Right controls: Institution Status + Customer Portal Switcher */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="hidden sm:flex items-center gap-2 rounded border border-[#1E293B] bg-[#0F151D] px-2.5 py-1 font-mono text-[10px] text-slate-400">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              <span>
                FORTNOX API:{" "}
                <strong className="text-emerald-300">
                  {fortnoxStatus?.fortnox_mode === "live_oauth2" ? "LIVE OAUTH2" : "SANDBOX OAUTH2"}
                </strong>
              </span>
              <span className="text-slate-700">|</span>
              <span>
                KÖ: <strong className="text-sky-300 tabular-nums">{pendingCount} VÄNTAR</strong>
              </span>
            </div>

            <Link
              id="header-customer-apply-link"
              href="/apply"
              className="flex items-center gap-1.5 rounded border border-emerald-500/45 bg-emerald-600/90 px-3 py-1.5 text-xs font-bold text-white transition-colors hover:bg-emerald-500"
            >
              <span>Kundportal: Ansök med Fortnox</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </div>
    </header>
  );
}
