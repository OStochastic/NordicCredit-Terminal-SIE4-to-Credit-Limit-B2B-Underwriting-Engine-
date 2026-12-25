"""Pydantic v2 domain models for the NordicCredit Terminal underwriting engine.

All models in app.core are strictly typed, pure, and serializable to deterministic JSON.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

from app.core.verification import (
    BureauVerificationSnapshot,
    CashReconciliationResult,
    FortnoxARSnapshot,
    PSD2BankSnapshot,
    SignatoryAuthority,
    VerificationBundle,
)

POLICY_VERSION = "2026.2"
FOUR_EYES_THRESHOLD_SEK = 250_000

ProductType = Literal["CORPORATE_CARD", "CREDIT_LINE", "INVOICE_CREDIT"]
OfficerDecisionType = Literal["APPROVED_FINAL", "COUNTER_OFFER", "DECLINED_FINAL"]

DataSourceType = Literal[
    "FILE_UPLOAD",
    "MANUAL_SIE4_UPLOAD",
    "FORTNOX_OAUTH",
    "FORTNOX_LIVE",
    "FORTNOX_SANDBOX",
    "DEMO_FIXTURE",
    "SIMULATION",
]


class FiscalYear(BaseModel):
    year_index: int
    start_date: str  # YYYYMMDD
    end_date: str  # YYYYMMDD


class SIETransaction(BaseModel):
    account: int
    amount: float
    dimensions: dict[str, str] = Field(default_factory=dict)
    trans_date: str | None = None
    text: str | None = None


class SIEVoucher(BaseModel):
    series: str
    number: str
    date: str  # YYYYMMDD
    text: str = ""
    transactions: list[SIETransaction] = Field(default_factory=list)
    balance_diff: float = 0.0
    is_balanced: bool = True


class ParsingAnomaly(BaseModel):
    code: str
    severity: Literal["WARNING", "ERROR"]
    message: str
    voucher_ref: str | None = None
    amount_diff: float | None = None


class SIEHeader(BaseModel):
    company_name: str = "Okänt bolag"
    org_nr: str = ""
    sie_type: int = 4
    format_tag: str = "PC8"
    program: str = ""
    gen_date: str = ""
    currency: str = "SEK"
    chart_type: str = "BAS2024"
    fiscal_years: list[FiscalYear] = Field(default_factory=list)


class SIEData(BaseModel):
    encoding_detected: str
    sie4_sha256: str = ""
    header: SIEHeader
    accounts: dict[int, str] = Field(default_factory=dict)
    # year_index -> {account_number: sie_signed_amount}
    ib: dict[int, dict[int, float]] = Field(default_factory=dict)
    ub: dict[int, dict[int, float]] = Field(default_factory=dict)
    res: dict[int, dict[int, float]] = Field(default_factory=dict)
    vouchers: list[SIEVoucher] = Field(default_factory=list)
    anomalies: list[ParsingAnomaly] = Field(default_factory=list)
    total_vouchers: int = 0
    unbalanced_vouchers: int = 0
    max_voucher_diff: float = 0.0
    latest_voucher_date: str | None = None


class AccountLine(BaseModel):
    account: int
    name: str
    raw_sie_balance: float
    reported_amount: float
    category: str
    section: Literal["ASSET", "EQUITY", "UNTAXED_RESERVE", "LIABILITY", "INCOME", "EXPENSE"]


class BalanceSheet(BaseModel):
    # Assets (Tillgångar)
    fixed_assets: float = 0.0
    inventory: float = 0.0
    accounts_receivable: float = 0.0
    tax_account_asset: float = 0.0  # 1630 when debit (> 0)
    other_short_term_receivables: float = 0.0
    cash_and_bank: float = 0.0
    total_current_assets: float = 0.0
    total_assets: float = 0.0

    # Equity (Eget kapital)
    share_capital: float = 0.0  # 2081
    retained_earnings_and_other_equity: float = 0.0  # 2080-2099 excl. 2081
    unclosed_net_income: float = 0.0  # YTD P&L when 8999/2099 closing entry not yet booked
    reported_equity: float = 0.0

    # Untaxed Reserves (Obeskattade reserver 2100-2199)
    untaxed_reserves: float = 0.0
    untaxed_reserves_equity_part: float = 0.0  # 79.4%
    untaxed_reserves_deferred_tax_part: float = 0.0  # 20.6%
    adjusted_equity: float = 0.0  # reported_equity + 79.4% untaxed_reserves

    # Liabilities (Skulder & Avsättningar)
    provisions: float = 0.0  # 2200-2299
    long_term_liabilities: float = 0.0  # 2300-2399
    accounts_payable: float = 0.0  # 2440
    tax_account_liability_1630: float = 0.0  # abs(1630) when credit (< 0)
    vat_payroll_tax_liabilities: float = 0.0  # 2510, 2650, 2710, 2730
    tax_vat_payroll_total: float = 0.0  # vat_payroll_tax_liabilities + tax_account_liability_1630
    other_short_term_liabilities: float = 0.0  # remaining 2400-2999
    total_short_term_liabilities: float = 0.0
    reported_total_liabilities: float = 0.0  # provisions + LT + ST
    adjusted_total_liabilities: float = 0.0  # reported_total_liabilities + 20.6% untaxed_reserves

    # Identity verification
    total_equity_and_liabilities: float = 0.0  # adjusted_equity + adjusted_total_liabilities
    balance_check_diff: float = 0.0  # total_assets - total_equity_and_liabilities
    balance_source: Literal["UB_REPORTED", "COMPUTED_IB_PLUS_TRANS"] = "UB_REPORTED"
    account_lines: list[AccountLine] = Field(default_factory=list)


class IncomeStatement(BaseModel):
    net_revenue: float = 0.0  # 3000-3799
    other_operating_income: float = 0.0  # 3800-3999
    total_operating_income: float = 0.0
    cogs: float = 0.0  # 4000-4999
    gross_profit: float = 0.0
    opex: float = 0.0  # 5000-6999
    personnel_costs: float = 0.0  # 7000-7699
    depreciation_amortization: float = 0.0  # 7700-7899
    other_operating_expenses: float = 0.0  # 7900-7999
    ebitda: float = 0.0
    ebit: float = 0.0
    financial_income: float = 0.0  # 8000-8399
    financial_expenses: float = 0.0  # 8400-8499
    profit_before_appropriations: float = 0.0
    appropriations: float = 0.0  # 8800-8899
    income_tax: float = 0.0  # 8910-8989
    net_income: float = 0.0
    result_source: Literal["RES_REPORTED", "COMPUTED_TRANS"] = "RES_REPORTED"
    account_lines: list[AccountLine] = Field(default_factory=list)


class MonthlyPoint(BaseModel):
    month: str  # YYYY-MM
    revenue: float
    cogs: float
    opex_and_payroll: float
    net_cash_flow: float
    ending_cash: float
    ending_short_term_debt: float
    ending_accounts_payable: float


class FinancialStatements(BaseModel):
    company_name: str
    org_nr: str
    currency: str = "SEK"
    fiscal_year_start: str = ""
    fiscal_year_end: str = ""
    months_covered: float = 12.0
    balance_sheet: BalanceSheet
    income_statement: IncomeStatement
    monthly_series: list[MonthlyPoint] = Field(default_factory=list)
    # Granular BAS diagnostics for underwriting rule traceability
    tax_account_1630_raw: float = 0.0  # Raw SIE sign (+ debit asset, - credit debt)
    vat_2650_liability: float = 0.0
    payroll_tax_2710_liability: float = 0.0
    social_fees_2730_liability: float = 0.0
    cash_1930_balance: float = 0.0  # Specific BAS 1930 bank account balance for PSD2 check
    shareholder_loan_balance: float = 0.0  # Positive debit on 1385 / 1680 / 1684 (ABL 21:1)
    shareholder_loan_accounts: list[int] = Field(default_factory=list)
    latest_voucher_date: str | None = None
    st_debt_3m_growth_pct: float | None = None
    revenue_3m_growth_pct: float | None = None
    ap_2440_3m_growth_pct: float | None = None


class AltmanZBreakdown(BaseModel):
    x1_working_capital_ta: float
    x2_retained_earnings_ta: float
    x3_ebit_ta: float
    x4_equity_liabilities: float
    z_double_prime: float
    zone: Literal["SAFE", "GREY", "DISTRESS"]


class CreditRatios(BaseModel):
    quick_ratio_pct: float | None = None  # Kassalikviditet (%) — adjusted for >60d overdue AR
    overdue_60d_ar_deducted_sek: float = 0.0
    solidity_pct: float = 0.0  # Soliditet (%)
    debt_to_equity: float | None = None  # Skuldsättningsgrad (x)
    interest_coverage_ratio: float | None = None  # Räntetäckningsgrad (x); None = Debt-free
    ebitda: float = 0.0
    ebitda_margin_pct: float | None = None
    gross_margin_pct: float | None = None
    monthly_avg_revenue: float = 0.0
    monthly_avg_opex: float = 0.0  # OPEX + Personnel per month
    monthly_avg_burn: float = 0.0  # Positive cash burn/mo if operating cash-negative, else 0.0
    cash_runway_months: float | None = None  # None when profitable / zero burn
    cash_to_monthly_opex_ratio: float | None = None  # Cash / monthly OPEX
    equity_to_share_capital_pct: float | None = None  # Adjusted Equity / 2081 (%)
    altman_z: AltmanZBreakdown


class RuleEvaluation(BaseModel):
    code: str
    category: Literal["HARD_STOP", "SOFT_FLAG"]
    triggered: bool
    severity: Literal["CRITICAL", "HIGH", "MEDIUM", "LOW"]
    title: str
    title_sv: str
    rationale_en: str
    rationale_sv: str
    bas_accounts: list[str] = Field(default_factory=list)
    observed_value: str
    threshold: str
    haircut_pct: float = 0.0


class LimitWaterfallStep(BaseModel):
    step_index: int
    label: str
    rule_code: str
    adjustment_pct: float | None = None
    delta_sek: float
    running_limit_sek: float
    explanation: str


class StressParameters(BaseModel):
    revenue_shock_pct: float = 0.0
    st_debt_shock_pct: float = 0.0
    policy_cap_pct: float = 100.0
    policy_max_limit_sek: float = 1_000_000.0


class UnderwritingDecision(BaseModel):
    audit_id: str
    created_at: str
    policy_version: str = POLICY_VERSION
    sie4_sha256: str = ""
    verification_snapshot_hash: str = ""
    product_type: ProductType = "CORPORATE_CARD"
    product_formula_en: str = ""
    product_formula_sv: str = ""
    data_source: DataSourceType
    psd2_verified: bool = False
    source_filename: str | None = None
    verdict: Literal["APPROVED", "MANUAL_REVIEW", "DECLINED"]
    risk_grade: Literal["AAA", "AA", "A", "B", "C", "D"]
    risk_score: float
    grade_multiplier: float
    recommended_limit_sek: int
    base_capacity_sek: float
    binding_constraint: str
    policy_max_limit_sek: float
    encoding_detected: str
    total_vouchers: int
    unbalanced_vouchers: int
    max_voucher_diff: float
    ledger_latest_voucher_date: str | None = None
    ledger_age_days: int | None = None
    parsing_anomalies: list[ParsingAnomaly] = Field(default_factory=list)
    cash_reconciliation: CashReconciliationResult = Field(
        default_factory=CashReconciliationResult
    )
    verification_bundle: VerificationBundle | None = None
    statements: FinancialStatements
    ratios: CreditRatios
    rules: list[RuleEvaluation] = Field(default_factory=list)
    hard_stops_triggered: list[str] = Field(default_factory=list)
    soft_flags_triggered: list[str] = Field(default_factory=list)
    limit_waterfall: list[LimitWaterfallStep] = Field(default_factory=list)
    stress_params: StressParameters = Field(default_factory=StressParameters)


# ----------------------------------------------------------------------
# Credit Institution, Two-Stage BankID, KYC/AML & Four-Eyes Schemas
# ----------------------------------------------------------------------

ApplicationStatus = Literal[
    "DRAFT_KYC",
    "AWAITING_DATA",
    "UNDER_REVIEW",
    "AWAITING_SECOND_APPROVAL",
    "APPROVED_AWAITING_SIGNATURE",
    "COUNTER_OFFER_PENDING",
    "AWAITING_CO_SIGNER",
    "ACTIVE_SIGNED",
    "DECLINED_FINAL",
]


class BankIDReceipt(BaseModel):
    receipt_id: str
    stage: Literal["UPFRONT_IDENTITY", "CONTRACT_PRIMARY_SIGNER", "CONTRACT_CO_SIGNER"]
    signer_name: str
    personal_number_masked: str
    auth_method: Literal["QR_CODE", "SAME_DEVICE"] = "QR_CODE"
    signed_at: str
    receipt_sha256: str


class KYCPayload(BaseModel):
    beneficial_owner_name: str
    beneficial_owner_ownership_pct: float = 100.0
    pep_exposed: bool = False
    pep_details: str = ""
    sanctions_screen_status: Literal["CLEAR", "REVIEW", "MATCH"] = "CLEAR"
    source_of_funds: str = "Löpande rörelseintäkter (B2B)"
    credit_purpose: str = ""
    submitted_at: str = ""


class CreditAgreementSummary(BaseModel):
    agreement_id: str
    generated_at: str
    company_name: str
    org_nr: str
    product_type: ProductType
    approved_limit_sek: int
    signatory_rule: SignatoryAuthority = "SOLE_SIGNATORY"
    required_signatures: int = 1
    conditions_sv: str = ""
    conditions_en: str = ""
    agreement_sha256: str = ""
    primary_signature: BankIDReceipt | None = None
    co_signer_signature: BankIDReceipt | None = None


class FourEyesReview(BaseModel):
    requires_dual_control: bool = False
    threshold_sek: int = FOUR_EYES_THRESHOLD_SEK
    analyst_name: str | None = None
    analyst_decision: OfficerDecisionType | None = None
    analyst_recommended_limit_sek: int | None = None
    analyst_notes: str | None = None
    analyst_signed_at: str | None = None
    approver_name: str | None = None
    approver_decision: OfficerDecisionType | None = None
    approver_approved_limit_sek: int | None = None
    approver_notes: str | None = None
    approver_signed_at: str | None = None


class FortnoxConnectionMeta(BaseModel):
    connected: bool = False
    connection_mode: Literal["live_oauth2", "demo_sandbox", "sie4_upload"] | None = None
    sandbox_profile: str | None = None
    company_name: str | None = None
    org_nr: str | None = None
    scope: str = "bookkeeping companyinformation"
    expires_at: str | None = None
    refresh_expires_at: str | None = None
    last_synced_at: str | None = None


class CreditApplicationSummary(BaseModel):
    application_id: str
    created_at: str
    updated_at: str
    applicant_name: str
    applicant_email: str
    applicant_phone: str = ""
    applicant_role: str = "VD / Firmatecknare"
    company_name: str = ""
    org_nr: str = ""
    product_type: ProductType = "CORPORATE_CARD"
    requested_limit_sek: int
    purpose: str = ""
    consent_accepted: bool = True
    consent_timestamp: str
    fortnox_connected: bool = False
    fortnox_connection_mode: Literal["live_oauth2", "demo_sandbox", "sie4_upload"] | None = None
    fortnox_sandbox_profile: str | None = None
    fortnox_last_synced_at: str | None = None
    psd2_verified: bool = False
    signatory_authority: SignatoryAuthority | None = None
    kyc_completed: bool = False
    bankid_upfront_verified: bool = False
    contract_signed: bool = False
    requires_four_eyes: bool = False
    status: ApplicationStatus = "DRAFT_KYC"
    latest_audit_id: str | None = None
    engine_verdict: Literal["APPROVED", "MANUAL_REVIEW", "DECLINED"] | None = None
    engine_risk_grade: Literal["AAA", "AA", "A", "B", "C", "D"] | None = None
    engine_recommended_limit_sek: int | None = None
    officer_decision: OfficerDecisionType | None = None
    officer_approved_limit_sek: int | None = None
    officer_name: str | None = None
    officer_notes: str | None = None
    officer_decided_at: str | None = None


class CreditApplicationDetail(CreditApplicationSummary):
    fortnox: FortnoxConnectionMeta = Field(default_factory=FortnoxConnectionMeta)
    applicant_bankid_receipt: BankIDReceipt | None = None
    kyc_payload: KYCPayload | None = None
    psd2_snapshot: PSD2BankSnapshot | None = None
    bureau_snapshot: BureauVerificationSnapshot | None = None
    fortnox_ar_snapshot: FortnoxARSnapshot | None = None
    four_eyes: FourEyesReview = Field(default_factory=FourEyesReview)
    credit_agreement: CreditAgreementSummary | None = None
    decision: UnderwritingDecision | None = None


class ApplicantPublicStatus(BaseModel):
    """Customer-facing credit application status shown in the /apply portal."""

    application_id: str
    created_at: str
    updated_at: str
    applicant_name: str
    applicant_email: str
    applicant_role: str
    company_name: str
    org_nr: str
    product_type: ProductType
    requested_limit_sek: int
    purpose: str
    status: ApplicationStatus
    fortnox_connected: bool
    fortnox_connection_mode: Literal["live_oauth2", "demo_sandbox", "sie4_upload"] | None = None
    fortnox_last_synced_at: str | None = None
    psd2_verified: bool = False
    psd2_bank_name: str | None = None
    bankid_upfront_verified: bool = False
    applicant_bankid_receipt: BankIDReceipt | None = None
    kyc_completed: bool = False
    signatory_authority: SignatoryAuthority | None = None
    preliminary_verdict: Literal["APPROVED", "MANUAL_REVIEW", "DECLINED"] | None = None
    indicative_limit_sek: int | None = None
    final_approved_limit_sek: int | None = None
    officer_decision: OfficerDecisionType | None = None
    officer_name: str | None = None
    officer_notes: str | None = None
    officer_decided_at: str | None = None
    credit_agreement: CreditAgreementSummary | None = None
    customer_headline_sv: str
    customer_headline_en: str
    customer_message_sv: str
    customer_message_en: str
    key_highlights_sv: list[str] = Field(default_factory=list)
    key_highlights_en: list[str] = Field(default_factory=list)
    latest_audit_id: str | None = None
