"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  CheckCircle2,
  Clock,
  FileCode2,
  Fingerprint,
  Inbox,
  Landmark,
  Plus,
  RefreshCw,
  ShieldAlert,
  UploadCloud,
} from "lucide-react";
import { CreditApplicationSummary, formatSEK } from "@/lib/api";

interface ApplicationsQueueProps {
  applications: CreditApplicationSummary[];
  selectedApplicationId: string | null;
  adHocMode: boolean;
  loading: boolean;
  onSelectApplication: (applicationId: string) => void;
  onRefreshQueue: () => void;
  onToggleAdHoc: () => void;
}

type QueueFilter = "ALL" | "PENDING" | "APPROVED" | "DECLINED";

function statusBadge(app: CreditApplicationSummary): { text: string; cls: string } {
  switch (app.status) {
    case "ACTIVE_SIGNED":
      return {
        text: "AKTIV & SIGNERAD",
        cls: "border-emerald-500/45 bg-emerald-500/20 text-emerald-200",
      };
    case "APPROVED_AWAITING_SIGNATURE":
      return {
        text: "SIGNERING VÄNTAR",
        cls: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
      };
    case "AWAITING_CO_SIGNER":
      return {
        text: "MEDSIGNERING (1/2)",
        cls: "border-amber-500/45 bg-amber-500/15 text-amber-300",
      };
    case "AWAITING_SECOND_APPROVAL":
      return {
        text: "FOUR-EYES VÄNTAR",
        cls: "border-violet-500/45 bg-violet-500/15 text-violet-300",
      };
    case "COUNTER_OFFER_PENDING":
      return {
        text: "MOTBUD",
        cls: "border-amber-500/40 bg-amber-500/15 text-amber-300",
      };
    case "DECLINED_FINAL":
      return {
        text: "AVSLAGEN",
        cls: "border-rose-500/40 bg-rose-500/15 text-rose-300",
      };
    case "DRAFT_KYC":
      return {
        text: "UTKAST · KYC",
        cls: "border-slate-600/60 bg-slate-700/40 text-slate-300",
      };
    case "AWAITING_DATA":
      return {
        text: "VÄNTAR DATA",
        cls: "border-slate-600/60 bg-slate-700/40 text-slate-300",
      };
    case "UNDER_REVIEW":
    default:
      return {
        text: "UNDER GRANSKNING",
        cls: "border-sky-500/40 bg-sky-500/15 text-sky-300",
      };
  }
}

