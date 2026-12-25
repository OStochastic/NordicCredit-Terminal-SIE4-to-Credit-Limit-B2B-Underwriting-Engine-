/**
 * Typed API client for the NordicCredit Terminal FastAPI backend.
 * Uses relative /api paths proxied via next.config.ts rewrites to FastAPI (port 8000).
 */

export interface ParsingAnomaly {
  code: string;
  severity: "WARNING" | "ERROR";
  message: string;
  voucher_ref?: string | null;
  amount_diff?: number | null;
}

export interface AccountLine {
  account: number;
  name: string;
  raw_sie_balance: number;
  reported_amount: number;
  category: string;
  section: "ASSET" | "EQUITY" | "UNTAXED_RESERVE" | "LIABILITY" | "INCOME" | "EXPENSE";
}

export interface BalanceSheet {
  fixed_assets: number;
  inventory: number;
  accounts_receivable: number;
  tax_account_asset: number;
  other_short_term_receivables: number;
  cash_and_bank: number;
  total_current_assets: number;
  total_assets: number;

  share_capital: number;
  retained_earnings_and_other_equity: number;
  unclosed_net_income: number;
  reported_equity: number;

  untaxed_reserves: number;
  untaxed_reserves_equity_part: number;
  untaxed_reserves_deferred_tax_part: number;
  adjusted_equity: number;

  provisions: number;
  long_term_liabilities: number;
  accounts_payable: number;
  tax_account_liability_1630: number;
  vat_payroll_tax_liabilities: number;
  tax_vat_payroll_total: number;
  other_short_term_liabilities: number;
  total_short_term_liabilities: number;
  reported_total_liabilities: number;
  adjusted_total_liabilities: number;

  total_equity_and_liabilities: number;
  balance_check_diff: number;
  balance_source: "UB_REPORTED" | "COMPUTED_IB_PLUS_TRANS";
  account_lines: AccountLine[];
}

export interface IncomeStatement {
  net_revenue: number;
  other_operating_income: number;
  total_operating_income: number;
  cogs: number;
  gross_profit: number;
  opex: number;
  personnel_costs: number;
  depreciation_amortization: number;
  other_operating_expenses: number;
  ebitda: number;
  ebit: number;
  financial_income: number;
  financial_expenses: number;
  profit_before_appropriations: number;
  appropriations: number;
  income_tax: number;
  net_income: number;
  result_source: "RES_REPORTED" | "COMPUTED_TRANS";
  account_lines: AccountLine[];
}

export interface MonthlyPoint {
  month: string;
  revenue: number;
  cogs: number;
  opex_and_payroll: number;
  net_cash_flow: number;
  ending_cash: number;
  ending_short_term_debt: number;
  ending_accounts_payable: number;
}

export interface FinancialStatements {
  company_name: string;
  org_nr: string;
  currency: string;
  fiscal_year_start: string;
  fiscal_year_end: string;
  months_covered: number;
  balance_sheet: BalanceSheet;
  income_statement: IncomeStatement;
  monthly_series: MonthlyPoint[];
  tax_account_1630_raw: number;
  vat_2650_liability: number;
  payroll_tax_2710_liability: number;
  social_fees_2730_liability: number;
  st_debt_3m_growth_pct: number | null;
  revenue_3m_growth_pct: number | null;
  ap_2440_3m_growth_pct: number | null;
}

export interface AltmanZBreakdown {
  x1_working_capital_ta: number;
  x2_retained_earnings_ta: number;
  x3_ebit_ta: number;
  x4_equity_liabilities: number;
  z_double_prime: number;
  zone: "SAFE" | "GREY" | "DISTRESS";
}

export interface CreditRatios {
  quick_ratio_pct: number | null;
  solidity_pct: number;
  debt_to_equity: number | null;
  interest_coverage_ratio: number | null;
  ebitda: number;
  ebitda_margin_pct: number | null;
  gross_margin_pct: number | null;
  monthly_avg_revenue: number;
  monthly_avg_opex: number;
  monthly_avg_burn: number;
  cash_runway_months: number | null;
  cash_to_monthly_opex_ratio: number | null;
  equity_to_share_capital_pct: number | null;
  altman_z: AltmanZBreakdown;
}

export interface RuleEvaluation {
  code: string;
  category: "HARD_STOP" | "SOFT_FLAG";
  triggered: boolean;
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  title: string;
  title_sv: string;
  rationale_en: string;
  rationale_sv: string;
  bas_accounts: string[];
  observed_value: string;
  threshold: string;
  haircut_pct: number;
}

export interface LimitWaterfallStep {
  step_index: number;
  label: string;
  rule_code: string;
  adjustment_pct: number | null;
  delta_sek: number;
  running_limit_sek: number;
  explanation: string;
}

