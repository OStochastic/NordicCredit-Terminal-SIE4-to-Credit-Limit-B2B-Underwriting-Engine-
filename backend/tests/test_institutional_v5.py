"""Comprehensive pytest verification suite for all 5 Institutional v5 Upgrade Modules:

1. Two-Stage BankID, Bolagsverket Signatory (SOLE / JOINT "Två i förening" / UNAUTHORIZED) & KYC/AML
2. Open Banking PSD2 vs BAS 1930 reconciliation & KO_CASH_TAMPERING_SUSPECTED (+ APP-2026-FR04)
3. Stale #VER ledger checks (61-150d / >150d), ABL 21 kap. 1 § shareholder loans (1385/1680/1684),
   UC/Kronofogden/F-skatt hard stops, manual SIE4 unverified flag, customer concentration,
   young company flag, and >60d overdue AR Quick Ratio deduction
4. Product-specific credit limit formulas (CORPORATE_CARD, INVOICE_CREDIT, CREDIT_LINE)
5. Four-Eyes Dual Control (>250 000 SEK), cryptographic audit hashes (sie4_sha256, policy 2026.2,
   verification_snapshot_hash) in DB + A4 HTML Credit Memo, and encrypted OAuth token storage
"""

from __future__ import annotations

import sqlite3
from datetime import date
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.core.bas_mapper import map_sie_to_statements
from app.core.models import POLICY_VERSION
from app.core.ratios import compute_credit_ratios
from app.core.report_generator import render_credit_memo_html
from app.core.sie4_parser import parse_sie4
from app.core.underwriting_engine import evaluate_underwriting, underwrite_sie_data
from app.core.verification import (
    BureauVerificationSnapshot,
    FortnoxARSnapshot,
    PSD2BankSnapshot,
    VerificationBundle,
    reconcile_psd2_vs_bas1930,
)
from app.db.crypto import TokenCipher
from app.db.store import SQLiteStore
from app.main import create_app

FIXTURES_DIR = Path(__file__).resolve().parents[2] / "fixtures"


