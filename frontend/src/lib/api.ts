/**
 * Typed API client for the NordicCredit Institut FastAPI backend (Policy 2026.2).
 * Uses relative /api paths in production (and via Next.js dev rewrite locally); never hardcodes localhost:8000.
 */

export type ProductType = "CORPORATE_CARD" | "CREDIT_LINE" | "INVOICE_CREDIT";
export type OfficerDecisionType = "APPROVED_FINAL" | "COUNTER_OFFER" | "DECLINED_FINAL";
export type SignatoryAuthority = "SOLE_SIGNATORY" | "JOINT_SIGNATORY" | "UNAUTHORIZED";
export type SandboxProfileId =
  | "healthy_saas"
  | "liquidity_strain"
  | "tax_kbr_distress"
  | "fraud_cash_mismatch";

export type DataSourceType =
  | "FILE_UPLOAD"
  | "MANUAL_SIE4_UPLOAD"
  | "FORTNOX_OAUTH"
  | "FORTNOX_LIVE"
  | "FORTNOX_SANDBOX"
  | "DEMO_FIXTURE"
  | "SIMULATION";

export type ApplicationStatus =
  | "DRAFT_KYC"
  | "AWAITING_DATA"
  | "UNDER_REVIEW"
  | "AWAITING_SECOND_APPROVAL"
  | "APPROVED_AWAITING_SIGNATURE"
  | "COUNTER_OFFER_PENDING"
  | "AWAITING_CO_SIGNER"
  | "ACTIVE_SIGNED"
  | "DECLINED_FINAL";

export const FOUR_EYES_THRESHOLD_SEK = 250_000;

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
  cash_1930_balance: number;
  shareholder_loan_balance: number;
  shareholder_loan_accounts: number[];
  latest_voucher_date: string | null;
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
  overdue_60d_ar_deducted_sek: number;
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

export interface PSD2BankSnapshot {
  provider: string;
  bank_name: string;
  iban_masked: string;
  verified_balance_sek: number;
  net_inflow_90d_sek: number;
  fetched_at: string;
}

export interface BureauVerificationSnapshot {
  org_nr: string;
  company_name: string;
  f_skatt_active: boolean;
  vat_registered: boolean;
  kronofogden_debt_sek: number;
  payment_remarks_count: number;
  board_recent_bankruptcies: number;
  company_age_months: number;
  signatory_rule: SignatoryAuthority;
  authorized_signatories: string[];
  checked_at: string;
}

export interface FortnoxARSnapshot {
  total_open_ar_sek: number;
  overdue_60d_ar_sek: number;
  top_customer_name: string;
  top_customer_share_pct: number;
  invoice_count: number;
  fetched_at: string;
}

export interface VerificationBundle {
  signatory_authority: SignatoryAuthority | null;
  psd2: PSD2BankSnapshot | null;
  bureau: BureauVerificationSnapshot | null;
  fortnox_ar: FortnoxARSnapshot | null;
}

export interface CashReconciliationResult {
  bas_1930_sek: number;
  psd2_balance_sek: number | null;
  diff_sek: number | null;
  shortfall_sek: number;
  shortfall_pct: number | null;
  tampering_suspected: boolean;
  status: "MATCHED" | "DISCREPANCY_WARNING" | "TAMPERING_SUSPECTED" | "UNVERIFIED";
}

