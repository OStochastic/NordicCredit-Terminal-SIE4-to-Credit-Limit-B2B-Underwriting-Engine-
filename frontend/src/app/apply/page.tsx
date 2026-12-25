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
  CreditCard,
  ExternalLink,
  FileCode2,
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
  productLabelBilingual,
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
  icon: React.ElementType;
}[] = [
  {
    id: "CORPORATE_CARD",
    titleSv: "Företagskort",
    titleEn: "Corporate Card",
    descSv: "30 dagars kredit för teamutlägg, molntjänster och resor.",
    descEn: "30-day billing for team expenses, cloud hosting, and travel.",
    formulaHint: "min(25% Oms, 35% Kassa, 40% EK)",
    icon: CreditCard,
  },
  {
    id: "INVOICE_CREDIT",
    titleSv: "Fakturakredit",
    titleEn: "Invoice Credit",
    descSv: "Kreditutrymme baserat på godkända kundfordringar (BAS 1510).",
    descEn: "Liquidity anchored to eligible accounts receivable (BAS 1510).",
    formulaHint: "min(75% Godkänd AR 1510, 50% Oms, 60% EK)",
    icon: FileCode2,
  },
  {
    id: "CREDIT_LINE",
    titleSv: "Rörelsekredit",
    titleEn: "Revolving Credit Line",
    descSv: "Flexibel rörelsekredit kopplad till EBITDA och eget kapital.",
    descEn: "Flexible working capital anchored to EBITDA and equity.",
    formulaHint: "min(35% Oms, 50% EK, 2.5x EBITDA)",
    icon: Landmark,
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
    badge: "APPROVED (AA)",
  },
  {
    id: "liquidity_strain",
    name: "SveaBygg Entreprenad AB",
    orgNr: "556842-3190",
    summarySv: "Två i förening (Joint Signatory) · 58% kundkoncentration · 285k >60d AR",
    summaryEn: "Joint Signatory · 58% customer concentration · 285k >60d AR",
    badge: "REVIEW (B)",
  },
  {
    id: "tax_kbr_distress",
    name: "SnabbHandel Retail AB",
    orgNr: "559103-7745",
    summarySv: "KBR-utlösning (ABL 25:13) · Skattekonto 1630-skuld · Kronofogden",
    summaryEn: "ABL 25:13 KBR breach · Unpaid 1630 tax · Kronofogden arrears",
    badge: "DECLINED (D)",
  },
  {
    id: "fraud_cash_mismatch",
    name: "SkuggTech Konsult AB",
    orgNr: "559418-6602",
    summarySv: "Stark SIE4 på papperet — avslöjas av PSD2 1930-mismatch & förbjudet 1680-lån",
    summaryEn: "Healthy SIE4 on paper — caught by PSD2 1930 mismatch & ABL 21:1 loan (1680)",
    badge: "FRAUD KO (D)",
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

function ApplyPortalContent() {
  const searchParams = useSearchParams();
  const urlAppId = searchParams.get("application_id");

  const [lang, setLang] = useState<Lang>("sv");
  const [step, setStep] = useState<WizardStep>(1);
  const [applicationId, setApplicationId] = useState<string | null>(urlAppId);
  const [publicStatus, setPublicStatus] = useState<ApplicantPublicStatus | null>(null);

  const [lookupInput, setLookupInput] = useState("");

  // Step 1 form state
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

  // Loading & errors
  const [submitting, setSubmitting] = useState(false);
  const [connectingPsd2, setConnectingPsd2] = useState(false);
  const [connectingFortnox, setConnectingFortnox] = useState(false);
  const [uploadingSie, setUploadingSie] = useState(false);
  const [signingBankId, setSigningBankId] = useState(false);
  const [refreshingStatus, setRefreshingStatus] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadApplicationStatus = useCallback(async (id: string) => {
    setRefreshingStatus(true);
    setError(null);
    try {
      const status = await getApplicantPublicStatus(id);
      setApplicationId(status.application_id);
      setPublicStatus(status);
      setStep(deriveStepFromStatus(status));

      // Pre-populate BankID helper fields cleanly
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
  }, [uboName]);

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
          ? "Ange både namn på kontaktperson och företags-e-post."
          : "Please enter both contact name and work email."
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
      setError(
        lang === "sv"
          ? "Ange namn på verklig huvudman (UBO)."
          : "Please enter beneficial owner name."
      );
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
      setError(err instanceof Error ? err.message : "Kunde inte spara KYC/AML-uppgifter.");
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
      setError(err instanceof Error ? err.message : "Open Banking PSD2-anslutning misslyckades.");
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
      setError(err instanceof Error ? err.message : "Kunde inte läsa uppladdad SIE4-fil.");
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
      setError(err instanceof Error ? err.message : "Kunde inte acceptera kreditförslag.");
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

  return (
    <div className="min-h-screen bg-[#0B0F14] text-slate-200">
      {/* Topbar */}
      <header className="sticky top-0 z-30 border-b border-[#1E293B] bg-[#0B0F14]/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded border border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
              <Landmark className="h-4 w-4" />
            </div>
            <div>
              <div className="font-mono text-xs font-bold tracking-[0.14em] text-slate-100">
                NORDIC CREDIT INSTITUT <span className="text-slate-600">//</span>{" "}
                <span className="text-emerald-400">{t("KUNDANSÖKAN", "CREDIT PORTAL")}</span>
              </div>
              <div className="font-mono text-[10px] text-slate-400">
                {t(
                  "BANKID (TVÅ-STEG) · KYC/AML · OPEN BANKING (PSD2) · FORTNOX SIE4",
                  "TWO-STAGE BANKID · KYC/AML · OPEN BANKING (PSD2) · FORTNOX SIE4"
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              id="lang-toggle-btn"
              type="button"
              onClick={() => setLang((prev) => (prev === "sv" ? "en" : "sv"))}
              className="flex items-center gap-1 rounded border border-[#1E293B] bg-[#0F151D] px-2.5 py-1.5 font-mono text-[10px] font-bold text-slate-300 hover:border-sky-500/40 hover:text-sky-300"
            >
              <Globe className="h-3 w-3 text-sky-400" />
              <span>{lang === "sv" ? "SV / EN" : "EN / SV"}</span>
            </button>

            <form onSubmit={handleLookupSubmit} className="flex items-center">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                <input
                  id="lookup-application-input"
                  type="text"
                  value={lookupInput}
                  onChange={(e) => setLookupInput(e.target.value)}
                  placeholder="APP-2026-SB02"
                  className="w-40 rounded-l border border-[#1E293B] bg-[#0F151D] py-1.5 pl-8 pr-2 font-mono text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                />
              </div>
              <button
                id="lookup-application-btn"
                type="submit"
                className="rounded-r border border-l-0 border-[#1E293B] bg-[#131A22] px-2.5 py-1.5 font-mono text-[11px] font-medium text-slate-300 hover:bg-[#1E293B] hover:text-slate-100"
              >
                Status
              </button>
            </form>

            <Link
              id="nav-to-officer-terminal"
              href={applicationId ? `/?application_id=${encodeURIComponent(applicationId)}` : "/"}
              className="flex items-center gap-1.5 rounded border border-[#334155] bg-[#131A22] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-sky-500/50 hover:text-sky-300"
            >
              <span>{t("Handläggarterminal", "Officer Terminal")}</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-8 pb-16">
        <div className="mb-6">
          <h1 className="text-2xl font-bold tracking-tight text-slate-50">
            {t(
              "Ansök om företagskredit med BankID, PSD2 & Fortnox",
              "Apply for B2B Credit with BankID, PSD2 & Fortnox"
            )}
          </h1>
          <p className="mt-1.5 text-sm text-slate-400">
            {t(
              "Institutionell kreditprövning i 4 steg: legitimering & firmateckningskontroll mot Bolagsverket, KYC/AML, automatisk bokförings- och kontoverifiering (Fortnox + Open Banking) samt bindande BankID-signering av kreditavtal.",
              "Institutional 4-step underwriting: upfront BankID & Bolagsverket signatory check, KYC/AML declaration, automated Fortnox SIE4 + Open Banking PSD2 cash verification, and final binding BankID agreement signature."
            )}
          </p>
        </div>

        {/* 4-Step Progress Stepper */}
        <div className="mb-6 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            { num: 1, title: t("1. Kreditbehov", "1. Credit Need") },
            { num: 2, title: t("2. BankID & KYC", "2. BankID & KYC") },
            { num: 3, title: t("3. Fortnox & PSD2", "3. Fortnox & PSD2") },
            { num: 4, title: t("4. Besked & Avtal", "4. Decision & Sign") },
          ].map((item) => {
            const isCurrent = step === item.num;
            const isDone = step > item.num;
            return (
              <div
                key={item.num}
                className={`rounded border px-3 py-2 font-mono text-[11px] transition-colors ${
                  isCurrent
                    ? "border-sky-500/60 bg-sky-500/10 font-bold text-sky-200"
                    : isDone
                    ? "border-emerald-500/40 bg-emerald-500/10 font-semibold text-emerald-300"
                    : "border-[#1E293B] bg-[#131A22] text-slate-500"
                }`}
              >
                <div className="flex items-center gap-1.5">
                  {isDone && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />}
                  <span>{item.title}</span>
                </div>
              </div>
            );
          })}
        </div>

        {error && (
          <div
            role="alert"
            className="mb-5 flex items-center gap-2 rounded border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
            <span>{error}</span>
          </div>
        )}

        {/* ============================================================== */}
        {/* STEP 1: PRODUCT, LIMIT & CONTACT FORM                          */}
        {/* ============================================================== */}
        {step === 1 && (
          <form
            id="credit-application-form"
            onSubmit={handleSubmitStep1}
            className="terminal-panel space-y-6 rounded-md p-6"
          >
            <div>
              <label className="mb-2 block font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-300">
                {t("Välj kreditprodukt (produktspecifik limitformel)", "Select Credit Product (Product-Specific Formula)")}
              </label>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {PRODUCT_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const active = productType === opt.id;
                  return (
                    <button
                      key={opt.id}
                      id={`product-opt-${opt.id}`}
                      type="button"
                      onClick={() => setProductType(opt.id)}
                      className={`rounded border p-3.5 text-left transition-colors ${
                        active
                          ? "border-sky-500/70 bg-sky-500/10"
                          : "border-[#1E293B] bg-[#0F151D] hover:border-[#334155]"
                      }`}
                    >
                      <Icon className={`h-4 w-4 ${active ? "text-sky-400" : "text-slate-400"}`} />
                      <div className="mt-2 text-xs font-semibold text-slate-100">
                        {lang === "sv" ? opt.titleSv : opt.titleEn}
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                        {lang === "sv" ? opt.descSv : opt.descEn}
                      </p>
                      <div className="mt-2 rounded bg-[#0B0F14] px-1.5 py-0.5 font-mono text-[9px] text-sky-300">
                        {opt.formulaHint}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="terminal-subpanel rounded p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <label
                  htmlFor="requested-limit-slider"
                  className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-300"
                >
                  {t("Önskad månadskreditlimit", "Requested Monthly Credit Limit")}
                </label>
                <span
                  id="requested-limit-display"
                  className="font-mono text-2xl font-extrabold text-sky-300 tabular-nums"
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
                className="terminal-slider mt-3 w-full"
              />
              <div className="mt-3 flex flex-wrap gap-2">
                {[50_000, 150_000, 250_000, 500_000, 1_000_000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setRequestedLimit(preset)}
                    className={`rounded border px-2.5 py-1 font-mono text-[10px] tabular-nums transition-colors ${
                      requestedLimit === preset
                        ? "border-sky-500/60 bg-sky-500/15 text-sky-200"
                        : "border-[#1E293B] bg-[#131A22] text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {formatSEK(preset)}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="applicant-name-input"
                  className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-slate-400"
                >
                  {t("Kontaktperson / Firmatecknare *", "Applicant / Signatory Name *")}
                </label>
                <input
                  id="applicant-name-input"
                  type="text"
                  required
                  value={applicantName}
                  onChange={(e) => setApplicantName(e.target.value)}
                  placeholder="t.ex. Henrik Sjöberg"
                  className="w-full rounded border border-[#1E293B] bg-[#0F151D] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="applicant-role-input"
                  className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-slate-400"
                >
                  {t("Befattning", "Role / Title")}
                </label>
                <input
                  id="applicant-role-input"
                  type="text"
                  value={applicantRole}
                  onChange={(e) => setApplicantRole(e.target.value)}
                  className="w-full rounded border border-[#1E293B] bg-[#0F151D] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="applicant-email-input"
                  className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-slate-400"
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
                  className="w-full rounded border border-[#1E293B] bg-[#0F151D] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="applicant-phone-input"
                  className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-slate-400"
                >
                  {t("Telefonnummer", "Phone Number")}
                </label>
                <input
                  id="applicant-phone-input"
                  type="tel"
                  value={applicantPhone}
                  onChange={(e) => setApplicantPhone(e.target.value)}
                  placeholder="+46 70 123 45 67"
                  className="w-full rounded border border-[#1E293B] bg-[#0F151D] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="company-orgnr-input"
                  className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-slate-400"
                >
                  {t("Organisationsnummer (för Bolagsverket)", "Swedish Org.nr (for Bolagsverket)")}
                </label>
                <input
                  id="company-orgnr-input"
                  type="text"
                  value={orgNrInput}
                  onChange={(e) => setOrgNrInput(e.target.value)}
                  placeholder="556842-3190 (valfritt)"
                  className="w-full rounded border border-[#1E293B] bg-[#0F151D] px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="company-name-input"
                  className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-slate-400"
                >
                  {t("Bolagsnamn", "Company Name")}
                </label>
                <input
                  id="company-name-input"
                  type="text"
                  value={companyNameInput}
                  onChange={(e) => setCompanyNameInput(e.target.value)}
                  placeholder={t("Verifieras via Bolagsverket & Fortnox", "Verified via Bolagsverket & Fortnox")}
                  className="w-full rounded border border-[#1E293B] bg-[#0F151D] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="purpose-input"
                  className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-slate-400"
                >
                  {t("Ändamål med krediten", "Credit Purpose")}
                </label>
                <input
                  id="purpose-input"
                  type="text"
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                  placeholder={t(
                    "t.ex. Företagskort för teamutlägg, molntjänster eller kundfordringsfinansiering",
                    "e.g. Corporate card for team spend, cloud infrastructure, or AR working capital"
                  )}
                  className="w-full rounded border border-[#1E293B] bg-[#0F151D] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                />
              </div>
            </div>

            <label className="flex cursor-pointer items-start gap-3 rounded border border-[#1E293B] bg-[#0F151D] p-3.5 text-xs text-slate-300">
              <input
                id="consent-checkbox"
                type="checkbox"
                checked={consentAccepted}
                onChange={(e) => setConsentAccepted(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-[#0B0F14] accent-emerald-500"
              />
              <span className="leading-relaxed">
                {t(
                  "Jag samtycker till att NordicCredit Institut utför BankID-legitimering, Bolagsverket firmateckningskontroll, KYC/AML-prövning, UC/Skatteverket-kontroll samt inhämtar läsbehörighet till Fortnox (SIE4 & kundreskontra) och Open Banking (PSD2).",
                  "I consent to NordicCredit Institut performing BankID identity verification, Bolagsverket signatory lookup, KYC/AML screening, UC/Skatteverket checks, and read-only Fortnox (SIE4 & AR) + Open Banking (PSD2) verification."
                )}
              </span>
            </label>

            <div className="flex items-center justify-between border-t border-[#1E293B] pt-4">
              <span className="flex items-center gap-1.5 font-mono text-[10px] text-slate-400">
                <Lock className="h-3.5 w-3.5 text-emerald-400" />
                {t("Steg 2: BankID & KYC/AML", "Next: Upfront BankID & KYC/AML")}
              </span>
              <button
                id="submit-application-step1-btn"
                type="submit"
                disabled={submitting}
                className="flex items-center gap-2 rounded bg-emerald-600 px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 disabled:opacity-50"
              >
                <span>
                  {submitting
                    ? t("Skapar ärende...", "Creating application...")
                    : t("Fortsätt till BankID & KYC", "Continue to BankID & KYC")}
                </span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </form>
        )}

        {/* ============================================================== */}
        {/* STEP 2: STAGE 1 UPFRONT BANKID + BOLAGSVERKET + KYC/AML GATE   */}
        {/* ============================================================== */}
        {step === 2 && applicationId && publicStatus && (
          <div id="bankid-kyc-step" className="space-y-4">
            {/* Gate 2A: Upfront BankID & Bolagsverket Signatory Lookup */}
            <div className="terminal-panel rounded-md p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <span className="rounded border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 font-mono text-[10px] font-bold text-sky-300">
                    {applicationId} · DRAFT_KYC
                  </span>
                  <h2 className="mt-2 flex items-center gap-2 text-base font-bold text-slate-50">
                    <Fingerprint className="h-4 w-4 text-sky-400" />
                    <span>
                      {t(
                        "2A. Legitimera dig med BankID & kontrollera Bolagsverket",
                        "2A. Upfront BankID & Bolagsverket Signatory Verification"
                      )}
                    </span>
                  </h2>
                  <p className="mt-1 text-xs text-slate-400">
                    {t(
                      "Verifierar personnummer, firmateckningsrätt (Ensam / Två i förening / Ej behörig) samt genererar kryptografiskt BankID-kvitto.",
                      "Verifies Swedish personnummer, Bolagsverket signatory rule (Sole / Joint / Unauthorized), and records a SHA-256 BankID receipt."
                    )}
                  </p>
                </div>

                {publicStatus.bankid_upfront_verified ? (
                  <span
                    id="upfront-bankid-verified-badge"
                    className="inline-flex items-center gap-1.5 rounded border border-emerald-500/45 bg-emerald-500/15 px-2.5 py-1 font-mono text-[10px] font-bold text-emerald-300"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {signatoryLabelSv(publicStatus.signatory_authority)}
                  </span>
                ) : (
                  <button
                    id="open-upfront-bankid-btn"
                    type="button"
                    onClick={() => setBankIdModalMode("UPFRONT")}
                    className="flex items-center gap-2 rounded bg-sky-600 px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-sky-500"
                  >
                    <Fingerprint className="h-4 w-4" />
                    <span>{t("Legitimera med BankID", "Authenticate with BankID")}</span>
                  </button>
                )}
              </div>

              {publicStatus.applicant_bankid_receipt && (
                <div className="mt-3 rounded border border-emerald-500/30 bg-emerald-950/15 p-3 font-mono text-[10px] text-slate-300">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <strong>{publicStatus.applicant_bankid_receipt.signer_name}</strong> (
                      {publicStatus.applicant_bankid_receipt.personal_number_masked}) ·{" "}
                      {publicStatus.company_name} ({publicStatus.org_nr})
                    </span>
                    <span className="text-emerald-300">
                      SHA-256: {publicStatus.applicant_bankid_receipt.receipt_sha256.slice(0, 18)}…
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Gate 2B: KYC / AML Form */}
            <form
              id="kyc-aml-form"
              onSubmit={handleSubmitKYC}
              className="terminal-panel space-y-4 rounded-md p-5"
            >
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-base font-bold text-slate-50">
                  <UserCheck className="h-4 w-4 text-emerald-400" />
                  <span>
                    {t(
                      "2B. Kundkännedom (KYC / AML — Penningtvättslagen)",
                      "2B. KYC / AML Declaration (Beneficial Ownership & PEP)"
                    )}
                  </span>
                </h2>
                {publicStatus.kyc_completed && (
                  <span className="rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
                    KYC KLAR
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="kyc-ubo-name"
                    className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-slate-400"
                  >
                    {t("Verklig huvudman (UBO) *", "Beneficial Owner (UBO) *")}
                  </label>
                  <input
                    id="kyc-ubo-name"
                    type="text"
                    required
                    value={uboName}
                    onChange={(e) => setUboName(e.target.value)}
                    placeholder="t.ex. Karin Lindström"
                    className="w-full rounded border border-[#1E293B] bg-[#0F151D] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="kyc-ubo-pct"
                    className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-slate-400"
                  >
                    {t("Ägarandel / Röstandel (%)", "Ownership / Voting Share (%)")}
                  </label>
                  <input
                    id="kyc-ubo-pct"
                    type="number"
                    min={0}
                    max={100}
                    value={uboPct}
                    onChange={(e) => setUboPct(Number(e.target.value))}
                    className="w-full rounded border border-[#1E293B] bg-[#0F151D] px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label
                    htmlFor="kyc-source-funds"
                    className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-slate-400"
                  >
                    {t("Medlens huvudsakliga ursprung", "Primary Source of Funds")}
                  </label>
                  <input
                    id="kyc-source-funds"
                    type="text"
                    required
                    value={sourceOfFunds}
                    onChange={(e) => setSourceOfFunds(e.target.value)}
                    className="w-full rounded border border-[#1E293B] bg-[#0F151D] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2.5 rounded border border-[#1E293B] bg-[#0F151D] px-3 py-2.5 text-xs text-slate-300">
                <input
                  id="kyc-pep-checkbox"
                  type="checkbox"
                  checked={pepExposed}
                  onChange={(e) => setPepExposed(e.target.checked)}
                  className="h-4 w-4 accent-amber-500"
                />
                <span>
                  {t(
                    "Person i politiskt utsatt ställning (PEP) eller familjemedlem/känd medarbetare",
                    "Politically Exposed Person (PEP) or close associate/family member"
                  )}
                </span>
              </label>

              {pepExposed && (
                <input
                  type="text"
                  value={pepDetails}
                  onChange={(e) => setPepDetails(e.target.value)}
                  placeholder={t("Ange befattning och land för PEP", "Specify PEP role and jurisdiction")}
                  className="w-full rounded border border-amber-500/40 bg-[#0F151D] px-3 py-2 text-xs text-slate-100 focus:outline-none"
                />
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1E293B] pt-3">
                <span className="font-mono text-[10px] text-slate-400">
                  {publicStatus.bankid_upfront_verified
                    ? t(
                        "BankID verifierad — spara KYC för att gå vidare till Fortnox & PSD2.",
                        "BankID verified — submit KYC to unlock Fortnox & PSD2 data sync."
                      )
                    : t(
                        "Tips: Slutför både BankID (2A) och KYC (2B) för att gå vidare till steg 3.",
                        "Complete both Upfront BankID (2A) and KYC (2B) to advance to Step 3."
                      )}
                </span>
                <button
                  id="submit-kyc-btn"
                  type="submit"
                  disabled={submitting}
                  className="flex items-center gap-1.5 rounded bg-emerald-600 px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-emerald-500 disabled:opacity-50"
                >
                  <span>{submitting ? t("Sparar KYC...", "Saving KYC...") : t("Skicka KYC/AML & Sanktionskontroll", "Submit KYC/AML & Screen")}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </form>
          </div>
        )}

        {/* ============================================================== */}
        {/* STEP 3: OPEN BANKING (PSD2) + FORTNOX OAUTH2 / SIE4 UPLOAD     */}
        {/* ============================================================== */}
        {step === 3 && applicationId && publicStatus && (
          <div id="fortnox-login-step" className="space-y-4">
            {/* Step 3A: Open Banking (PSD2) Cash Verification */}
            <div className="terminal-panel rounded-md p-5">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 font-mono text-[10px] font-bold text-sky-300">
                      {applicationId} · AWAITING_DATA
                    </span>
                    <span className="rounded border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                      BankID + KYC OK
                    </span>
                  </div>
                  <h2 className="mt-2 flex items-center gap-2 text-base font-bold text-slate-50">
                    <Landmark className="h-4 w-4 text-sky-400" />
                    <span>
                      {t(
                        "3A. Verifiera bankkonto via Open Banking (PSD2 — Kassa 1930)",
                        "3A. Verify Bank Cash via Open Banking (PSD2 vs BAS 1930)"
                      )}
                    </span>
                  </h2>
                  <p className="mt-1 text-xs text-slate-400">
                    {t(
                      "Avstämmer realtidssaldo och 90-dagars nettoflöde mot BAS 1930 för anti-bedrägerikontroll och undviker -10 % avdrag vid manuell SIE4.",
                      "Reconciles real-time bank balance & 90-day net inflow against BAS 1930 for anti-fraud verification."
                    )}
                  </p>
                </div>

                {publicStatus.psd2_verified ? (
                  <span
                    id="psd2-verified-badge"
                    className="inline-flex shrink-0 items-center gap-1.5 rounded border border-emerald-500/45 bg-emerald-500/15 px-3 py-1.5 font-mono text-xs font-bold text-emerald-300"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    PSD2 OK ({publicStatus.psd2_bank_name})
                  </span>
                ) : (
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <select
                      id="psd2-bank-select"
                      value={selectedBank}
                      onChange={(e) => setSelectedBank(e.target.value)}
                      className="rounded border border-[#1E293B] bg-[#0F151D] px-2.5 py-2 font-mono text-xs text-slate-100"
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
                      className="flex items-center gap-1.5 rounded border border-sky-500/50 bg-sky-600 px-3.5 py-2 text-xs font-bold text-white transition-colors hover:bg-sky-500 disabled:opacity-50"
                    >
                      {connectingPsd2 ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Landmark className="h-3.5 w-3.5" />
                      )}
                      <span>{t("Anslut bank (PSD2)", "Connect Bank (PSD2)")}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Step 3B: Fortnox OAuth2 & SIE4 Fallback */}
            <div className="terminal-panel rounded-md p-6">
              <div className="rounded-md border border-emerald-500/35 bg-emerald-950/20 p-5">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-2">
                    <div className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-widest text-emerald-400">
                      <ShieldCheck className="h-4 w-4" />
                      <span>Fortnox OAuth2 · SIE4 + /3/invoices AR</span>
                    </div>
                    <h3 className="text-base font-semibold text-slate-100">
                      {t("3B. Logga in med ert Fortnox-konto", "3B. Log in with Fortnox OAuth2")}
                    </h3>
                    <p className="text-xs text-slate-300">
                      {t(
                        "Hämtar automatiskt huvudbok (SIE4), kundreskontra (1510-åldersanalys & kundkoncentration) och bolagsdata för omedelbar prövning.",
                        "Automatically pulls general ledger (SIE4), AR invoices (1510 aging & concentration), and verified company info."
                      )}
                    </p>
                  </div>

                  <button
                    id="applicant-fortnox-login-btn"
                    type="button"
                    disabled={connectingFortnox}
                    onClick={handleFortnoxLoginClick}
                    className="flex shrink-0 items-center justify-center gap-2 rounded bg-emerald-600 px-6 py-3 text-sm font-bold text-white shadow-lg shadow-emerald-950/50 transition-colors hover:bg-emerald-500 disabled:opacity-50"
                  >
                    {connectingFortnox ? (
                      <RefreshCw className="h-4 w-4 animate-spin" />
                    ) : (
                      <ExternalLink className="h-4 w-4" />
                    )}
                    <span>
                      {connectingFortnox
                        ? t("Ansluter Fortnox...", "Connecting Fortnox...")
                        : t("Logga in med Fortnox", "Connect Fortnox")}
                    </span>
                  </button>
                </div>
              </div>

              <div className="mt-5 border-t border-[#1E293B] pt-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="text-xs font-semibold text-slate-200">
                      {t(
                        "Alternativ: Ladda upp manuell SIE4-fil (.se)",
                        "Alternative: Upload Manual SIE4 File (.se)"
                      )}
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      {t(
                        "OBS: Manuell SIE4 utan Open Banking (PSD2) ger -10 % limitavdrag och manuell prövning (FLAG_MANUAL_SIE4_UNVERIFIED).",
                        "Note: Manual SIE4 without Open Banking PSD2 triggers -10% haircut & manual review."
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
                      className="flex items-center gap-1.5 rounded border border-[#334155] bg-[#0F151D] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-sky-500/50 hover:text-sky-300 disabled:opacity-50"
                    >
                      {uploadingSie ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <UploadCloud className="h-3.5 w-3.5 text-sky-400" />
                      )}
                      <span>{uploadingSie ? "Analyserar SIE4..." : t("Ladda upp SIE4 (.se)", "Upload SIE4 (.se)")}</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ============================================================== */}
        {/* STEP 4: DECISION, COUNTER-OFFER & STAGE 2 BANKID SIGNING       */}
        {/* ============================================================== */}
        {step === 4 && publicStatus && (
          <div id="applicant-decision-view" className="space-y-4">
            {(() => {
              const s = publicStatus.status;
              const isGreen =
                s === "ACTIVE_SIGNED" ||
                s === "APPROVED_AWAITING_SIGNATURE" ||
                (s === "UNDER_REVIEW" && publicStatus.preliminary_verdict === "APPROVED");
              const isRed =
                s === "DECLINED_FINAL" ||
                (s === "UNDER_REVIEW" && publicStatus.preliminary_verdict === "DECLINED");

              const tone = isGreen
                ? {
                    border: "border-emerald-500/40",
                    stripe: "bg-emerald-500",
                    badge: "bg-emerald-500/15 text-emerald-300 border-emerald-500/40",
                    Icon: CheckCircle2,
                  }
                : isRed
                ? {
                    border: "border-rose-500/40",
                    stripe: "bg-rose-500",
                    badge: "bg-rose-500/15 text-rose-300 border-rose-500/40",
                    Icon: AlertOctagon,
                  }
                : {
                    border: "border-amber-500/40",
                    stripe: "bg-amber-500",
                    badge: "bg-amber-500/15 text-amber-300 border-amber-500/40",
                    Icon: Clock,
                  };

              const StatusIcon = tone.Icon;
              const displayedLimit =
                publicStatus.final_approved_limit_sek !== null
                  ? publicStatus.final_approved_limit_sek
                  : publicStatus.indicative_limit_sek;

              return (
                <div
                  className={`terminal-panel relative overflow-hidden rounded-md border ${tone.border}`}
                >
                  <div className={`absolute inset-y-0 left-0 w-1.5 ${tone.stripe}`} />
                  <div className="p-6 pl-7">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        id="applicant-status-badge"
                        className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-0.5 font-mono text-[11px] font-bold tracking-wider ${tone.badge}`}
                      >
                        <StatusIcon className="h-3.5 w-3.5" />
                        {publicStatus.status}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-slate-400">
                        <span>{publicStatus.application_id}</span>
                        {publicStatus.bankid_upfront_verified && (
                          <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-emerald-300">
                            BankID OK
                          </span>
                        )}
                        {publicStatus.psd2_verified && (
                          <span className="rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-sky-300">
                            PSD2 ({publicStatus.psd2_bank_name})
                          </span>
                        )}
                        {publicStatus.fortnox_connected && (
                          <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-emerald-300">
                            FORTNOX
                          </span>
                        )}
                      </div>
                    </div>

                    <h2 id="applicant-headline" className="mt-3 text-xl font-bold text-slate-50">
                      {lang === "sv"
                        ? publicStatus.customer_headline_sv
                        : publicStatus.customer_headline_en}
                    </h2>
                    <p className="mt-1.5 text-sm leading-relaxed text-slate-300">
                      {lang === "sv"
                        ? publicStatus.customer_message_sv
                        : publicStatus.customer_message_en}
                    </p>

                    {/* Key Metrics */}
                    <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div className="terminal-subpanel rounded p-3.5">
                        <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
                          {t("Bolag & Firmateckning", "Company & Signatory")}
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-slate-100">
                          <Building2 className="h-3.5 w-3.5 text-sky-400" />
                          <span>{publicStatus.company_name || "—"}</span>
                        </div>
                        <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                          {publicStatus.org_nr} · {signatoryLabelSv(publicStatus.signatory_authority)}
                        </div>
                      </div>

                      <div className="terminal-subpanel rounded p-3.5">
                        <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
                          {publicStatus.final_approved_limit_sek !== null
                            ? t("Beviljad / Erbjuden Limit", "Approved / Offered Limit")
                            : t("Indikativ Limit", "Indicative Limit")}
                        </div>
                        <div
                          id="applicant-limit-value"
                          className="mt-1 font-mono text-xl font-extrabold text-slate-50 tabular-nums"
                        >
                          {formatSEK(displayedLimit ?? 0)}
                        </div>
                        <div className="font-mono text-[10px] text-slate-400">
                          {productLabelBilingual(publicStatus.product_type)}
                        </div>
                      </div>

                      <div className="terminal-subpanel rounded p-3.5">
                        <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
                          {t("Begärd Limit", "Requested Limit")}
                        </div>
                        <div className="mt-1 font-mono text-lg font-bold text-slate-200 tabular-nums">
                          {formatSEK(publicStatus.requested_limit_sek)}
                        </div>
                        <div className="font-mono text-[10px] text-slate-400">
                          {publicStatus.applicant_name}
                        </div>
                      </div>
                    </div>

                    {/* Counter-Offer Accept CTA */}
                    {publicStatus.status === "COUNTER_OFFER_PENDING" && (
                      <div className="mt-5 rounded border border-amber-500/40 bg-amber-950/20 p-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <div className="font-mono text-xs font-bold text-amber-300">
                              {t(
                                "Acceptera kreditkommitténs motbud för att generera kreditavtal",
                                "Accept Credit Committee Counter-Offer to Generate Credit Agreement"
                              )}
                            </div>
                            <p className="mt-1 text-xs text-slate-300">
                              {t(
                                `Erbjuden limit: ${formatSEK(publicStatus.final_approved_limit_sek)}/mån. Efter accept signeras avtalet med BankID.`,
                                `Offered limit: ${formatSEK(publicStatus.final_approved_limit_sek)}/mo. Proceeding generates your binding agreement for BankID signing.`
                              )}
                            </p>
                          </div>
                          <button
                            id="accept-counter-offer-btn"
                            type="button"
                            disabled={submitting}
                            onClick={handleAcceptCounterOffer}
                            className="flex items-center gap-2 rounded bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-50"
                          >
                            <CheckCircle2 className="h-4 w-4" />
                            <span>
                              {t("Acceptera & gå till BankID-signering", "Accept & Proceed to BankID Signing")}
                            </span>
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Stage 2: Credit Agreement (Kreditavtal) & Final BankID Signing */}
                    {publicStatus.credit_agreement && (
                      <div
                        id="credit-agreement-card"
                        className="mt-5 rounded-md border border-sky-500/40 bg-[#0F151D] p-4"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#1E293B] pb-3">
                          <div>
                            <div className="flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase tracking-wider text-sky-300">
                              <FileSignature className="h-4 w-4" />
                              <span>
                                {t("Kreditavtal", "Binding Credit Agreement")} ·{" "}
                                {publicStatus.credit_agreement.agreement_id}
                              </span>
                            </div>
                            <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                              SHA-256: {publicStatus.credit_agreement.agreement_sha256}
                            </div>
                          </div>

                          <span className="rounded border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 font-mono text-[10px] font-bold text-sky-200">
                            {publicStatus.credit_agreement.required_signatures === 2
                              ? t("Två i förening (2 BankID-signaturer)", "Joint Signatory (2 BankID Sigs)")
                              : t("Ensam firmateckning (1 BankID-signatur)", "Sole Signatory (1 BankID Sig)")}
                          </span>
                        </div>

                        <p className="mt-3 text-xs leading-relaxed text-slate-300">
                          {lang === "sv"
                            ? publicStatus.credit_agreement.conditions_sv
                            : publicStatus.credit_agreement.conditions_en}
                        </p>

                        {/* Signature Status Pills */}
                        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <div className="rounded border border-[#1E293B] bg-[#131A22] p-2.5 font-mono text-[10px]">
                            <div className="text-slate-400">
                              {t("Signatur #1 (Primär firmatecknare)", "Signature #1 (Primary Signatory)")}
                            </div>
                            {publicStatus.credit_agreement.primary_signature ? (
                              <div className="mt-1 text-emerald-300">
                                ✓ {publicStatus.credit_agreement.primary_signature.signer_name} (
                                {publicStatus.credit_agreement.primary_signature.personal_number_masked}
                                )
                                <div className="text-[9px] text-slate-500">
                                  SHA:{" "}
                                  {publicStatus.credit_agreement.primary_signature.receipt_sha256.slice(
                                    0,
                                    20
                                  )}
                                  …
                                </div>
                              </div>
                            ) : (
                              <div className="mt-1 text-amber-300">
                                {t("Väntar på BankID-signering", "Awaiting BankID signature")}
                              </div>
                            )}
                          </div>

                          {publicStatus.credit_agreement.required_signatures === 2 && (
                            <div className="rounded border border-[#1E293B] bg-[#131A22] p-2.5 font-mono text-[10px]">
                              <div className="flex items-center gap-1 text-slate-400">
                                <Users className="h-3 w-3 text-amber-400" />
                                <span>
                                  {t("Signatur #2 (Medsignering · Två i förening)", "Signature #2 (Co-Signer · Joint)")}
                                </span>
                              </div>
                              {publicStatus.credit_agreement.co_signer_signature ? (
                                <div className="mt-1 text-emerald-300">
                                  ✓ {publicStatus.credit_agreement.co_signer_signature.signer_name} (
                                  {
                                    publicStatus.credit_agreement.co_signer_signature
                                      .personal_number_masked
                                  }
                                  )
                                  <div className="text-[9px] text-slate-500">
                                    SHA:{" "}
                                    {publicStatus.credit_agreement.co_signer_signature.receipt_sha256.slice(
                                      0,
                                      20
                                    )}
                                    …
                                  </div>
                                </div>
                              ) : (
                                <div className="mt-1 text-amber-300">
                                  {t(
                                    "Väntar på separat medsignering",
                                    "Awaiting distinct second signatory"
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>

                        {(publicStatus.status === "APPROVED_AWAITING_SIGNATURE" ||
                          publicStatus.status === "AWAITING_CO_SIGNER") && (
                          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#1E293B] pt-3">
                            <span className="font-mono text-[10px] text-slate-400">
                              {publicStatus.status === "AWAITING_CO_SIGNER"
                                ? t(
                                    "Välj behörig firmatecknare #2 för att slutföra Två i förening.",
                                    "Authenticate as the 2nd distinct signatory to finalize Joint Signatory execution."
                                  )
                                : t(
                                    "Bindande digital signering via svenskt BankID.",
                                    "Binding electronic signature via Swedish BankID."
                                  )}
                            </span>
                            <button
                              id="open-contract-bankid-btn"
                              type="button"
                              onClick={() => setBankIdModalMode("CONTRACT")}
                              className="flex items-center gap-2 rounded bg-emerald-600 px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-emerald-500"
                            >
                              <Fingerprint className="h-4 w-4" />
                              <span>
                                {publicStatus.status === "AWAITING_CO_SIGNER"
                                  ? t("Medsignera avtal med BankID (2/2)", "Co-Sign Agreement with BankID (2/2)")
                                  : t("Signera kreditavtal med BankID", "Sign Credit Agreement with BankID")}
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
                      <div className="mt-4 rounded border border-[#1E293B] bg-[#0F151D] p-3.5">
                        <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          {t("Sammanfattning & Kontrollpunkter", "Key Underwriting Highlights")}
                        </div>
                        <ul className="mt-2 space-y-1.5 text-xs text-slate-300">
                          {(lang === "sv"
                            ? publicStatus.key_highlights_sv
                            : publicStatus.key_highlights_en
                          ).map((item, idx) => (
                            <li key={idx} className="flex items-start gap-2">
                              <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-sky-400" />
                              <span>{item}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* Optional PSD2 late-connect if skipped earlier */}
                    {!publicStatus.psd2_verified && publicStatus.status === "UNDER_REVIEW" && (
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded border border-sky-500/30 bg-sky-950/15 p-3">
                        <span className="text-xs text-sky-200">
                          {t(
                            "Vill du stärka ansökan? Anslut Open Banking (PSD2) för att ta bort manuellt avdrag och verifiera BAS 1930.",
                            "Strengthen your application: Connect Open Banking (PSD2) to verify BAS 1930 cash."
                          )}
                        </span>
                        <button
                          type="button"
                          disabled={connectingPsd2}
                          onClick={handleConnectPSD2}
                          className="rounded border border-sky-500/50 bg-sky-600 px-3 py-1.5 font-mono text-[11px] font-bold text-white hover:bg-sky-500"
                        >
                          {t("Verifiera med PSD2 nu", "Verify with PSD2 Now")}
                        </button>
                      </div>
                    )}

                    {/* Bottom Action Bar */}
                    <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[#1E293B] pt-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          id="refresh-public-status-btn"
                          type="button"
                          disabled={refreshingStatus}
                          onClick={() => void loadApplicationStatus(publicStatus.application_id)}
                          className="flex items-center gap-1.5 rounded border border-[#334155] bg-[#0F151D] px-3 py-1.5 font-mono text-[11px] text-slate-200 hover:border-sky-500/50 hover:text-sky-300"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${refreshingStatus ? "animate-spin" : ""}`}
                          />
                          <span>{t("Uppdatera status", "Refresh Status")}</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleResetNewApplication}
                          className="rounded border border-[#1E293B] px-3 py-1.5 font-mono text-[11px] text-slate-400 hover:text-slate-200"
                        >
                          {t("Ny ansökan", "New Application")}
                        </button>
                      </div>

                      <Link
                        id="open-in-officer-terminal-btn"
                        href={`/?application_id=${encodeURIComponent(publicStatus.application_id)}`}
                        className="flex items-center gap-1.5 rounded border border-sky-500/40 bg-sky-500/15 px-3.5 py-1.5 text-xs font-semibold text-sky-200 transition-colors hover:bg-sky-500/25"
                      >
                        <span>
                          {t(
                            "Granska i Handläggarterminalen (Kreditinstitut)",
                            "Inspect in Officer Terminal"
                          )}
                        </span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        )}
      </main>

      {/* ============================================================== */}
      {/* SANDBOX BANKID MODAL (STAGE 1 UPFRONT & STAGE 2 CONTRACT SIGN) */}
      {/* ============================================================== */}
      {bankIdModalMode && (
        <div
          id="bankid-sandbox-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-lg rounded-md border border-[#334155] bg-[#131A22] p-5 shadow-2xl">
            <div className="flex items-start justify-between border-b border-[#1E293B] pb-3">
              <div>
                <div className="flex items-center gap-2 font-mono text-[11px] font-bold uppercase tracking-wider text-sky-400">
                  <Fingerprint className="h-4 w-4" />
                  <span>
                    {bankIdModalMode === "UPFRONT"
                      ? t("BankID Steg 1 // Legitimering & Bolagsverket", "BankID Stage 1 // Identity & Bolagsverket")
                      : t("BankID Steg 2 // Bindande Avtalssignering", "BankID Stage 2 // Binding Contract Signature")}
                  </span>
                </div>
                <h3 className="mt-1 text-sm font-bold text-slate-100">
                  {bankIdModalMode === "UPFRONT"
                    ? t("Bekräfta identitet och firmateckningsrätt", "Confirm Identity & Signatory Authority")
                    : publicStatus?.status === "AWAITING_CO_SIGNER"
                    ? t("Medsignering (Firmatecknare #2 — Två i förening)", "Co-Signature (Signatory #2 — Joint Signatory)")
                    : t("Signera kreditavtal med Mobilt BankID", "Sign Credit Agreement via Mobile BankID")}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setBankIdModalMode(null)}
                className="rounded p-1 text-slate-400 hover:bg-[#1E293B] hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Auth Method Toggle (QR Code vs Same Device) */}
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setBankIdMethod("QR_CODE")}
                className={`flex items-center justify-center gap-1.5 rounded border py-2 font-mono text-[11px] font-semibold ${
                  bankIdMethod === "QR_CODE"
                    ? "border-sky-500/60 bg-sky-500/15 text-sky-200"
                    : "border-[#1E293B] bg-[#0F151D] text-slate-400"
                }`}
              >
                <QrCode className="h-3.5 w-3.5" />
                <span>Mobilt BankID (QR)</span>
              </button>
              <button
                type="button"
                onClick={() => setBankIdMethod("SAME_DEVICE")}
                className={`flex items-center justify-center gap-1.5 rounded border py-2 font-mono text-[11px] font-semibold ${
                  bankIdMethod === "SAME_DEVICE"
                    ? "border-sky-500/60 bg-sky-500/15 text-sky-200"
                    : "border-[#1E293B] bg-[#0F151D] text-slate-400"
                }`}
              >
                <Smartphone className="h-3.5 w-3.5" />
                <span>BankID på denna enhet</span>
              </button>
            </div>

            {/* Simulated Animated QR Visual */}
            {bankIdMethod === "QR_CODE" && (
              <div className="mt-3 flex items-center gap-4 rounded border border-[#1E293B] bg-[#0F151D] p-3">
                <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded border border-sky-500/40 bg-white p-1.5 text-slate-950">
                  <QrCode className="h-12 w-12" />
                </div>
                <div className="text-[11px] text-slate-300">
                  <div className="font-semibold text-slate-100">
                    {t("Sandbox BankID QR-verifiering", "Sandbox BankID QR Verification")}
                  </div>
                  <p className="mt-0.5 text-slate-400">
                    {t(
                      "Välj en testperson nedan eller ange personnummer för deterministisk Bolagsverket- och SHA-256-kvittogenerering.",
                      "Select a test persona below or enter a Swedish personnummer for deterministic Bolagsverket & SHA-256 receipt generation."
                    )}
                  </p>
                </div>
              </div>
            )}

            {/* Quick-Select Swedish BankID Personas */}
            <div className="mt-3">
              <label className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-slate-400">
                {t("Välj Sandbox BankID-person", "Quick-Select Sandbox BankID Persona")}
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
                className="w-full rounded border border-[#1E293B] bg-[#0F151D] px-3 py-2 text-xs text-slate-100"
              >
                <option value="" disabled>
                  {t("— Välj förifyllt test-personnummer —", "— Pick a prefilled Swedish test persona —")}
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
                <label className="mb-1 block font-mono text-[10px] uppercase text-slate-400">
                  {t("Namn", "Signer Name")}
                </label>
                <input
                  id="bankid-signer-name-input"
                  type="text"
                  value={bankIdSignerName}
                  onChange={(e) => setBankIdSignerName(e.target.value)}
                  className="w-full rounded border border-[#1E293B] bg-[#0F151D] px-3 py-1.5 text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block font-mono text-[10px] uppercase text-slate-400">
                  Personnummer (YYYYMMDD-XXXX)
                </label>
                <input
                  id="bankid-pnr-input"
                  type="text"
                  value={bankIdPnr}
                  onChange={(e) => setBankIdPnr(e.target.value)}
                  className="w-full rounded border border-[#1E293B] bg-[#0F151D] px-3 py-1.5 font-mono text-xs text-slate-100"
                />
              </div>
              {bankIdModalMode === "UPFRONT" && (
                <>
                  <div>
                    <label className="mb-1 block font-mono text-[10px] uppercase text-slate-400">
                      Org.nr (Bolagsverket)
                    </label>
                    <input
                      id="bankid-orgnr-input"
                      type="text"
                      value={bankIdOrgNr}
                      onChange={(e) => setBankIdOrgNr(e.target.value)}
                      className="w-full rounded border border-[#1E293B] bg-[#0F151D] px-3 py-1.5 font-mono text-xs text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-mono text-[10px] uppercase text-slate-400">
                      {t("Bolagsnamn", "Company Name")}
                    </label>
                    <input
                      type="text"
                      value={bankIdCompany}
                      onChange={(e) => setBankIdCompany(e.target.value)}
                      className="w-full rounded border border-[#1E293B] bg-[#0F151D] px-3 py-1.5 text-xs text-slate-100"
                    />
                  </div>
                </>
              )}
            </div>

            <div className="mt-5 flex items-center justify-end gap-2 border-t border-[#1E293B] pt-3">
              <button
                type="button"
                onClick={() => setBankIdModalMode(null)}
                className="rounded border border-[#1E293B] px-3 py-1.5 text-xs text-slate-300 hover:bg-[#1E293B]"
              >
                {t("Avbryt", "Cancel")}
              </button>
              <button
                id="confirm-bankid-modal-btn"
                type="button"
                disabled={signingBankId}
                onClick={handleConfirmBankIDModal}
                className="flex items-center gap-1.5 rounded bg-sky-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-sky-500 disabled:opacity-50"
              >
                <Fingerprint className="h-3.5 w-3.5" />
                <span>
                  {signingBankId
                    ? t("Verifierar BankID...", "Verifying BankID...")
                    : bankIdModalMode === "UPFRONT"
                    ? t("Bekräfta BankID & Slå upp Bolagsverket", "Confirm BankID & Lookup Bolagsverket")
                    : t("Signera kreditavtal med BankID", "Sign Credit Agreement via BankID")}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================== */}
      {/* FORTNOX SANDBOX OAUTH2 CONSENT MODAL                           */}
      {/* ============================================================== */}
      {sandboxDialogOpen && (
        <div
          id="fortnox-sandbox-consent-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-lg rounded-md border border-[#334155] bg-[#131A22] p-5 shadow-2xl">
            <div className="flex items-start justify-between border-b border-[#1E293B] pb-3">
              <div>
                <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                  Fortnox OAuth2 Sandbox // {t("Behörighetsgodkännande", "Authorization Consent")}
                </div>
                <h3 className="mt-1 text-sm font-bold text-slate-100">
                  {t(
                    "Välj Fortnox-företag att koppla till ansökan",
                    "Select Fortnox Company to Authorize"
                  )}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSandboxDialogOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-[#1E293B] hover:text-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {authPreview && (
              <div className="mt-3 rounded border border-[#1E293B] bg-[#0B0F14] p-2.5 font-mono text-[10px] text-slate-400">
                <span className="text-slate-500">OAUTH2 ENDPOINT: </span>
                <span className="break-all text-sky-300">{authPreview.auth_url.slice(0, 110)}…</span>
              </div>
            )}

            <div className="mt-3 space-y-2">
              {SANDBOX_COMPANIES.map((co) => (
                <label
                  key={co.id}
                  id={`sandbox-company-${co.id}`}
                  className={`flex cursor-pointer items-start justify-between gap-3 rounded border p-3 transition-colors ${
                    selectedSandboxCompany === co.id
                      ? "border-emerald-500/60 bg-emerald-500/10"
                      : "border-[#1E293B] bg-[#0F151D] hover:border-[#334155]"
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <input
                      type="radio"
                      name="sandboxCompany"
                      checked={selectedSandboxCompany === co.id}
                      onChange={() => setSelectedSandboxCompany(co.id)}
                      className="mt-1 accent-emerald-500"
                    />
                    <div>
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
                        <span>{co.name}</span>
                        <span className="font-mono text-[10px] text-slate-400">{co.orgNr}</span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-400">
                        {lang === "sv" ? co.summarySv : co.summaryEn}
                      </div>
                    </div>
                  </div>
                  <span className="shrink-0 rounded bg-[#131A22] px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                    {co.badge}
                  </span>
                </label>
              ))}
            </div>

            <div className="mt-5 flex items-center justify-end gap-2 border-t border-[#1E293B] pt-3">
              <button
                type="button"
                onClick={() => setSandboxDialogOpen(false)}
                className="rounded border border-[#1E293B] px-3 py-1.5 text-xs text-slate-300 hover:bg-[#1E293B]"
              >
                {t("Avbryt", "Cancel")}
              </button>
              <button
                id="confirm-fortnox-sandbox-btn"
                type="button"
                disabled={connectingFortnox}
                onClick={handleConfirmFortnoxSandbox}
                className="flex items-center gap-1.5 rounded bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>
                  {connectingFortnox
                    ? t("Hämtar SIE4 + AR...", "Fetching SIE4 + AR...")
                    : t("Godkänn Fortnox & hämta SIE4", "Authorize Fortnox & Fetch SIE4")}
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
        <div className="flex min-h-screen items-center justify-center bg-[#0B0F14] font-mono text-xs text-slate-400">
          LADDAR KUNDPORTAL...
        </div>
      }
    >
      <ApplyPortalContent />
    </Suspense>
  );
}
