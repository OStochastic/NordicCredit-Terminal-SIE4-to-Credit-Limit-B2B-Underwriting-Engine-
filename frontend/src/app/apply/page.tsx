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
  Landmark,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  UploadCloud,
  X,
} from "lucide-react";
import {
  ApplicantPublicStatus,
  FortnoxAuthUrlResponse,
  ProductType,
  SandboxProfileId,
  authorizeApplicationFortnoxSandbox,
  createCreditApplication,
  formatSEK,
  getApplicantPublicStatus,
  getApplicationFortnoxAuthUrl,
  productLabelSv,
  uploadApplicationSIE4,
} from "@/lib/api";

type WizardStep = 1 | 2 | 3;

const PRODUCT_OPTIONS: {
  id: ProductType;
  title: string;
  desc: string;
  icon: React.ElementType;
}[] = [
  {
    id: "CORPORATE_CARD",
    title: "Företagskort",
    desc: "30 dagars räntefri månadskredit för teamutlägg, molntjänster och resor.",
    icon: CreditCard,
  },
  {
    id: "CREDIT_LINE",
    title: "Rörelsekredit",
    desc: "Flexibelt rörelsekapital kopplat till bolagets kassaflöde i Fortnox.",
    icon: Landmark,
  },
  {
    id: "INVOICE_CREDIT",
    title: "Fakturakredit",
    desc: "Snabb likviditet mot utställda kundfakturor och löpande orderstock.",
    icon: FileCode2,
  },
];

const SANDBOX_COMPANIES: {
  id: SandboxProfileId;
  name: string;
  orgNr: string;
  summary: string;
  badge: string;
}[] = [
  {
    id: "healthy_saas",
    name: "NordicFlow SaaS AB",
    orgNr: "559214-8821",
    summary: "Lönsamt SaaS-bolag · Soliditet ~58% · Rent skattekonto (1630)",
    badge: "Stark profil (AA)",
  },
  {
    id: "liquidity_strain",
    name: "SveaBygg Entreprenad AB",
    orgNr: "556842-3190",
    summary: "Lönsamt byggbolag · Stigande 2440 leverantörsskulder · Kassalikviditet ~84%",
    badge: "Manuell prövning (B)",
  },
  {
    id: "tax_kbr_distress",
    name: "SnabbHandel Retail AB",
    orgNr: "559103-7745",
    summary: "Förbrukat eget kapital (ABL 25:13 KBR) + obetalda skatteskulder (1630/2650)",
    badge: "Avslagsprofil (D)",
  },
];

