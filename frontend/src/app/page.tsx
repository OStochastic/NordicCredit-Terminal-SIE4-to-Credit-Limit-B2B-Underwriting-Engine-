"use client";

import React, { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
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

  // Interactive Stress-Test & Product Formula Simulator State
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
      return appList;
    } catch {
      return null;
    }
  }, []);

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

  // Initial bootstrap: load Credit Institution Queue + open requested or top application
  useEffect(() => {
    let mounted = true;
    async function bootstrap() {
      setLoading(true);
      try {
        const [appList, fxStatus, auditList] = await Promise.all([
          listCreditApplications(),
          getFortnoxStatus(),
          fetchAudits(25),
        ]);
        if (!mounted) return;
        setApplications(appList);
        setFortnoxStatus(fxStatus);
        setAudits(auditList);

        const targetId =
          (urlAppId && appList.some((a) => a.application_id === urlAppId) ? urlAppId : null) ||
          appList[0]?.application_id ||
          null;

        if (targetId) {
          const detail = await getCreditApplicationDetail(targetId);
          if (!mounted) return;
          setSelectedAppDetail(detail);
          setDecision(detail.decision);
          setBaselineDecision(detail.decision);
          setSimProductType(detail.decision?.product_type || detail.product_type);
        }
      } catch (err) {
        if (!mounted) return;
        setError(
          err instanceof Error
            ? `Anslutningsfel mot kreditmotor: ${err.message}`
            : "Kunde inte ansluta till backend."
        );
      } finally {
        if (mounted) setLoading(false);
      }
    }
    void bootstrap();
    return () => {
      mounted = false;
    };
  }, [urlAppId]);

  const triggerStressSimulation = useCallback(
    (revShock: number, debtShock: number, capPct: number, prodType: ProductType) => {
      if (!baselineDecision) return;

      if (simulateTimerRef.current) {
        clearTimeout(simulateTimerRef.current);
      }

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

  const pendingCount = applications.filter(
    (a) =>
      a.status === "DRAFT_KYC" ||
      a.status === "AWAITING_DATA" ||
      a.status === "UNDER_REVIEW" ||
      a.status === "AWAITING_SECOND_APPROVAL"
  ).length;

  return (
    <div className="min-h-screen bg-[#0B0F14] text-slate-200">
      <TerminalHeader
        decision={decision}
        activeApplicationId={!adHocMode ? selectedAppDetail?.application_id || null : null}
        pendingCount={pendingCount}
        fortnoxStatus={fortnoxStatus}
      />

      <main className="mx-auto max-w-[1600px] space-y-4 px-4 py-4 pb-12">
        {/* Credit Institution Incoming Application Queue */}
        <ApplicationsQueue
          applications={applications}
          selectedApplicationId={selectedAppDetail?.application_id || null}
          adHocMode={adHocMode}
          loading={loading}
          onSelectApplication={(id) => void openApplication(id)}
          onRefreshQueue={() => void refreshMetadata()}
          onToggleAdHoc={() => setAdHocMode((prev) => !prev)}
        />

        {/* Optional Ad-Hoc SIE4 Upload Drawer */}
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

        {error && !adHocMode && (
          <div
            role="alert"
            className="rounded border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300"
          >
            {error}
          </div>
        )}

        {/* Officer Dossier + BankID/Signatory Proof + Fortnox Live Re-Sync + Four-Eyes Sign-Off */}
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

        {loading && !decision ? (
          <div className="terminal-panel flex h-64 items-center justify-center rounded-md font-mono text-xs text-slate-400">
            LADDAR KREDITINSTITUTETS UNDERWRITING-MOTOR (POLICY 2026.2)...
          </div>
        ) : decision ? (
          <>
            {/* Compact Verification & Trust Strip right above Decision Banner */}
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

            <RatiosGrid ratios={decision.ratios} statements={decision.statements} />

            <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
              <div className="xl:col-span-8">
                <FinancialCharts statements={decision.statements} />
              </div>
              <div className="xl:col-span-4">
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
        ) : (
          !loading &&
          selectedAppDetail && (
            <div className="terminal-panel rounded-md p-8 text-center">
              <div className="font-mono text-xs font-semibold text-amber-300">
                ÄRENDE {selectedAppDetail.application_id} VÄNTAR PÅ VERIFIERING / BOKFÖRINGSDATA ({selectedAppDetail.status})
              </div>
              <p className="mt-2 text-xs text-slate-400">
                Så snart sökanden slutför BankID, KYC/AML och ansluter Fortnox (eller laddar upp SIE4)
                på kundportalen visas hela BAS- och anti-bedrägeriprövningen här.
              </p>
            </div>
          )
        )}
      </main>
    </div>
  );
}

export default function CreditTerminalPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#0B0F14] font-mono text-xs text-slate-400">
          INITIERAR NORDIC CREDIT INSTITUT TERMINAL...
        </div>
      }
    >
      <CreditInstitutionWorkspace />
    </Suspense>
  );
}