export interface UnderwritingDecision {
  audit_id: string;
  created_at: string;
  policy_version: string;
  sie4_sha256: string;
  verification_snapshot_hash: string;
  product_type: ProductType;
  product_formula_en: string;
  product_formula_sv: string;
  data_source: DataSourceType;
  psd2_verified: boolean;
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
  ledger_latest_voucher_date: string | null;
  ledger_age_days: number | null;
  parsing_anomalies: ParsingAnomaly[];
  cash_reconciliation: CashReconciliationResult;
  verification_bundle: VerificationBundle | null;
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
  policy_version?: string;
  sie4_sha256?: string;
  verification_snapshot_hash?: string;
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

export interface BankIDReceipt {
  receipt_id: string;
  stage: "UPFRONT_IDENTITY" | "CONTRACT_PRIMARY_SIGNER" | "CONTRACT_CO_SIGNER";
  signer_name: string;
  personal_number_masked: string;
  auth_method: "QR_CODE" | "SAME_DEVICE";
  signed_at: string;
  receipt_sha256: string;
}

export interface KYCPayload {
  beneficial_owner_name: string;
  beneficial_owner_ownership_pct: number;
  pep_exposed: boolean;
  pep_details: string;
  sanctions_screen_status: "CLEAR" | "REVIEW" | "MATCH";
  source_of_funds: string;
  credit_purpose: string;
  submitted_at: string;
}

export interface CreditAgreementSummary {
  agreement_id: string;
  generated_at: string;
  company_name: string;
  org_nr: string;
  product_type: ProductType;
  approved_limit_sek: number;
  signatory_rule: SignatoryAuthority;
  required_signatures: number;
  conditions_sv: string;
  conditions_en: string;
  agreement_sha256: string;
  primary_signature: BankIDReceipt | null;
  co_signer_signature: BankIDReceipt | null;
}

export interface FourEyesReview {
  requires_dual_control: boolean;
  threshold_sek: number;
  analyst_name: string | null;
  analyst_decision: OfficerDecisionType | null;
  analyst_recommended_limit_sek: number | null;
  analyst_notes: string | null;
  analyst_signed_at: string | null;
  approver_name: string | null;
  approver_decision: OfficerDecisionType | null;
  approver_approved_limit_sek: number | null;
  approver_notes: string | null;
  approver_signed_at: string | null;
}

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
  psd2_verified: boolean;
  signatory_authority: SignatoryAuthority | null;
  kyc_completed: boolean;
  bankid_upfront_verified: boolean;
  contract_signed: boolean;
  requires_four_eyes: boolean;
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
  applicant_bankid_receipt: BankIDReceipt | null;
  kyc_payload: KYCPayload | null;
  psd2_snapshot: PSD2BankSnapshot | null;
  bureau_snapshot: BureauVerificationSnapshot | null;
  fortnox_ar_snapshot: FortnoxARSnapshot | null;
  four_eyes: FourEyesReview;
  credit_agreement: CreditAgreementSummary | null;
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
  psd2_verified: boolean;
  psd2_bank_name: string | null;
  bankid_upfront_verified: boolean;
  applicant_bankid_receipt: BankIDReceipt | null;
  kyc_completed: boolean;
  signatory_authority: SignatoryAuthority | null;
  preliminary_verdict: "APPROVED" | "MANUAL_REVIEW" | "DECLINED" | null;
  indicative_limit_sek: number | null;
  final_approved_limit_sek: number | null;
  officer_decision: OfficerDecisionType | null;
  officer_name: string | null;
  officer_notes: string | null;
  officer_decided_at: string | null;
  credit_agreement: CreditAgreementSummary | null;
  customer_headline_sv: string;
  customer_headline_en: string;
  customer_message_sv: string;
  customer_message_en: string;
  key_highlights_sv: string[];
  key_highlights_en: string[];
  latest_audit_id: string | null;
}

// Default to relative /api in production (and via Next.js dev rewrite to 127.0.0.1:8000 locally).
const API_BASE = process.env.NEXT_PUBLIC_API_URL?.replace(/\/+$/, "") || "";

async function apiFetch(path: string, init?: RequestInit, timeoutMs = 12_000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(`${API_BASE}${path}`, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw new Error(
        "Kreditmotorn svarade inte inom 12 sekunder. Kontrollera att FastAPI-servern körs på port 8000."
      );
    }
    throw new Error(
      "Kunde inte nå kreditmotorn (/api). Kontrollera att FastAPI-backend körs på port 8000."
    );
  } finally {
    clearTimeout(timer);
  }
}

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

export async function uploadSIE4(
  file: File,
  productType: ProductType = "CORPORATE_CARD"
): Promise<UnderwritingDecision> {
  const formData = new FormData();
  formData.append("file", file);
  const res = await apiFetch(
    `/api/underwrite/upload?product_type=${encodeURIComponent(productType)}`,
    {
      method: "POST",
      body: formData,
    }
  );
  return handleResponse<UnderwritingDecision>(res);
}

export async function loadDemoFixture(
  demoId: SandboxProfileId,
  productType: ProductType = "CORPORATE_CARD"
): Promise<UnderwritingDecision> {
  const res = await apiFetch(
    `/api/underwrite/demo/${demoId}?product_type=${encodeURIComponent(productType)}`,
    {
      method: "POST",
    }
  );
  return handleResponse<UnderwritingDecision>(res);
}

