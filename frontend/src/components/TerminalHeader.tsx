"use client";

import React, { useState } from "react";
import {
  Building2,
  CheckCircle2,
  Link2,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Unlink,
  X,
} from "lucide-react";
import {
  FortnoxAuthUrlResponse,
  FortnoxStatus,
  UnderwritingDecision,
  formatDateYYYYMMDD,
} from "@/lib/api";

export type DemoId = "healthy_saas" | "liquidity_strain" | "tax_kbr_distress";

interface TerminalHeaderProps {
  decision: UnderwritingDecision | null;
  activeDemo: DemoId | null;
  loading: boolean;
  syncingFortnox: boolean;
  fortnoxStatus: FortnoxStatus | null;
  onSelectDemo: (id: DemoId) => void;
  onConnectFortnoxLive: () => Promise<FortnoxAuthUrlResponse>;
  onConnectFortnoxSandbox: (profile: DemoId) => Promise<void>;
  onDisconnectFortnox: () => Promise<void>;
  onSyncFortnox: (profile?: DemoId) => Promise<void>;
}

const DEMO_BUTTONS: { id: DemoId; key: string; label: string; hint: string }[] = [
  { id: "healthy_saas", key: "1", label: "NordicFlow SaaS", hint: "AA" },
  { id: "liquidity_strain", key: "2", label: "SveaBygg", hint: "B" },
  { id: "tax_kbr_distress", key: "3", label: "SnabbHandel Distress", hint: "D" },
];

