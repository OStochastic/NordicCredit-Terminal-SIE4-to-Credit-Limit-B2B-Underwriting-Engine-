"""End-to-end tests for the Credit Institution & Fortnox Customer Application workflow."""

from __future__ import annotations

from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.db.store import SQLiteStore
from app.integrations.fortnox_oauth import FortnoxOAuthService, fortnox_provider_key
from app.main import create_app

FIXTURES_DIR = Path(__file__).resolve().parents[2] / "fixtures"


def test_full_customer_application_to_officer_signoff_workflow(tmp_path: Path) -> None:
    app = create_app(db_path=str(tmp_path / "institution.db"))
    with TestClient(app) as client:
        # 1. Queue auto-seeds 4 realistic Fortnox + PSD2 + BankID-linked Swedish B2B applications
        seeded = client.get("/api/applications").json()
        assert len(seeded) == 4
        ids = {row["application_id"] for row in seeded}
        assert {"APP-2026-NF01", "APP-2026-SB02", "APP-2026-SH03", "APP-2026-FR04"} == ids

        # 2. New customer starts a credit application on /apply
        create_resp = client.post(
            "/api/applications",
            json={
                "applicant_name": "Anna Ekström",
                "applicant_email": "anna@ekstrombygg.se",
                "applicant_phone": "+46 70 555 12 34",
                "applicant_role": "VD / Firmatecknare",
                "company_name": "SveaBygg Entreprenad AB",
                "org_nr": "556842-3190",
                "product_type": "CORPORATE_CARD",
                "requested_limit_sek": 200_000,
                "purpose": "Företagskort för projektledare och bränsle",
                "consent_accepted": True,
            },
        )
        assert create_resp.status_code == 200
        created = create_resp.json()
        app_id = created["application_id"]
        assert app_id.startswith("APP-")
        assert created["status"] == "DRAFT_KYC"
        assert created["fortnox_connected"] is False

        # 3. Applicant requests Fortnox OAuth URL linked to this specific application_id
        auth_resp = client.get(f"/api/applications/{app_id}/fortnox/auth-url")
        assert auth_resp.status_code == 200
        auth_payload = auth_resp.json()
        assert auth_payload["application_id"] == app_id
        assert "https://apps.fortnox.se/oauth-v1/auth?" in auth_payload["auth_url"]
        assert "scope=bookkeeping+companyinformation" in auth_payload["auth_url"]

        # 4. Applicant authorizes Fortnox (sandbox mode) -> automatic SIE4 + AR pull + BAS underwriting
        fx_resp = client.post(
            f"/api/applications/{app_id}/fortnox/sandbox-authorize",
            json={"sandbox_profile": "liquidity_strain"},
        )
        assert fx_resp.status_code == 200
        detail = fx_resp.json()
        assert detail["fortnox_connected"] is True
        assert detail["fortnox"]["connected"] is True
        assert detail["company_name"] == "SveaBygg Entreprenad AB"
        assert detail["org_nr"] == "556842-3190"
        assert detail["status"] == "UNDER_REVIEW"
        assert detail["engine_verdict"] == "MANUAL_REVIEW"
        assert detail["engine_risk_grade"] == "B"
        assert detail["engine_recommended_limit_sek"] == 35_000
        assert detail["decision"] is not None
        first_audit_id = detail["latest_audit_id"]

        # 5. Customer portal public-status reflects preliminary manual review
        pub_before = client.get(f"/api/applications/{app_id}/public-status").json()
        assert pub_before["status"] == "UNDER_REVIEW"
        assert pub_before["preliminary_verdict"] == "MANUAL_REVIEW"
        assert pub_before["indicative_limit_sek"] == 35_000
        assert "manuell kreditprövning" in pub_before["customer_headline_sv"].lower()

        # 6. Credit Officer re-syncs fresh SIE4 from the customer's stored Fortnox token
        resync_resp = client.post(f"/api/applications/{app_id}/resync", json={})
        assert resync_resp.status_code == 200
        resynced = resync_resp.json()
        assert resynced["latest_audit_id"] != first_audit_id
        assert resynced["fortnox_connected"] is True

        # 7. Credit Committee records a Counter-Offer (35 000 SEK with conditions)
        dec_resp = client.post(
            f"/api/applications/{app_id}/decision",
            json={
                "decision": "COUNTER_OFFER",
                "approved_limit_sek": 35_000,
                "officer_name": "Kreditkommitté · E. Lind",
                "officer_notes": "Beviljas 35 000 kr/mån med krav på kvartalsvis Fortnox-uppföljning.",
            },
        )
        assert dec_resp.status_code == 200
        decided = dec_resp.json()
        assert decided["status"] == "COUNTER_OFFER_PENDING"
        assert decided["officer_decision"] == "COUNTER_OFFER"
        assert decided["officer_approved_limit_sek"] == 35_000

        # 8. Customer portal immediately sees the counter-offer and officer notes
        pub_after = client.get(f"/api/applications/{app_id}/public-status").json()
        assert pub_after["status"] == "COUNTER_OFFER_PENDING"
        assert pub_after["final_approved_limit_sek"] == 35_000
        assert "35 000 kr" in pub_after["customer_headline_sv"]
        assert any("kvartalsvis Fortnox-uppföljning" in h for h in pub_after["key_highlights_sv"])

        # 9. Revoking this customer's Fortnox token does not affect other seeded applications
        rev_resp = client.post(f"/api/applications/{app_id}/fortnox/revoke")
        assert rev_resp.status_code == 200
        assert rev_resp.json()["fortnox_connected"] is False
        assert rev_resp.json()["fortnox"]["connected"] is False

        other = client.get("/api/applications/APP-2026-NF01").json()
        assert other["fortnox_connected"] is True
        assert other["fortnox"]["connected"] is True


