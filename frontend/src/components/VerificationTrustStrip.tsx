"use client";

import React from "react";
import {
  AlertOctagon,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Fingerprint,
  Landmark,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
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

function toneClasses(tone: TileTone): { border: string; badge: string; icon: string } {
  switch (tone) {
    case "ok":
      return {
        border: "border-emerald-500/35 bg-emerald-950/15",
        badge: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
        icon: "text-emerald-400",
      };
    case "warn":
      return {
        border: "border-amber-500/35 bg-amber-950/15",
        badge: "border-amber-500/40 bg-amber-500/15 text-amber-300",
        icon: "text-amber-400",
      };
    case "fail":
      return {
        border: "border-rose-500/45 bg-rose-950/20",
        badge: "border-rose-500/45 bg-rose-500/15 text-rose-300",
        icon: "text-rose-400",
      };
    default:
      return {
        border: "border-[#1E293B] bg-[#0F151D]",
        badge: "border-slate-600/50 bg-slate-800/60 text-slate-300",
        icon: "text-slate-400",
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
      ? "OBEHÖRIG / KO"
      : sigAuth === "JOINT_SIGNATORY"
      ? "TVÅ I FÖRENING"
      : sigAuth === "SOLE_SIGNATORY"
      ? "VERIFIERAD"
      : "EJ KONTROLLERAD";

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
      ? "CLEAR · GODKÄND"
      : kyc.pep_exposed
      ? "PEP · GRANSKA"
      : kyc.sanctions_screen_status
    : "EJ INSKICKAD";

  // 3. Open Banking PSD2 vs BAS 1930
  const psd2Tone: TileTone = recon.tampering_suspected
    ? "fail"
    : recon.status === "DISCREPANCY_WARNING"
    ? "warn"
    : recon.status === "MATCHED"
    ? "ok"
    : "warn";
  const psd2Status = recon.tampering_suspected
    ? "MISMATCH · KO"
    : recon.status === "MATCHED"
    ? `MATCHAD (${psd2?.bank_name || "PSD2"})`
    : recon.status === "DISCREPANCY_WARNING"
    ? "AVVIKELSE"
    : "EJ VERIFIERAD";

  // 4. UC / Skatteverket & AR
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
      ? "SAKNAR F-SKATT"
      : bureau.payment_remarks_count >= 2
      ? `${bureau.payment_remarks_count} ANMÄRKNINGAR`
      : bureau.company_age_months < 12
      ? `NYTT BOLAG (${bureau.company_age_months}m)`
      : `REN · ${bureau.company_age_months}m`
    : "EJ KONTROLLERAD";

  // 5. Ledger Freshness (Latest #VER)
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
        ? `FÖR GAMMAL (${age}d · KO)`
        : age >= 61
        ? `STALE (${age}d · -15%)`
        : `AKTUELL (${age}d)`
      : "SAKNAR #VER";

  const tiles = [
    {
      id: "trust-bankid",
      label: "BankID & Bolagsverket",
      status: bankIdStatus,
      tone: bankIdTone,
      Icon: Fingerprint,
      line1: signatoryLabelSv(sigAuth),
      line2: application?.applicant_bankid_receipt
        ? `SHA ${application.applicant_bankid_receipt.receipt_sha256.slice(0, 10)}…`
        : "Standalone SIE4",
    },
    {
      id: "trust-kyc",
      label: "KYC / AML",
      status: kycStatus,
      tone: kycTone,
      Icon: UserCheck,
      line1: kyc ? `VH: ${kyc.beneficial_owner_name}` : "Ingen KYC-deklaration",
      line2: kyc
        ? `${kyc.beneficial_owner_ownership_pct.toFixed(0)}% · ${kyc.pep_exposed ? "PEP: Ja" : "PEP: Nej"}`
        : "Krävs i /apply steg 1",
    },
    {
      id: "trust-psd2",
      label: "Open Banking (1930)",
      status: psd2Status,
      tone: psd2Tone,
      Icon: recon.tampering_suspected ? ShieldAlert : Landmark,
      line1:
        recon.psd2_balance_sek !== null
          ? `PSD2 ${formatSEK(recon.psd2_balance_sek, true)} vs 1930 ${formatSEK(recon.bas_1930_sek, true)}`
          : `BAS 1930: ${formatSEK(recon.bas_1930_sek, true)}`,
      line2:
        recon.shortfall_pct !== null && recon.shortfall_sek > 0
          ? `Avvikelse: -${formatSEK(recon.shortfall_sek, true)} (-${recon.shortfall_pct.toFixed(1)}%)`
          : psd2
          ? `90d nettoflöde: ${psd2.net_inflow_90d_sek >= 0 ? "+" : ""}${formatSEK(psd2.net_inflow_90d_sek, true)}`
          : "Ej kopplad till bank",
    },
    {
      id: "trust-bureau",
      label: "UC / Skatteverket",
      status: bureauStatus,
      tone: bureauTone,
      Icon: bureauFail ? AlertOctagon : bureauWarn ? AlertTriangle : ShieldCheck,
      line1: bureau
        ? `F-skatt: ${bureau.f_skatt_active ? "Ja" : "NEJ"} · Moms: ${bureau.vat_registered ? "Ja" : "NEJ"} · Anm: ${bureau.payment_remarks_count}`
        : "Extern upplysning saknas",
      line2: ar
        ? `Kundkonc: ${ar.top_customer_share_pct.toFixed(0)}% · >60d AR: ${formatSEK(ar.overdue_60d_ar_sek, true)}`
        : "Ingen AR-reskontra",
    },
    {
      id: "trust-freshness",
      label: "Ledger Freshness (#VER)",
      status: freshStatus,
      tone: freshTone,
      Icon: CalendarClock,
      line1: `Senaste #VER: ${decision.ledger_latest_voucher_date ? formatDateYYYYMMDD(decision.ledger_latest_voucher_date) : "N/A"}`,
      line2: `Policy v${decision.policy_version} · SHA ${decision.sie4_sha256 ? decision.sie4_sha256.slice(0, 8) : "—"}`,
    },
  ];

  return (
    <section
      id="verification-trust-strip"
      aria-label="Verification and Trust Strip"
      className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5"
    >
      {tiles.map((tile) => {
        const cls = toneClasses(tile.tone);
        const TileIcon = tile.Icon;
        return (
          <div
            key={tile.id}
            id={tile.id}
            className={`rounded-md border px-3 py-2 transition-colors ${cls.border}`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <div className="flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-slate-300">
                <TileIcon className={`h-3.5 w-3.5 shrink-0 ${cls.icon}`} />
                <span className="truncate">{tile.label}</span>
              </div>
              <span
                className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[9px] font-bold tracking-wider ${cls.badge}`}
              >
                {tile.status}
              </span>
            </div>
            <div className="mt-1.5 truncate font-mono text-[11px] font-semibold text-slate-100 tabular-nums">
              {tile.line1}
            </div>
            <div className="mt-0.5 truncate font-mono text-[10px] text-slate-400 tabular-nums">
              {tile.line2}
            </div>
          </div>
        );
      })}
    </section>
  );
}
