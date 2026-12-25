"use client";

import React from "react";
import {
  CreditApplicationDetail,
  UnderwritingDecision,
  formatDateYYYYMMDD,
  formatSEK,
  signatoryLabelSv,
} from "@/lib/api";

interface VerificationTrustStripProps {
  decision: UnderwritingDecision;
  application: CreditApplicationDetail | null;
}

type TileTone = "ok" | "warn" | "fail" | "neutral";

function toneStyles(tone: TileTone): { dot: string; pill: string } {
  switch (tone) {
    case "ok":
      return {
        dot: "bg-emerald-500",
        pill: "bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]",
      };
    case "warn":
      return {
        dot: "bg-amber-500",
        pill: "bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]",
      };
    case "fail":
      return {
        dot: "bg-rose-500",
        pill: "bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]",
      };
    default:
      return {
        dot: "bg-zinc-400",
        pill: "bg-zinc-100 text-zinc-600 border-zinc-200",
      };
  }
}

export function VerificationTrustStrip({
  decision,
  application,
}: VerificationTrustStripProps) {
  const sigAuth =
    application?.signatory_authority ??
    decision.verification_bundle?.signatory_authority ??
    null;
  const kyc = application?.kyc_payload ?? null;
  const psd2 = decision.verification_bundle?.psd2 ?? application?.psd2_snapshot ?? null;
  const bureau = decision.verification_bundle?.bureau ?? application?.bureau_snapshot ?? null;
  const ar = decision.verification_bundle?.fortnox_ar ?? application?.fortnox_ar_snapshot ?? null;
  const recon = decision.cash_reconciliation;

  // 1. BankID & Bolagsverket
  const bankIdTone: TileTone =
    sigAuth === "UNAUTHORIZED"
      ? "fail"
      : sigAuth === "JOINT_SIGNATORY"
      ? "warn"
      : sigAuth === "SOLE_SIGNATORY"
      ? "ok"
      : "neutral";
  const bankIdStatus =
    sigAuth === "UNAUTHORIZED"
      ? "Obehörig · KO"
      : sigAuth === "JOINT_SIGNATORY"
      ? "Två i förening"
      : sigAuth === "SOLE_SIGNATORY"
      ? "Verifierad"
      : "Ej kontrollerad";

  // 2. KYC / AML
  const kycTone: TileTone =
    kyc?.sanctions_screen_status === "MATCH"
      ? "fail"
      : kyc?.pep_exposed || kyc?.sanctions_screen_status === "REVIEW"
      ? "warn"
      : kyc
      ? "ok"
      : "neutral";
  const kycStatus = kyc
    ? kyc.sanctions_screen_status === "CLEAR"
      ? "Godkänd"
      : kyc.pep_exposed
      ? "PEP · Granska"
      : kyc.sanctions_screen_status
    : "Ej inskickad";

  // 3. Open Banking PSD2 vs BAS 1930
  const psd2Tone: TileTone = recon.tampering_suspected
    ? "fail"
    : recon.status === "DISCREPANCY_WARNING"
    ? "warn"
    : recon.status === "MATCHED"
    ? "ok"
    : "warn";
  const psd2Status = recon.tampering_suspected
    ? "Mismatch · KO"
    : recon.status === "MATCHED"
    ? `Matchad (${psd2?.bank_name || "PSD2"})`
    : recon.status === "DISCREPANCY_WARNING"
    ? "Avvikelse"
    : "Ej verifierad";

  // 4. UC / Skatteverket
  const bureauFail =
    bureau !== null &&
    (bureau.kronofogden_debt_sek > 0 ||
      !bureau.f_skatt_active ||
      !bureau.vat_registered ||
      bureau.payment_remarks_count >= 2);
  const bureauWarn =
    !bureauFail &&
    ((bureau !== null && bureau.company_age_months < 12) ||
      (ar !== null && (ar.top_customer_share_pct > 50 || ar.overdue_60d_ar_sek > 0)));
  const bureauTone: TileTone = bureauFail
    ? "fail"
    : bureauWarn
    ? "warn"
    : bureau
    ? "ok"
    : "neutral";
  const bureauStatus = bureau
    ? bureau.kronofogden_debt_sek > 0
      ? `KFM ${formatSEK(bureau.kronofogden_debt_sek, true)}`
      : !bureau.f_skatt_active || !bureau.vat_registered
      ? "Saknar F-skatt"
      : bureau.payment_remarks_count >= 2
      ? `${bureau.payment_remarks_count} anmärkn.`
      : bureau.company_age_months < 12
      ? `Nytt (${bureau.company_age_months}m)`
      : `Ren · ${bureau.company_age_months}m`
    : "Ej kontrollerad";

  // 5. Ledger Freshness (#VER)
  const age = decision.ledger_age_days;
  const freshTone: TileTone =
    age !== null && age > 150
      ? "fail"
      : age !== null && age >= 61
      ? "warn"
      : age !== null
      ? "ok"
      : "neutral";
  const freshStatus =
    age !== null
      ? age > 150
        ? `Gammal (${age}d)`
        : age >= 61
        ? `Stale (${age}d)`
        : `Aktuell (${age}d)`
      : "Saknas";

  const tiles = [
    {
      id: "trust-bankid",
      label: "BankID & Bolagsverket",
      status: bankIdStatus,
      tone: bankIdTone,
      line1: signatoryLabelSv(sigAuth),
      line2: application?.applicant_bankid_receipt
        ? `SHA ${application.applicant_bankid_receipt.receipt_sha256.slice(0, 10)}…`
        : "Ad-hoc SIE4",
    },
    {
      id: "trust-kyc",
      label: "KYC / AML",
      status: kycStatus,
      tone: kycTone,
      line1: kyc ? `VH: ${kyc.beneficial_owner_name}` : "Ej inskickad",
      line2: kyc
        ? `${kyc.beneficial_owner_ownership_pct.toFixed(0)}% · ${kyc.pep_exposed ? "PEP: Ja" : "PEP: Nej"}`
        : "Krävs i /apply",
    },
    {
      id: "trust-psd2",
      label: "PSD2 1930 Match",
      status: psd2Status,
      tone: psd2Tone,
      line1:
        recon.psd2_balance_sek !== null
          ? `${formatSEK(recon.psd2_balance_sek, true)} vs ${formatSEK(recon.bas_1930_sek, true)}`
          : `1930: ${formatSEK(recon.bas_1930_sek, true)}`,
      line2:
        recon.shortfall_pct !== null && recon.shortfall_sek > 0
          ? `Avvikelse -${recon.shortfall_pct.toFixed(1)}%`
          : psd2
          ? `90d: ${psd2.net_inflow_90d_sek >= 0 ? "+" : ""}${formatSEK(psd2.net_inflow_90d_sek, true)}`
          : "Ej kopplad bank",
    },
    {
      id: "trust-bureau",
      label: "UC / Skatteverket",
      status: bureauStatus,
      tone: bureauTone,
      line1: bureau
        ? `F-skatt: ${bureau.f_skatt_active ? "Ja" : "Nej"} · Moms: ${bureau.vat_registered ? "Ja" : "Nej"}`
        : "Register ej hämtat",
      line2: ar
        ? `Topp kund ${ar.top_customer_share_pct.toFixed(0)}% · >60d ${formatSEK(ar.overdue_60d_ar_sek, true)}`
        : "Ingen AR-data",
    },
    {
      id: "trust-freshness",
      label: "Senaste #VER",
      status: freshStatus,
      tone: freshTone,
      line1: decision.ledger_latest_voucher_date
        ? formatDateYYYYMMDD(decision.ledger_latest_voucher_date)
        : "N/A",
      line2: `SIE4 SHA ${decision.sie4_sha256 ? decision.sie4_sha256.slice(0, 8) : "—"}`,
    },
  ];

  return (
    <section
      id="verification-trust-strip"
      aria-label="Verification and Trust Strip"
      className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-5"
    >
      {tiles.map((tile) => {
        const st = toneStyles(tile.tone);
        return (
          <div
            key={tile.id}
            id={tile.id}
            className="ramp-card rounded-xl px-3.5 py-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className={`h-2 w-2 shrink-0 rounded-full ${st.dot}`} />
                <span className="truncate text-[11px] font-medium text-zinc-600">
                  {tile.label}
                </span>
              </div>
              <span
                className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${st.pill}`}
              >
                {tile.status}
              </span>
            </div>
            <div className="mt-1.5 truncate font-mono text-xs font-semibold text-[#111111] tabular-nums">
              {tile.line1}
            </div>
            <div className="mt-0.5 truncate font-mono text-[10px] text-zinc-500 tabular-nums">
              {tile.line2}
            </div>
          </div>
        );
      })}
    </section>
  );
}