function ApplyPortalContent() {
  const searchParams = useSearchParams();
  const urlAppId = searchParams.get("application_id");

  const [step, setStep] = useState<WizardStep>(1);
  const [applicationId, setApplicationId] = useState<string | null>(urlAppId);
  const [publicStatus, setPublicStatus] = useState<ApplicantPublicStatus | null>(null);

  // Lookup existing application
  const [lookupInput, setLookupInput] = useState("");

  // Step 1 form state
  const [productType, setProductType] = useState<ProductType>("CORPORATE_CARD");
  const [requestedLimit, setRequestedLimit] = useState<number>(250_000);
  const [applicantName, setApplicantName] = useState("");
  const [applicantRole, setApplicantRole] = useState("VD / Firmatecknare");
  const [applicantEmail, setApplicantEmail] = useState("");
  const [applicantPhone, setApplicantPhone] = useState("");
  const [companyNameInput, setCompanyNameInput] = useState("");
  const [purpose, setPurpose] = useState("");
  const [consentAccepted, setConsentAccepted] = useState(true);

  // Step 2 Fortnox OAuth & fallback upload state
  const [submitting, setSubmitting] = useState(false);
  const [connectingFortnox, setConnectingFortnox] = useState(false);
  const [uploadingSie, setUploadingSie] = useState(false);
  const [refreshingStatus, setRefreshingStatus] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fortnox Sandbox OAuth Consent Dialog
  const [sandboxDialogOpen, setSandboxDialogOpen] = useState(false);
  const [authPreview, setAuthPreview] = useState<FortnoxAuthUrlResponse | null>(null);
  const [selectedSandboxCompany, setSelectedSandboxCompany] =
    useState<SandboxProfileId>("healthy_saas");

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadApplicationStatus = useCallback(async (id: string) => {
    setRefreshingStatus(true);
    setError(null);
    try {
      const status = await getApplicantPublicStatus(id);
      setApplicationId(status.application_id);
      setPublicStatus(status);
      setStep(status.status === "AWAITING_FORTNOX" ? 2 : 3);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kunde inte hämta ansökningsstatus.");
    } finally {
      setRefreshingStatus(false);
    }
  }, []);

  useEffect(() => {
    if (urlAppId) {
      void loadApplicationStatus(urlAppId);
    }
  }, [urlAppId, loadApplicationStatus]);

  const handleSubmitStep1 = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!applicantName.trim() || !applicantEmail.trim()) {
      setError("Ange både namn på kontaktperson och företags-e-post.");
      return;
    }
    if (!consentAccepted) {
      setError("Du behöver godkänna samtycket för Fortnox-inhämtning och kreditprövning.");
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
        product_type: productType,
        requested_limit_sek: requestedLimit,
        purpose: purpose.trim(),
        consent_accepted: true,
      });
      setApplicationId(created.application_id);
      const status = await getApplicantPublicStatus(created.application_id);
      setPublicStatus(status);
      setStep(2);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kunde inte skapa kreditansökan.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleFortnoxLoginClick = async () => {
    if (!applicationId) return;
    setConnectingFortnox(true);
    setError(null);
    try {
      const auth = await getApplicationFortnoxAuthUrl(applicationId);
      if (auth.fortnox_mode === "live_oauth2") {
        // Real Fortnox OAuth2 redirect -> Fortnox redirects back to /api/fortnox/callback -> /apply?application_id=...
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

  const handleResetNewApplication = () => {
    setApplicationId(null);
    setPublicStatus(null);
    setStep(1);
    setError(null);
    setApplicantName("");
    setApplicantEmail("");
    setApplicantPhone("");
    setCompanyNameInput("");
    setPurpose("");
  };

  const handleLookupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = lookupInput.trim().toUpperCase();
    if (!cleaned) return;
    void loadApplicationStatus(cleaned);
  };

  return (
    <div className="min-h-screen bg-[#0B0F14] text-slate-200">
      {/* Credit Institution Customer Portal Topbar */}
      <header className="sticky top-0 z-30 border-b border-[#1E293B] bg-[#0B0F14]/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded border border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
              <Landmark className="h-4 w-4" />
            </div>
            <div>
              <div className="font-mono text-xs font-bold tracking-[0.14em] text-slate-100">
                NORDIC CREDIT INSTITUT <span className="text-slate-600">//</span>{" "}
                <span className="text-emerald-400">KUNDANSÖKAN</span>
              </div>
              <div className="font-mono text-[10px] text-slate-400">
                SNABB B2B-KREDITPRÖVNING MED FORTNOX-INLOGGNING (SIE4)
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <form onSubmit={handleLookupSubmit} className="flex items-center">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                <input
                  id="lookup-application-input"
                  type="text"
                  value={lookupInput}
                  onChange={(e) => setLookupInput(e.target.value)}
                  placeholder="Ärende-ID (t.ex. APP-2026-NF01)"
                  className="w-52 rounded-l border border-[#1E293B] bg-[#0F151D] py-1.5 pl-8 pr-2 font-mono text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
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
              <span>Handläggarterminal</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-8 pb-16">
        {/* Hero Intro */}
        <div className="mb-6">
          <h1 className="text-2xl font-bold tracking-tight text-slate-50">
            Ansök om företagskredit med Fortnox
          </h1>
          <p className="mt-1.5 text-sm text-slate-400">
            Logga in med ert Fortnox-konto så hämtar vi automatiskt bokföringsunderlag (SIE4) och
            beräknar er månadskreditlimit direkt enligt svensk BAS-standard — helt utan manuell
            PDF-hantering.
          </p>
        </div>

        {/* 3-Step Progress Stepper */}
        <div className="mb-6 grid grid-cols-3 gap-2">
          {[
            { num: 1, title: "1. Företag & kreditbehov" },
            { num: 2, title: "2. Logga in med Fortnox" },
            { num: 3, title: "3. Preliminärt besked" },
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
        {/* STEP 1: COMPANY & CREDIT NEED FORM                             */}
        {/* ============================================================== */}
        {step === 1 && (
          <form
            id="credit-application-form"
            onSubmit={handleSubmitStep1}
            className="terminal-panel space-y-6 rounded-md p-6"
          >
            {/* Credit Product Selector */}
            <div>
              <label className="mb-2 block font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-300">
                Välj kreditprodukt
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
                      <Icon
                        className={`h-4 w-4 ${active ? "text-sky-400" : "text-slate-400"}`}
                      />
                      <div className="mt-2 text-xs font-semibold text-slate-100">{opt.title}</div>
                      <p className="mt-1 text-[11px] leading-relaxed text-slate-400">{opt.desc}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Requested Monthly Credit Limit */}
            <div className="terminal-subpanel rounded p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <label
                  htmlFor="requested-limit-slider"
                  className="font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-300"
                >
                  Önskad månadskreditlimit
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

            {/* Contact & Company Details */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="applicant-name-input"
                  className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-slate-400"
                >
                  Kontaktperson / Firmatecknare *
                </label>
                <input
                  id="applicant-name-input"
                  type="text"
                  required
                  value={applicantName}
                  onChange={(e) => setApplicantName(e.target.value)}
                  placeholder="t.ex. Sofia Lindqvist"
                  className="w-full rounded border border-[#1E293B] bg-[#0F151D] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="applicant-role-input"
                  className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-slate-400"
                >
                  Befattning
                </label>
                <input
                  id="applicant-role-input"
                  type="text"
                  value={applicantRole}
                  onChange={(e) => setApplicantRole(e.target.value)}
                  placeholder="VD / Ekonomichef"
                  className="w-full rounded border border-[#1E293B] bg-[#0F151D] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="applicant-email-input"
                  className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-slate-400"
                >
                  Företags-e-post *
                </label>
                <input
                  id="applicant-email-input"
                  type="email"
                  required
                  value={applicantEmail}
                  onChange={(e) => setApplicantEmail(e.target.value)}
                  placeholder="sofia@dittbolag.se"
                  className="w-full rounded border border-[#1E293B] bg-[#0F151D] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="applicant-phone-input"
                  className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-slate-400"
                >
                  Telefonnummer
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
                  htmlFor="company-name-input"
                  className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-slate-400"
                >
                  Bolagsnamn (verifieras automatiskt via Fortnox)
                </label>
                <input
                  id="company-name-input"
                  type="text"
                  value={companyNameInput}
                  onChange={(e) => setCompanyNameInput(e.target.value)}
                  placeholder="Valfritt — hämtas från Fortnox"
                  className="w-full rounded border border-[#1E293B] bg-[#0F151D] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="purpose-input"
                  className="mb-1.5 block font-mono text-[10px] uppercase tracking-wider text-slate-400"
                >
                  Ändamål med krediten
                </label>
                <input
                  id="purpose-input"
                  type="text"
                  value={purpose}
                  onChange={(e) => setPurpose(e.target.value)}
                  placeholder="t.ex. Företagskort för teamutlägg och SaaS-kostnader"
                  className="w-full rounded border border-[#1E293B] bg-[#0F151D] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                />
              </div>
            </div>

            {/* Consent Checkbox */}
            <label className="flex cursor-pointer items-start gap-3 rounded border border-[#1E293B] bg-[#0F151D] p-3.5 text-xs text-slate-300">
              <input
                id="consent-checkbox"
                type="checkbox"
                checked={consentAccepted}
                onChange={(e) => setConsentAccepted(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-[#0B0F14] accent-emerald-500"
              />
              <span className="leading-relaxed">
                Jag bekräftar att jag är behörig företrädare och samtycker till att{" "}
                <strong className="text-slate-100">NordicCredit Institut</strong> inhämtar
                läsbehörighet till bolagets bokföring (SIE4) och företagsinformation via Fortnox
                för kreditprövning, limitberäkning och löpande kredituppföljning.
              </span>
            </label>

            <div className="flex items-center justify-between border-t border-[#1E293B] pt-4">
              <span className="flex items-center gap-1.5 font-mono text-[10px] text-slate-400">
                <Lock className="h-3.5 w-3.5 text-emerald-400" />
                Krypterad OAuth2-anslutning · Ingen UC-förfrågan i steg 1
              </span>
              <button
                id="submit-application-step1-btn"
                type="submit"
                disabled={submitting}
                className="flex items-center gap-2 rounded bg-emerald-600 px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 disabled:opacity-50"
              >
                <span>{submitting ? "Skapar ärende..." : "Fortsätt till Fortnox-inloggning"}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </form>
        )}

        {/* ============================================================== */}
        {/* STEP 2: LOGIN WITH FORTNOX (OAUTH2 APPLICATION STEP)           */}
        {/* ============================================================== */}
        {step === 2 && applicationId && (
          <div id="fortnox-login-step" className="space-y-4">
            <div className="terminal-panel rounded-md p-6">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E293B] pb-4">
                <div>
                  <span className="rounded border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 font-mono text-[10px] font-bold text-sky-300">
                    ÄRENDE {applicationId}
                  </span>
                  <h2 className="mt-2 text-lg font-bold text-slate-50">
                    Verifiera bolaget &amp; logga in med Fortnox
                  </h2>
                  <p className="mt-1 text-xs text-slate-400">
                    Sökande: <strong className="text-slate-200">{publicStatus?.applicant_name}</strong>{" "}
                    · {productLabelSv(publicStatus?.product_type || productType)} · Begärd limit:{" "}
                    <strong className="font-mono text-slate-100">
                      {formatSEK(publicStatus?.requested_limit_sek || requestedLimit)}
                    </strong>
                  </p>
                </div>
              </div>

              {/* Primary Fortnox OAuth2 Card */}
              <div className="mt-5 rounded-md border border-emerald-500/35 bg-emerald-950/20 p-5">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-2">
                    <div className="inline-flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-widest text-emerald-400">
                      <ShieldCheck className="h-4 w-4" />
                      <span>Fortnox OAuth2 · Endast läsbehörighet</span>
                    </div>
                    <h3 className="text-base font-semibold text-slate-100">
                      Logga in med ert Fortnox-konto
                    </h3>
                    <ul className="space-y-1 text-xs text-slate-300">
                      <li className="flex items-center gap-2">
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                        <span>
                          <code className="font-mono text-[11px] text-emerald-300">bookkeeping</code>{" "}
                          — Hämtar komplett SIE4-huvudbok automatiskt för BAS-analys
                        </span>
                      </li>
                      <li className="flex items-center gap-2">
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                        <span>
                          <code className="font-mono text-[11px] text-emerald-300">
                            companyinformation
                          </code>{" "}
                          — Verifierar bolagsnamn och organisationsnummer
                        </span>
                      </li>
                      <li className="flex items-center gap-2">
                        <Lock className="h-3.5 w-3.5 text-emerald-400" />
                        <span>
                          Vi kan aldrig ändra, skapa eller bokföra något i ert Fortnox. Åtkomsten
                          kan återkallas när som helst.
                        </span>
                      </li>
                    </ul>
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
                      {connectingFortnox ? "Ansluter Fortnox..." : "Logga in med Fortnox"}
                    </span>
                  </button>
                </div>
              </div>

              {/* Secondary Fallback: Manual SIE4 Upload */}
              <div className="mt-5 border-t border-[#1E293B] pt-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="text-xs font-semibold text-slate-200">
                      Använder ni Visma, Bokio eller annat bokföringsprogram?
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      Du kan istället ladda upp årets SIE4-export (<code>.se</code>) direkt till
                      ärende {applicationId}.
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
                      <span>{uploadingSie ? "Analyserar SIE4..." : "Ladda upp SIE4 (.se)"}</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ============================================================== */}
        {/* STEP 3: CUSTOMER PRELIMINARY / FINAL DECISION VIEW             */}
        {/* ============================================================== */}
        {step === 3 && publicStatus && (
          <div id="applicant-decision-view" className="space-y-4">
            {(() => {
              const isFinalApproved = publicStatus.officer_decision === "APPROVED_FINAL";
              const isCounterOffer = publicStatus.officer_decision === "COUNTER_OFFER";
              const isFinalDeclined = publicStatus.officer_decision === "DECLINED_FINAL";
              const isPrelimApproved =
                !publicStatus.officer_decision && publicStatus.preliminary_verdict === "APPROVED";
              const isPrelimDeclined =
                !publicStatus.officer_decision && publicStatus.preliminary_verdict === "DECLINED";

              const tone =
                isFinalApproved || isPrelimApproved
                  ? {
                      border: "border-emerald-500/40",
                      stripe: "bg-emerald-500",
                      badge: "bg-emerald-500/15 text-emerald-300 border-emerald-500/40",
                      label: isFinalApproved ? "SLUTLIGT BEVILJAD" : "PRELIMINÄRT GODKÄND",
                      Icon: CheckCircle2,
                    }
                  : isFinalDeclined || isPrelimDeclined
                  ? {
                      border: "border-rose-500/40",
                      stripe: "bg-rose-500",
                      badge: "bg-rose-500/15 text-rose-300 border-rose-500/40",
                      label: isFinalDeclined ? "AVSLAGEN" : "PRELIMINÄRT AVSLAG",
                      Icon: AlertOctagon,
                    }
                  : {
                      border: "border-amber-500/40",
                      stripe: "bg-amber-500",
                      badge: "bg-amber-500/15 text-amber-300 border-amber-500/40",
                      label: isCounterOffer ? "MOTBUD FRÅN KREDITKOMMITTÉ" : "MANUELL KREDITPRÖVNING",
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
                        {tone.label}
                      </span>
                      <div className="flex items-center gap-2 font-mono text-[11px] text-slate-400">
                        <span>ÄRENDE {publicStatus.application_id}</span>
                        {publicStatus.fortnox_connected && (
                          <span className="inline-flex items-center gap-1 rounded border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" />
                            FORTNOX ANSLUTEN
                          </span>
                        )}
                      </div>
                    </div>

                    <h2
                      id="applicant-headline"
                      className="mt-3 text-xl font-bold text-slate-50"
                    >
                      {publicStatus.customer_headline_sv}
                    </h2>
                    <p className="mt-1.5 text-sm leading-relaxed text-slate-300">
                      {publicStatus.customer_message_sv}
                    </p>

                    {/* Key Metrics Summary for Applicant */}
                    <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div className="terminal-subpanel rounded p-3.5">
                        <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
                          Verifierat bolag (Fortnox)
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-slate-100">
                          <Building2 className="h-3.5 w-3.5 text-sky-400" />
                          <span>{publicStatus.company_name || "Ej verifierat"}</span>
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                          Org.nr: {publicStatus.org_nr || "—"}
                        </div>
                      </div>

                      <div className="terminal-subpanel rounded p-3.5">
                        <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
                          Begärd månadslimit
                        </div>
                        <div className="mt-1 font-mono text-lg font-bold text-slate-200 tabular-nums">
                          {formatSEK(publicStatus.requested_limit_sek)}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          {productLabelSv(publicStatus.product_type)}
                        </div>
                      </div>

                      <div className="terminal-subpanel rounded p-3.5">
                        <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
                          {publicStatus.officer_decision
                            ? "Beviljad månadslimit"
                            : "Indikativ månadslimit"}
                        </div>
                        <div
                          id="applicant-limit-value"
                          className="mt-1 font-mono text-lg font-extrabold text-slate-50 tabular-nums"
                        >
                          {formatSEK(displayedLimit ?? 0)}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-400">
                          {publicStatus.officer_decision
                            ? "Slutligt kreditkommittébeslut"
                            : "Beräknat från Fortnox SIE4"}
                        </div>
                      </div>
                    </div>

                    {publicStatus.key_highlights_sv.length > 0 && (
                      <div className="mt-4 rounded border border-[#1E293B] bg-[#0F151D] p-3.5">
                        <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                          Underlag &amp; beskedspunkter
                        </div>
                        <ul className="mt-2 space-y-1.5 text-xs text-slate-300">
                          {publicStatus.key_highlights_sv.map((item, idx) => (
                            <li key={idx} className="flex items-start gap-2">
                              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-sky-400" />
                              <span>{item}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* Action Bar */}
                    <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[#1E293B] pt-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          id="refresh-applicant-status-btn"
                          type="button"
                          disabled={refreshingStatus}
                          onClick={() => void loadApplicationStatus(publicStatus.application_id)}
                          className="flex items-center gap-1.5 rounded border border-[#334155] bg-[#0F151D] px-3 py-2 text-xs font-medium text-slate-200 hover:border-sky-500/50 hover:text-sky-300"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${refreshingStatus ? "animate-spin" : ""}`}
                          />
                          <span>Uppdatera ärendestatus</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleResetNewApplication}
                          className="rounded border border-[#1E293B] px-3 py-2 text-xs font-medium text-slate-400 hover:bg-[#1E293B] hover:text-slate-200"
                        >
                          Ny ansökan
                        </button>
                      </div>

                      <Link
                        id="open-in-officer-terminal-btn"
                        href={`/?application_id=${encodeURIComponent(publicStatus.application_id)}`}
                        className="flex items-center gap-1.5 rounded border border-sky-500/40 bg-sky-500/15 px-4 py-2 text-xs font-semibold text-sky-200 transition-colors hover:bg-sky-500/25"
                      >
                        <span>Öppna i Kreditinstitutets Handläggarterminal</span>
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
      {/* FORTNOX OAUTH2 CONSENT MODAL (SANDBOX LOGIN SIMULATION)        */}
      {/* ============================================================== */}
      {sandboxDialogOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="fortnox-oauth-dialog-title"
        >
          <div className="terminal-panel w-full max-w-lg rounded-md border border-emerald-500/40 p-5">
            <div className="flex items-start justify-between border-b border-[#1E293B] pb-3">
              <div>
                <div className="flex items-center gap-2 font-mono text-[10px] font-bold uppercase tracking-widest text-emerald-400">
                  <ShieldCheck className="h-4 w-4" />
                  <span>Fortnox OAuth2 Inloggning (Sandbox)</span>
                </div>
                <h2
                  id="fortnox-oauth-dialog-title"
                  className="mt-1 text-base font-bold text-slate-100"
                >
                  Godkänn läsbehörighet för NordicCredit Institut
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSandboxDialogOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-[#1E293B] hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs text-slate-300">
              <p className="leading-relaxed text-slate-300">
                <strong className="text-slate-100">NordicCredit Institut</strong> begär
                läsrättighet till ert Fortnox-konto för ansökan{" "}
                <code className="rounded bg-[#0F151D] px-1.5 py-0.5 font-mono text-sky-300">
                  {applicationId}
                </code>
                . I produktion sker detta direkt på{" "}
                <code className="font-mono text-emerald-300">apps.fortnox.se/oauth-v1/auth</code>.
              </p>

              <div className="space-y-2">
                <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Välj Fortnox-företag att logga in med:
                </div>
                {SANDBOX_COMPANIES.map((co) => {
                  const active = selectedSandboxCompany === co.id;
                  return (
                    <button
                      key={co.id}
                      id={`sandbox-company-${co.id}`}
                      type="button"
                      onClick={() => setSelectedSandboxCompany(co.id)}
                      className={`flex w-full items-start justify-between gap-2 rounded border p-3 text-left transition-colors ${
                        active
                          ? "border-emerald-500/70 bg-emerald-500/10"
                          : "border-[#1E293B] bg-[#0F151D] hover:border-[#334155]"
                      }`}
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-100">{co.name}</span>
                          <span className="font-mono text-[10px] text-slate-400">{co.orgNr}</span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-400">{co.summary}</div>
                      </div>
                      <span className="shrink-0 rounded border border-[#334155] bg-[#131A22] px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                        {co.badge}
                      </span>
                    </button>
                  );
                })}
              </div>

              {authPreview && (
                <div className="terminal-subpanel rounded p-2.5 font-mono text-[10px] text-slate-500">
                  <div>Scopes: {authPreview.scopes} (access_type=offline · 45d refresh rotation)</div>
                  <div className="mt-0.5 truncate text-sky-400/80">{authPreview.auth_url}</div>
                </div>
              )}
            </div>

            <div className="mt-5 flex items-center justify-end gap-2 border-t border-[#1E293B] pt-3">
              <button
                type="button"
                onClick={() => setSandboxDialogOpen(false)}
                className="rounded border border-[#1E293B] px-3 py-1.5 text-xs font-medium text-slate-400 hover:bg-[#1E293B] hover:text-slate-200"
              >
                Avbryt
              </button>
              <button
                id="confirm-applicant-fortnox-btn"
                type="button"
                disabled={connectingFortnox}
                onClick={handleConfirmFortnoxSandbox}
                className="flex items-center gap-1.5 rounded bg-emerald-600 px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-emerald-500 disabled:opacity-50"
              >
                {connectingFortnox ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                )}
                <span>Godkänn åtkomst &amp; skicka ansökan</span>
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
          LADDAR KUNDPORTAL FÖR KREDITANSÖKAN...
        </div>
      }
    >
      <ApplyPortalContent />
    </Suspense>
  );
}