def test_applicant_manual_sie4_upload_alternative(tmp_path: Path) -> None:
    app = create_app(db_path=str(tmp_path / "upload_apply.db"))
    with TestClient(app) as client:
        created = client.post(
            "/api/applications",
            json={
                "applicant_name": "Erik Sundqvist",
                "applicant_email": "erik@snabbhandel.se",
                "requested_limit_sek": 100_000,
                "consent_accepted": True,
            },
        ).json()
        app_id = created["application_id"]

        raw = (FIXTURES_DIR / "tax_kbr_distress_ab.se").read_bytes()
        up_resp = client.post(
            f"/api/applications/{app_id}/upload-sie4",
            files={"file": ("tax_kbr_distress_ab.se", raw, "application/octet-stream")},
        )
        assert up_resp.status_code == 200
        detail = up_resp.json()
        assert detail["company_name"] == "SnabbHandel Retail AB"
        assert detail["fortnox_connection_mode"] == "sie4_upload"
        assert detail["engine_verdict"] == "DECLINED"
        assert detail["engine_recommended_limit_sek"] == 0


@pytest.mark.asyncio
async def test_multi_tenant_oauth_state_binds_token_to_application_id(tmp_path: Path) -> None:
    store = SQLiteStore(tmp_path / "mt_oauth.db")
    await store.init_db()
    cfg = Settings(
        fortnox_client_id="credit_inst_client",
        fortnox_client_secret="credit_inst_secret",
        fortnox_redirect_uri="https://credit.example.se/api/fortnox/callback",
    )
    oauth = FortnoxOAuthService(settings=cfg, store=store)

    auth = await oauth.build_authorization_url(application_id="APP-2026-CUSTOM1")
    state = auth["state"]

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "access_token": "acc_app1",
                "refresh_token": "ref_app1",
                "token_type": "Bearer",
                "expires_in": 3600,
                "scope": "bookkeeping companyinformation",
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as mock_http:
        token, resolved_app_id = await oauth.exchange_code(
            code="auth_code_xyz",
            state=state,
            http_client=mock_http,
        )

    assert resolved_app_id == "APP-2026-CUSTOM1"
    assert token.provider == fortnox_provider_key("APP-2026-CUSTOM1")
    stored = await store.get_oauth_token(fortnox_provider_key("APP-2026-CUSTOM1"))
    assert stored is not None
    assert stored.refresh_token == "ref_app1"
    # Global operator slot stays completely separate
    assert await store.get_oauth_token("fortnox") is None
