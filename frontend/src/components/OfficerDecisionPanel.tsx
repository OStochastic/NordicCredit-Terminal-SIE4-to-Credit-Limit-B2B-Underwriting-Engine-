"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertOctagon,
  CheckCircle2,
  ExternalLink,
  FileSignature,
  Fingerprint,
  Mail,
  Phone,
  RefreshCw,
  Scale,
  Unlink,
  Users,
} from "lucide-react";
import {
  CreditApplicationDetail,
  FOUR_EYES_THRESHOLD_SEK,
  OfficerDecisionType,
  formatSEK,
  productLabelSv,
  signatoryLabelSv,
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
  onApproveFourEyes: (payload: {
    approver_name: string;
    decision?: OfficerDecisionType;
    approved_limit_sek?: number;
    approver_notes?: string;
  }) => Promise<void>;
}

export function OfficerDecisionPanel({
  application,
  resyncing,
  submittingDecision,
  onResyncFortnox,
  onRevokeFortnox,
  onSubmitDecision,
  onApproveFourEyes,
}: OfficerDecisionPanelProps) {
  const defaultLimit =
    application.officer_approved_limit_sek ??
    application.engine_recommended_limit_sek ??
    application.requested_limit_sek;

  const [approvedLimit, setApprovedLimit] = useState<number>(defaultLimit);
  const [officerName, setOfficerName] = useState<string>(
    application.four_eyes?.analyst_name ||
      application.officer_name ||
      "Kreditanalytiker · E. Lindqvist"
  );
  const [officerNotes, setOfficerNotes] = useState<string>(application.officer_notes || "");

  const [secondApproverName, setSecondApproverName] = useState<string>(
    "Kreditchef · A. Bergström"
  );
  const [secondApproverNotes, setSecondApproverNotes] = useState<string>("");

  useEffect(() => {
    const nextLimit =
      application.officer_approved_limit_sek ??
      application.engine_recommended_limit_sek ??
      application.requested_limit_sek;
    setApprovedLimit(nextLimit);
    setOfficerName(
      application.four_eyes?.analyst_name ||
        application.officer_name ||
        "Kreditanalytiker · E. Lindqvist"
    );
    setOfficerNotes(application.officer_notes || "");
    setSecondApproverNotes("");
  }, [
    application.application_id,
    application.officer_approved_limit_sek,
    application.engine_recommended_limit_sek,
    application.requested_limit_sek,
    application.officer_name,
    application.officer_notes,
    application.four_eyes?.analyst_name,
  ]);

  const triggersFourEyes = approvedLimit > FOUR_EYES_THRESHOLD_SEK;
  const awaitingSecondApproval = application.status === "AWAITING_SECOND_APPROVAL";

  const handleAction = async (decision: OfficerDecisionType) => {
    await onSubmitDecision({
      decision,
      approved_limit_sek: decision === "DECLINED_FINAL" ? 0 : approvedLimit,
      officer_name: officerName.trim() || "Kreditanalytiker",
      officer_notes: officerNotes.trim(),
    });
  };

  const handleSecondApproverAction = async (decision?: OfficerDecisionType) => {
    await onApproveFourEyes({
      approver_name: secondApproverName.trim() || "Kreditchef · A. Bergström",
      decision,
      approved_limit_sek:
        decision === "DECLINED_FINAL"
          ? 0
          : application.four_eyes.analyst_recommended_limit_sek ?? approvedLimit,
      approver_notes: secondApproverNotes.trim() || application.officer_notes || "",
    });
  };

  return (
    <section
      id="officer-decision-panel"
      className="ramp-card rounded-2xl p-5"
      aria-label="Kundärende, BankID-verifiering, Fortnox-åtkomst och kreditbeslut"
    >
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Left: Applicant Dossier, BankID Proof & Fortnox Sync */}
        <div className="space-y-4 xl:col-span-6 xl:border-r xl:border-zinc-200 xl:pr-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-semibold text-zinc-500">
                {application.application_id}
              </span>
              <span className="rounded-full border border-zinc-200 bg-[#F7F7F5] px-2.5 py-0.5 text-[11px] font-medium text-zinc-700">
                {productLabelSv(application.product_type)}
              </span>
            </div>

            <Link
              id="officer-open-customer-view"
              href={`/apply?application_id=${encodeURIComponent(application.application_id)}`}
              className="inline-flex items-center gap-1 text-xs font-medium text-zinc-600 hover:text-[#111111]"
            >
              <span>Öppna kundvy</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-zinc-200 bg-[#F7F7F5] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-zinc-500">
                  Sökande &amp; BankID
                </span>
                {application.bankid_upfront_verified && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#065F46]">
                    <Fingerprint className="h-3 w-3" />
                    BankID
                  </span>
                )}
              </div>
              <div className="mt-1.5 text-sm font-semibold text-[#111111]">
                {application.applicant_name}
              </div>
              <div className="text-xs text-zinc-500">{application.applicant_role}</div>
              <div className="mt-2 space-y-0.5 font-mono text-[11px] text-zinc-600">
                <div className="flex items-center gap-1.5 truncate">
                  <Mail className="h-3 w-3 shrink-0 text-zinc-400" />
                  <span className="truncate">{application.applicant_email}</span>
                </div>
                {application.applicant_phone && (
                  <div className="flex items-center gap-1.5">
                    <Phone className="h-3 w-3 shrink-0 text-zinc-400" />
                    <span>{application.applicant_phone}</span>
                  </div>
                )}
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                <span
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                    application.signatory_authority === "UNAUTHORIZED"
                      ? "border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]"
                      : application.signatory_authority === "JOINT_SIGNATORY"
                      ? "border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]"
                      : "border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]"
                  }`}
                >
                  {signatoryLabelSv(application.signatory_authority)}
                </span>
                {application.applicant_bankid_receipt && (
                  <span
                    className="font-mono text-[10px] text-zinc-400"
                    title={application.applicant_bankid_receipt.receipt_sha256}
                  >
                    SHA {application.applicant_bankid_receipt.receipt_sha256.slice(0, 10)}…
                  </span>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-zinc-200 bg-[#F7F7F5] p-3.5">
              <div className="text-[11px] font-medium text-zinc-500">
                Begärd vs. Rekommenderad limit
              </div>
              <div className="mt-1.5 flex items-baseline gap-2 font-mono tabular-nums">
                <span className="text-sm font-semibold text-zinc-700">
                  {formatSEK(application.requested_limit_sek)}
                </span>
                <span className="text-zinc-400">→</span>
                <span
                  className={`text-base font-bold ${
                    (application.engine_recommended_limit_sek ?? 0) > 0
                      ? "text-[#065F46]"
                      : "text-[#991B1B]"
                  }`}
                >
                  {application.engine_recommended_limit_sek !== null
                    ? formatSEK(application.engine_recommended_limit_sek)
                    : "Ej beräknad"}
                </span>
              </div>
              {application.purpose && (
                <p className="mt-2 line-clamp-2 text-xs text-zinc-600" title={application.purpose}>
                  {application.purpose}
                </p>
              )}
              {application.credit_agreement && (
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-zinc-200 pt-2 font-mono text-[10px] text-zinc-600">
                  <FileSignature className="h-3.5 w-3.5 text-[#065F46]" />
                  <span>
                    {application.credit_agreement.agreement_id} (
                    {application.credit_agreement.primary_signature ? "1" : "0"}
                    {application.credit_agreement.required_signatures === 2
                      ? application.credit_agreement.co_signer_signature
                        ? "/2 sign."
                        : "/2 sign."
                      : "/1 sign."}
                    )
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Fortnox Live OAuth2 Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200 bg-white px-4 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#111111]">
                <span
                  className={`h-2 w-2 rounded-full ${
                    application.fortnox.connected ? "bg-emerald-500" : "bg-zinc-400"
                  }`}
                />
                <span>
                  {application.fortnox.connected
                    ? `Fortnox OAuth2 ansluten (${
                        application.fortnox.connection_mode === "live_oauth2" ? "Live" : "Sandbox"
                      })`
                    : application.fortnox_connection_mode === "sie4_upload"
                    ? "Manuell SIE4-uppladdning"
                    : "Väntar på Fortnox-inloggning"}
                </span>
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-zinc-500">
                {application.fortnox.connected
                  ? `Senast synkad: ${
                      application.fortnox.last_synced_at
                        ? application.fortnox.last_synced_at.slice(0, 19).replace("T", " ") + " UTC"
                        : "—"
                    }`
                  : `Samtycke: ${application.consent_timestamp.slice(0, 19).replace("T", " ")} UTC`}
              </div>
            </div>

            {application.fortnox.connected && (
              <div className="flex items-center gap-2">
                <button
                  id="officer-resync-fortnox-btn"
                  type="button"
                  disabled={resyncing}
                  onClick={() => void onResyncFortnox()}
                  className="ramp-btn-primary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${resyncing ? "animate-spin" : ""}`} />
                  <span>{resyncing ? "Synkar..." : "Hämta färsk SIE4"}</span>
                </button>
                <button
                  id="officer-revoke-fortnox-btn"
                  type="button"
                  title="Återkalla kundens Fortnox-token"
                  onClick={() => void onRevokeFortnox()}
                  className="ramp-btn-secondary flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 hover:text-[#991B1B]"
                >
                  <Unlink className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Right: Credit Committee Sign-Off & Four-Eyes Governance */}
        <div className="flex flex-col justify-between space-y-4 xl:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold tracking-[-0.015em] text-[#111111]">
                Kreditkommitté &amp; Beslut
              </h3>
              <p className="text-xs text-zinc-500">
                Four-Eyes dual control krävs automatiskt över 250 000 SEK
              </p>
            </div>

            {application.officer_decision && (
              <span
                id="officer-recorded-status"
                className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
                  application.status === "AWAITING_SECOND_APPROVAL"
                    ? "border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]"
                    : application.officer_decision === "APPROVED_FINAL"
                    ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]"
                    : application.officer_decision === "COUNTER_OFFER"
                    ? "border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]"
                    : "border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]"
                }`}
              >
                {application.status === "AWAITING_SECOND_APPROVAL"
                  ? `Four-Eyes 1/2 (${formatSEK(application.officer_approved_limit_sek ?? 0)})`
                  : `${application.officer_decision.replace("_", " ")} · ${formatSEK(
                      application.officer_approved_limit_sek ?? 0
                    )}`}
              </span>
            )}
          </div>

          {awaitingSecondApproval ? (
            <div
              id="four-eyes-approver-box"
              className="space-y-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4"
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#92400E]">
                <Users className="h-4 w-4" />
                <span>Steg 2/2: Four-Eyes andragodkännande krävs (&gt; 250 000 SEK)</span>
              </div>
              <p className="text-xs leading-relaxed text-zinc-700">
                Analytiker{" "}
                <strong className="text-[#111111]">{application.four_eyes.analyst_name}</strong>{" "}
                tillstyrkte{" "}
                <strong className="font-mono text-[#111111]">
                  {formatSEK(application.four_eyes.analyst_recommended_limit_sek)}
                </strong>
                . En separat kreditkommittémedlem måste godkänna innan kreditavtalet släpps till
                BankID-signering.
              </p>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="four-eyes-approver-name"
                    className="mb-1 block text-[11px] font-medium text-zinc-700"
                  >
                    Beslutsfattare #2 (Kreditkommitté)
                  </label>
                  <input
                    id="four-eyes-approver-name"
                    type="text"
                    value={secondApproverName}
                    onChange={(e) => setSecondApproverName(e.target.value)}
                    className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="four-eyes-approver-notes"
                    className="mb-1 block text-[11px] font-medium text-zinc-700"
                  >
                    Kommitténotering (valfritt)
                  </label>
                  <input
                    id="four-eyes-approver-notes"
                    type="text"
                    value={secondApproverNotes}
                    onChange={(e) => setSecondApproverNotes(e.target.value)}
                    placeholder="Slutgodkänd enligt Four-Eyes-policy"
                    className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-[#111111] placeholder:text-zinc-400 focus:border-[#111111] focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  id="four-eyes-approve-btn"
                  type="button"
                  disabled={submittingDecision}
                  onClick={() => void handleSecondApproverAction()}
                  className="ramp-btn-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs disabled:opacity-40"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>
                    Slutgodkänn &amp; skicka avtal (
                    {formatSEK(application.four_eyes.analyst_recommended_limit_sek)})
                  </span>
                </button>
                <button
                  id="four-eyes-decline-btn"
                  type="button"
                  disabled={submittingDecision}
                  onClick={() => void handleSecondApproverAction("DECLINED_FINAL")}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2 text-xs font-semibold text-[#991B1B] hover:bg-rose-100 disabled:opacity-40"
                >
                  <AlertOctagon className="h-3.5 w-3.5" />
                  <span>Avslå</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="officer-limit-input"
                    className="mb-1 block text-[11px] font-medium text-zinc-600"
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
                    className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 font-mono text-xs font-semibold text-[#111111] tabular-nums focus:border-[#111111] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="officer-name-input"
                    className="mb-1 block text-[11px] font-medium text-zinc-600"
                  >
                    {triggersFourEyes
                      ? "Steg 1/2: Kreditanalytiker (Four-Eyes)"
                      : "Handläggare / Kreditkommitté"}
                  </label>
                  <input
                    id="officer-name-input"
                    type="text"
                    value={officerName}
                    onChange={(e) => setOfficerName(e.target.value)}
                    className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
                  />
                </div>
              </div>

              {triggersFourEyes && (
                <div className="flex items-center gap-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-[11px] text-[#92400E]">
                  <Users className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    Limit &gt; 250 000 SEK kräver Four-Eyes: först analytikertillstyrkan, därefter
                    godkännande av separat beslutsfattare.
                  </span>
                </div>
              )}

              <div>
                <label
                  htmlFor="officer-notes-input"
                  className="mb-1 block text-[11px] font-medium text-zinc-600"
                >
                  Villkor / Motivering (visas i kundens avtal &amp; status)
                </label>
                <input
                  id="officer-notes-input"
                  type="text"
                  value={officerNotes}
                  onChange={(e) => setOfficerNotes(e.target.value)}
                  placeholder="t.ex. Löpande Fortnox-kovenantkontroll och BankID-signering."
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-[#111111] placeholder:text-zinc-400 focus:border-[#111111] focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  id="officer-approve-btn"
                  type="button"
                  disabled={submittingDecision || approvedLimit <= 0}
                  onClick={() => void handleAction("APPROVED_FINAL")}
                  className="ramp-btn-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs disabled:opacity-40"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>
                    {triggersFourEyes
                      ? `Tillstyrk 1/2 (${formatSEK(approvedLimit)})`
                      : `Godkänn kredit (${formatSEK(approvedLimit)})`}
                  </span>
                </button>

                <button
                  id="officer-counter-btn"
                  type="button"
                  disabled={submittingDecision || approvedLimit <= 0}
                  onClick={() => void handleAction("COUNTER_OFFER")}
                  className="ramp-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs disabled:opacity-40"
                >
                  <Scale className="h-3.5 w-3.5" />
                  <span>{triggersFourEyes ? "Föreslå motbud 1/2" : "Skicka motbud"}</span>
                </button>

                <button
                  id="officer-decline-btn"
                  type="button"
                  disabled={submittingDecision}
                  onClick={() => void handleAction("DECLINED_FINAL")}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2 text-xs font-semibold text-[#991B1B] transition-colors hover:bg-rose-100 disabled:opacity-40"
                >
                  <AlertOctagon className="h-3.5 w-3.5" />
                  <span>Avslå</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