# ---------------------------------------------------------------------------
# 1. Two-Stage BankID, Bolagsverket Signatory (incl. JOINT_SIGNATORY) & KYC
# ---------------------------------------------------------------------------
def test_two_stage_bankid_joint_signatory_and_kyc_lifecycle(tmp_path: Path) -> None:
    app = create_app(db_path=str(tmp_path / "bankid_joint.db"))
    with TestClient(app) as client:
        # Step 1: Create draft application for SveaBygg (Bolagsverket = JOINT_SIGNATORY / Två i förening)
        created = client.post(
            "/api/applications",
            json={
                "applicant_name": "Henrik Sjöberg",
                "applicant_email": "henrik@sveabygg.se",
                "company_name": "SveaBygg Entreprenad AB",
                "org_nr": "556842-3190",
                "product_type": "INVOICE_CREDIT",
                "requested_limit_sek": 180_000,
                "purpose": "Fakturakredit Q1",
                "consent_accepted": True,
            },
        ).json()
        app_id = created["application_id"]
        assert created["status"] == "DRAFT_KYC"

        # Step 1a: Stage 1 Upfront BankID + Bolagsverket lookup -> still DRAFT_KYC until KYC submitted
        upfront = client.post(
            f"/api/applications/{app_id}/bankid/verify-upfront",
            json={
                "signer_name": "Henrik Sjöberg",
                "personal_number": "19771108-6315",
                "auth_method": "QR_CODE",
                "org_nr": "556842-3190",
            },
        )
        assert upfront.status_code == 200
        u_data = upfront.json()
        assert u_data["bankid_upfront_verified"] is True
        assert u_data["signatory_authority"] == "JOINT_SIGNATORY"
        assert len(u_data["applicant_bankid_receipt"]["receipt_sha256"]) == 64
        assert u_data["status"] == "DRAFT_KYC"

        # Step 1b: Submit KYC/AML -> advances to AWAITING_DATA
        kyc_resp = client.post(
            f"/api/applications/{app_id}/kyc",
            json={
                "beneficial_owner_name": "Henrik Sjöberg & Eva Holm",
                "beneficial_owner_ownership_pct": 100.0,
                "pep_exposed": False,
                "source_of_funds": "Entreprenadintäkter (B2B)",
                "credit_purpose": "Materialfinansiering via kundfordringar",
            },
        )
        assert kyc_resp.status_code == 200
        k_data = kyc_resp.json()
        assert k_data["kyc_completed"] is True
        assert k_data["kyc_payload"]["sanctions_screen_status"] == "CLEAR"
        assert k_data["status"] == "AWAITING_DATA"

        # Step 2: Connect PSD2 + Authorize Fortnox Sandbox -> UNDER_REVIEW
        psd2_resp = client.post(
            f"/api/applications/{app_id}/psd2/connect",
            json={"bank_name": "Handelsbanken", "sandbox_profile": "liquidity_strain"},
        )
        assert psd2_resp.status_code == 200
        assert psd2_resp.json()["psd2_verified"] is True

        fx_resp = client.post(
            f"/api/applications/{app_id}/fortnox/sandbox-authorize",
            json={"sandbox_profile": "liquidity_strain"},
        )
        assert fx_resp.status_code == 200
        assert fx_resp.json()["status"] == "UNDER_REVIEW"

        # Step 3: Officer approves 150 000 SEK (<= 250k -> direct APPROVED_AWAITING_SIGNATURE)
        dec_resp = client.post(
            f"/api/applications/{app_id}/decision",
            json={
                "decision": "APPROVED_FINAL",
                "approved_limit_sek": 150_000,
                "officer_name": "Kreditkommitté · A. Bergström",
                "officer_notes": "Godkänd mot 1510-reskontra.",
            },
        )
        assert dec_resp.status_code == 200
        dec_data = dec_resp.json()
        assert dec_data["status"] == "APPROVED_AWAITING_SIGNATURE"
        assert dec_data["credit_agreement"]["required_signatures"] == 2
        assert len(dec_data["credit_agreement"]["agreement_sha256"]) == 64

        # Step 4a: Stage 2 Primary BankID signature -> transitions to AWAITING_CO_SIGNER
        sig1 = client.post(
            f"/api/applications/{app_id}/bankid/sign-contract",
            json={
                "signer_name": "Henrik Sjöberg",
                "personal_number": "19771108-6315",
                "auth_method": "SAME_DEVICE",
            },
        )
        assert sig1.status_code == 200
        s1_data = sig1.json()
        assert s1_data["status"] == "AWAITING_CO_SIGNER"
        assert s1_data["contract_signed"] is False
        assert s1_data["credit_agreement"]["primary_signature"] is not None
        assert s1_data["credit_agreement"]["co_signer_signature"] is None

        # Step 4b: Same person trying to co-sign must be rejected (HTTP 400)
        dup_sig = client.post(
            f"/api/applications/{app_id}/bankid/sign-contract",
            json={
                "signer_name": "Henrik Sjöberg",
                "personal_number": "19771108-6315",
                "auth_method": "QR_CODE",
            },
        )
        assert dup_sig.status_code == 400

        # Step 4c: Distinct 2nd signatory (Eva Holm) completes Två i förening -> ACTIVE_SIGNED
        sig2 = client.post(
            f"/api/applications/{app_id}/bankid/sign-contract",
            json={
                "signer_name": "Eva Holm",
                "personal_number": "19750519-4822",
                "auth_method": "QR_CODE",
            },
        )
        assert sig2.status_code == 200
        s2_data = sig2.json()
        assert s2_data["status"] == "ACTIVE_SIGNED"
        assert s2_data["contract_signed"] is True
        assert s2_data["credit_agreement"]["co_signer_signature"]["signer_name"] == "Eva Holm"
        assert len(s2_data["credit_agreement"]["co_signer_signature"]["receipt_sha256"]) == 64

        # Check bilingual public status + A4 Credit Memo include signing hashes
        pub = client.get(f"/api/applications/{app_id}/public-status").json()
        assert pub["status"] == "ACTIVE_SIGNED"
        assert "ACTIVE" in pub["customer_headline_en"].upper() or "SIGNED" in pub["customer_headline_en"].upper()

        memo_html = client.get(
            f"/api/reports/{s2_data['latest_audit_id']}/html",
            params={"application_id": app_id},
        )
        assert memo_html.status_code == 200
        assert "JOINT_SIGNATORY" in memo_html.text
        assert s2_data["credit_agreement"]["agreement_sha256"] in memo_html.text
        assert "Eva Holm" in memo_html.text


