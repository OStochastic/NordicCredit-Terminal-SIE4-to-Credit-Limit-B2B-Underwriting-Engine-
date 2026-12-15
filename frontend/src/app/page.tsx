"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { TerminalHeader, DemoId } from "@/components/TerminalHeader";
import { IngestionPanel } from "@/components/IngestionPanel";
import { DecisionBanner } from "@/components/DecisionBanner";
import { RatiosGrid } from "@/components/RatiosGrid";
import { FinancialCharts } from "@/components/FinancialCharts";
import { StressTestPanel } from "@/components/StressTestPanel";
import { RiskFlagLog } from "@/components/RiskFlagLog";
import { StatementInspector } from "@/components/StatementInspector";
import {
  AuditLogItem,
  FortnoxStatus,
  UnderwritingDecision,
  connectFortnoxSandbox,
  disconnectFortnox,
  fetchAuditById,
  fetchAudits,
  getFortnoxAuthUrl,
  getFortnoxStatus,
  loadDemoFixture,
  simulateStress,
  syncFortnoxSIE4,
  uploadSIE4,
} from "@/lib/api";

export default function CreditTerminalPage() {
  const [decision, setDecision] = useState<UnderwritingDecision | null>(null);
  const [baselineDecision, setBaselineDecision] = useState<UnderwritingDecision | null>(null);
  const [activeDemo, setActiveDemo] = useState<DemoId | null>("healthy_saas");
  const [audits, setAudits] = useState<AuditLogItem[]>([]);
  const [fortnoxStatus, setFortnoxStatus] = useState<FortnoxStatus | null>(null);

  const [loading, setLoading] = useState<boolean>(true);
  const [uploading, setUploading] = useState<boolean>(false);
  const [syncingFortnox, setSyncingFortnox] = useState<boolean>(false);
  const [simulating, setSimulating] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Interactive Stress-Test Slider State
  const [revenueShockPct, setRevenueShockPct] = useState<number>(0);
  const [stDebtShockPct, setStDebtShockPct] = useState<number>(0);
  const [policyCapPct, setPolicyCapPct] = useState<number>(100);
  const simulateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refreshAuditsAndFortnox = useCallback(async () => {
    try {
      const [auditList, fxStatus] = await Promise.all([
        fetchAudits(25),
        getFortnoxStatus(),
      ]);
      setAudits(auditList);
      setFortnoxStatus(fxStatus);
    } catch {
      // Non-fatal metadata refresh
    }
  }, []);

  const resetStressSliders = useCallback(() => {
    setRevenueShockPct(0);
    setStDebtShockPct(0);
    setPolicyCapPct(100);
  }, []);

  const applyNewBaseline = useCallback(
    (newDec: UnderwritingDecision, demoId: DemoId | null) => {
      setDecision(newDec);
      setBaselineDecision(newDec);
      setActiveDemo(demoId);
      resetStressSliders();
      setError(null);
      void refreshAuditsAndFortnox();
    },
    [refreshAuditsAndFortnox, resetStressSliders]
  );

  // Initial terminal bootstrap: load healthy_saas demo fixture immediately
  useEffect(() => {
    let mounted = true;
    async function bootstrap() {
      setLoading(true);
      try {
        const [initialDecision, fxStatus, auditList] = await Promise.all([
          loadDemoFixture("healthy_saas"),
          getFortnoxStatus(),
          fetchAudits(25),
        ]);
        if (!mounted) return;
        setDecision(initialDecision);
        setBaselineDecision(initialDecision);
        setFortnoxStatus(fxStatus);
        setAudits(auditList);
        // Refresh audits after initial demo persisted
        const updatedAudits = await fetchAudits(25);
        if (mounted) setAudits(updatedAudits);
      } catch (err) {
        if (!mounted) return;
        setError(
          err instanceof Error
            ? `Backend connection error: ${err.message}`
            : "Failed to connect to underwriting backend."
        );
      } finally {
        if (mounted) setLoading(false);
      }
    }
    void bootstrap();
    return () => {
      mounted = false;
    };
  }, []);

  // Debounced live stress simulation when sliders move
  const triggerStressSimulation = useCallback(
    (revShock: number, debtShock: number, capPct: number) => {
      if (!baselineDecision) return;

      if (simulateTimerRef.current) {
        clearTimeout(simulateTimerRef.current);
      }

      if (revShock === 0 && debtShock === 0 && capPct === 100) {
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
          });
          setDecision(simulated);
          setError(null);
        } catch (err) {
          setError(
            err instanceof Error ? `Simulation error: ${err.message}` : "Stress simulation failed."
          );
        } finally {
          setSimulating(false);
        }
      }, 120);
    },
    [baselineDecision]
  );

  const handleSelectDemo = async (id: DemoId) => {
    setLoading(true);
    setError(null);
    try {
      const result = await loadDemoFixture(id);
      applyNewBaseline(result, id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load demo fixture.");
    } finally {
      setLoading(false);
    }
  };

  const handleUploadFile = async (file: File) => {
    setUploading(true);
    setError(null);
    try {
      const result = await uploadSIE4(file);
      applyNewBaseline(result, null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to parse uploaded SIE4 file.");
    } finally {
      setUploading(false);
    }
  };

  const handleConnectFortnoxSandbox = async (profile: DemoId) => {
    setError(null);
    const status = await connectFortnoxSandbox(profile);
    setFortnoxStatus(status);
  };

  const handleDisconnectFortnox = async () => {
    await disconnectFortnox();
    await refreshAuditsAndFortnox();
  };

  const handleSyncFortnox = async (profile: DemoId = "healthy_saas") => {
    setSyncingFortnox(true);
    setError(null);
    try {
      const result = await syncFortnoxSIE4(profile);
      applyNewBaseline(result, null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Fortnox SIE4 sync failed.");
    } finally {
      setSyncingFortnox(false);
    }
  };

  const handleLoadAudit = async (auditId: string) => {
    setLoading(true);
    setError(null);
    try {
      const result = await fetchAuditById(auditId);
      applyNewBaseline(result, null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load audit record.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0F14] text-slate-200">
      <TerminalHeader
        decision={decision}
        activeDemo={activeDemo}
        loading={loading || uploading}
        syncingFortnox={syncingFortnox}
        fortnoxStatus={fortnoxStatus}
        onSelectDemo={handleSelectDemo}
        onConnectFortnoxLive={getFortnoxAuthUrl}
        onConnectFortnoxSandbox={handleConnectFortnoxSandbox}
        onDisconnectFortnox={handleDisconnectFortnox}
        onSyncFortnox={handleSyncFortnox}
      />

      <main className="mx-auto max-w-[1600px] space-y-4 px-4 py-4 pb-12">
        <IngestionPanel
          decision={decision}
          uploading={uploading}
          syncingFortnox={syncingFortnox}
          fortnoxStatus={fortnoxStatus}
          error={error}
          onUploadFile={handleUploadFile}
          onSyncFortnox={() => handleSyncFortnox(activeDemo || "healthy_saas")}
        />

        {loading && !decision ? (
          <div className="terminal-panel flex h-64 items-center justify-center rounded-md font-mono text-xs text-slate-400">
            INITIALIZING DETERMINISTIC BAS UNDERWRITING ENGINE...
          </div>
        ) : decision ? (
          <>
            <DecisionBanner
              decision={decision}
              baselineDecision={baselineDecision}
              stressParams={{
                revenue_shock_pct: revenueShockPct,
                st_debt_shock_pct: stDebtShockPct,
                policy_cap_pct: policyCapPct,
              }}
            />

            <RatiosGrid ratios={decision.ratios} statements={decision.statements} />

            {/* Charts + Interactive Policy Stress-Test Panel */}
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
                  simulating={simulating}
                  onChangeRevenueShock={(val) => {
                    setRevenueShockPct(val);
                    triggerStressSimulation(val, stDebtShockPct, policyCapPct);
                  }}
                  onChangeStDebtShock={(val) => {
                    setStDebtShockPct(val);
                    triggerStressSimulation(revenueShockPct, val, policyCapPct);
                  }}
                  onChangePolicyCap={(val) => {
                    setPolicyCapPct(val);
                    triggerStressSimulation(revenueShockPct, stDebtShockPct, val);
                  }}
                  onReset={() => {
                    resetStressSliders();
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
        ) : null}
      </main>
    </div>
  );
}