export async function simulateStress(params: {
  audit_id: string;
  revenue_shock_pct: number;
  st_debt_shock_pct: number;
  policy_cap_pct: number;
  product_type?: ProductType;
}): Promise<UnderwritingDecision> {
  const res = await apiFetch(`/api/underwrite/simulate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(params),
  });
  return handleResponse<UnderwritingDecision>(res);
}

export async function fetchAudits(limit = 20): Promise<AuditLogItem[]> {
  const res = await apiFetch(`/api/underwrite/audits?limit=${limit}`);
  return handleResponse<AuditLogItem[]>(res);
}

export async function fetchAuditById(auditId: string): Promise<UnderwritingDecision> {
  const res = await apiFetch(`/api/underwrite/audits/${auditId}`);
  return handleResponse<UnderwritingDecision>(res);
}

export async function getFortnoxStatus(): Promise<FortnoxStatus> {
  const res = await apiFetch(`/api/fortnox/status`);
  return handleResponse<FortnoxStatus>(res);
}

export async function getFortnoxAuthUrl(): Promise<FortnoxAuthUrlResponse> {
  const res = await apiFetch(`/api/fortnox/auth-url`);
  return handleResponse<FortnoxAuthUrlResponse>(res);
}

export async function connectFortnoxSandbox(
  sandboxProfile: SandboxProfileId = "healthy_saas"
): Promise<FortnoxStatus> {
  const res = await apiFetch(`/api/fortnox/connect-sandbox`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sandbox_profile: sandboxProfile }),
  });
  return handleResponse<FortnoxStatus>(res);
}

export async function disconnectFortnox(): Promise<void> {
  const res = await apiFetch(`/api/fortnox/disconnect`, {
    method: "POST",
  });
  await handleResponse<unknown>(res);
}

export async function syncFortnoxSIE4(
  sandboxProfile: SandboxProfileId = "healthy_saas"
): Promise<UnderwritingDecision> {
  const res = await apiFetch(`/api/fortnox/sync`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sandbox_profile: sandboxProfile }),
  });
  return handleResponse<UnderwritingDecision>(res);
}

export function getReportUrl(
  auditId: string,
  format: "json" | "html" | "pdf",
  stress?: {
    revenue_shock_pct: number;
    st_debt_shock_pct: number;
    policy_cap_pct: number;
    product_type?: ProductType;
  },
  download = false,
  applicationId?: string | null
): string {
  const query = new URLSearchParams();
  if (download && format === "html") {
    query.set("download", "1");
  }
  if (applicationId && format !== "json") {
    query.set("application_id", applicationId);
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
    if (stress.product_type) {
      query.set("product_type", stress.product_type);
    }
  }
  const qs = query.toString();
  return `${API_BASE}/api/reports/${auditId}/${format}${qs ? `?${qs}` : ""}`;
}

// ----------------------------------------------------------------------
// Credit Application Workflow API (Two-Stage BankID, KYC, PSD2, Four-Eyes)
// ----------------------------------------------------------------------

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
  const res = await apiFetch(`/api/applications`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return handleResponse<CreditApplicationDetail>(res);
}

export async function verifyUpfrontBankID(
  applicationId: string,
  payload: {
    signer_name: string;
    personal_number: string;
    auth_method?: "QR_CODE" | "SAME_DEVICE";
    org_nr?: string;
    company_name?: string;
    authority_override?: SignatoryAuthority;
  }
): Promise<CreditApplicationDetail> {
  const res = await apiFetch(
    `/api/applications/${encodeURIComponent(applicationId)}/bankid/verify-upfront`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  return handleResponse<CreditApplicationDetail>(res);
}

export async function submitApplicationKYC(
  applicationId: string,
  payload: {
    beneficial_owner_name: string;
    beneficial_owner_ownership_pct: number;
    pep_exposed: boolean;
    pep_details?: string;
    source_of_funds: string;
    credit_purpose?: string;
  }
): Promise<CreditApplicationDetail> {
  const res = await apiFetch(
    `/api/applications/${encodeURIComponent(applicationId)}/kyc`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  return handleResponse<CreditApplicationDetail>(res);
}

export async function connectApplicationPSD2(
  applicationId: string,
  payload: {
    bank_name: string;
    sandbox_profile?: SandboxProfileId;
    verified_balance_override_sek?: number;
  }
): Promise<CreditApplicationDetail> {
  const res = await apiFetch(
    `/api/applications/${encodeURIComponent(applicationId)}/psd2/connect`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  return handleResponse<CreditApplicationDetail>(res);
}

export async function listCreditApplications(
  status?: ApplicationStatus
): Promise<CreditApplicationSummary[]> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : "";
  const res = await apiFetch(`/api/applications${qs}`);
  return handleResponse<CreditApplicationSummary[]>(res);
}

export async function getCreditApplicationDetail(
  applicationId: string
): Promise<CreditApplicationDetail> {
  const res = await apiFetch(`/api/applications/${encodeURIComponent(applicationId)}`);
  return handleResponse<CreditApplicationDetail>(res);
}

export async function getApplicantPublicStatus(
  applicationId: string
): Promise<ApplicantPublicStatus> {
  const res = await apiFetch(
    `/api/applications/${encodeURIComponent(applicationId)}/public-status`
  );
  return handleResponse<ApplicantPublicStatus>(res);
}

export async function getApplicationFortnoxAuthUrl(
  applicationId: string
): Promise<FortnoxAuthUrlResponse & { application_id?: string }> {
  const res = await apiFetch(
    `/api/applications/${encodeURIComponent(applicationId)}/fortnox/auth-url`
  );
  return handleResponse<FortnoxAuthUrlResponse & { application_id?: string }>(res);
}

export async function authorizeApplicationFortnoxSandbox(
  applicationId: string,
  sandboxProfile: SandboxProfileId
): Promise<CreditApplicationDetail> {
  const res = await apiFetch(
    `/api/applications/${encodeURIComponent(applicationId)}/fortnox/sandbox-authorize`,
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
  const res = await apiFetch(
    `/api/applications/${encodeURIComponent(applicationId)}/upload-sie4`,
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
  const res = await apiFetch(
    `/api/applications/${encodeURIComponent(applicationId)}/resync`,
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
  const res = await apiFetch(
    `/api/applications/${encodeURIComponent(applicationId)}/decision`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  return handleResponse<CreditApplicationDetail>(res);
}

export async function approveFourEyesDecision(
  applicationId: string,
  payload: {
    approver_name: string;
    decision?: OfficerDecisionType;
    approved_limit_sek?: number;
    approver_notes?: string;
  }
): Promise<CreditApplicationDetail> {
  const res = await apiFetch(
    `/api/applications/${encodeURIComponent(applicationId)}/approve-four-eyes`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  return handleResponse<CreditApplicationDetail>(res);
}

export async function acceptCounterOffer(
  applicationId: string
): Promise<CreditApplicationDetail> {
  const res = await apiFetch(
    `/api/applications/${encodeURIComponent(applicationId)}/counter-offer/accept`,
    {
      method: "POST",
    }
  );
  return handleResponse<CreditApplicationDetail>(res);
}

export async function signContractWithBankID(
  applicationId: string,
  payload: {
    signer_name: string;
    personal_number: string;
    auth_method?: "QR_CODE" | "SAME_DEVICE";
  }
): Promise<CreditApplicationDetail> {
  const res = await apiFetch(
    `/api/applications/${encodeURIComponent(applicationId)}/bankid/sign-contract`,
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
  const res = await apiFetch(
    `/api/applications/${encodeURIComponent(applicationId)}/fortnox/revoke`,
    {
      method: "POST",
    }
  );
  return handleResponse<CreditApplicationDetail>(res);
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

export function productLabelBilingual(product: ProductType): string {
  switch (product) {
    case "CORPORATE_CARD":
      return "Företagskort / Corporate Card";
    case "CREDIT_LINE":
      return "Rörelsekredit / Credit Line";
    case "INVOICE_CREDIT":
      return "Fakturakredit / Invoice Credit";
  }
}

export function signatoryLabelSv(auth: SignatoryAuthority | null | undefined): string {
  if (auth === "SOLE_SIGNATORY") return "Ensam firmatecknare";
  if (auth === "JOINT_SIGNATORY") return "Två i förening";
  if (auth === "UNAUTHORIZED") return "Ej behörig firmatecknare";
  return "Ej kontrollerad";
}