def test_unauthorized_signatory_triggers_hard_stop_and_blocks_signing(tmp_path: Path) -> None:
    app = create_app(db_path=str(tmp_path / "unauth.db"))
    with TestClient(app) as client:
        created = client.post(
            "/api/applications",
            json={
                "applicant_name": "Obehörig Person",
                "applicant_email": "nope@nordicflow.se",
                "org_nr": "559214-8821",
                "requested_limit_sek": 100_000,
                "consent_accepted": True,
            },
        ).json()
        app_id = created["application_id"]

        upfront = client.post(
            f"/api/applications/{app_id}/bankid/verify-upfront",
            json={
                "signer_name": "Obehörig Person",
                "personal_number": "19990101-0000",
                "org_nr": "559214-8821",
            },
        ).json()
        assert upfront["signatory_authority"] == "UNAUTHORIZED"

        fx = client.post(
            f"/api/applications/{app_id}/fortnox/sandbox-authorize",
            json={"sandbox_profile": "healthy_saas"},
        ).json()
        assert fx["engine_verdict"] == "DECLINED"
        assert fx["engine_risk_grade"] == "D"
        assert fx["engine_recommended_limit_sek"] == 0
        assert "KO_UNAUTHORIZED_SIGNATORY" in fx["decision"]["hard_stops_triggered"]


# ---------------------------------------------------------------------------
# 2. PSD2 vs BAS 1930 Reconciliation, Cash Tampering & APP-2026-FR04
# ---------------------------------------------------------------------------
def test_psd2_reconciliation_and_fraud_cash_mismatch_seeded_app(tmp_path: Path) -> None:
    # Pure deterministic unit test for threshold boundaries (>20% AND >50 000 SEK)
    ok_res = reconcile_psd2_vs_bas1930(
        100_000.0, PSD2BankSnapshot(verified_balance_sek=60_000.0)
    )
    # 40% shortfall, but only 40 000 SEK (<= 50 000) -> NOT tampering hard stop
    assert ok_res.tampering_suspected is False
    assert ok_res.status == "DISCREPANCY_WARNING"

    tamper_res = reconcile_psd2_vs_bas1930(
        1_000_000.0, PSD2BankSnapshot(verified_balance_sek=700_000.0)
    )
    # 30% shortfall AND 300 000 SEK (> 50 000) -> KO_CASH_TAMPERING_SUSPECTED
    assert tamper_res.tampering_suspected is True
    assert tamper_res.status == "TAMPERING_SUSPECTED"

    # End-to-end check on 4th seeded application APP-2026-FR04 (SkuggTech Konsult AB)
    app = create_app(db_path=str(tmp_path / "fraud_seed.db"))
    with TestClient(app) as client:
        seeded = client.get("/api/applications").json()
        assert any(r["application_id"] == "APP-2026-FR04" for r in seeded)

        fr04 = client.get("/api/applications/APP-2026-FR04").json()
        assert fr04["company_name"] == "SkuggTech Konsult AB"
        assert fr04["org_nr"] == "559418-6602"
        assert fr04["psd2_verified"] is True
        assert fr04["engine_verdict"] == "DECLINED"
        assert fr04["engine_risk_grade"] == "D"
        assert fr04["engine_recommended_limit_sek"] == 0

        hard_stops = set(fr04["decision"]["hard_stops_triggered"])
        assert "KO_CASH_TAMPERING_SUSPECTED" in hard_stops
        assert "KO_PROHIBITED_SHAREHOLDER_LOAN" in hard_stops
        assert fr04["decision"]["statements"]["shareholder_loan_balance"] == 385_000.0
        assert 1680 in fr04["decision"]["statements"]["shareholder_loan_accounts"]
        assert fr04["decision"]["cash_reconciliation"]["tampering_suspected"] is True


