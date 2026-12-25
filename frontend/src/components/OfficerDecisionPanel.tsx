"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertOctagon,
  CheckCircle2,
  ExternalLink,
  Gavel,
  Mail,
  Phone,
  RefreshCw,
  Scale,
  ShieldCheck,
  Unlink,
  UserCheck,
} from "lucide-react";
import {
  CreditApplicationDetail,
  OfficerDecisionType,
  formatSEK,
  productLabelSv,
} from "@/lib/api";

interface OfficerDecisionPanelProps {
  application: CreditApplicationDetail;
  resyncing: boolean;
  submittingDecision: boolean;
  onResyncFortnox: () => Promise<void>;
  onRevokeFortnox: () => Promise<void>;
  onSubmitDecision: (payload: {
    decision: OfficerDecisionType;
    approved_limit_sek: number;
    officer_name: string;
    officer_notes: string;
  }) => Promise<void>;
}

export function OfficerDecisionPanel({
  application,
  resyncing,
  submittingDecision,
  onResyncFortnox,
  onRevokeFortnox,
  onSubmitDecision,
}: OfficerDecisionPanelProps) {
  const defaultLimit =
    application.officer_approved_limit_sek ??
    application.engine_recommended_limit_sek ??
    application.requested_limit_sek;

  const [approvedLimit, setApprovedLimit] = useState<number>(defaultLimit);
  const [officerName, setOfficerName] = useState<string>(
    application.officer_name || "Kreditkommitté · A. Bergström"
  );
  const [officerNotes, setOfficerNotes] = useState<string>(application.officer_notes || "");

  useEffect(() => {
    const nextLimit =
      application.officer_approved_limit_sek ??
      application.engine_recommended_limit_sek ??
      application.requested_limit_sek;
    setApprovedLimit(nextLimit);
    setOfficerName(application.officer_name || "Kreditkommitté · A. Bergström");
    setOfficerNotes(application.officer_notes || "");
  }, [
    application.application_id,
    application.officer_approved_limit_sek,
    application.engine_recommended_limit_sek,
    application.requested_limit_sek,
    application.officer_name,
    application.officer_notes,
  ]);

  const handleAction = async (decision: OfficerDecisionType) => {
    await onSubmitDecision({
      decision,
      approved_limit_sek: decision === "DECLINED_FINAL" ? 0 : approvedLimit,
      officer_name: officerName.trim() || "Kreditkommitté",
      officer_notes: officerNotes.trim(),
    });
  };

  return (
    <section
      id="officer-decision-panel"
      className="terminal-panel rounded-md p-4"
      aria-label="Kundärende, Fortnox-åtkomst och kreditbeslut"
    >
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Left: Applicant Dossier & Persistent Fortnox OAuth2 Access */}
        <div className="space-y-3 xl:col-span-6 xl:border-r xl:border-[#1E293B] xl:pr-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <UserCheck className="h-4 w-4 text-sky-400" />
              <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-slate-100">
                Kundärende {application.application_id}
              </h2>
              <span className="rounded bg-[#0F151D] px-2 py-0.5 font-mono text-[10px] text-slate-300">
                {productLabelSv(application.product_type)}
              </span>
            </div>

            <Link
              id="officer-open-customer-view"
              href={`/apply?application_id=${encodeURIComponent(application.application_id)}`}
              className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-sky-400 hover:text-sky-300"
            >
              <span>Kundens vy (/apply)</span>
              <ExternalLink className="h-3 w-3" />
            </Link>
          </div>

          {/* Applicant Contact & Request Summary */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="terminal-subpanel rounded p-2.5 text-xs">
              <div className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
                Sökande / Firmatecknare
              </div>
              <div className="mt-1 font-semibold text-slate-100">
                {application.applicant_name}{" "}
                <span className="font-normal text-slate-400">({application.applicant_role})</span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[10px] text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <Mail className="h-3 w-3 text-slate-500" />
                  {application.applicant_email}
                </span>
                {application.applicant_phone && (
                  <span className="inline-flex items-center gap-1">
                    <Phone className="h-3 w-3 text-slate-500" />
                    {application.applicant_phone}
                  </span>
                )}
              </div>
            </div>

            <div className="terminal-subpanel rounded p-2.5 text-xs">
              <div className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
                Begärd limit vs. Motorns förslag
              </div>
              <div className="mt-1 flex items-baseline gap-2 font-mono tabular-nums">
                <span className="text-sm font-bold text-slate-200">
                  {formatSEK(application.requested_limit_sek)}
                </span>
                <span className="text-slate-500">vs.</span>
                <span
                  className={`text-sm font-extrabold ${
                    (application.engine_recommended_limit_sek ?? 0) > 0
                      ? "text-emerald-400"
                      : "text-rose-400"
                  }`}
                >
                  {application.engine_recommended_limit_sek !== null
                    ? formatSEK(application.engine_recommended_limit_sek)
                    : "Ej beräknad"}
                </span>
              </div>
              {application.purpose && (
                <div className="mt-1 truncate text-[11px] text-slate-400" title={application.purpose}>
                  Ändamål: {application.purpose}
                </div>
              )}
            </div>
          </div>

          {/* Fortnox Read-Only Institution Access Bar */}
          <div className="rounded border border-[#1E293B] bg-[#0F151D] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wider">
                  <ShieldCheck
                    className={`h-3.5 w-3.5 ${
                      application.fortnox.connected ? "text-emerald-400" : "text-slate-500"
                    }`}
                  />
                  <span
                    className={
                      application.fortnox.connected ? "text-emerald-300" : "text-slate-400"
                    }
                  >
                    {application.fortnox.connected
                      ? `Fortnox OAuth2 Aktiv (${
                          application.fortnox.connection_mode === "live_oauth2"
                            ? "Live"
                            : "Sandbox"
                        })`
                      : application.fortnox_connection_mode === "sie4_upload"
                      ? "Manuell SIE4-uppladdning (ej Fortnox OAuth)"
                      : "Väntar på kundens Fortnox-inloggning"}
                  </span>
                </div>
                <div className="mt-1 font-mono text-[10px] text-slate-500">
                  {application.fortnox.connected ? (
                    <>
                      Scope: {application.fortnox.scope} · Senast synkad:{" "}
                      {application.fortnox.last_synced_at
                        ? application.fortnox.last_synced_at.slice(0, 19).replace("T", " ") + " UTC"
                        : "—"}
                    </>
                  ) : (
                    <>Samtycke godkänt: {application.consent_timestamp.slice(0, 19).replace("T", " ")} UTC</>
                  )}
                </div>
              </div>

              {application.fortnox.connected && (
                <div className="flex items-center gap-1.5">
                  <button
                    id="officer-resync-fortnox-btn"
                    type="button"
                    disabled={resyncing}
                    onClick={() => void onResyncFortnox()}
                    className="flex items-center gap-1.5 rounded border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 font-mono text-[10px] font-bold text-emerald-300 transition-colors hover:bg-emerald-500/25 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${resyncing ? "animate-spin" : ""}`} />
                    <span>{resyncing ? "Synkar SIE4..." : "Hämta färsk SIE4"}</span>
                  </button>
                  <button
                    id="officer-revoke-fortnox-btn"
                    type="button"
                    title="Återkalla kundens Fortnox-token"
                    onClick={() => void onRevokeFortnox()}
                    className="rounded border border-[#1E293B] bg-[#131A22] p-1.5 text-slate-400 hover:border-rose-500/40 hover:text-rose-400"
                  >
                    <Unlink className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right: Credit Committee Sign-Off Controls */}
        <div className="flex flex-col justify-between space-y-3 xl:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Gavel className="h-4 w-4 text-sky-400" />
              <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-slate-100">
                Kreditkommitté // Slutligt Kreditbeslut
              </h2>
            </div>

            {application.officer_decision && (
              <span
                id="officer-recorded-status"
                className={`rounded border px-2 py-0.5 font-mono text-[10px] font-bold ${
                  application.officer_decision === "APPROVED_FINAL"
                    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                    : application.officer_decision === "COUNTER_OFFER"
                    ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                    : "border-rose-500/40 bg-rose-500/15 text-rose-300"
                }`}
              >
                BESLUTAT: {application.officer_decision.replace("_", " ")} (
                {formatSEK(application.officer_approved_limit_sek ?? 0)})
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="officer-limit-input"
                className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-slate-400"
              >
                Beviljad månadslimit (SEK)
              </label>
              <input
                id="officer-limit-input"
                type="number"
                min={0}
                max={5_000_000}
                step={5_000}
                value={approvedLimit}
                onChange={(e) => setApprovedLimit(Number(e.target.value))}
                className="w-full rounded border border-[#1E293B] bg-[#0F151D] px-3 py-1.5 font-mono text-xs font-bold text-slate-100 tabular-nums focus:border-sky-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="officer-name-input"
                className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-slate-400"
              >
                Handläggare / Kreditkommitté
              </label>
              <input
                id="officer-name-input"
                type="text"
                value={officerName}
                onChange={(e) => setOfficerName(e.target.value)}
                className="w-full rounded border border-[#1E293B] bg-[#0F151D] px-3 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="officer-notes-input"
              className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-slate-400"
            >
              Villkor / Motivering (visas även i kundens statusbesked)
            </label>
            <input
              id="officer-notes-input"
              type="text"
              value={officerNotes}
              onChange={(e) => setOfficerNotes(e.target.value)}
              placeholder="t.ex. Beviljas med 30 dagars faktura och löpande Fortnox-kovenantkontroll."
              className="w-full rounded border border-[#1E293B] bg-[#0F151D] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <button
              id="officer-approve-btn"
              type="button"
              disabled={submittingDecision || approvedLimit <= 0}
              onClick={() => void handleAction("APPROVED_FINAL")}
              className="flex items-center gap-1.5 rounded border border-emerald-500/45 bg-emerald-600/90 px-3.5 py-1.5 text-xs font-bold text-white transition-colors hover:bg-emerald-500 disabled:opacity-40"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Bevilja {formatSEK(approvedLimit)}</span>
            </button>

            <button
              id="officer-counter-btn"
              type="button"
              disabled={submittingDecision || approvedLimit <= 0}
              onClick={() => void handleAction("COUNTER_OFFER")}
              className="flex items-center gap-1.5 rounded border border-amber-500/45 bg-amber-500/15 px-3.5 py-1.5 text-xs font-bold text-amber-300 transition-colors hover:bg-amber-500/25 disabled:opacity-40"
            >
              <Scale className="h-3.5 w-3.5" />
              <span>Skicka motbud</span>
            </button>

            <button
              id="officer-decline-btn"
              type="button"
              disabled={submittingDecision}
              onClick={() => void handleAction("DECLINED_FINAL")}
              className="flex items-center gap-1.5 rounded border border-rose-500/45 bg-rose-500/15 px-3.5 py-1.5 text-xs font-bold text-rose-300 transition-colors hover:bg-rose-500/25 disabled:opacity-40"
            >
              <AlertOctagon className="h-3.5 w-3.5" />
              <span>Avslå ansökan</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