export interface StressParameters {
  revenue_shock_pct: number;
  st_debt_shock_pct: number;
  policy_cap_pct: number;
  policy_max_limit_sek: number;
}

export interface UnderwritingDecision {
  audit_id: string;
  created_at: string;
  data_source:
    | "FILE_UPLOAD"
    | "FORTNOX_LIVE"
    | "FORTNOX_SANDBOX"
    | "DEMO_FIXTURE"
    | "SIMULATION";
  source_filename: string | null;
  verdict: "APPROVED" | "MANUAL_REVIEW" | "DECLINED";
  risk_grade: "AAA" | "AA" | "A" | "B" | "C" | "D";
  risk_score: number;
  grade_multiplier: number;
  recommended_limit_sek: number;
  base_capacity_sek: number;
  binding_constraint: string;
  policy_max_limit_sek: number;
  encoding_detected: string;
  total_vouchers: number;
  unbalanced_vouchers: number;
  max_voucher_diff: number;
  parsing_anomalies: ParsingAnomaly[];
  statements: FinancialStatements;
  ratios: CreditRatios;
  rules: RuleEvaluation[];
  hard_stops_triggered: string[];
  soft_flags_triggered: string[];
  limit_waterfall: LimitWaterfallStep[];
  stress_params: StressParameters;
}

export interface AuditLogItem {
  audit_id: string;
  created_at: string;
  company_name: string;
  org_nr: string;
  data_source: string;
  source_filename: string | null;
  verdict: "APPROVED" | "MANUAL_REVIEW" | "DECLINED";
  risk_grade: string;
  recommended_limit_sek: number;
}

export interface FortnoxStatus {
  connected: boolean;
  fortnox_mode: "live_oauth2" | "demo_sandbox";
  fortnox_configured: boolean;
  connection_mode: string | null;
  company_name: string | null;
  org_nr: string | null;
  scope: string;
  expires_at: string | null;
  refresh_expires_at: string | null;
  updated_at: string | null;
}

export interface FortnoxAuthUrlResponse {
  auth_url: string;
  state: string;
  fortnox_mode: "live_oauth2" | "demo_sandbox";
  scopes: string;
  redirect_uri: string;
}

// Default to relative /api in production (and via dev rewrite locally); never hardcode localhost:8000.
const API_BASE = process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, "") || "";

async function handleResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const rawText = await res.text();
      if (rawText) {
        try {
          const parsed = JSON.parse(rawText);
          detail = parsed.detail || detail;
        } catch {
          detail = rawText.slice(0, 300);
        }
      }
    } catch {
      // Keep default HTTP status fallback
    }
    throw new Error(detail);
  }
  return res.json() as Promise<T>;
}

export async function uploadSIE4(file: File): Promise<UnderwritingDecision> {
  const formData = new FormData();
  formData.append("file", file);
  const res = await fetch(`${API_BASE}/api/underwrite/upload`, {
    method: "POST",
    body: formData,
  });
  return handleResponse<UnderwritingDecision>(res);
}

export async function loadDemoFixture(
  demoId: "healthy_saas" | "liquidity_strain" | "tax_kbr_distress"
): Promise<UnderwritingDecision> {
  const res = await fetch(`${API_BASE}/api/underwrite/demo/${demoId}`, {
    method: "POST",
  });
  return handleResponse<UnderwritingDecision>(res);
}