# ---------------------------------------------------------------------------
# 3. Stale #VER Dates, ABL 21:1 Loans, External Bureau, Manual SIE4 & AR Aging
# ---------------------------------------------------------------------------
def test_stale_ledger_dates_soft_flag_and_hard_stop() -> None:
    sie = parse_sie4((FIXTURES_DIR / "healthy_saas_ab.se").read_bytes())
    assert sie.latest_voucher_date == "20261231"

    # 30 days later -> Fresh (no stale flag)
    fresh = underwrite_sie_data(sie, as_of_date=date(2027, 1, 30))
    assert fresh.ledger_age_days == 30
    assert "FLAG_STALE_BOOKKEEPING" not in fresh.soft_flags_triggered
    assert "KO_CRITICALLY_STALE_LEDGER" not in fresh.hard_stops_triggered
    assert fresh.verdict == "APPROVED"

    # 90 days later -> FLAG_STALE_BOOKKEEPING (-15% + MANUAL_REVIEW)
    stale_soft = underwrite_sie_data(sie, as_of_date=date(2027, 3, 31))
    assert stale_soft.ledger_age_days == 90
    assert "FLAG_STALE_BOOKKEEPING" in stale_soft.soft_flags_triggered
    assert "KO_CRITICALLY_STALE_LEDGER" not in stale_soft.hard_stops_triggered
    assert stale_soft.verdict == "MANUAL_REVIEW"
    assert stale_soft.recommended_limit_sek < fresh.recommended_limit_sek

    # 180 days later -> KO_CRITICALLY_STALE_LEDGER (DECLINED, Grade D, 0 SEK)
    stale_ko = underwrite_sie_data(sie, as_of_date=date(2027, 6, 29))
    assert stale_ko.ledger_age_days == 180
    assert "KO_CRITICALLY_STALE_LEDGER" in stale_ko.hard_stops_triggered
    assert stale_ko.verdict == "DECLINED"
    assert stale_ko.risk_grade == "D"
    assert stale_ko.recommended_limit_sek == 0


def test_external_bureau_manual_upload_and_ar_overdue_quick_ratio_deduction() -> None:
    sie = parse_sie4((FIXTURES_DIR / "healthy_saas_ab.se").read_bytes())
    stmts = map_sie_to_statements(sie)

    # AR >60d overdue deduction lowers Quick Ratio deterministically
    r_base = compute_credit_ratios(stmts, overdue_60d_ar_sek=0.0)
    r_adj = compute_credit_ratios(stmts, overdue_60d_ar_sek=500_000.0)
    assert r_base.quick_ratio_pct is not None and r_adj.quick_ratio_pct is not None
    assert r_adj.quick_ratio_pct < r_base.quick_ratio_pct
    assert r_adj.overdue_60d_ar_deducted_sek == 500_000.0

    # Soft flags: MANUAL_SIE4_UPLOAD without PSD2 + Young Company (<12m) + Customer Concentration (>50%)
    soft_bundle = VerificationBundle(
        signatory_authority="SOLE_SIGNATORY",
        psd2=None,
        bureau=BureauVerificationSnapshot(
            org_nr="559214-8821",
            f_skatt_active=True,
            vat_registered=True,
            kronofogden_debt_sek=0.0,
            payment_remarks_count=0,
            company_age_months=7,
        ),
        fortnox_ar=FortnoxARSnapshot(
            total_open_ar_sek=840_000.0,
            overdue_60d_ar_sek=100_000.0,
            top_customer_name="MegaCorp AB",
            top_customer_share_pct=64.0,
            invoice_count=12,
        ),
    )
    dec_soft = underwrite_sie_data(
        sie,
        data_source="MANUAL_SIE4_UPLOAD",
        verification_bundle=soft_bundle,
        as_of_date=date(2026, 12, 31),
    )
    assert dec_soft.verdict == "MANUAL_REVIEW"
    assert "FLAG_MANUAL_SIE4_UNVERIFIED" in dec_soft.soft_flags_triggered
    assert "FLAG_YOUNG_COMPANY" in dec_soft.soft_flags_triggered
    assert "FLAG_CUSTOMER_CONCENTRATION" in dec_soft.soft_flags_triggered

    # Hard stops: Kronofogden arrears + missing F-skatt
    ko_bundle = VerificationBundle(
        signatory_authority="SOLE_SIGNATORY",
        bureau=BureauVerificationSnapshot(
            org_nr="559214-8821",
            f_skatt_active=False,
            vat_registered=False,
            kronofogden_debt_sek=75_000.0,
            payment_remarks_count=2,
            company_age_months=48,
        ),
    )
    dec_ko = underwrite_sie_data(
        sie,
        data_source="FORTNOX_OAUTH",
        verification_bundle=ko_bundle,
        as_of_date=date(2026, 12, 31),
    )
    assert dec_ko.verdict == "DECLINED"
    assert dec_ko.recommended_limit_sek == 0
    assert "KO_KRONOFOGDEN_ARREARS" in dec_ko.hard_stops_triggered
    assert "KO_NO_F_SKATT" in dec_ko.hard_stops_triggered


