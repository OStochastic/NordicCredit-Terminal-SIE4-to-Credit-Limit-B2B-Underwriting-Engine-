"use client";

import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { TerminalHeader } from "@/components/TerminalHeader";
import { ApplicationsQueue } from "@/components/ApplicationsQueue";
import { OfficerDecisionPanel } from "@/components/OfficerDecisionPanel";
import { IngestionPanel } from "@/components/IngestionPanel";
import { VerificationTrustStrip } from "@/components/VerificationTrustStrip";
import { DecisionBanner } from "@/components/DecisionBanner";
import { RatiosGrid } from "@/components/RatiosGrid";
import { FinancialCharts } from "@/components/FinancialCharts";
import { StressTestPanel } from "@/components/StressTestPanel";
import { RiskFlagLog } from "@/components/RiskFlagLog";
import { StatementInspector } from "@/components/StatementInspector";
import {
  AuditLogItem,
  CreditApplicationDetail,
  CreditApplicationSummary,
  FortnoxStatus,
  OfficerDecisionType,
  ProductType,
  UnderwritingDecision,
  approveFourEyesDecision,
  fetchAuditById,
  fetchAudits,
  formatSEK,
  getCreditApplicationDetail,
  getFortnoxStatus,
  listCreditApplications,
  recordOfficerDecision,
  resyncApplicationFortnox,
  revokeApplicationFortnox,
  simulateStress,
  syncFortnoxSIE4,
  uploadSIE4,
} from "@/lib/api";