export async function simulateStress(params: {
  audit_id: string;
  revenue_shock_pct: number;
  st_debt_shock_pct: number;
  policy_cap_pct: number;
}): Promise<UnderwritingDecision> {
  const res = await fetch(`${API_BASE}/api/underwrite/simulate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return handleResponse<UnderwritingDecision>(res);
}

export async function fetchAudits(limit = 20): Promise<AuditLogItem[]> {
  const res = await fetch(`${API_BASE}/api/underwrite/audits?limit=${limit}`);
  return handleResponse<AuditLogItem[]>(res);
}

export async function fetchAuditById(auditId: string): Promise<UnderwritingDecision> {
  const res = await fetch(`${API_BASE}/api/underwrite/audits/${auditId}`);
  return handleResponse<UnderwritingDecision>(res);
}

export async function getFortnoxStatus(): Promise<FortnoxStatus> {
  const res = await fetch(`${API_BASE}/api/fortnox/status`);
  return handleResponse<FortnoxStatus>(res);
}

export async function getFortnoxAuthUrl(): Promise<FortnoxAuthUrlResponse> {
  const res = await fetch(`${API_BASE}/api/fortnox/auth-url`);
  return handleResponse<FortnoxAuthUrlResponse>(res);
}

export async function connectFortnoxSandbox(
  sandboxProfile: "healthy_saas" | "liquidity_strain" | "tax_kbr_distress" = "healthy_saas"
): Promise<FortnoxStatus> {
  const res = await fetch(`${API_BASE}/api/fortnox/connect-sandbox`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sandbox_profile: sandboxProfile }),
  });
  return handleResponse<FortnoxStatus>(res);
}

export async function disconnectFortnox(): Promise<void> {
  const res = await fetch(`${API_BASE}/api/fortnox/disconnect`, {
    method: "POST",
  });
  await handleResponse<unknown>(res);
}

export async function syncFortnoxSIE4(
  sandboxProfile: "healthy_saas" | "liquidity_strain" | "tax_kbr_distress" = "healthy_saas"
): Promise<UnderwritingDecision> {
  const res = await fetch(`${API_BASE}/api/fortnox/sync`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sandbox_profile: sandboxProfile }),
  });
  return handleResponse<UnderwritingDecision>(res);
}

export function getReportUrl(
  auditId: string,
  format: "json" | "html" | "pdf",
  stress?: { revenue_shock_pct: number; st_debt_shock_pct: number; policy_cap_pct: number },
  download = false
): string {
  const query = new URLSearchParams();
  if (download && format === "html") {
    query.set("download", "1");
  }
  if (stress) {
    if (Math.abs(stress.revenue_shock_pct) > 0.001) {
      query.set("revenue_shock_pct", String(stress.revenue_shock_pct));
    }
    if (Math.abs(stress.st_debt_shock_pct) > 0.001) {
      query.set("st_debt_shock_pct", String(stress.st_debt_shock_pct));
    }
    if (Math.abs(stress.policy_cap_pct - 100) > 0.001) {
      query.set("policy_cap_pct", String(stress.policy_cap_pct));
    }
  }
  const qs = query.toString();
  return `${API_BASE}/api/reports/${auditId}/${format}${qs ? `?${qs}` : ""}`;
}

export function formatSEK(val: number | null | undefined, compact = false): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "—";
  if (compact) {
    const abs = Math.abs(val);
    const sign = val < 0 ? "-" : "";
    if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(2)}M`;
    if (abs >= 1_000) return `${sign}${(abs / 1_000).toFixed(0)}k`;
  }
  return `${new Intl.NumberFormat("sv-SE", {
    maximumFractionDigits: 0,
  }).format(Math.round(val))} SEK`;
}

export function formatDateYYYYMMDD(raw: string): string {
  if (!raw || raw.length < 8) return raw || "—";
  return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
}

// ----------------------------------------------------------------------
// Credit Institution & Customer Application Portal Types & API
// ----------------------------------------------------------------------

export type ApplicationStatus =
  | "AWAITING_FORTNOX"
  | "UNDERWRITING"
  | "PENDING_REVIEW"
  | "APPROVED_FINAL"
  | "COUNTER_OFFER"
  | "DECLINED_FINAL";

export type ProductType = "CORPORATE_CARD" | "CREDIT_LINE" | "INVOICE_CREDIT";
export type OfficerDecisionType = "APPROVED_FINAL" | "COUNTER_OFFER" | "DECLINED_FINAL";
export type SandboxProfileId = "healthy_saas" | "liquidity_strain" | "tax_kbr_distress";

export interface FortnoxConnectionMeta {
  connected: boolean;
  connection_mode: "live_oauth2" | "demo_sandbox" | "sie4_upload" | null;
  sandbox_profile: string | null;
  company_name: string | null;
  org_nr: string | null;
  scope: string;
  expires_at: string | null;
  refresh_expires_at: string | null;
  last_synced_at: string | null;
}

export interface CreditApplicationSummary {
  application_id: string;
  created_at: string;
  updated_at: string;
  applicant_name: string;
  applicant_email: string;
  applicant_phone: string;
  applicant_role: string;
  company_name: string;
  org_nr: string;
  product_type: ProductType;
  requested_limit_sek: number;
  purpose: string;
  consent_accepted: boolean;
  consent_timestamp: string;
  fortnox_connected: boolean;
  fortnox_connection_mode: "live_oauth2" | "demo_sandbox" | "sie4_upload" | null;
  fortnox_sandbox_profile: string | null;
  fortnox_last_synced_at: string | null;
  status: ApplicationStatus;
  latest_audit_id: string | null;
  engine_verdict: "APPROVED" | "MANUAL_REVIEW" | "DECLINED" | null;
  engine_risk_grade: "AAA" | "AA" | "A" | "B" | "C" | "D" | null;
  engine_recommended_limit_sek: number | null;
  officer_decision: OfficerDecisionType | null;
  officer_approved_limit_sek: number | null;
  officer_name: string | null;
  officer_notes: string | null;
  officer_decided_at: string | null;
}

export interface CreditApplicationDetail extends CreditApplicationSummary {
  fortnox: FortnoxConnectionMeta;
  decision: UnderwritingDecision | null;
}