# ---------------------------------------------------------------------------
# 4. Product-Specific Credit Limit Formulas
# ---------------------------------------------------------------------------
def test_product_specific_limit_formulas_produce_distinct_waterfalls() -> None:
    sie = parse_sie4((FIXTURES_DIR / "healthy_saas_ab.se").read_bytes())
    ar = FortnoxARSnapshot(
        total_open_ar_sek=840_000.0,
        overdue_60d_ar_sek=240_000.0,  # Eligible AR 1510 = 840k - 240k = 600k -> 75% = 450k
        top_customer_share_pct=15.0,
    )
    bundle = VerificationBundle(signatory_authority="SOLE_SIGNATORY", fortnox_ar=ar)

    card = underwrite_sie_data(
        sie, product_type="CORPORATE_CARD", verification_bundle=bundle, as_of_date=date(2026, 12, 31)
    )
    invoice = underwrite_sie_data(
        sie, product_type="INVOICE_CREDIT", verification_bundle=bundle, as_of_date=date(2026, 12, 31)
    )
    credit_line = underwrite_sie_data(
        sie, product_type="CREDIT_LINE", verification_bundle=bundle, as_of_date=date(2026, 12, 31)
    )

    assert card.product_type == "CORPORATE_CARD"
    assert invoice.product_type == "INVOICE_CREDIT"
    assert credit_line.product_type == "CREDIT_LINE"

    assert card.limit_waterfall[0].rule_code == "BASE_CAPACITY_CORPORATE_CARD"
    assert invoice.limit_waterfall[0].rule_code == "BASE_CAPACITY_INVOICE_CREDIT"
    assert credit_line.limit_waterfall[0].rule_code == "BASE_CAPACITY_CREDIT_LINE"

    # NordicFlow monthly rev = 1,000,000 SEK:
    # - CORPORATE_CARD: min(0.25*1M=250k, 0.35*2.966M, 0.40*adj_eq) = 250k
    # - INVOICE_CREDIT: min(0.75*(840k-240k)=450k, 0.50*1M=500k, 0.60*adj_eq) = 450k
    # - CREDIT_LINE: min(0.35*1M=350k, 0.50*adj_eq, 2.5*monthly_ebitda) = 350k
    assert card.base_capacity_sek == pytest.approx(250_000.0, abs=100.0)
    assert invoice.base_capacity_sek == pytest.approx(450_000.0, abs=100.0)
    assert credit_line.base_capacity_sek == pytest.approx(350_000.0, abs=100.0)
    assert invoice.recommended_limit_sek > credit_line.recommended_limit_sek > card.recommended_limit_sek