function CreditInstitutionWorkspace() {
  const searchParams = useSearchParams();
  const urlAppId = searchParams.get("application_id");

  const [applications, setApplications] = useState<CreditApplicationSummary[]>([]);
  const [selectedAppDetail, setSelectedAppDetail] = useState<CreditApplicationDetail | null>(null);
  const [adHocMode, setAdHocMode] = useState<boolean>(false);

  const [decision, setDecision] = useState<UnderwritingDecision | null>(null);
  const [baselineDecision, setBaselineDecision] = useState<UnderwritingDecision | null>(null);
  const [audits, setAudits] = useState<AuditLogItem[]>([]);
  const [fortnoxStatus, setFortnoxStatus] = useState<FortnoxStatus | null>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [uploading, setUploading] = useState<boolean>(false);
  const [resyncing, setResyncing] = useState<boolean>(false);
  const [submittingDecision, setSubmittingDecision] = useState<boolean>(false);
  const [simulating, setSimulating] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [revenueShockPct, setRevenueShockPct] = useState<number>(0);
  const [stDebtShockPct, setStDebtShockPct] = useState<number>(0);
  const [policyCapPct, setPolicyCapPct] = useState<number>(100);
  const [simProductType, setSimProductType] = useState<ProductType>("CORPORATE_CARD");
  const simulateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const resetStressSliders = useCallback((product: ProductType = "CORPORATE_CARD") => {
    setRevenueShockPct(0);
    setStDebtShockPct(0);
    setPolicyCapPct(100);
    setSimProductType(product);
  }, []);

  const refreshMetadata = useCallback(async () => {
    try {
      const [appList, auditList, fxStatus] = await Promise.all([
        listCreditApplications(),
        fetchAudits(25),
        getFortnoxStatus(),
      ]);
      setApplications(appList);
      setAudits(auditList);
      setFortnoxStatus(fxStatus);
      setError(null);
      return appList;
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Kunde inte nå kreditmotorn (/api). Kontrollera att FastAPI körs på port 8000."
      );
      return null;
    }
  }, []);

  const bootstrap = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [appList, fxStatus, auditList] = await Promise.all([
        listCreditApplications(),
        getFortnoxStatus(),
        fetchAudits(25),
      ]);
      setApplications(appList);
      setFortnoxStatus(fxStatus);
      setAudits(auditList);

      const targetId =
        (urlAppId && appList.some((a) => a.application_id === urlAppId) ? urlAppId : null) ||
        appList[0]?.application_id ||
        null;

      if (targetId) {
        const detail = await getCreditApplicationDetail(targetId);
        setSelectedAppDetail(detail);
        setDecision(detail.decision);
        setBaselineDecision(detail.decision);
        setSimProductType(detail.decision?.product_type || detail.product_type);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Kunde inte ansluta till FastAPI-backend (/api). Starta servern på port 8000 och försök igen."
      );
    } finally {
      setLoading(false);
    }
  }, [urlAppId]);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  const openApplication = useCallback(
    async (applicationId: string) => {
      setLoading(true);
      setError(null);
      try {
        const detail = await getCreditApplicationDetail(applicationId);
        setSelectedAppDetail(detail);
        setAdHocMode(false);
        setDecision(detail.decision);
        setBaselineDecision(detail.decision);
        resetStressSliders(detail.decision?.product_type || detail.product_type);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Kunde inte öppna kreditärende.");
      } finally {
        setLoading(false);
      }
    },
    [resetStressSliders]
  );

  const triggerStressSimulation = useCallback(
    (revShock: number, debtShock: number, capPct: number, prodType: ProductType) => {
      if (!baselineDecision) return;
      if (simulateTimerRef.current) clearTimeout(simulateTimerRef.current);

      if (
        revShock === 0 &&
        debtShock === 0 &&
        capPct === 100 &&
        prodType === baselineDecision.product_type
      ) {
        setDecision(baselineDecision);
        setSimulating(false);
        return;
      }

      setSimulating(true);
      simulateTimerRef.current = setTimeout(async () => {
        try {
          const simulated = await simulateStress({
            audit_id: baselineDecision.audit_id,
            revenue_shock_pct: revShock,
            st_debt_shock_pct: debtShock,
            policy_cap_pct: capPct,
            product_type: prodType,
          });
          setDecision(simulated);
          setError(null);
        } catch (err) {
          setError(
            err instanceof Error ? `Simuleringsfel: ${err.message}` : "Stresstest misslyckades."
          );
        } finally {
          setSimulating(false);
        }
      }, 120);
    },
    [baselineDecision]
  );

  const handleUploadAdHocFile = async (file: File) => {
    setUploading(true);
    setError(null);
    try {
      const result = await uploadSIE4(file);
      setAdHocMode(true);
      setDecision(result);
      setBaselineDecision(result);
      resetStressSliders(result.product_type);
      await refreshMetadata();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kunde inte läsa SIE4-filen.");
    } finally {
      setUploading(false);
    }
  };

  const handleResyncApplicantFortnox = async () => {
    if (!selectedAppDetail) return;
    setResyncing(true);
    setError(null);
    try {
      const updated = await resyncApplicationFortnox(selectedAppDetail.application_id);
      setSelectedAppDetail(updated);
      setDecision(updated.decision);
      setBaselineDecision(updated.decision);
      resetStressSliders(updated.decision?.product_type || updated.product_type);
      await refreshMetadata();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fortnox-synkning misslyckades.");
    } finally {
      setResyncing(false);
    }
  };

  const handleRevokeApplicantFortnox = async () => {
    if (!selectedAppDetail) return;
    setError(null);
    try {
      const updated = await revokeApplicationFortnox(selectedAppDetail.application_id);
      setSelectedAppDetail(updated);
      await refreshMetadata();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kunde inte återkalla Fortnox-åtkomst.");
    }
  };

  const handleOfficerDecision = async (payload: {
    decision: OfficerDecisionType;
    approved_limit_sek: number;
    officer_name: string;
    officer_notes: string;
  }) => {
    if (!selectedAppDetail) return;
    setSubmittingDecision(true);
    setError(null);
    try {
      const updated = await recordOfficerDecision(selectedAppDetail.application_id, payload);
      setSelectedAppDetail(updated);
      await refreshMetadata();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kunde inte spara kreditbeslut.");
    } finally {
      setSubmittingDecision(false);
    }
  };

  const handleApproveFourEyes = async (payload: {
    approver_name: string;
    decision?: OfficerDecisionType;
    approved_limit_sek?: number;
    approver_notes?: string;
  }) => {
    if (!selectedAppDetail) return;
    setSubmittingDecision(true);
    setError(null);
    try {
      const updated = await approveFourEyesDecision(selectedAppDetail.application_id, payload);
      setSelectedAppDetail(updated);
      await refreshMetadata();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Kunde inte genomföra Four-Eyes-godkännande."
      );
    } finally {
      setSubmittingDecision(false);
    }
  };

  const handleLoadAudit = async (auditId: string) => {
    setLoading(true);
    setError(null);
    try {
      const result = await fetchAuditById(auditId);
      setDecision(result);
      setBaselineDecision(result);
      resetStressSliders(result.product_type);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kunde inte ladda historisk granskning.");
    } finally {
      setLoading(false);
    }
  };

  // Live Telemetry Computations
  const pendingCount = applications.filter(
    (a) =>
      a.status === "DRAFT_KYC" ||
      a.status === "AWAITING_DATA" ||
      a.status === "UNDER_REVIEW" ||
      a.status === "AWAITING_SECOND_APPROVAL"
  ).length;

  const koStoppedCount = applications.filter((a) => a.engine_verdict === "DECLINED").length;
  const approvedOrEligibleLimits = applications
    .map((a) => a.officer_approved_limit_sek ?? a.engine_recommended_limit_sek ?? 0)
    .filter((v) => v > 0);
  const avgLimit =
    approvedOrEligibleLimits.length > 0
      ? approvedOrEligibleLimits.reduce((s, v) => s + v, 0) / approvedOrEligibleLimits.length
      : 0;

  return (
    <div className="min-h-screen bg-white text-[#111111]">
      <TerminalHeader
        decision={decision}
        activeApplicationId={!adHocMode ? selectedAppDetail?.application_id || null : null}
        pendingCount={pendingCount}
        fortnoxStatus={fortnoxStatus}
      />

      {/* Ramp-Style Live Telemetry Bar */}
      <div className="border-b border-zinc-200 bg-[#F7F7F5]">
        <div className="mx-auto flex max-w-[1440px] items-center gap-2 overflow-x-auto px-4 py-2.5">
          <div className="inline-flex shrink-0 items-center gap-2 rounded-full border border-zinc-200 bg-white px-3 py-1 font-mono text-[11px] tabular-nums">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            <span className="text-zinc-500">ANSÖKNINGAR I KÖ:</span>
            <strong id="telemetry-queue-count" className="text-[#111111]">
              {applications.length}
            </strong>
          </div>
          <div className="inline-flex shrink-0 items-center gap-2 rounded-full border border-zinc-200 bg-white px-3 py-1 font-mono text-[11px] tabular-nums">
            <span className="text-zinc-500">GENOMSNITTLIG LIMIT:</span>
            <strong className="text-[#111111]">{formatSEK(avgLimit, true)}</strong>
          </div>
          <div className="inline-flex shrink-0 items-center gap-2 rounded-full border border-zinc-200 bg-white px-3 py-1 font-mono text-[11px] tabular-nums">
            <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
            <span className="text-zinc-500">KO-STOPPADE:</span>
            <strong className="text-[#991B1B]">{koStoppedCount}</strong>
          </div>
          <div className="inline-flex shrink-0 items-center gap-2 rounded-full border border-zinc-200 bg-white px-3 py-1 font-mono text-[11px] tabular-nums">
            <span className="text-zinc-500">POLICY:</span>
            <strong className="text-[#111111]">{decision?.policy_version || "2026.2"}</strong>
          </div>
        </div>
      </div>

      {/* Main Two-Column Desktop / Stacked Mobile Workspace */}
      <main className="mx-auto max-w-[1440px] px-4 py-6 pb-16">
        {/* Actionable Backend Unreachable / Error Banner */}
        {error && !adHocMode && (
          <div
            role="alert"
            className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#991B1B]"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => void bootstrap()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#FECACA] bg-white px-3 py-1.5 text-xs font-semibold text-[#991B1B] hover:bg-rose-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Försök igen</span>
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
          {/* Left Rail: Compact Application Queue */}
          <div className="lg:col-span-3 lg:sticky lg:top-[108px]">
            <ApplicationsQueue
              applications={applications}
              selectedApplicationId={selectedAppDetail?.application_id || null}
              adHocMode={adHocMode}
              loading={loading}
              onSelectApplication={(id) => void openApplication(id)}
              onRefreshQueue={() => void refreshMetadata()}
              onToggleAdHoc={() => setAdHocMode((prev) => !prev)}
            />
          </div>

          {/* Right Main Dossier */}
          <div className="space-y-5 lg:col-span-9 min-w-0">
            {adHocMode && (
              <IngestionPanel
                decision={decision}
                uploading={uploading}
                syncingFortnox={resyncing}
                fortnoxStatus={fortnoxStatus}
                error={error}
                onUploadFile={handleUploadAdHocFile}
                onSyncFortnox={async () => {
                  const res = await syncFortnoxSIE4("healthy_saas");
                  setDecision(res);
                  setBaselineDecision(res);
                  resetStressSliders(res.product_type);
                  await refreshMetadata();
                }}
              />
            )}

            {loading && !decision ? (
              <div className="ramp-surface flex h-60 flex-col items-center justify-center gap-2 rounded-2xl px-6 text-center">
                <RefreshCw className="h-5 w-5 animate-spin text-zinc-500" />
                <div className="text-sm font-medium text-[#111111]">
                  Hämtar kreditärenden och BAS-underlag…
                </div>
                <div className="font-mono text-xs text-zinc-500">
                  Ansluter till /api/applications (Policy 2026.2)
                </div>
              </div>
            ) : decision ? (
              <>
                <VerificationTrustStrip
                  decision={decision}
                  application={!adHocMode ? selectedAppDetail : null}
                />

                <DecisionBanner
                  decision={decision}
                  baselineDecision={baselineDecision}
                  applicationId={!adHocMode ? selectedAppDetail?.application_id || null : null}
                  stressParams={{
                    revenue_shock_pct: revenueShockPct,
                    st_debt_shock_pct: stDebtShockPct,
                    policy_cap_pct: policyCapPct,
                    product_type: simProductType,
                  }}
                />

                {!adHocMode && selectedAppDetail && (
                  <OfficerDecisionPanel
                    application={selectedAppDetail}
                    resyncing={resyncing}
                    submittingDecision={submittingDecision}
                    onResyncFortnox={handleResyncApplicantFortnox}
                    onRevokeFortnox={handleRevokeApplicantFortnox}
                    onSubmitDecision={handleOfficerDecision}
                    onApproveFourEyes={handleApproveFourEyes}
                  />
                )}

                <RatiosGrid ratios={decision.ratios} statements={decision.statements} />

                <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
                  <div className="xl:col-span-8 min-w-0">
                    <FinancialCharts statements={decision.statements} />
                  </div>
                  <div className="xl:col-span-4 min-w-0">
                    <StressTestPanel
                      decision={decision}
                      baselineDecision={baselineDecision}
                      revenueShockPct={revenueShockPct}
                      stDebtShockPct={stDebtShockPct}
                      policyCapPct={policyCapPct}
                      productType={simProductType}
                      simulating={simulating}
                      onChangeRevenueShock={(val) => {
                        setRevenueShockPct(val);
                        triggerStressSimulation(val, stDebtShockPct, policyCapPct, simProductType);
                      }}
                      onChangeStDebtShock={(val) => {
                        setStDebtShockPct(val);
                        triggerStressSimulation(revenueShockPct, val, policyCapPct, simProductType);
                      }}
                      onChangePolicyCap={(val) => {
                        setPolicyCapPct(val);
                        triggerStressSimulation(revenueShockPct, stDebtShockPct, val, simProductType);
                      }}
                      onChangeProductType={(val) => {
                        setSimProductType(val);
                        triggerStressSimulation(revenueShockPct, stDebtShockPct, policyCapPct, val);
                      }}
                      onReset={() => {
                        const baseProd = baselineDecision?.product_type || "CORPORATE_CARD";
                        resetStressSliders(baseProd);
                        if (baselineDecision) setDecision(baselineDecision);
                      }}
                    />
                  </div>
                </div>

                <RiskFlagLog
                  rules={decision.rules}
                  hardStopsTriggered={decision.hard_stops_triggered}
                  softFlagsTriggered={decision.soft_flags_triggered}
                />

                <StatementInspector
                  decision={decision}
                  audits={audits}
                  onLoadAudit={handleLoadAudit}
                />
              </>
            ) : !loading && selectedAppDetail ? (
              <>
                {!adHocMode && (
                  <OfficerDecisionPanel
                    application={selectedAppDetail}
                    resyncing={resyncing}
                    submittingDecision={submittingDecision}
                    onResyncFortnox={handleResyncApplicantFortnox}
                    onRevokeFortnox={handleRevokeApplicantFortnox}
                    onSubmitDecision={handleOfficerDecision}
                    onApproveFourEyes={handleApproveFourEyes}
                  />
                )}
                <div className="ramp-surface rounded-2xl p-10 text-center">
                  <div className="text-sm font-semibold text-[#111111]">
                    Ärende {selectedAppDetail.application_id} väntar på bokföringsdata (
                    {selectedAppDetail.status})
                  </div>
                  <p className="mt-1.5 text-xs text-zinc-500">
                    Så snart sökanden slutfört BankID, KYC/AML och Fortnox-inloggning visas hela
                    BAS-underlaget och kreditbeslutet här.
                  </p>
                </div>
              </>
            ) : (
              !loading && (
                <div className="ramp-surface rounded-2xl p-10 text-center">
                  <div className="text-sm font-semibold text-[#111111]">
                    Ingen aktiv kreditprövning laddad
                  </div>
                  <p className="mt-1.5 text-xs text-zinc-500">
                    Välj ett ärende i kön till vänster, klicka på Uppdatera, eller ladda upp en
                    ad-hoc SIE4-fil.
                  </p>
                </div>
              )
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

export default function CreditTerminalPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-white font-mono text-xs text-zinc-500">
          Initierar NordicCredit…
        </div>
      }
    >
      <CreditInstitutionWorkspace />
    </Suspense>
  );
}
