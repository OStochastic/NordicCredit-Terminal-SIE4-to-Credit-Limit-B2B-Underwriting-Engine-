"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertOctagon,
  CheckCircle2,
  ExternalLink,
  FileSignature,
  Fingerprint,
  Gavel,
  Mail,
  Phone,
  RefreshCw,
  Scale,
  ShieldCheck,
  Unlink,
  UserCheck,
  Users,
} from "lucide-react";
import {
  CreditApplicationDetail,
  FOUR_EYES_THRESHOLD_SEK,
  OfficerDecisionType,
  formatSEK,
  productLabelBilingual,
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

  // Four-Eyes Second Approver inputs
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
      className="terminal-panel rounded-md p-4"
      aria-label="Kundärende, BankID-verifiering, Fortnox-åtkomst och kreditbeslut"
    >
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Left: Applicant Dossier, BankID/Signatory Proof & Fortnox OAuth2 */}
        <div className="space-y-3 xl:col-span-6 xl:border-r xl:border-[#1E293B] xl:pr-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <UserCheck className="h-4 w-4 text-sky-400" />
              <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-slate-100">
                Kundärende {application.application_id}
              </h2>
              <span className="rounded bg-[#0F151D] px-2 py-0.5 font-mono text-[10px] text-sky-300">
                {productLabelBilingual(application.product_type)}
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

          {/* Applicant Contact, Request & BankID Signatory Proof */}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="terminal-subpanel rounded p-2.5 text-xs">
              <div className="flex items-center justify-between gap-1">
                <span className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
                  Sökande &amp; BankID
                </span>
                {application.bankid_upfront_verified && (
                  <span className="inline-flex items-center gap-1 rounded border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[9px] font-bold text-emerald-300">
                    <Fingerprint className="h-2.5 w-2.5" />
                    BankID OK
                  </span>
                )}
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
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 font-mono text-[9px]">
                <span
                  className={`rounded border px-1.5 py-0.5 font-bold ${
                    application.signatory_authority === "UNAUTHORIZED"
                      ? "border-rose-500/45 bg-rose-500/15 text-rose-300"
                      : application.signatory_authority === "JOINT_SIGNATORY"
                      ? "border-amber-500/45 bg-amber-500/15 text-amber-300"
                      : "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                  }`}
                >
                  Bolagsverket: {signatoryLabelSv(application.signatory_authority)}
                </span>
                {application.applicant_bankid_receipt && (
                  <span
                    className="text-slate-500"
                    title={application.applicant_bankid_receipt.receipt_sha256}
                  >
                    SHA: {application.applicant_bankid_receipt.receipt_sha256.slice(0, 12)}…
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
              {application.credit_agreement && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 border-t border-[#1E293B] pt-1 font-mono text-[9px] text-slate-300">
                  <FileSignature className="h-3 w-3 text-emerald-400" />
                  <span>
                    Avtal {application.credit_agreement.agreement_id} (
                    {application.credit_agreement.primary_signature ? "1" : "0"}
                    {application.credit_agreement.required_signatures === 2
                      ? `/${application.credit_agreement.co_signer_signature ? "2" : "2"} sign.`
                      : "/1 sign."}
                    )
                  </span>
                  <span
                    className="text-slate-500"
                    title={application.credit_agreement.agreement_sha256}
                  >
                    SHA: {application.credit_agreement.agreement_sha256.slice(0, 10)}…
                  </span>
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
                    <>
                      Samtycke godkänt:{" "}
                      {application.consent_timestamp.slice(0, 19).replace("T", " ")} UTC
                    </>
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
                    <span>{resyncing ? "Synkar SIE4..." : "Hämta färsk SIE4 + AR"}</span>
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

        {/* Right: Credit Committee Sign-Off & Four-Eyes Dual-Control (> 250 000 SEK) */}
        <div className="flex flex-col justify-between space-y-3 xl:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Gavel className="h-4 w-4 text-sky-400" />
              <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-slate-100">
                Kreditkommitté // Four-Eyes Governance (&gt;250k SEK)
              </h2>
            </div>

            {application.officer_decision && (
              <span
                id="officer-recorded-status"
                className={`rounded border px-2 py-0.5 font-mono text-[10px] font-bold ${
                  application.status === "AWAITING_SECOND_APPROVAL"
                    ? "border-violet-500/45 bg-violet-500/15 text-violet-300"
                    : application.officer_decision === "APPROVED_FINAL"
                    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                    : application.officer_decision === "COUNTER_OFFER"
                    ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                    : "border-rose-500/40 bg-rose-500/15 text-rose-300"
                }`}
              >
                {application.status === "AWAITING_SECOND_APPROVAL"
                  ? `1/2 TILLSTYRKAN (${formatSEK(application.officer_approved_limit_sek ?? 0)})`
                  : `BESLUTAT: ${application.officer_decision.replace("_", " ")} (${formatSEK(
                      application.officer_approved_limit_sek ?? 0
                    )})`}
              </span>
            )}
          </div>

          {/* Dedicated Four-Eyes Second Approver Sign-Off Box when AWAITING_SECOND_APPROVAL */}
          {awaitingSecondApproval ? (
            <div
              id="four-eyes-approver-box"
              className="space-y-3 rounded border border-violet-500/45 bg-violet-950/20 p-3.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-violet-300">
                    <Users className="h-3.5 w-3.5" />
                    <span>Steg 2/2: Four-Eyes Kreditkommitté-godkännande krävs (&gt; 250 000 SEK)</span>
                  </div>
                  <p className="mt-1 text-xs text-slate-300">
                    Analytiker{" "}
                    <strong className="text-slate-100">{application.four_eyes.analyst_name}</strong>{" "}
                    har rekommenderat{" "}
                    <strong className="font-mono text-emerald-300">
                      {formatSEK(application.four_eyes.analyst_recommended_limit_sek)}
                    </strong>{" "}
                    ({application.four_eyes.analyst_decision}). En andra, separat beslutsfattare
                    måste godkänna innan kreditavtalet skickas för BankID-signering.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="four-eyes-approver-name"
                    className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-violet-300"
                  >
                    Beslutsfattare #2 (Kreditkommitté)
                  </label>
                  <input
                    id="four-eyes-approver-name"
                    type="text"
                    value={secondApproverName}
                    onChange={(e) => setSecondApproverName(e.target.value)}
                    className="w-full rounded border border-violet-500/40 bg-[#0F151D] px-3 py-1.5 text-xs text-slate-100 focus:border-violet-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="four-eyes-approver-notes"
                    className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-violet-300"
                  >
                    Kommitténotering (valfritt)
                  </label>
                  <input
                    id="four-eyes-approver-notes"
                    type="text"
                    value={secondApproverNotes}
                    onChange={(e) => setSecondApproverNotes(e.target.value)}
                    placeholder="Slutgodkänd enligt Four-Eyes-policy"
                    className="w-full rounded border border-violet-500/40 bg-[#0F151D] px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-violet-400 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  id="four-eyes-approve-btn"
                  type="button"
                  disabled={submittingDecision}
                  onClick={() => void handleSecondApproverAction()}
                  className="flex items-center gap-1.5 rounded border border-emerald-500/45 bg-emerald-600/90 px-3.5 py-1.5 text-xs font-bold text-white transition-colors hover:bg-emerald-500 disabled:opacity-40"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>
                    Slutgodkänn &amp; skicka till BankID (
                    {formatSEK(application.four_eyes.analyst_recommended_limit_sek)})
                  </span>
                </button>
                <button
                  id="four-eyes-decline-btn"
                  type="button"
                  disabled={submittingDecision}
                  onClick={() => void handleSecondApproverAction("DECLINED_FINAL")}
                  className="flex items-center gap-1.5 rounded border border-rose-500/45 bg-rose-500/15 px-3 py-1.5 text-xs font-bold text-rose-300 transition-colors hover:bg-rose-500/25 disabled:opacity-40"
                >
                  <AlertOctagon className="h-3.5 w-3.5" />
                  <span>Avslå i kommitté</span>
                </button>
              </div>
            </div>
          ) : (
            <>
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
                    {triggersFourEyes
                      ? "Steg 1/2: Kreditanalytiker (Four-Eyes)"
                      : "Handläggare / Kreditkommitté"}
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

              {triggersFourEyes && (
                <div className="flex items-center gap-2 rounded border border-violet-500/35 bg-violet-500/10 px-2.5 py-1.5 font-mono text-[10px] text-violet-200">
                  <Users className="h-3.5 w-3.5 shrink-0 text-violet-400" />
                  <span>
                    Limit &gt; 250 000 SEK: Four-Eyes-principen aktiveras (Analytiker → separat
                    Kreditkommitté-godkännare krävs innan BankID-avtal släpps).
                  </span>
                </div>
              )}

              <div>
                <label
                  htmlFor="officer-notes-input"
                  className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-slate-400"
                >
                  Villkor / Motivering (visas även i kundens avtal &amp; statusbesked)
                </label>
                <input
                  id="officer-notes-input"
                  type="text"
                  value={officerNotes}
                  onChange={(e) => setOfficerNotes(e.target.value)}
                  placeholder="t.ex. Beviljas med löpande Fortnox-kovenantkontroll och BankID-signering."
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
                  <span>
                    {triggersFourEyes
                      ? `Tillstyrk (1/2) ${formatSEK(approvedLimit)}`
                      : `Bevilja ${formatSEK(approvedLimit)}`}
                  </span>
                </button>

                <button
                  id="officer-counter-btn"
                  type="button"
                  disabled={submittingDecision || approvedLimit <= 0}
                  onClick={() => void handleAction("COUNTER_OFFER")}
                  className="flex items-center gap-1.5 rounded border border-amber-500/45 bg-amber-500/15 px-3.5 py-1.5 text-xs font-bold text-amber-300 transition-colors hover:bg-amber-500/25 disabled:opacity-40"
                >
                  <Scale className="h-3.5 w-3.5" />
                  <span>{triggersFourEyes ? "Föreslå motbud (1/2)" : "Skicka motbud"}</span>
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
            </>
          )}
        </div>
      </div>
    </section>
  );
}
