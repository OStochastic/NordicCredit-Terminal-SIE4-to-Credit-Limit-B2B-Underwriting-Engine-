"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  FileCode2,
  Plus,
  RefreshCw,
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

function statusMeta(app: CreditApplicationSummary): {
  text: string;
  dot: string;
  pill: string;
} {
  switch (app.status) {
    case "ACTIVE_SIGNED":
      return {
        text: "Aktiv & signerad",
        dot: "bg-emerald-500",
        pill: "bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]",
      };
    case "APPROVED_AWAITING_SIGNATURE":
      return {
        text: "Väntar BankID",
        dot: "bg-emerald-500",
        pill: "bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]",
      };
    case "AWAITING_CO_SIGNER":
      return {
        text: "Medsignering 1/2",
        dot: "bg-amber-500",
        pill: "bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]",
      };
    case "AWAITING_SECOND_APPROVAL":
      return {
        text: "Four-Eyes 1/2",
        dot: "bg-amber-500",
        pill: "bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]",
      };
    case "COUNTER_OFFER_PENDING":
      return {
        text: "Motbud skickat",
        dot: "bg-amber-500",
        pill: "bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]",
      };
    case "DECLINED_FINAL":
      return {
        text: "Avslagen",
        dot: "bg-rose-500",
        pill: "bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]",
      };
    case "DRAFT_KYC":
      return {
        text: "Utkast · KYC",
        dot: "bg-zinc-400",
        pill: "bg-zinc-100 text-zinc-700 border-zinc-200",
      };
    case "AWAITING_DATA":
      return {
        text: "Väntar data",
        dot: "bg-zinc-400",
        pill: "bg-zinc-100 text-zinc-700 border-zinc-200",
      };
    case "UNDER_REVIEW":
    default:
      if (app.engine_verdict === "DECLINED") {
        return {
          text: "KO-stopp · Granska",
          dot: "bg-rose-500",
          pill: "bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]",
        };
      }
      if (app.engine_verdict === "MANUAL_REVIEW") {
        return {
          text: "Manuell prövning",
          dot: "bg-amber-500",
          pill: "bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]",
        };
      }
      return {
        text: "Klar för beslut",
        dot: "bg-emerald-500",
        pill: "bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]",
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
    if (filter === "DECLINED")
      return a.status === "DECLINED_FINAL" || a.engine_verdict === "DECLINED";
    return true;
  });

  return (
    <aside
      id="applications-queue"
      className="ramp-card flex flex-col rounded-2xl p-4"
      aria-label="Kreditinstitutets ansökningskö"
    >
      {/* Header Row */}
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold tracking-[-0.015em] text-[#111111]">
            Ansökningskö
          </h2>
          <p className="font-mono text-[11px] text-zinc-500 tabular-nums">
            {applications.length} ärenden · Policy 2026.2
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            id="queue-refresh-btn"
            type="button"
            disabled={loading}
            onClick={onRefreshQueue}
            title="Uppdatera ansökningskö"
            className="ramp-btn-secondary flex h-8 w-8 items-center justify-center rounded-lg"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-zinc-700 ${loading ? "animate-spin" : ""}`} />
          </button>
          <button
            id="toggle-adhoc-sie4-btn"
            type="button"
            onClick={onToggleAdHoc}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
              adHocMode
                ? "border-[#111111] bg-[#111111] text-white"
                : "border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50"
            }`}
          >
            <UploadCloud className="h-3.5 w-3.5" />
            <span>SIE4</span>
          </button>
        </div>
      </div>

      {/* Segmented Pill Tabs */}
      <div className="mt-3 flex gap-1 overflow-x-auto rounded-xl bg-[#F7F7F5] p-1 border border-zinc-200/80">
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
            className={`flex-1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
              filter === tab.id
                ? "bg-white text-[#111111] shadow-sm border border-zinc-200/80"
                : "text-zinc-600 hover:text-[#111111]"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Compact Queue Rows */}
      <div className="mt-3 space-y-2">
        {filtered.length === 0 ? (
          <div className="rounded-xl border border-dashed border-zinc-200 bg-[#F7F7F5] py-8 text-center text-xs text-zinc-500">
            Inga ärenden matchar valt filter.
          </div>
        ) : (
          filtered.map((app) => {
            const isSelected = !adHocMode && selectedApplicationId === app.application_id;
            const meta = statusMeta(app);
            const gradePill =
              app.engine_risk_grade === "AAA" ||
              app.engine_risk_grade === "AA" ||
              app.engine_risk_grade === "A"
                ? "bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]"
                : app.engine_risk_grade === "B"
                ? "bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]"
                : app.engine_risk_grade === "C" || app.engine_risk_grade === "D"
                ? "bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]"
                : "bg-zinc-100 text-zinc-600 border-zinc-200";

            const limitShown =
              app.officer_approved_limit_sek !== null
                ? app.officer_approved_limit_sek
                : app.engine_recommended_limit_sek;

            return (
              <button
                key={app.application_id}
                id={`queue-item-${app.application_id}`}
                type="button"
                onClick={() => onSelectApplication(app.application_id)}
                className={`w-full rounded-xl border p-3 text-left transition-all ${
                  isSelected
                    ? "border-[#111111] bg-[#F7F7F5] ring-1 ring-[#111111]"
                    : "border-zinc-200 bg-white hover:border-zinc-300 hover:bg-[#F7F7F5]/60"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className={`h-2 w-2 shrink-0 rounded-full ${meta.dot}`} />
                      <span className="truncate text-[13px] font-semibold text-[#111111]">
                        {app.company_name || "Ej verifierat bolag"}
                      </span>
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[11px] text-zinc-500 tabular-nums">
                      <span>{app.org_nr || "—"}</span>
                      <span className="text-zinc-300">·</span>
                      <span className="truncate">{app.application_id}</span>
                    </div>
                  </div>

                  {app.engine_risk_grade && (
                    <span
                      className={`shrink-0 rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-bold ${gradePill}`}
                    >
                      {app.engine_risk_grade}
                    </span>
                  )}
                </div>

                <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-zinc-100 pt-2">
                  <span
                    className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-medium ${meta.pill}`}
                  >
                    {meta.text}
                  </span>

                  <span className="font-mono text-xs font-semibold text-[#111111] tabular-nums">
                    {limitShown !== null ? formatSEK(limitShown, true) : "—"}
                  </span>
                </div>

                {/* Micro Verification Footnote */}
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-zinc-500">
                  {app.fortnox_connected ? (
                    <span className="text-emerald-700 font-medium">Fortnox</span>
                  ) : app.fortnox_connection_mode === "sie4_upload" ? (
                    <span className="inline-flex items-center gap-0.5 text-zinc-600">
                      <FileCode2 className="h-2.5 w-2.5" />
                      SIE4
                    </span>
                  ) : null}
                  {app.psd2_verified && (
                    <span
                      className={
                        app.application_id === "APP-2026-FR04"
                          ? "text-[#991B1B] font-semibold"
                          : "text-zinc-600"
                      }
                    >
                      · PSD2
                    </span>
                  )}
                  {app.signatory_authority === "JOINT_SIGNATORY" && (
                    <span className="text-[#92400E] font-medium">· Två i fören.</span>
                  )}
                  {app.requires_four_eyes && (
                    <span className="text-[#111111] font-medium">· 4-Eyes</span>
                  )}
                </div>
              </button>
            );
          })
        )}
      </div>

      <Link
        id="queue-new-application-link"
        href="/apply"
        className="ramp-btn-secondary mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium"
      >
        <Plus className="h-3.5 w-3.5" />
        <span>Ny kundansökan (/apply)</span>
      </Link>
    </aside>
  );
}