export function ApplicationsQueue({
  applications,
  selectedApplicationId,
  adHocMode,
  loading,
  onSelectApplication,
  onRefreshQueue,
  onToggleAdHoc,
}: ApplicationsQueueProps) {
  const [filter, setFilter] = useState<QueueFilter>("ALL");

  const isPending = (a: CreditApplicationSummary) =>
    a.status === "DRAFT_KYC" ||
    a.status === "AWAITING_DATA" ||
    a.status === "UNDER_REVIEW" ||
    a.status === "AWAITING_SECOND_APPROVAL";

  const isApprovedTrack = (a: CreditApplicationSummary) =>
    a.status === "APPROVED_AWAITING_SIGNATURE" ||
    a.status === "COUNTER_OFFER_PENDING" ||
    a.status === "AWAITING_CO_SIGNER" ||
    a.status === "ACTIVE_SIGNED";

  const filtered = applications.filter((a) => {
    if (filter === "PENDING") return isPending(a);
    if (filter === "APPROVED") return isApprovedTrack(a);
    if (filter === "DECLINED") return a.status === "DECLINED_FINAL" || a.engine_verdict === "DECLINED";
    return true;
  });

  const pendingCount = applications.filter(isPending).length;

  return (
    <section
      id="applications-queue"
      className="terminal-panel rounded-md p-3.5"
      aria-label="Kreditinstitutets ansökningskö"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E293B] pb-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Inbox className="h-4 w-4 text-sky-400" />
          <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-slate-100">
            Inkomna Kreditansökningar / Application Queue
          </h2>
          <span className="rounded border border-sky-500/35 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-sky-300 tabular-nums">
            {pendingCount} aktiva ärenden
          </span>
          <span className="font-mono text-[10px] text-slate-500 tabular-nums">
            ({applications.length} totalt)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded border border-[#1E293B] bg-[#0F151D] p-0.5 font-mono text-[10px]">
            {(
              [
                { id: "ALL", label: "Alla" },
                { id: "PENDING", label: "Granskning" },
                { id: "APPROVED", label: "Beviljade" },
                { id: "DECLINED", label: "Avslag / KO" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`rounded px-2 py-0.5 transition-colors ${
                  filter === tab.id
                    ? "bg-[#1E293B] text-slate-100"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            id="queue-refresh-btn"
            type="button"
            disabled={loading}
            onClick={onRefreshQueue}
            title="Uppdatera ansökningskö"
            className="flex items-center gap-1 rounded border border-[#1E293B] bg-[#0F151D] px-2 py-1 font-mono text-[10px] text-slate-300 hover:border-sky-500/40 hover:text-sky-300"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
            <span>Uppdatera</span>
          </button>

          <button
            id="toggle-adhoc-sie4-btn"
            type="button"
            onClick={onToggleAdHoc}
            className={`flex items-center gap-1 rounded border px-2.5 py-1 font-mono text-[10px] font-semibold transition-colors ${
              adHocMode
                ? "border-sky-500/50 bg-sky-500/15 text-sky-200"
                : "border-[#1E293B] bg-[#0F151D] text-slate-300 hover:border-[#334155]"
            }`}
          >
            <UploadCloud className="h-3 w-3" />
            <span>Ad-hoc SIE4</span>
          </button>

          <Link
            id="queue-new-application-link"
            href="/apply"
            className="flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 font-mono text-[10px] font-bold text-emerald-300 transition-colors hover:bg-emerald-500/25"
          >
            <Plus className="h-3 w-3" />
            <span>Ny kundansökan</span>
          </Link>
        </div>
      </div>

      {/* High-Density 4-Column Queue Grid */}
      <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-4">
        {filtered.length === 0 ? (
          <div className="col-span-full py-6 text-center font-mono text-xs text-slate-500">
            Inga kreditansökningar matchar valt filter.
          </div>
        ) : (
          filtered.map((app) => {
            const isSelected = !adHocMode && selectedApplicationId === app.application_id;
            const badge = statusBadge(app);
            const gradeTone =
              app.engine_risk_grade === "AAA" ||
              app.engine_risk_grade === "AA" ||
              app.engine_risk_grade === "A"
                ? "text-emerald-400"
                : app.engine_risk_grade === "B"
                ? "text-amber-400"
                : app.engine_risk_grade === "C" || app.engine_risk_grade === "D"
                ? "text-rose-400"
                : "text-slate-500";

            return (
              <button
                key={app.application_id}
                id={`queue-item-${app.application_id}`}
                type="button"
                onClick={() => onSelectApplication(app.application_id)}
                className={`flex flex-col justify-between rounded border p-3 text-left transition-colors ${
                  isSelected
                    ? "border-sky-500/70 bg-sky-500/10"
                    : "border-[#1E293B] bg-[#0F151D] hover:border-[#334155] hover:bg-[#131A22]"
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] font-semibold text-slate-400">
                      {app.application_id}
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.5 font-mono text-[9px] font-bold tracking-wider ${badge.cls}`}
                    >
                      {badge.text}
                    </span>
                  </div>

                  <div className="mt-1.5 flex items-baseline justify-between gap-2">
                    <div className="truncate text-xs font-bold text-slate-100">
                      {app.company_name || "Ej verifierat bolag"}
                    </div>
                    {app.engine_risk_grade && (
                      <span className={`font-mono text-xs font-extrabold ${gradeTone}`}>
                        {app.engine_risk_grade}
                      </span>
                    )}
                  </div>

                  <div className="mt-0.5 flex items-center justify-between font-mono text-[10px] text-slate-400">
                    <span>{app.org_nr || "Väntar org.nr"}</span>
                    <span className="truncate max-w-[130px]">{app.applicant_name}</span>
                  </div>

                  {/* Compact Trust Signals Row */}
                  <div className="mt-2 flex flex-wrap items-center gap-1 font-mono text-[9px]">
                    {app.bankid_upfront_verified && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-emerald-500/10 px-1.5 py-0.5 text-emerald-300">
                        <Fingerprint className="h-2.5 w-2.5" />
                        BankID
                      </span>
                    )}
                    {app.signatory_authority === "JOINT_SIGNATORY" && (
                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-300">
                        Två i fören.
                      </span>
                    )}
                    {app.signatory_authority === "UNAUTHORIZED" && (
                      <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-rose-300">
                        Obehörig
                      </span>
                    )}
                    {app.psd2_verified && (
                      <span
                        className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 ${
                          app.application_id === "APP-2026-FR04"
                            ? "bg-rose-500/15 text-rose-300"
                            : "bg-sky-500/10 text-sky-300"
                        }`}
                      >
                        {app.application_id === "APP-2026-FR04" ? (
                          <ShieldAlert className="h-2.5 w-2.5" />
                        ) : (
                          <Landmark className="h-2.5 w-2.5" />
                        )}
                        PSD2
                      </span>
                    )}
                    {app.requires_four_eyes && (
                      <span className="rounded bg-violet-500/15 px-1.5 py-0.5 text-violet-300">
                        4-Eyes
                      </span>
                    )}
                  </div>
                </div>

                <div className="mt-2.5 flex items-center justify-between border-t border-[#1E293B] pt-2 font-mono text-[10px] tabular-nums">
                  <div>
                    <span className="text-slate-500">BEGÄRD </span>
                    <span className="text-slate-300">
                      {formatSEK(app.requested_limit_sek, true)}
                    </span>
                    <span className="mx-1 text-slate-600">→</span>
                    <span className="font-bold text-slate-100">
                      {app.officer_approved_limit_sek !== null
                        ? formatSEK(app.officer_approved_limit_sek, true)
                        : app.engine_recommended_limit_sek !== null
                        ? formatSEK(app.engine_recommended_limit_sek, true)
                        : "—"}
                    </span>
                  </div>

                  {app.fortnox_connected ? (
                    <span className="inline-flex items-center gap-1 text-[9px] font-semibold text-emerald-400">
                      <CheckCircle2 className="h-3 w-3" />
                      FORTNOX
                    </span>
                  ) : app.fortnox_connection_mode === "sie4_upload" ? (
                    <span className="inline-flex items-center gap-1 text-[9px] font-semibold text-sky-300">
                      <FileCode2 className="h-3 w-3" />
                      SIE4
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[9px] text-slate-500">
                      <Clock className="h-3 w-3" />
                      EJ ANSLUTEN
                    </span>
                  )}
                </div>
              </button>
            );
          })
        )}
      </div>
    </section>
  );
}