# ---------------------------------------------------------------------------
# 5. Four-Eyes Dual Control (>250k SEK), Cryptographic Audit & Token Encryption
# ---------------------------------------------------------------------------
def test_four_eyes_dual_control_and_cryptographic_audit_persistence(tmp_path: Path) -> None:
    db_file = tmp_path / "four_eyes.db"
    app = create_app(db_path=str(db_file), token_encryption_key="super-secret-nordic-key-2026")
    with TestClient(app) as client:
        # Ensure seeded apps exist (APP-2026-NF01 is APPROVED AA)
        client.get("/api/applications")
        nf01 = client.get("/api/applications/APP-2026-NF01").json()
        audit_id = nf01["latest_audit_id"]

        # Verify cryptographic hashes on decision and in SQLite underwriting_audits table
        assert nf01["decision"]["policy_version"] == POLICY_VERSION
        assert len(nf01["decision"]["sie4_sha256"]) == 64
        assert len(nf01["decision"]["verification_snapshot_hash"]) == 64

        con = sqlite3.connect(str(db_file))
        row = con.execute(
            "SELECT policy_version, sie4_sha256, verification_snapshot_hash FROM underwriting_audits WHERE audit_id = ?",
            (audit_id,),
        ).fetchone()
        con.close()
        assert row is not None
        assert row[0] == "2026.2"
        assert row[1] == nf01["decision"]["sie4_sha256"]
        assert row[2] == nf01["decision"]["verification_snapshot_hash"]

        # Step 1: Analyst recommends 350 000 SEK (> 250 000 Four-Eyes threshold)
        r1 = client.post(
            "/api/applications/APP-2026-NF01/decision",
            json={
                "decision": "APPROVED_FINAL",
                "approved_limit_sek": 350_000,
                "officer_name": "Kreditanalytiker · E. Lindqvist",
                "officer_notes": "Tillstyrkes efter genomgång av SaaS ARR och kassa.",
            },
        )
        assert r1.status_code == 200
        d1 = r1.json()
        assert d1["status"] == "AWAITING_SECOND_APPROVAL"
        assert d1["requires_four_eyes"] is True
        assert d1["four_eyes"]["analyst_name"] == "Kreditanalytiker · E. Lindqvist"
        assert d1["credit_agreement"] is None  # Offer NOT yet released to customer

        # Step 2: Self-approval by the exact same officer MUST be blocked (HTTP 400)
        self_approve = client.post(
            "/api/applications/APP-2026-NF01/approve-four-eyes",
            json={
                "approver_name": "Kreditanalytiker · E. Lindqvist",
                "approver_notes": "Försöker godkänna eget beslut",
            },
        )
        assert self_approve.status_code == 400

        # Step 3: Distinct Credit Committee Approver signs off -> releases agreement for BankID
        r2 = client.post(
            "/api/applications/APP-2026-NF01/approve-four-eyes",
            json={
                "approver_name": "Kreditchef · A. Bergström",
                "approver_notes": "Slutgodkänd av kreditkommitté (Four-Eyes).",
            },
        )
        assert r2.status_code == 200
        d2 = r2.json()
        assert d2["status"] == "APPROVED_AWAITING_SIGNATURE"
        assert d2["four_eyes"]["approver_name"] == "Kreditchef · A. Bergström"
        assert d2["credit_agreement"] is not None
        assert d2["credit_agreement"]["approved_limit_sek"] == 350_000

        # Verify A4 HTML Credit Memo displays Policy 2026.2, SHA-256 hashes, and Four-Eyes officers
        memo = client.get(
            f"/api/reports/{audit_id}/html",
            params={"application_id": "APP-2026-NF01"},
        )
        assert memo.status_code == 200
        assert "2026.2" in memo.text
        assert nf01["decision"]["sie4_sha256"] in memo.text
        assert nf01["decision"]["verification_snapshot_hash"] in memo.text
        assert "Kreditchef · A. Bergström" in memo.text


@pytest.mark.asyncio
async def test_encrypted_oauth_token_storage_at_rest_and_tamper_detection(tmp_path: Path) -> None:
    db_file = tmp_path / "encrypted_tokens.db"
    key = "institution-hsm-derived-secret-key-2026"
    store = SQLiteStore(db_file, token_encryption_key=key)
    await store.init_db()

    await store.upsert_oauth_token(
        provider="fortnox:APP-2026-ENC1",
        access_token="live_access_secret_999",
        refresh_token="live_refresh_secret_888",
        company_name="NordicFlow SaaS AB",
        org_nr="559214-8821",
    )

    # Raw SQLite row MUST NOT contain plaintext tokens
    con = sqlite3.connect(str(db_file))
    raw_access, raw_refresh = con.execute(
        "SELECT access_token, refresh_token FROM oauth_tokens WHERE provider = ?",
        ("fortnox:APP-2026-ENC1",),
    ).fetchone()
    con.close()
    assert raw_access.startswith("enc:v1:")
    assert raw_refresh.startswith("enc:v1:")
    assert "live_access_secret_999" not in raw_access
    assert "live_refresh_secret_888" not in raw_refresh

    # Store transparently decrypts back to original tokens
    rec = await store.get_oauth_token("fortnox:APP-2026-ENC1")
    assert rec is not None
    assert rec.access_token == "live_access_secret_999"
    assert rec.refresh_token == "live_refresh_secret_888"

    # Cipher tamper detection rejects corrupted ciphertext
    cipher = TokenCipher(key)
    tampered = raw_access[:-2] + ("AA" if not raw_access.endswith("AA") else "BB")
    with pytest.raises(ValueError):
        cipher.decrypt(tampered)