const SOURCE_LABELS: Record<UnderwritingDecision["data_source"], { text: string; tone: string }> = {
  FILE_UPLOAD: { text: "FILE UPLOAD", tone: "bg-sky-500/15 text-sky-300 border-sky-500/30" },
  FORTNOX_LIVE: { text: "FORTNOX LIVE", tone: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" },
  FORTNOX_SANDBOX: { text: "FORTNOX SANDBOX", tone: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" },
  DEMO_FIXTURE: { text: "DEMO FIXTURE", tone: "bg-slate-700/60 text-slate-300 border-slate-600/60" },
  SIMULATION: { text: "STRESS SIMULATION", tone: "bg-amber-500/15 text-amber-300 border-amber-500/30" },
};

export function TerminalHeader({
  decision,
  activeDemo,
  loading,
  syncingFortnox,
  fortnoxStatus,
  onSelectDemo,
  onConnectFortnoxLive,
  onConnectFortnoxSandbox,
  onDisconnectFortnox,
  onSyncFortnox,
}: TerminalHeaderProps) {
  const [sandboxModalOpen, setSandboxModalOpen] = useState(false);
  const [authPreview, setAuthPreview] = useState<FortnoxAuthUrlResponse | null>(null);
  const [sandboxProfile, setSandboxProfile] = useState<DemoId>("healthy_saas");
  const [connecting, setConnecting] = useState(false);

  const handleFortnoxButtonClick = async () => {
    setConnecting(true);
    try {
      const auth = await onConnectFortnoxLive();
      if (auth.fortnox_mode === "live_oauth2") {
        window.location.href = auth.auth_url;
        return;
      }
      setAuthPreview(auth);
      setSandboxModalOpen(true);
    } finally {
      setConnecting(false);
    }
  };

  const handleConfirmSandbox = async () => {
    setConnecting(true);
    try {
      await onConnectFortnoxSandbox(sandboxProfile);
      setSandboxModalOpen(false);
      await onSyncFortnox(sandboxProfile);
    } finally {
      setConnecting(false);
    }
  };

  const sourceStyle = decision ? SOURCE_LABELS[decision.data_source] : null;

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-[#1E293B] bg-[#0B0F14]/95 backdrop-blur">
        <div className="mx-auto max-w-[1600px] px-4 py-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Brand + Active Company Pill */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <div className="flex h-7 w-7 items-center justify-center rounded border border-sky-500/40 bg-sky-500/10 text-sky-400">
                  <Terminal className="h-4 w-4" />
                </div>
                <div>
                  <h1 className="font-mono text-xs font-bold tracking-[0.14em] text-slate-100">
                    NORDIC CREDIT TERMINAL <span className="text-slate-500">//</span>{" "}
                    <span className="text-sky-400">SIE4 UNDERWRITING</span>
                  </h1>
                  <div className="flex items-center gap-2 text-[10px] font-mono text-slate-400">
                    <span>BAS 2024/2026 DETERMINISTIC ENGINE</span>
                    <span>•</span>
                    <span>ABL 25:13 KBR GUARD</span>
                  </div>
                </div>
              </div>

              {decision && (
                <div className="hidden xl:flex items-center gap-2 rounded border border-[#1E293B] bg-[#131A22] px-2.5 py-1">
                  <Building2 className="h-3.5 w-3.5 text-slate-400" />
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

            {/* Right controls: Demo Quick-Loaders + Fortnox OAuth2 */}
            <div className="flex flex-wrap items-center gap-2">
              <div
                className="flex items-center rounded border border-[#1E293B] bg-[#0F151D] p-0.5"
                role="group"
                aria-label="Demo Fixtures"
              >
                {DEMO_BUTTONS.map((btn) => {
                  const isActive = activeDemo === btn.id;
                  return (
                    <button
                      key={btn.id}
                      id={`demo-btn-${btn.id}`}
                      type="button"
                      disabled={loading}
                      onClick={() => onSelectDemo(btn.id)}
                      className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                        isActive
                          ? "bg-[#1E293B] text-slate-100"
                          : "text-slate-400 hover:bg-[#131A22] hover:text-slate-200"
                      }`}
                    >
                      <span className="font-mono text-[10px] text-slate-500">[{btn.key}]</span>
                      <span>{btn.label}</span>
                      <span
                        className={`font-mono text-[10px] font-bold ${
                          btn.hint === "AA"
                            ? "text-emerald-400"
                            : btn.hint === "B"
                            ? "text-amber-400"
                            : "text-rose-400"
                        }`}
                      >
                        {btn.hint}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Fortnox OAuth2 Status / Action */}
              {fortnoxStatus?.connected ? (
                <div className="flex items-center gap-1.5">
                  <div className="flex items-center gap-1.5 rounded border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-xs font-mono text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                    <span>
                      FORTNOX{" "}
                      {fortnoxStatus.connection_mode === "demo_sandbox" ? "SANDBOX" : "CONNECTED"}
                    </span>
                  </div>
                  <button
                    id="fortnox-sync-btn"
                    type="button"
                    disabled={syncingFortnox || loading}
                    onClick={() => onSyncFortnox(sandboxProfile)}
                    className="flex items-center gap-1.5 rounded border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-xs font-medium text-sky-200 transition-colors hover:bg-sky-500/25 disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${syncingFortnox ? "animate-spin" : ""}`}
                    />
                    <span>Sync Live SIE4</span>
                  </button>
                  <button
                    id="fortnox-disconnect-btn"
                    type="button"
                    title="Disconnect Fortnox OAuth2"
                    onClick={onDisconnectFortnox}
                    className="flex items-center justify-center rounded border border-[#1E293B] bg-[#131A22] p-1.5 text-slate-400 transition-colors hover:border-rose-500/40 hover:text-rose-400"
                  >
                    <Unlink className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  id="fortnox-connect-btn"
                  type="button"
                  disabled={connecting}
                  onClick={handleFortnoxButtonClick}
                  className="flex items-center gap-1.5 rounded border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/20 disabled:opacity-50"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  <span>{connecting ? "Connecting..." : "Connect Fortnox"}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Fortnox OAuth2 Sandbox Modal (shown when FORTNOX_CLIENT_ID is unconfigured) */}
      {sandboxModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="fortnox-modal-title"
        >
          <div className="terminal-panel w-full max-w-lg rounded-md p-5">
            <div className="flex items-start justify-between border-b border-[#1E293B] pb-3">
              <div>
                <div className="flex items-center gap-2 font-mono text-[10px] font-semibold uppercase tracking-widest text-emerald-400">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>Fortnox OAuth2 Integration // Sandbox Mode</span>
                </div>
                <h2 id="fortnox-modal-title" className="mt-1 text-base font-semibold text-slate-100">
                  Connect Fortnox Live SIE4 Sync
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSandboxModalOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-[#1E293B] hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs text-slate-300">
              <p className="leading-relaxed">
                <code className="rounded bg-[#0F151D] px-1.5 py-0.5 font-mono text-[11px] text-amber-300">
                  FORTNOX_CLIENT_ID
                </code>{" "}
                is not configured in <code className="font-mono text-slate-200">backend/.env</code>, so
                the terminal is running in{" "}
                <span className="font-mono text-emerald-300">demo_sandbox</span> mode. In production,
                clicking Authorize redirects to Fortnox OAuth2 (
                <code className="font-mono text-slate-200">GET /3/sie/4</code>) with rotating
                45-day refresh tokens persisted atomically in SQLite.
              </p>

              {authPreview && (
                <div className="terminal-subpanel rounded p-2.5 font-mono text-[10px] text-slate-400">
                  <div className="text-slate-300">Generated OAuth2 Authorization Request:</div>
                  <div className="mt-1 break-all text-sky-300/90">{authPreview.auth_url}</div>
                  <div className="mt-1.5 flex flex-wrap gap-3 text-slate-500">
                    <span>Scopes: {authPreview.scopes}</span>
                    <span>CSRF State: {authPreview.state.slice(0, 12)}…</span>
                  </div>
                </div>
              )}

              <div>
                <label
                  htmlFor="sandbox-company-select"
                  className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-slate-400"
                >
                  Select Fortnox Sandbox Company Ledger (GET /3/sie/4)
                </label>
                <select
                  id="sandbox-company-select"
                  value={sandboxProfile}
                  onChange={(e) => setSandboxProfile(e.target.value as DemoId)}
                  className="w-full rounded border border-[#1E293B] bg-[#0F151D] px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                >
                  <option value="healthy_saas">NordicFlow SaaS AB (559214-8821) — Healthy AA</option>
                  <option value="liquidity_strain">
                    SveaBygg Entreprenad AB (556842-3190) — Liquidity Strain B
                  </option>
                  <option value="tax_kbr_distress">
                    SnabbHandel Retail AB (559103-7745) — KBR &amp; Tax Arrears D
                  </option>
                </select>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2 border-t border-[#1E293B] pt-3">
              <button
                type="button"
                onClick={() => setSandboxModalOpen(false)}
                className="rounded border border-[#1E293B] px-3 py-1.5 text-xs font-medium text-slate-400 hover:bg-[#1E293B] hover:text-slate-200"
              >
                Cancel
              </button>
              <button
                id="confirm-sandbox-connect-btn"
                type="button"
                disabled={connecting}
                onClick={handleConfirmSandbox}
                className="flex items-center gap-1.5 rounded bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${connecting ? "animate-spin" : ""}`} />
                <span>Authorize Sandbox &amp; Sync SIE4</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