export interface ApplicantPublicStatus {
  application_id: string;
  created_at: string;
  updated_at: string;
  applicant_name: string;
  applicant_email: string;
  applicant_role: string;
  company_name: string;
  org_nr: string;
  product_type: ProductType;
  requested_limit_sek: number;
  purpose: string;
  status: ApplicationStatus;
  fortnox_connected: boolean;
  fortnox_connection_mode: "live_oauth2" | "demo_sandbox" | "sie4_upload" | null;
  fortnox_last_synced_at: string | null;
  preliminary_verdict: "APPROVED" | "MANUAL_REVIEW" | "DECLINED" | null;
  indicative_limit_sek: number | null;
  final_approved_limit_sek: number | null;
  officer_decision: OfficerDecisionType | null;
  officer_name: string | null;
  officer_notes: string | null;
  officer_decided_at: string | null;
  customer_headline_sv: string;
  customer_message_sv: string;
  key_highlights_sv: string[];
  latest_audit_id: string | null;
}

export async function createCreditApplication(payload: {
  applicant_name: string;
  applicant_email: string;
  applicant_phone?: string;
  applicant_role?: string;
  company_name?: string;
  org_nr?: string;
  product_type: ProductType;
  requested_limit_sek: number;
  purpose?: string;
  consent_accepted: boolean;
}): Promise<CreditApplicationDetail> {
  const res = await fetch(`${API_BASE}/api/applications`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return handleResponse<CreditApplicationDetail>(res);
}

export async function listCreditApplications(
  status?: ApplicationStatus
): Promise<CreditApplicationSummary[]> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : "";
  const res = await fetch(`${API_BASE}/api/applications${qs}`);
  return handleResponse<CreditApplicationSummary[]>(res);
}

export async function getCreditApplicationDetail(
  applicationId: string
): Promise<CreditApplicationDetail> {
  const res = await fetch(`${API_BASE}/api/applications/${encodeURIComponent(applicationId)}`);
  return handleResponse<CreditApplicationDetail>(res);
}

export async function getApplicantPublicStatus(
  applicationId: string
): Promise<ApplicantPublicStatus> {
  const res = await fetch(
    `${API_BASE}/api/applications/${encodeURIComponent(applicationId)}/public-status`
  );
  return handleResponse<ApplicantPublicStatus>(res);
}

export async function getApplicationFortnoxAuthUrl(
  applicationId: string
): Promise<FortnoxAuthUrlResponse & { application_id?: string }> {
  const res = await fetch(
    `${API_BASE}/api/applications/${encodeURIComponent(applicationId)}/fortnox/auth-url`
  );
  return handleResponse<FortnoxAuthUrlResponse & { application_id?: string }>(res);
}

export async function authorizeApplicationFortnoxSandbox(
  applicationId: string,
  sandboxProfile: SandboxProfileId
): Promise<CreditApplicationDetail> {
  const res = await fetch(
    `${API_BASE}/api/applications/${encodeURIComponent(applicationId)}/fortnox/sandbox-authorize`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sandbox_profile: sandboxProfile }),
    }
  );
  return handleResponse<CreditApplicationDetail>(res);
}

export async function uploadApplicationSIE4(
  applicationId: string,
  file: File
): Promise<CreditApplicationDetail> {
  const formData = new FormData();
  formData.append("file", file);
  const res = await fetch(
    `${API_BASE}/api/applications/${encodeURIComponent(applicationId)}/upload-sie4`,
    {
      method: "POST",
      body: formData,
    }
  );
  return handleResponse<CreditApplicationDetail>(res);
}

export async function resyncApplicationFortnox(
  applicationId: string
): Promise<CreditApplicationDetail> {
  const res = await fetch(
    `${API_BASE}/api/applications/${encodeURIComponent(applicationId)}/resync`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }
  );
  return handleResponse<CreditApplicationDetail>(res);
}

export async function recordOfficerDecision(
  applicationId: string,
  payload: {
    decision: OfficerDecisionType;
    approved_limit_sek: number;
    officer_name: string;
    officer_notes: string;
  }
): Promise<CreditApplicationDetail> {
  const res = await fetch(
    `${API_BASE}/api/applications/${encodeURIComponent(applicationId)}/decision`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  return handleResponse<CreditApplicationDetail>(res);
}

export async function revokeApplicationFortnox(
  applicationId: string
): Promise<CreditApplicationDetail> {
  const res = await fetch(
    `${API_BASE}/api/applications/${encodeURIComponent(applicationId)}/fortnox/revoke`,
    {
      method: "POST",
    }
  );
  return handleResponse<CreditApplicationDetail>(res);
}

export function productLabelSv(product: ProductType): string {
  switch (product) {
    case "CORPORATE_CARD":
      return "Företagskort (30 dagars kredit)";
    case "CREDIT_LINE":
      return "Rörelsekredit";
    case "INVOICE_CREDIT":
      return "Fakturakredit";
  }
}

