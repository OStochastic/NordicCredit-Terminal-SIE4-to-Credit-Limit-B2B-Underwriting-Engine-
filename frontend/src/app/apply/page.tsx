"use client";

import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileSignature,
  Fingerprint,
  Globe,
  Landmark,
  Lock,
  QrCode,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
  UploadCloud,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import { NordicCreditMark } from "@/components/TerminalHeader";
import {
  ApplicantPublicStatus,
  FortnoxAuthUrlResponse,
  ProductType,
  SandboxProfileId,
  acceptCounterOffer,
  authorizeApplicationFortnoxSandbox,
  connectApplicationPSD2,
  createCreditApplication,
  formatSEK,
  getApplicantPublicStatus,
  getApplicationFortnoxAuthUrl,
  productLabelSv,
  signContractWithBankID,
  signatoryLabelSv,
  submitApplicationKYC,
  uploadApplicationSIE4,
  verifyUpfrontBankID,
} from "@/lib/api";

type WizardStep = 1 | 2 | 3 | 4;
type Lang = "sv" | "en";

const PRODUCT_OPTIONS: {
  id: ProductType;
  titleSv: string;
  titleEn: string;
  descSv: string;
  descEn: string;
  formulaHint: string;
}[] = [
  {
    id: "CORPORATE_CARD",
    titleSv: "Företagskort",
    titleEn: "Corporate Card",
    descSv: "30 dagars kredit för teamutlägg & molntjänster",
    descEn: "30-day billing for team spend & cloud tools",
    formulaHint: "min(25% oms, 35% kassa, 40% EK)",
  },
  {
    id: "CREDIT_LINE",
    titleSv: "Rörelsekredit",
    titleEn: "Credit Line",
    descSv: "Flexibelt rörelsekapital kopplat till EBITDA",
    descEn: "Flexible working capital anchored to EBITDA",
    formulaHint: "min(35% oms, 50% EK, 2,5x EBITDA)",
  },
  {
    id: "INVOICE_CREDIT",
    titleSv: "Fakturakredit",
    titleEn: "Invoice Credit",
    descSv: "Likviditet mot godkända kundfordringar (1510)",
    descEn: "Liquidity against eligible AR invoices (1510)",
    formulaHint: "min(75% AR 1510, 50% oms, 60% EK)",
  },
];

const SANDBOX_COMPANIES: {
  id: SandboxProfileId;
  name: string;
  orgNr: string;
  summarySv: string;
  summaryEn: string;
  badge: string;
}[] = [
  {
    id: "healthy_saas",
    name: "NordicFlow SaaS AB",
    orgNr: "559214-8821",
    summarySv: "Soliditet ~58% · PSD2 matchar 1930 · Ensam firmatecknare",
    summaryEn: "Solidity ~58% · PSD2 matches 1930 · Sole Signatory",
    badge: "APPROVED · AA",
  },
  {
    id: "liquidity_strain",
    name: "SveaBygg Entreprenad AB",
    orgNr: "556842-3190",
    summarySv: "Två i förening (Joint Signatory) · 58% kundkoncentration · 285k >60d AR",
    summaryEn: "Joint Signatory · 58% customer concentration · 285k >60d AR",
    badge: "REVIEW · B",
  },
  {
    id: "tax_kbr_distress",
    name: "SnabbHandel Retail AB",
    orgNr: "559103-7745",
    summarySv: "KBR-utlösning (ABL 25:13) · Obetalda 1630-skatter · Kronofogden",
    summaryEn: "ABL 25:13 KBR breach · Unpaid 1630 tax · Kronofogden arrears",
    badge: "DECLINED · D",
  },
  {
    id: "fraud_cash_mismatch",
    name: "SkuggTech Konsult AB",
    orgNr: "559418-6602",
    summarySv: "Stark SIE4 på papperet — avslöjas av PSD2 1930-mismatch & 1680-lån",
    summaryEn: "Healthy SIE4 on paper — caught by PSD2 mismatch & ABL 21:1 loan (1680)",
    badge: "FRAUD KO · D",
  },
];

const BANKID_PERSONAS = [
  {
    label: "Karin Lindström — NordicFlow (Ensam firmatecknare)",
    name: "Karin Lindström",
    pnr: "19820415-4120",
    orgNr: "559214-8821",
    company: "NordicFlow SaaS AB",
  },
  {
    label: "Henrik Sjöberg — SveaBygg (Två i förening #1)",
    name: "Henrik Sjöberg",
    pnr: "19771108-6315",
    orgNr: "556842-3190",
    company: "SveaBygg Entreprenad AB",
  },
  {
    label: "Eva Holm — SveaBygg (Två i förening #2 / Medsignering)",
    name: "Eva Holm",
    pnr: "19750519-4822",
    orgNr: "556842-3190",
    company: "SveaBygg Entreprenad AB",
  },
  {
    label: "Viktor Lind — SkuggTech (Bedrägeritest · Ensam firmatecknare)",
    name: "Viktor Lind",
    pnr: "19890311-5513",
    orgNr: "559418-6602",
    company: "SkuggTech Konsult AB",
  },
  {
    label: "Obehörig Företrädare (Ej firmatecknare -> KO)",
    name: "Obehörig Företrädare",
    pnr: "19990101-0000",
    orgNr: "559214-8821",
    company: "NordicFlow SaaS AB",
  },
];

function deriveStepFromStatus(status: ApplicantPublicStatus): WizardStep {
  if (status.status === "DRAFT_KYC") return 2;
  if (status.status === "AWAITING_DATA") return 3;
  return 4;
}

function MatteCardShowcase({
  companyName,
  orgNr,
  productType,
  limitSek,
  step,
  publicStatus,
}: {
  companyName: string;
  orgNr: string;
  productType: ProductType;
  limitSek: number;
  step: WizardStep;
  publicStatus: ApplicantPublicStatus | null;
}) {
  const status1 = publicStatus?.psd2_verified
    ? { label: `PSD2 1930 VERIFIED (${publicStatus.psd2_bank_name || "BANK"})`, dot: "bg-emerald-500" }
    : step >= 3
    ? { label: "CHECKING BAS 1930", dot: "bg-amber-500" }
    : { label: "BAS 1930 READY", dot: "bg-zinc-400" };

  const status2 =
    publicStatus?.preliminary_verdict === "DECLINED"
      ? { label: "POLICY KO DETECTED", dot: "bg-rose-500" }
      : publicStatus?.bankid_upfront_verified && publicStatus?.kyc_completed
      ? { label: "BANKID & ABL 25:13 OK", dot: "bg-emerald-500" }
      : { label: "ABL 25:13 & BANKID", dot: "bg-emerald-500" };

  const status3 =
    publicStatus?.status === "ACTIVE_SIGNED"
      ? { label: "ACTIVE · SIGNED", dot: "bg-emerald-500" }
      : publicStatus?.status === "APPROVED_AWAITING_SIGNATURE" ||
        publicStatus?.status === "AWAITING_CO_SIGNER"
      ? { label: "READY FOR BANKID SIGN", dot: "bg-[#111111]" }
      : { label: "ROUTED FOR APPROVAL", dot: "bg-amber-500" };

  const cardTag =
    productType === "INVOICE_CREDIT"
      ? "INVOICE CREDIT"
      : productType === "CREDIT_LINE"
      ? "CREDIT LINE"
      : "CORPORATE CARD";

  return (
    <div className="rounded-2xl border border-zinc-200 bg-[#F5F5F4] p-5 sm:p-6">
      <div className="flex items-center justify-between gap-2 pb-4">
        <span className="font-mono text-[10px] font-semibold uppercase tracking-widest text-zinc-500">
          Live Credit Preview
        </span>
        <span className="rounded-full border border-zinc-200 bg-white px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#111111]">
          {cardTag}
        </span>
      </div>

      {/* Matte-Black Textured Corporate Card */}
      <div className="ramp-card-matte relative mx-auto aspect-[1.586/1] w-full max-w-[380px] overflow-hidden rounded-2xl p-5 sm:p-6 text-white flex flex-col justify-between">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded bg-[#E4F629] text-[#111111]">
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M3 12.5L10.8 3.5H13.5L5.7 12.5H3Z" fill="currentColor" />
                <circle cx="11.5" cy="11.5" r="1.7" fill="currentColor" />
              </svg>
            </span>
            <span className="text-sm font-semibold tracking-[-0.02em] text-white">
              NordicCredit
            </span>
          </div>
          <span className="font-mono text-[10px] uppercase tracking-widest text-zinc-400">
            SE · B2B
          </span>
        </div>

        {/* Minimalist EMV metallic chip + dynamic limit */}
        <div className="flex items-end justify-between gap-3">
          <div>
            <div className="h-7 w-10 rounded-md border border-zinc-600/80 bg-gradient-to-br from-zinc-400 via-zinc-300 to-zinc-500 opacity-90" />
            <div className="mt-3 font-mono text-[10px] uppercase tracking-widest text-zinc-400">
              {publicStatus?.final_approved_limit_sek !== null &&
              publicStatus?.final_approved_limit_sek !== undefined
                ? "Beviljad limit"
                : "Månadslimit"}
            </div>
            <div className="font-mono text-lg sm:text-xl font-bold tracking-tight text-white tabular-nums">
              {formatSEK(limitSek)}
            </div>
          </div>

          <div className="text-right min-w-0">
            <div className="truncate text-xs font-medium text-zinc-200 max-w-[160px]">
              {companyName || "Ditt Aktiebolag AB"}
            </div>
            <div className="font-mono text-[10px] text-zinc-400 tabular-nums">
              {orgNr || "55XXXX-XXXX"}
            </div>
          </div>
        </div>
      </div>

      {/* 3 Floating White Micro-Status Cards (Ramp Signature Detail) */}
      <div className="mt-5 flex flex-wrap gap-2">
        {[status1, status2, status3].map((chip) => (
          <div
            key={chip.label}
            className="inline-flex items-center gap-2 rounded-xl border border-zinc-200 bg-white px-3 py-2 shadow-sm"
          >
            <span className={`h-2 w-2 shrink-0 rounded-full ${chip.dot}`} />
            <span className="font-mono text-[10px] font-semibold tracking-wide text-[#111111] whitespace-nowrap">
              {chip.label}
            </span>
          </div>
        ))}
      </div>

      {/* Deterministic Underwriting Trust Summary */}
      <div className="mt-4 rounded-xl border border-zinc-200 bg-white p-3.5 text-xs text-zinc-600">
        <div className="flex items-center justify-between font-mono text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
          <span>Institutionell kontroll</span>
          <span>Policy 2026.2</span>
        </div>
        <ul className="mt-2 space-y-1.5 text-[11px] text-zinc-600">
          <li className="flex items-center gap-2">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#065F46]" />
            <span>Bolagsverket firmateckningskontroll (Ensam / Två i förening)</span>
          </li>
          <li className="flex items-center gap-2">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#065F46]" />
            <span>Open Banking PSD2 avstämning mot BAS 1930 Kassa &amp; Bank</span>
          </li>
          <li className="flex items-center gap-2">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#065F46]" />
            <span>100 % deterministisk BAS-motor utan LLM-gissningar</span>
          </li>
        </ul>
      </div>
    </div>
  );
}

function ApplyPortalContent() {
  const searchParams = useSearchParams();
  const urlAppId = searchParams.get("application_id");

  const [lang, setLang] = useState<Lang>("sv");
  const [step, setStep] = useState<WizardStep>(1);
  const [applicationId, setApplicationId] = useState<string | null>(urlAppId);
  const [publicStatus, setPublicStatus] = useState<ApplicantPublicStatus | null>(null);
  const [lookupInput, setLookupInput] = useState("");

  // Step 1 state
  const [productType, setProductType] = useState<ProductType>("CORPORATE_CARD");
  const [requestedLimit, setRequestedLimit] = useState<number>(250_000);
  const [applicantName, setApplicantName] = useState("");
  const [applicantRole, setApplicantRole] = useState("VD / Firmatecknare");
  const [applicantEmail, setApplicantEmail] = useState("");
  const [applicantPhone, setApplicantPhone] = useState("");
  const [companyNameInput, setCompanyNameInput] = useState("");
  const [orgNrInput, setOrgNrInput] = useState("");
  const [purpose, setPurpose] = useState("");
  const [consentAccepted, setConsentAccepted] = useState(true);

  // Step 2 (Upfront BankID & KYC/AML) state
  const [bankIdModalMode, setBankIdModalMode] = useState<"UPFRONT" | "CONTRACT" | null>(null);
  const [bankIdMethod, setBankIdMethod] = useState<"QR_CODE" | "SAME_DEVICE">("QR_CODE");
  const [bankIdSignerName, setBankIdSignerName] = useState("Karin Lindström");
  const [bankIdPnr, setBankIdPnr] = useState("19820415-4120");
  const [bankIdOrgNr, setBankIdOrgNr] = useState("559214-8821");
  const [bankIdCompany, setBankIdCompany] = useState("NordicFlow SaaS AB");

  const [uboName, setUboName] = useState("");
  const [uboPct, setUboPct] = useState<number>(100);
  const [pepExposed, setPepExposed] = useState(false);
  const [pepDetails, setPepDetails] = useState("");
  const [sourceOfFunds, setSourceOfFunds] = useState("Löpande rörelseintäkter (B2B)");

  // Step 3 (PSD2 + Fortnox OAuth + Manual SIE4) state
  const [selectedBank, setSelectedBank] = useState("SEB");
  const [sandboxDialogOpen, setSandboxDialogOpen] = useState(false);
  const [authPreview, setAuthPreview] = useState<FortnoxAuthUrlResponse | null>(null);
  const [selectedSandboxCompany, setSelectedSandboxCompany] =
    useState<SandboxProfileId>("healthy_saas");

  const [submitting, setSubmitting] = useState(false);
  const [connectingPsd2, setConnectingPsd2] = useState(false);
  const [connectingFortnox, setConnectingFortnox] = useState(false);
  const [uploadingSie, setUploadingSie] = useState(false);
  const [signingBankId, setSigningBankId] = useState(false);
  const [refreshingStatus, setRefreshingStatus] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadApplicationStatus = useCallback(
    async (id: string) => {
      setRefreshingStatus(true);
      setError(null);
      try {
        const status = await getApplicantPublicStatus(id);
        setApplicationId(status.application_id);
        setPublicStatus(status);
        setStep(deriveStepFromStatus(status));

        if (status.status === "AWAITING_CO_SIGNER") {
          setBankIdSignerName("Eva Holm");
          setBankIdPnr("19750519-4822");
        } else {
          setBankIdSignerName(status.applicant_name || "Karin Lindström");
        }
        if (status.org_nr) setBankIdOrgNr(status.org_nr);
        if (status.company_name) setBankIdCompany(status.company_name);
        if (!uboName && status.applicant_name) setUboName(status.applicant_name);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Kunde inte hämta ansökningsstatus.");
      } finally {
        setRefreshingStatus(false);
      }
    },
    [uboName]
  );

  useEffect(() => {
    if (urlAppId) {
      void loadApplicationStatus(urlAppId);
    }
  }, [urlAppId, loadApplicationStatus]);

  const handleSubmitStep1 = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!applicantName.trim() || !applicantEmail.trim()) {
      setError(
        lang === "sv"
          ? "Ange både kontaktperson och företags-e-post."
          : "Please enter both applicant name and work email."
      );
      return;
    }
    if (!consentAccepted) {
      setError(
        lang === "sv"
          ? "Samtycke till BankID, KYC/AML och bokföringsinhämtning krävs."
          : "Consent for BankID, KYC/AML, and accounting ingestion is required."
      );
      return;
    }

    setSubmitting(true);
    try {
      const created = await createCreditApplication({
        applicant_name: applicantName.trim(),
        applicant_email: applicantEmail.trim(),
        applicant_phone: applicantPhone.trim(),
        applicant_role: applicantRole.trim(),
        company_name: companyNameInput.trim(),
        org_nr: orgNrInput.trim(),
        product_type: productType,
        requested_limit_sek: requestedLimit,
        purpose: purpose.trim(),
        consent_accepted: true,
      });
      setApplicationId(created.application_id);
      setBankIdSignerName(applicantName.trim());
      setUboName(applicantName.trim());
      if (orgNrInput.trim()) setBankIdOrgNr(orgNrInput.trim());
      if (companyNameInput.trim()) setBankIdCompany(companyNameInput.trim());
      await loadApplicationStatus(created.application_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kunde inte skapa kreditansökan.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmBankIDModal = async () => {
    if (!applicationId || !bankIdModalMode) return;
    setSigningBankId(true);
    setError(null);
    try {
      if (bankIdModalMode === "UPFRONT") {
        await verifyUpfrontBankID(applicationId, {
          signer_name: bankIdSignerName.trim(),
          personal_number: bankIdPnr.trim(),
          auth_method: bankIdMethod,
          org_nr: bankIdOrgNr.trim(),
          company_name: bankIdCompany.trim(),
        });
      } else {
        await signContractWithBankID(applicationId, {
          signer_name: bankIdSignerName.trim(),
          personal_number: bankIdPnr.trim(),
          auth_method: bankIdMethod,
        });
      }
      setBankIdModalMode(null);
      await loadApplicationStatus(applicationId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "BankID-verifiering misslyckades.");
    } finally {
      setSigningBankId(false);
    }
  };

  const handleSubmitKYC = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!applicationId) return;
    if (!uboName.trim()) {
      setError(lang === "sv" ? "Ange verklig huvudman." : "Enter beneficial owner name.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await submitApplicationKYC(applicationId, {
        beneficial_owner_name: uboName.trim(),
        beneficial_owner_ownership_pct: uboPct,
        pep_exposed: pepExposed,
        pep_details: pepDetails.trim(),
        source_of_funds: sourceOfFunds.trim(),
        credit_purpose: purpose.trim() || publicStatus?.purpose || "",
      });
      await loadApplicationStatus(applicationId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kunde inte spara KYC/AML.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleConnectPSD2 = async () => {
    if (!applicationId) return;
    setConnectingPsd2(true);
    setError(null);
    try {
      await connectApplicationPSD2(applicationId, {
        bank_name: selectedBank,
        sandbox_profile: selectedSandboxCompany,
      });
      await loadApplicationStatus(applicationId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Open Banking PSD2 misslyckades.");
    } finally {
      setConnectingPsd2(false);
    }
  };

  const handleFortnoxLoginClick = async () => {
    if (!applicationId) return;
    setConnectingFortnox(true);
    setError(null);
    try {
      const auth = await getApplicationFortnoxAuthUrl(applicationId);
      if (auth.fortnox_mode === "live_oauth2") {
        window.location.href = auth.auth_url;
        return;
      }
      setAuthPreview(auth);
      setSandboxDialogOpen(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kunde inte initiera Fortnox-inloggning.");
    } finally {
      setConnectingFortnox(false);
    }
  };

  const handleConfirmFortnoxSandbox = async () => {
    if (!applicationId) return;
    setConnectingFortnox(true);
    setError(null);
    try {
      await authorizeApplicationFortnoxSandbox(applicationId, selectedSandboxCompany);
      setSandboxDialogOpen(false);
      await loadApplicationStatus(applicationId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fortnox-autentisering misslyckades.");
    } finally {
      setConnectingFortnox(false);
    }
  };

  const handleManualSieUpload = async (files: FileList | null) => {
    if (!applicationId || !files || files.length === 0) return;
    setUploadingSie(true);
    setError(null);
    try {
      await uploadApplicationSIE4(applicationId, files[0]);
      await loadApplicationStatus(applicationId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kunde inte läsa SIE4-fil.");
    } finally {
      setUploadingSie(false);
    }
  };

  const handleAcceptCounterOffer = async () => {
    if (!applicationId) return;
    setSubmitting(true);
    setError(null);
    try {
      await acceptCounterOffer(applicationId);
      await loadApplicationStatus(applicationId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kunde inte acceptera motbud.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetNewApplication = () => {
    setApplicationId(null);
    setPublicStatus(null);
    setStep(1);
    setError(null);
    setApplicantName("");
    setApplicantEmail("");
    setApplicantPhone("");
    setCompanyNameInput("");
    setOrgNrInput("");
    setPurpose("");
    setUboName("");
  };

  const handleLookupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = lookupInput.trim().toUpperCase();
    if (!cleaned) return;
    void loadApplicationStatus(cleaned);
  };

  const t = (sv: string, en: string) => (lang === "sv" ? sv : en);

  const previewLimit =
    publicStatus?.final_approved_limit_sek ??
    publicStatus?.indicative_limit_sek ??
    publicStatus?.requested_limit_sek ??
    requestedLimit;

  const previewCompany = publicStatus?.company_name || companyNameInput || "Ditt Aktiebolag AB";
  const previewOrgNr = publicStatus?.org_nr || orgNrInput || "55XXXX-XXXX";
  const previewProduct = publicStatus?.product_type || productType;

  return (
    <div className="min-h-screen bg-white text-[#111111]">
      {/* Shared Ramp Obsidian Top Announcement Bar */}
      <header className="sticky top-0 z-30">
        <div className="bg-[#111111] text-white">
          <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-3 px-4 py-1.5 text-[11px] sm:text-xs">
            <div className="flex items-center gap-2 min-w-0 truncate text-zinc-300">
              <span className="font-mono font-semibold text-[#E4F629] shrink-0">Policy 2026.2</span>
              <span className="hidden sm:inline text-zinc-600">·</span>
              <span className="hidden sm:inline truncate">BankID + Open Banking PSD2 + Fortnox OAuth2</span>
            </div>
            <Link
              href={applicationId ? `/?application_id=${encodeURIComponent(applicationId)}` : "/"}
              className="shrink-0 font-medium text-white underline-offset-4 hover:text-[#E4F629] hover:underline whitespace-nowrap"
            >
              Handläggarterminal →
            </Link>
          </div>
        </div>

        {/* Sticky White Navbar */}
        <div className="border-b border-zinc-200 bg-white/95 backdrop-blur">
          <div className="mx-auto flex h-16 max-w-[1280px] items-center justify-between gap-3 px-4">
            <Link href="/apply" className="min-w-0">
              <NordicCreditMark subtitle={t("Kundportal", "Credit Portal")} />
            </Link>

            <div className="flex items-center gap-2 shrink-0">
              <button
                id="lang-toggle-btn"
                type="button"
                onClick={() => setLang((prev) => (prev === "sv" ? "en" : "sv"))}
                className="ramp-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-mono text-[11px]"
              >
                <Globe className="h-3.5 w-3.5 text-zinc-500" />
                <span>{lang === "sv" ? "SV" : "EN"}</span>
              </button>

              <form onSubmit={handleLookupSubmit} className="hidden md:flex items-center">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-zinc-400" />
                  <input
                    id="lookup-application-input"
                    type="text"
                    value={lookupInput}
                    onChange={(e) => setLookupInput(e.target.value)}
                    placeholder="APP-2026-SB02"
                    className="w-36 rounded-l-lg border border-zinc-300 bg-white py-1.5 pl-8 pr-2 font-mono text-[11px] text-[#111111] placeholder:text-zinc-400 focus:border-[#111111] focus:outline-none"
                  />
                </div>
                <button
                  id="lookup-application-btn"
                  type="submit"
                  className="rounded-r-lg border border-l-0 border-zinc-300 bg-[#F7F7F5] px-2.5 py-1.5 font-mono text-[11px] font-medium text-zinc-700 hover:bg-zinc-200/70"
                >
                  Status
                </button>
              </form>

              <Link
                id="nav-to-officer-terminal"
                href={applicationId ? `/?application_id=${encodeURIComponent(applicationId)}` : "/"}
                className="ramp-btn-secondary inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs whitespace-nowrap"
              >
                <span>{t("Terminal", "Terminal")}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        </div>
      </header>

      {/* Ramp Dot-Grid Hero + Split Onboarding Canvas */}
      <div className="ramp-dot-grid border-b border-zinc-200">
        <main className="mx-auto max-w-[1280px] px-4 py-8 sm:py-12 pb-20">
          {/* Hero Headline */}
          <div className="max-w-3xl">
            <h1 className="text-2xl sm:text-4xl font-semibold tracking-[-0.03em] leading-[1.12] text-[#111111]">
              {t(
                "Företagskort och rörelsekredit – verifierat direkt via Fortnox.",
                "Corporate cards and working capital — verified directly via Fortnox."
              )}
            </h1>
            <p className="mt-3 text-sm sm:text-base text-zinc-600 leading-relaxed">
              {t(
                "Ingen manuell PDF-hantering. Anslut BankID, Open Banking (PSD2) och Fortnox så beräknar vår deterministiska BAS-motor er månadslimit på sekunder.",
                "Zero manual PDFs. Connect BankID, Open Banking (PSD2), and Fortnox for an instant deterministic BAS-verified credit limit."
              )}
            </p>
          </div>

          {/* 4-Step Progress Bar */}
          <div className="mt-6 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              { num: 1, title: t("1. Uppgifter", "1. Details") },
              { num: 2, title: t("2. BankID & KYC", "2. BankID & KYC") },
              { num: 3, title: t("3. Bokföring & Bank", "3. Fortnox & Bank") },
              { num: 4, title: t("4. Limit & Signering", "4. Limit & Signing") },
            ].map((item) => {
              const isCurrent = step === item.num;
              const isDone = step > item.num;
              return (
                <div
                  key={item.num}
                  className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium transition-colors ${
                    isCurrent
                      ? "border-[#111111] bg-[#111111] text-white"
                      : isDone
                      ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]"
                      : "border-zinc-200 bg-white text-zinc-500"
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    {isDone && <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />}
                    <span className="truncate">{item.title}</span>
                  </div>
                </div>
              );
            })}
          </div>

          {error && (
            <div
              role="alert"
              className="mt-5 flex items-center gap-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]"
            >
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Split Workspace: Active Wizard Card (7 cols) + Matte-Black Card Preview (5 cols) */}
          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
            <div className="lg:col-span-7 min-w-0">
              {/* STEP 1: PRODUCT, LIMIT & DETAILS */}
              {step === 1 && (
                <form
                  id="credit-application-form"
                  onSubmit={handleSubmitStep1}
                  className="ramp-card space-y-6 rounded-2xl p-5 sm:p-6"
                >
                  <div>
                    <label className="mb-2 block text-xs font-semibold text-[#111111]">
                      {t("Välj kreditprodukt", "Select Credit Product")}
                    </label>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                      {PRODUCT_OPTIONS.map((opt) => {
                        const active = productType === opt.id;
                        return (
                          <button
                            key={opt.id}
                            id={`product-opt-${opt.id}`}
                            type="button"
                            onClick={() => setProductType(opt.id)}
                            className={`rounded-xl border p-3.5 text-left transition-all ${
                              active
                                ? "border-[#111111] bg-[#F7F7F5] ring-1 ring-[#111111]"
                                : "border-zinc-200 bg-white hover:border-zinc-300"
                            }`}
                          >
                            <div className="text-xs font-semibold text-[#111111]">
                              {lang === "sv" ? opt.titleSv : opt.titleEn}
                            </div>
                            <p className="mt-1 text-[11px] leading-snug text-zinc-500">
                              {lang === "sv" ? opt.descSv : opt.descEn}
                            </p>
                            <div className="mt-2 font-mono text-[9px] text-zinc-500">
                              {opt.formulaHint}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Requested Limit */}
                  <div className="rounded-xl border border-zinc-200 bg-[#F7F7F5] p-4">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <label
                        htmlFor="requested-limit-slider"
                        className="text-xs font-semibold text-[#111111]"
                      >
                        {t("Önskad månadskreditlimit", "Requested Monthly Limit")}
                      </label>
                      <span
                        id="requested-limit-display"
                        className="font-mono text-2xl font-bold text-[#111111] tabular-nums"
                      >
                        {formatSEK(requestedLimit)}
                      </span>
                    </div>
                    <input
                      id="requested-limit-slider"
                      type="range"
                      min={25_000}
                      max={1_000_000}
                      step={25_000}
                      value={requestedLimit}
                      onChange={(e) => setRequestedLimit(Number(e.target.value))}
                      className="ramp-slider mt-3 w-full"
                    />
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {[50_000, 150_000, 250_000, 500_000, 1_000_000].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setRequestedLimit(preset)}
                          className={`rounded-full border px-2.5 py-1 font-mono text-[10px] font-medium tabular-nums transition-colors ${
                            requestedLimit === preset
                              ? "border-[#111111] bg-[#111111] text-white"
                              : "border-zinc-200 bg-white text-zinc-600 hover:border-zinc-400"
                          }`}
                        >
                          {formatSEK(preset, true)}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Form Inputs */}
                  <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="applicant-name-input"
                        className="mb-1 block text-xs font-medium text-zinc-700"
                      >
                        {t("Kontaktperson / Firmatecknare *", "Applicant / Signatory *")}
                      </label>
                      <input
                        id="applicant-name-input"
                        type="text"
                        required
                        value={applicantName}
                        onChange={(e) => setApplicantName(e.target.value)}
                        placeholder="t.ex. Karin Lindström"
                        className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-[#111111] placeholder:text-zinc-400 focus:border-[#111111] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="applicant-email-input"
                        className="mb-1 block text-xs font-medium text-zinc-700"
                      >
                        {t("Företags-e-post *", "Work Email *")}
                      </label>
                      <input
                        id="applicant-email-input"
                        type="email"
                        required
                        value={applicantEmail}
                        onChange={(e) => setApplicantEmail(e.target.value)}
                        placeholder="namn@bolag.se"
                        className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-[#111111] placeholder:text-zinc-400 focus:border-[#111111] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="company-orgnr-input"
                        className="mb-1 block text-xs font-medium text-zinc-700"
                      >
                        {t("Organisationsnummer", "Swedish Org.nr")}
                      </label>
                      <input
                        id="company-orgnr-input"
                        type="text"
                        value={orgNrInput}
                        onChange={(e) => setOrgNrInput(e.target.value)}
                        placeholder="559214-8821"
                        className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 font-mono text-xs text-[#111111] placeholder:text-zinc-400 focus:border-[#111111] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="company-name-input"
                        className="mb-1 block text-xs font-medium text-zinc-700"
                      >
                        {t("Bolagsnamn (valfritt)", "Company Name (optional)")}
                      </label>
                      <input
                        id="company-name-input"
                        type="text"
                        value={companyNameInput}
                        onChange={(e) => setCompanyNameInput(e.target.value)}
                        placeholder={t("Hämtas från Bolagsverket/Fortnox", "Verified via Fortnox")}
                        className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-[#111111] placeholder:text-zinc-400 focus:border-[#111111] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="applicant-role-input"
                        className="mb-1 block text-xs font-medium text-zinc-700"
                      >
                        {t("Befattning", "Role")}
                      </label>
                      <input
                        id="applicant-role-input"
                        type="text"
                        value={applicantRole}
                        onChange={(e) => setApplicantRole(e.target.value)}
                        className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="applicant-phone-input"
                        className="mb-1 block text-xs font-medium text-zinc-700"
                      >
                        {t("Telefonnummer", "Phone")}
                      </label>
                      <input
                        id="applicant-phone-input"
                        type="tel"
                        value={applicantPhone}
                        onChange={(e) => setApplicantPhone(e.target.value)}
                        placeholder="+46 70 123 45 67"
                        className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-[#111111] placeholder:text-zinc-400 focus:border-[#111111] focus:outline-none"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label
                        htmlFor="purpose-input"
                        className="mb-1 block text-xs font-medium text-zinc-700"
                      >
                        {t("Ändamål med krediten", "Credit Purpose")}
                      </label>
                      <input
                        id="purpose-input"
                        type="text"
                        value={purpose}
                        onChange={(e) => setPurpose(e.target.value)}
                        placeholder={t(
                          "t.ex. Företagskort för säljteam, AWS-hosting och löpande inköp",
                          "e.g. Corporate card for team spend, cloud infrastructure, and working capital"
                        )}
                        className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-[#111111] placeholder:text-zinc-400 focus:border-[#111111] focus:outline-none"
                      />
                    </div>
                  </div>

                  <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-zinc-200 bg-[#F7F7F5] p-3.5 text-xs text-zinc-600">
                    <input
                      id="consent-checkbox"
                      type="checkbox"
                      checked={consentAccepted}
                      onChange={(e) => setConsentAccepted(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-zinc-400 accent-[#111111]"
                    />
                    <span className="leading-relaxed">
                      {t(
                        "Jag samtycker till att NordicCredit inhämtar BankID-verifiering, Bolagsverket-uppgifter, KYC/AML, UC/Skatteverket samt läsbehörighet till Fortnox (SIE4 & kundreskontra) och Open Banking (PSD2).",
                        "I consent to NordicCredit performing BankID verification, Bolagsverket signatory lookup, KYC/AML, UC/Skatteverket checks, and read-only Fortnox + Open Banking PSD2 ingestion."
                      )}
                    </span>
                  </label>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-100 pt-4">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-zinc-500">
                      <Lock className="h-3.5 w-3.5 text-[#065F46]" />
                      {t("Ingen UC-påverkan i steg 1", "Soft pre-check only")}
                    </span>
                    <button
                      id="submit-application-step1-btn"
                      type="submit"
                      disabled={submitting}
                      className="ramp-btn-primary inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm disabled:opacity-50"
                    >
                      <span>
                        {submitting
                          ? t("Skapar ärende...", "Creating...")
                          : t("Fortsätt med Fortnox", "Continue with Fortnox")}
                      </span>
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </div>
                </form>
              )}

              {/* STEP 2: STAGE 1 UPFRONT BANKID + BOLAGSVERKET + KYC/AML */}
              {step === 2 && applicationId && publicStatus && (
                <div id="bankid-kyc-step" className="space-y-4">
                  <div className="ramp-card rounded-2xl p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <span className="font-mono text-[11px] font-semibold text-zinc-500">
                          {applicationId} · DRAFT_KYC
                        </span>
                        <h2 className="mt-1 flex items-center gap-2 text-base font-semibold text-[#111111]">
                          <Fingerprint className="h-4 w-4" />
                          <span>
                            {t(
                              "2A. Legitimera med BankID & Bolagsverket",
                              "2A. Upfront BankID & Bolagsverket Signatory Check"
                            )}
                          </span>
                        </h2>
                        <p className="mt-1 text-xs text-zinc-500">
                          {t(
                            "Kontrollerar firmateckningsrätt (Ensam / Två i förening / Ej behörig) och skapar SHA-256 BankID-kvitto.",
                            "Verifies Bolagsverket signatory authority (Sole / Joint / Unauthorized) and records a SHA-256 BankID receipt."
                          )}
                        </p>
                      </div>

                      {publicStatus.bankid_upfront_verified ? (
                        <span
                          id="upfront-bankid-verified-badge"
                          className="inline-flex items-center gap-1.5 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-1 font-mono text-[11px] font-semibold text-[#065F46]"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          {signatoryLabelSv(publicStatus.signatory_authority)}
                        </span>
                      ) : (
                        <button
                          id="open-upfront-bankid-btn"
                          type="button"
                          onClick={() => setBankIdModalMode("UPFRONT")}
                          className="ramp-btn-primary inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs"
                        >
                          <Fingerprint className="h-4 w-4" />
                          <span>{t("Legitimera med BankID", "Authenticate with BankID")}</span>
                        </button>
                      )}
                    </div>

                    {publicStatus.applicant_bankid_receipt && (
                      <div className="mt-3 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-3 font-mono text-[11px] text-[#065F46]">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span>
                            <strong>{publicStatus.applicant_bankid_receipt.signer_name}</strong> (
                            {publicStatus.applicant_bankid_receipt.personal_number_masked}) ·{" "}
                            {publicStatus.company_name}
                          </span>
                          <span>
                            SHA {publicStatus.applicant_bankid_receipt.receipt_sha256.slice(0, 14)}…
                          </span>
                        </div>
                      </div>
                    )}
                  </div>

                  <form
                    id="kyc-aml-form"
                    onSubmit={handleSubmitKYC}
                    className="ramp-card space-y-4 rounded-2xl p-5"
                  >
                    <div className="flex items-center justify-between">
                      <h2 className="flex items-center gap-2 text-base font-semibold text-[#111111]">
                        <UserCheck className="h-4 w-4" />
                        <span>
                          {t("2B. Kundkännedom (KYC / AML)", "2B. KYC / AML Declaration")}
                        </span>
                      </h2>
                      {publicStatus.kyc_completed && (
                        <span className="rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#065F46]">
                          KYC KLAR
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor="kyc-ubo-name"
                          className="mb-1 block text-xs font-medium text-zinc-700"
                        >
                          {t("Verklig huvudman (UBO) *", "Beneficial Owner *")}
                        </label>
                        <input
                          id="kyc-ubo-name"
                          type="text"
                          required
                          value={uboName}
                          onChange={(e) => setUboName(e.target.value)}
                          placeholder="t.ex. Karin Lindström"
                          className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="kyc-ubo-pct"
                          className="mb-1 block text-xs font-medium text-zinc-700"
                        >
                          {t("Ägarandel (%)", "Ownership (%)")}
                        </label>
                        <input
                          id="kyc-ubo-pct"
                          type="number"
                          min={0}
                          max={100}
                          value={uboPct}
                          onChange={(e) => setUboPct(Number(e.target.value))}
                          className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 font-mono text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label
                          htmlFor="kyc-source-funds"
                          className="mb-1 block text-xs font-medium text-zinc-700"
                        >
                          {t("Medlens ursprung", "Primary Source of Funds")}
                        </label>
                        <input
                          id="kyc-source-funds"
                          type="text"
                          required
                          value={sourceOfFunds}
                          onChange={(e) => setSourceOfFunds(e.target.value)}
                          className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-[#111111] focus:border-[#111111] focus:outline-none"
                        />
                      </div>
                    </div>

                    <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-zinc-200 bg-[#F7F7F5] px-3.5 py-2.5 text-xs text-zinc-700">
                      <input
                        id="kyc-pep-checkbox"
                        type="checkbox"
                        checked={pepExposed}
                        onChange={(e) => setPepExposed(e.target.checked)}
                        className="h-4 w-4 accent-[#111111]"
                      />
                      <span>
                        {t(
                          "Person i politiskt utsatt ställning (PEP) eller familjemedlem",
                          "Politically Exposed Person (PEP) or close associate"
                        )}
                      </span>
                    </label>

                    {pepExposed && (
                      <input
                        type="text"
                        value={pepDetails}
                        onChange={(e) => setPepDetails(e.target.value)}
                        placeholder={t("Ange PEP-roll och land", "Specify PEP role and country")}
                        className="w-full rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs text-[#111111] focus:outline-none"
                      />
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-100 pt-3">
                      <span className="text-[11px] text-zinc-500">
                        {publicStatus.bankid_upfront_verified
                          ? t(
                              "BankID klar — skicka KYC för att gå till Fortnox & PSD2.",
                              "BankID verified — submit KYC to continue."
                            )
                          : t(
                              "Slutför både BankID (2A) och KYC (2B) för att gå vidare.",
                              "Complete both BankID (2A) and KYC (2B) to proceed."
                            )}
                      </span>
                      <button
                        id="submit-kyc-btn"
                        type="submit"
                        disabled={submitting}
                        className="ramp-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs disabled:opacity-50"
                      >
                        <span>
                          {submitting
                            ? t("Sparar KYC...", "Saving...")
                            : t("Skicka KYC/AML", "Submit KYC/AML")}
                        </span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {/* STEP 3: OPEN BANKING (PSD2) + FORTNOX OAUTH2 / SIE4 */}
              {step === 3 && applicationId && publicStatus && (
                <div id="fortnox-login-step" className="space-y-4">
                  {/* PSD2 Open Banking */}
                  <div className="ramp-card rounded-2xl p-5">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <span className="font-mono text-[11px] font-semibold text-zinc-500">
                          {applicationId} · BankID + KYC OK
                        </span>
                        <h2 className="mt-1 flex items-center gap-2 text-base font-semibold text-[#111111]">
                          <Landmark className="h-4 w-4" />
                          <span>
                            {t("3A. Open Banking (PSD2 — Kassa 1930)", "3A. Open Banking (PSD2)")}
                          </span>
                        </h2>
                        <p className="mt-1 text-xs text-zinc-500">
                          {t(
                            "Verifierar realtidssaldo mot bokfört bankkonto BAS 1930.",
                            "Reconciles live bank balance against BAS 1930 cash."
                          )}
                        </p>
                      </div>

                      {publicStatus.psd2_verified ? (
                        <span
                          id="psd2-verified-badge"
                          className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-1 font-mono text-xs font-semibold text-[#065F46]"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          PSD2 ({publicStatus.psd2_bank_name})
                        </span>
                      ) : (
                        <div className="flex shrink-0 items-center gap-2">
                          <select
                            id="psd2-bank-select"
                            value={selectedBank}
                            onChange={(e) => setSelectedBank(e.target.value)}
                            className="rounded-lg border border-zinc-300 bg-white px-2.5 py-2 font-mono text-xs text-[#111111]"
                          >
                            <option value="SEB">SEB</option>
                            <option value="Handelsbanken">Handelsbanken</option>
                            <option value="Nordea">Nordea</option>
                            <option value="Swedbank">Swedbank</option>
                          </select>
                          <button
                            id="connect-psd2-btn"
                            type="button"
                            disabled={connectingPsd2}
                            onClick={handleConnectPSD2}
                            className="ramp-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold"
                          >
                            {connectingPsd2 ? (
                              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Landmark className="h-3.5 w-3.5" />
                            )}
                            <span>{t("Anslut bank", "Connect Bank")}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Fortnox OAuth2 Primary Card */}
                  <div className="ramp-card rounded-2xl p-6">
                    <div className="rounded-xl border border-zinc-200 bg-[#F7F7F5] p-5">
                      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                        <div className="space-y-1.5">
                          <div className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-[#065F46]">
                            <ShieldCheck className="h-4 w-4" />
                            <span>Fortnox OAuth2 · SIE4 + /3/invoices AR</span>
                          </div>
                          <h3 className="text-base font-semibold text-[#111111]">
                            {t("3B. Logga in med ert Fortnox-konto", "3B. Connect Fortnox OAuth2")}
                          </h3>
                          <p className="text-xs text-zinc-600">
                            {t(
                              "Hämtar huvudbok (SIE4) och kundreskontra (1510) med endast läsbehörighet för omedelbar limitberäkning.",
                              "Reads SIE4 general ledger & AR invoices (read-only) for instant underwriting."
                            )}
                          </p>
                        </div>

                        <button
                          id="applicant-fortnox-login-btn"
                          type="button"
                          disabled={connectingFortnox}
                          onClick={handleFortnoxLoginClick}
                          className="ramp-btn-primary inline-flex shrink-0 items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm disabled:opacity-50"
                        >
                          {connectingFortnox ? (
                            <RefreshCw className="h-4 w-4 animate-spin" />
                          ) : (
                            <ExternalLink className="h-4 w-4" />
                          )}
                          <span>
                            {connectingFortnox
                              ? t("Ansluter...", "Connecting...")
                              : t("Logga in med Fortnox", "Connect Fortnox")}
                          </span>
                        </button>
                      </div>
                    </div>

                    <div className="mt-5 flex flex-col gap-3 border-t border-zinc-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <div className="text-xs font-semibold text-[#111111]">
                          {t("Alternativ: Manuell SIE4 (.se)", "Alternative: Manual SIE4 (.se)")}
                        </div>
                        <p className="mt-0.5 text-[11px] text-zinc-500">
                          {t(
                            "Manuell SIE4 utan PSD2 medför -10 % limitavdrag och manuell prövning.",
                            "Manual SIE4 without PSD2 triggers -10% haircut & manual review."
                          )}
                        </p>
                      </div>
                      <div>
                        <input
                          ref={fileInputRef}
                          id="applicant-sie4-upload-input"
                          type="file"
                          accept=".se,.si,.sie,.txt"
                          className="hidden"
                          onChange={(e) => {
                            void handleManualSieUpload(e.target.files);
                            e.target.value = "";
                          }}
                        />
                        <button
                          id="applicant-sie4-upload-btn"
                          type="button"
                          disabled={uploadingSie}
                          onClick={() => fileInputRef.current?.click()}
                          className="ramp-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs"
                        >
                          {uploadingSie ? (
                            <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <UploadCloud className="h-3.5 w-3.5" />
                          )}
                          <span>{uploadingSie ? "Analyserar..." : t("Ladda upp SIE4", "Upload SIE4")}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* STEP 4: DECISION, COUNTER-OFFER & STAGE 2 BANKID SIGNING */}
              {step === 4 && publicStatus && (
                <div id="applicant-decision-view" className="ramp-card rounded-2xl p-6">
                  {(() => {
                    const s = publicStatus.status;
                    const isGreen =
                      s === "ACTIVE_SIGNED" ||
                      s === "APPROVED_AWAITING_SIGNATURE" ||
                      (s === "UNDER_REVIEW" && publicStatus.preliminary_verdict === "APPROVED");
                    const isRed =
                      s === "DECLINED_FINAL" ||
                      (s === "UNDER_REVIEW" && publicStatus.preliminary_verdict === "DECLINED");

                    const pillCls = isGreen
                      ? "bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]"
                      : isRed
                      ? "bg-[#FEF2F2] text-[#991B1B] border-[#FECACA]"
                      : "bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]";

                    const StatusIcon = isGreen ? CheckCircle2 : isRed ? AlertOctagon : Clock;
                    const displayedLimit =
                      publicStatus.final_approved_limit_sek !== null
                        ? publicStatus.final_approved_limit_sek
                        : publicStatus.indicative_limit_sek;

                    return (
                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span
                            id="applicant-status-badge"
                            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-[11px] font-semibold ${pillCls}`}
                          >
                            <StatusIcon className="h-3.5 w-3.5" />
                            {publicStatus.status}
                          </span>
                          <span className="font-mono text-xs text-zinc-500">
                            {publicStatus.application_id}
                          </span>
                        </div>

                        <h2
                          id="applicant-headline"
                          className="mt-3 text-xl font-semibold tracking-[-0.02em] text-[#111111]"
                        >
                          {lang === "sv"
                            ? publicStatus.customer_headline_sv
                            : publicStatus.customer_headline_en}
                        </h2>
                        <p className="mt-1.5 text-sm leading-relaxed text-zinc-600">
                          {lang === "sv"
                            ? publicStatus.customer_message_sv
                            : publicStatus.customer_message_en}
                        </p>

                        <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
                          <div className="rounded-xl border border-zinc-200 bg-[#F7F7F5] p-3.5">
                            <div className="text-[11px] text-zinc-500">
                              {t("Bolag & Firmateckning", "Company")}
                            </div>
                            <div className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-[#111111]">
                              <Building2 className="h-3.5 w-3.5 text-zinc-500" />
                              <span className="truncate">{publicStatus.company_name || "—"}</span>
                            </div>
                            <div className="mt-0.5 font-mono text-[10px] text-zinc-500">
                              {publicStatus.org_nr} · {signatoryLabelSv(publicStatus.signatory_authority)}
                            </div>
                          </div>

                          <div className="rounded-xl border border-zinc-200 bg-[#F7F7F5] p-3.5">
                            <div className="text-[11px] text-zinc-500">
                              {publicStatus.final_approved_limit_sek !== null
                                ? t("Beviljad limit", "Approved Limit")
                                : t("Indikativ limit", "Indicative Limit")}
                            </div>
                            <div
                              id="applicant-limit-value"
                              className="mt-1 font-mono text-lg font-bold text-[#111111] tabular-nums"
                            >
                              {formatSEK(displayedLimit ?? 0)}
                            </div>
                            <div className="text-[10px] text-zinc-500">
                              {productLabelSv(publicStatus.product_type)}
                            </div>
                          </div>

                          <div className="rounded-xl border border-zinc-200 bg-[#F7F7F5] p-3.5">
                            <div className="text-[11px] text-zinc-500">
                              {t("Begärd limit", "Requested")}
                            </div>
                            <div className="mt-1 font-mono text-base font-semibold text-zinc-700 tabular-nums">
                              {formatSEK(publicStatus.requested_limit_sek)}
                            </div>
                            <div className="text-[10px] text-zinc-500">
                              {publicStatus.applicant_name}
                            </div>
                          </div>
                        </div>

                        {/* Counter-Offer Accept CTA */}
                        {publicStatus.status === "COUNTER_OFFER_PENDING" && (
                          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4">
                            <div className="text-xs text-[#92400E]">
                              <div className="font-semibold">
                                {t("Acceptera kreditkommitténs motbud", "Accept Counter-Offer")}
                              </div>
                              <div className="mt-0.5">
                                {formatSEK(publicStatus.final_approved_limit_sek)}/mån · genererar
                                kreditavtal för BankID-signering.
                              </div>
                            </div>
                            <button
                              id="accept-counter-offer-btn"
                              type="button"
                              disabled={submitting}
                              onClick={handleAcceptCounterOffer}
                              className="ramp-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs"
                            >
                              <CheckCircle2 className="h-4 w-4" />
                              <span>{t("Acceptera & signera", "Accept & Sign")}</span>
                            </button>
                          </div>
                        )}

                        {/* Stage 2: Credit Agreement (Kreditavtal) & Final BankID Signing */}
                        {publicStatus.credit_agreement && (
                          <div
                            id="credit-agreement-card"
                            className="mt-5 rounded-xl border border-zinc-200 bg-[#F7F7F5] p-4"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-zinc-200 pb-3">
                              <div>
                                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#111111]">
                                  <FileSignature className="h-4 w-4" />
                                  <span>
                                    {t("Kreditavtal", "Credit Agreement")} ·{" "}
                                    {publicStatus.credit_agreement.agreement_id}
                                  </span>
                                </div>
                                <div className="mt-0.5 font-mono text-[10px] text-zinc-500 break-all">
                                  SHA-256: {publicStatus.credit_agreement.agreement_sha256}
                                </div>
                              </div>
                              <span className="rounded-full border border-zinc-200 bg-white px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#111111]">
                                {publicStatus.credit_agreement.required_signatures === 2
                                  ? t("Två i förening (2 sign.)", "Joint Signatory (2)")
                                  : t("Ensam firmateckning (1 sign.)", "Sole Signatory (1)")}
                              </span>
                            </div>

                            <p className="mt-3 text-xs leading-relaxed text-zinc-700">
                              {lang === "sv"
                                ? publicStatus.credit_agreement.conditions_sv
                                : publicStatus.credit_agreement.conditions_en}
                            </p>

                            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                              <div className="rounded-xl border border-zinc-200 bg-white p-3 font-mono text-[10px]">
                                <div className="text-zinc-500">
                                  {t("Signatur #1 (Primär)", "Signature #1 (Primary)")}
                                </div>
                                {publicStatus.credit_agreement.primary_signature ? (
                                  <div className="mt-1 text-[#065F46] font-semibold">
                                    ✓ {publicStatus.credit_agreement.primary_signature.signer_name} (
                                    {
                                      publicStatus.credit_agreement.primary_signature
                                        .personal_number_masked
                                    }
                                    )
                                    <div className="text-[9px] font-normal text-zinc-400">
                                      SHA{" "}
                                      {publicStatus.credit_agreement.primary_signature.receipt_sha256.slice(
                                        0,
                                        18
                                      )}
                                      …
                                    </div>
                                  </div>
                                ) : (
                                  <div className="mt-1 text-[#92400E]">
                                    {t("Väntar BankID-signering", "Awaiting BankID")}
                                  </div>
                                )}
                              </div>

                              {publicStatus.credit_agreement.required_signatures === 2 && (
                                <div className="rounded-xl border border-zinc-200 bg-white p-3 font-mono text-[10px]">
                                  <div className="flex items-center gap-1 text-zinc-500">
                                    <Users className="h-3 w-3" />
                                    <span>{t("Signatur #2 (Medsignering)", "Signature #2 (Co-Signer)")}</span>
                                  </div>
                                  {publicStatus.credit_agreement.co_signer_signature ? (
                                    <div className="mt-1 text-[#065F46] font-semibold">
                                      ✓{" "}
                                      {publicStatus.credit_agreement.co_signer_signature.signer_name} (
                                      {
                                        publicStatus.credit_agreement.co_signer_signature
                                          .personal_number_masked
                                      }
                                      )
                                      <div className="text-[9px] font-normal text-zinc-400">
                                        SHA{" "}
                                        {publicStatus.credit_agreement.co_signer_signature.receipt_sha256.slice(
                                          0,
                                          18
                                        )}
                                        …
                                      </div>
                                    </div>
                                  ) : (
                                    <div className="mt-1 text-[#92400E]">
                                      {t("Väntar separat firmatecknare #2", "Awaiting Co-Signer #2")}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>

                            {(publicStatus.status === "APPROVED_AWAITING_SIGNATURE" ||
                              publicStatus.status === "AWAITING_CO_SIGNER") && (
                              <div className="mt-4 flex flex-wrap items-center justify-end border-t border-zinc-200 pt-3">
                                <button
                                  id="open-contract-bankid-btn"
                                  type="button"
                                  onClick={() => setBankIdModalMode("CONTRACT")}
                                  className="ramp-btn-primary inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs"
                                >
                                  <Fingerprint className="h-4 w-4" />
                                  <span>
                                    {publicStatus.status === "AWAITING_CO_SIGNER"
                                      ? t("Medsignera med BankID (2/2)", "Co-Sign with BankID (2/2)")
                                      : t("Signera kreditavtal med BankID", "Sign Agreement with BankID")}
                                  </span>
                                </button>
                              </div>
                            )}
                          </div>
                        )}

                        {/* Highlights */}
                        {(lang === "sv"
                          ? publicStatus.key_highlights_sv
                          : publicStatus.key_highlights_en
                        ).length > 0 && (
                          <div className="mt-4 rounded-xl border border-zinc-200 bg-white p-4">
                            <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                              {t("Kontrollpunkter", "Key Underwriting Highlights")}
                            </div>
                            <ul className="mt-2 space-y-1.5 text-xs text-zinc-700">
                              {(lang === "sv"
                                ? publicStatus.key_highlights_sv
                                : publicStatus.key_highlights_en
                              ).map((item, idx) => (
                                <li key={idx} className="flex items-start gap-2">
                                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#111111]" />
                                  <span>{item}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}

                        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-100 pt-4">
                          <div className="flex items-center gap-2">
                            <button
                              id="refresh-public-status-btn"
                              type="button"
                              disabled={refreshingStatus}
                              onClick={() => void loadApplicationStatus(publicStatus.application_id)}
                              className="ramp-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs"
                            >
                              <RefreshCw
                                className={`h-3.5 w-3.5 ${refreshingStatus ? "animate-spin" : ""}`}
                              />
                              <span>{t("Uppdatera", "Refresh")}</span>
                            </button>
                            <button
                              type="button"
                              onClick={handleResetNewApplication}
                              className="rounded-lg px-3 py-1.5 text-xs font-medium text-zinc-500 hover:bg-zinc-100 hover:text-[#111111]"
                            >
                              {t("Ny ansökan", "New Application")}
                            </button>
                          </div>

                          <Link
                            id="open-in-officer-terminal-btn"
                            href={`/?application_id=${encodeURIComponent(publicStatus.application_id)}`}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#111111] px-3.5 py-2 text-xs font-semibold text-white hover:bg-zinc-800"
                          >
                            <span>{t("Granska i Handläggarterminalen", "Open Officer Terminal")}</span>
                            <ArrowRight className="h-3.5 w-3.5 text-[#E4F629]" />
                          </Link>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>

            {/* Right Column: Matte-Black Corporate Card & Live Micro-Status Preview */}
            <div className="lg:col-span-5 lg:sticky lg:top-[108px]">
              <MatteCardShowcase
                companyName={previewCompany}
                orgNr={previewOrgNr}
                productType={previewProduct}
                limitSek={previewLimit}
                step={step}
                publicStatus={publicStatus}
              />
            </div>
          </div>
        </main>
      </div>

      {/* SANDBOX BANKID MODAL */}
      {bankIdModalMode && (
        <div
          id="bankid-sandbox-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-lg rounded-2xl border border-zinc-200 bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between border-b border-zinc-100 pb-3">
              <div>
                <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                  <Fingerprint className="h-4 w-4 text-[#111111]" />
                  <span>
                    {bankIdModalMode === "UPFRONT"
                      ? t("BankID Steg 1 · Identitet & Bolagsverket", "BankID Stage 1 · Identity")
                      : t("BankID Steg 2 · Bindande Signering", "BankID Stage 2 · Contract Signing")}
                  </span>
                </div>
                <h3 className="mt-1 text-base font-semibold text-[#111111]">
                  {bankIdModalMode === "UPFRONT"
                    ? t("Bekräfta identitet och firmateckningsrätt", "Confirm Identity & Signatory Rule")
                    : publicStatus?.status === "AWAITING_CO_SIGNER"
                    ? t("Medsignering (Firmatecknare #2)", "Co-Signature (Signatory #2)")
                    : t("Signera kreditavtal med Mobilt BankID", "Sign Credit Agreement")}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setBankIdModalMode(null)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-[#111111]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setBankIdMethod("QR_CODE")}
                className={`flex items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-medium ${
                  bankIdMethod === "QR_CODE"
                    ? "border-[#111111] bg-[#111111] text-white"
                    : "border-zinc-200 bg-[#F7F7F5] text-zinc-700"
                }`}
              >
                <QrCode className="h-3.5 w-3.5" />
                <span>Mobilt BankID (QR)</span>
              </button>
              <button
                type="button"
                onClick={() => setBankIdMethod("SAME_DEVICE")}
                className={`flex items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-medium ${
                  bankIdMethod === "SAME_DEVICE"
                    ? "border-[#111111] bg-[#111111] text-white"
                    : "border-zinc-200 bg-[#F7F7F5] text-zinc-700"
                }`}
              >
                <Smartphone className="h-3.5 w-3.5" />
                <span>På denna enhet</span>
              </button>
            </div>

            {bankIdMethod === "QR_CODE" && (
              <div className="mt-3 flex items-center gap-4 rounded-xl border border-zinc-200 bg-[#F7F7F5] p-3.5">
                <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-lg border border-zinc-200 bg-white p-1.5 text-[#111111]">
                  <QrCode className="h-12 w-12" />
                </div>
                <div className="text-xs text-zinc-600">
                  <div className="font-semibold text-[#111111]">Sandbox BankID QR</div>
                  <p className="mt-0.5 text-[11px]">
                    Välj en testperson nedan eller ange personnummer för deterministisk
                    Bolagsverket- och SHA-256-kvittogenerering.
                  </p>
                </div>
              </div>
            )}

            <div className="mt-3">
              <label className="mb-1 block text-[11px] font-medium text-zinc-600">
                Välj Sandbox BankID-person
              </label>
              <select
                id="bankid-persona-select"
                onChange={(e) => {
                  const chosen = BANKID_PERSONAS[Number(e.target.value)];
                  if (!chosen) return;
                  setBankIdSignerName(chosen.name);
                  setBankIdPnr(chosen.pnr);
                  if (bankIdModalMode === "UPFRONT") {
                    setBankIdOrgNr(chosen.orgNr);
                    setBankIdCompany(chosen.company);
                  }
                }}
                defaultValue=""
                className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-[#111111]"
              >
                <option value="" disabled>
                  — Välj förifyllt test-personnummer —
                </option>
                {BANKID_PERSONAS.map((p, i) => (
                  <option key={p.pnr + p.name} value={i}>
                    {p.label} ({p.pnr})
                  </option>
                ))}
              </select>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-zinc-600">Namn</label>
                <input
                  id="bankid-signer-name-input"
                  type="text"
                  value={bankIdSignerName}
                  onChange={(e) => setBankIdSignerName(e.target.value)}
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-[#111111]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-zinc-600">
                  Personnummer
                </label>
                <input
                  id="bankid-pnr-input"
                  type="text"
                  value={bankIdPnr}
                  onChange={(e) => setBankIdPnr(e.target.value)}
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 font-mono text-xs text-[#111111]"
                />
              </div>
              {bankIdModalMode === "UPFRONT" && (
                <>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-zinc-600">
                      Org.nr (Bolagsverket)
                    </label>
                    <input
                      id="bankid-orgnr-input"
                      type="text"
                      value={bankIdOrgNr}
                      onChange={(e) => setBankIdOrgNr(e.target.value)}
                      className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 font-mono text-xs text-[#111111]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-zinc-600">
                      Bolagsnamn
                    </label>
                    <input
                      type="text"
                      value={bankIdCompany}
                      onChange={(e) => setBankIdCompany(e.target.value)}
                      className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-xs text-[#111111]"
                    />
                  </div>
                </>
              )}
            </div>

            <div className="mt-5 flex items-center justify-end gap-2 border-t border-zinc-100 pt-4">
              <button
                type="button"
                onClick={() => setBankIdModalMode(null)}
                className="ramp-btn-secondary rounded-lg px-3.5 py-2 text-xs"
              >
                {t("Avbryt", "Cancel")}
              </button>
              <button
                id="confirm-bankid-modal-btn"
                type="button"
                disabled={signingBankId}
                onClick={handleConfirmBankIDModal}
                className="ramp-btn-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs disabled:opacity-50"
              >
                <Fingerprint className="h-3.5 w-3.5" />
                <span>
                  {signingBankId
                    ? t("Verifierar...", "Verifying...")
                    : bankIdModalMode === "UPFRONT"
                    ? t("Bekräfta BankID", "Confirm BankID")
                    : t("Signera kreditavtal", "Sign Credit Agreement")}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* FORTNOX SANDBOX OAUTH2 CONSENT MODAL */}
      {sandboxDialogOpen && (
        <div
          id="fortnox-sandbox-consent-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-lg rounded-2xl border border-zinc-200 bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between border-b border-zinc-100 pb-3">
              <div>
                <div className="font-mono text-[11px] font-semibold uppercase tracking-wider text-[#065F46]">
                  Fortnox OAuth2 Sandbox
                </div>
                <h3 className="mt-1 text-base font-semibold text-[#111111]">
                  {t("Välj Fortnox-företag att koppla", "Select Fortnox Company")}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSandboxDialogOpen(false)}
                className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-[#111111]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {authPreview && (
              <div className="mt-3 rounded-lg border border-zinc-200 bg-[#F7F7F5] p-2.5 font-mono text-[10px] text-zinc-600 break-all">
                {authPreview.auth_url.slice(0, 108)}…
              </div>
            )}

            <div className="mt-3 space-y-2">
              {SANDBOX_COMPANIES.map((co) => (
                <label
                  key={co.id}
                  id={`sandbox-company-${co.id}`}
                  className={`flex cursor-pointer items-start justify-between gap-3 rounded-xl border p-3 transition-colors ${
                    selectedSandboxCompany === co.id
                      ? "border-[#111111] bg-[#F7F7F5] ring-1 ring-[#111111]"
                      : "border-zinc-200 bg-white hover:border-zinc-300"
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <input
                      type="radio"
                      name="sandboxCompany"
                      checked={selectedSandboxCompany === co.id}
                      onChange={() => setSelectedSandboxCompany(co.id)}
                      className="mt-1 accent-[#111111]"
                    />
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#111111]">
                        <span>{co.name}</span>
                        <span className="font-mono text-[10px] font-normal text-zinc-500">
                          {co.orgNr}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-zinc-500">
                        {lang === "sv" ? co.summarySv : co.summaryEn}
                      </div>
                    </div>
                  </div>
                  <span className="shrink-0 rounded-full border border-zinc-200 bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-zinc-700">
                    {co.badge}
                  </span>
                </label>
              ))}
            </div>

            <div className="mt-5 flex items-center justify-end gap-2 border-t border-zinc-100 pt-4">
              <button
                type="button"
                onClick={() => setSandboxDialogOpen(false)}
                className="ramp-btn-secondary rounded-lg px-3.5 py-2 text-xs"
              >
                {t("Avbryt", "Cancel")}
              </button>
              <button
                id="confirm-fortnox-sandbox-btn"
                type="button"
                disabled={connectingFortnox}
                onClick={handleConfirmFortnoxSandbox}
                className="ramp-btn-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs disabled:opacity-50"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>
                  {connectingFortnox
                    ? t("Hämtar SIE4 + AR...", "Fetching SIE4...")
                    : t("Godkänn Fortnox & hämta SIE4", "Authorize & Fetch SIE4")}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ApplyPortalPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-white font-mono text-xs text-zinc-500">
          Laddar kundportal…
        </div>
      }
    >
      <ApplyPortalContent />
    </Suspense>
  );
}
