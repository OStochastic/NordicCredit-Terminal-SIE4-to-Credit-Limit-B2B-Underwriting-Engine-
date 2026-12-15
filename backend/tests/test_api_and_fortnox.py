"""API integration tests and Fortnox OAuth2 / refresh rotation / 429 backoff tests."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.db.store import SQLiteStore
from app.integrations.fortnox_client import FortnoxClient
from app.integrations.fortnox_oauth import FortnoxOAuthService
from app.main import create_app

FIXTURES_DIR = Path(__file__).resolve().parents[2] / "fixtures"


def test_api_upload_demo_simulate_and_reports(tmp_path: Path) -> None:
    app = create_app(db_path=str(tmp_path / "test_credit.db"))
    with TestClient(app) as client:
        # 1. Health check
        h = client.get("/api/health")
        assert h.status_code == 200
        assert h.json()["status"] == "ok"

        # 2. Upload all 3 fixtures
        expected = [
            ("healthy_saas_ab.se", "APPROVED", "AA"),
            ("liquidity_strain_bygg_ab.se", "MANUAL_REVIEW", "B"),
            ("tax_kbr_distress_ab.se", "DECLINED", "D"),
        ]
        last_audit_id = ""
        for fname, exp_verdict, exp_grade in expected:
            raw = (FIXTURES_DIR / fname).read_bytes()
            resp = client.post(
                "/api/underwrite/upload",
                files={"file": (fname, raw, "application/octet-stream")},
            )
            assert resp.status_code == 200
            body = resp.json()
            assert body["verdict"] == exp_verdict
            assert body["risk_grade"] == exp_grade
            if fname == "healthy_saas_ab.se":
                last_audit_id = body["audit_id"]

        # 3. Demo endpoint
        demo_resp = client.post("/api/underwrite/demo/liquidity_strain")
        assert demo_resp.status_code == 200
        assert demo_resp.json()["verdict"] == "MANUAL_REVIEW"

        # 4. Simulate stress endpoint
        sim_resp = client.post(
            "/api/underwrite/simulate",
            json={
                "audit_id": last_audit_id,
                "revenue_shock_pct": -30.0,
                "st_debt_shock_pct": 25.0,
                "policy_cap_pct": 100.0,
            },
        )
        assert sim_resp.status_code == 200
        assert sim_resp.json()["data_source"] == "SIMULATION"

        # 5. Export JSON and print-ready HTML Credit Memos (no WeasyPrint required)
        j_resp = client.get(f"/api/reports/{last_audit_id}/json")
        assert j_resp.status_code == 200
        assert j_resp.json()["audit_id"] == last_audit_id

        html_resp = client.get(f"/api/reports/{last_audit_id}/html")
        assert html_resp.status_code == 200
        assert html_resp.headers["x-render-mode"] == "print-ready-html"
        assert "NordicFlow SaaS AB" in html_resp.text
        assert "Print / Save as PDF" in html_resp.text

        html_dl_resp = client.get(f"/api/reports/{last_audit_id}/html?download=1")
        assert html_dl_resp.status_code == 200
        assert "attachment; filename=" in html_dl_resp.headers["content-disposition"]

        pdf_route_resp = client.get(f"/api/reports/{last_audit_id}/pdf")
        assert pdf_route_resp.status_code == 200
        assert pdf_route_resp.headers["x-render-mode"] == "print-ready-html"
        assert "window.print()" in pdf_route_resp.text

        # 6. Fortnox auth-url & sandbox sync workflow
        auth_resp = client.get("/api/fortnox/auth-url")
        assert auth_resp.status_code == 200
        auth_data = auth_resp.json()
        assert "https://apps.fortnox.se/oauth-v1/auth?" in auth_data["auth_url"]
        assert "scope=bookkeeping+companyinformation" in auth_data["auth_url"]
        assert auth_data["fortnox_mode"] == "demo_sandbox"

        conn_resp = client.post("/api/fortnox/connect-sandbox", json={"sandbox_profile": "healthy_saas"})
        assert conn_resp.status_code == 200
        assert conn_resp.json()["connected"] is True

        sync_resp = client.post("/api/fortnox/sync", json={"sandbox_profile": "healthy_saas"})
        assert sync_resp.status_code == 200
        assert sync_resp.json()["data_source"] == "FORTNOX_SANDBOX"
        assert sync_resp.json()["verdict"] == "APPROVED"

        # 7. Audit list populated
        audits = client.get("/api/underwrite/audits").json()
        assert len(audits) == 5


def test_vercel_env_uses_tmp_sqlite_path(monkeypatch: pytest.MonkeyPatch) -> None:
    """When VERCEL is set, SQLite path uses /tmp/app.db, redirects stay same-origin, and fixtures resolve inside backend/."""
    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.setenv("VERCEL_URL", "nordic-credit-preview.vercel.app")
    vercel_settings = Settings()
    assert vercel_settings.database_path == "/tmp/app.db"
    assert vercel_settings.effective_database_path == "/tmp/app.db"
    assert vercel_settings.effective_frontend_url == ""
    assert (
        vercel_settings.resolve_fortnox_redirect_uri()
        == "https://nordic-credit-preview.vercel.app/api/fortnox/callback"
    )
    assert (
        vercel_settings.resolve_fortnox_redirect_uri("https://credit.example.se")
        == "https://credit.example.se/api/fortnox/callback"
    )
    assert vercel_settings.fixtures_dir.parts[-3:] == ("backend", "app", "fixtures")
    assert (vercel_settings.fixtures_dir / "healthy_saas_ab.se").exists()

    # Even if a relative DATABASE_PATH was set, effective_database_path enforces /tmp/app.db on Vercel
    rel_settings = Settings(database_path="./nordic_credit.db")
    assert rel_settings.effective_database_path == "/tmp/app.db"

    # Verify create_app() wires store.db_path to /tmp/app.db under VERCEL=1
    app = create_app()
    assert app.state.store.db_path == "/tmp/app.db"


@pytest.mark.asyncio
async def test_fortnox_refresh_token_atomic_rotation_and_429_backoff(tmp_path: Path) -> None:
    store = SQLiteStore(tmp_path / "oauth_test.db")
    await store.init_db()
    cfg = Settings(
        fortnox_client_id="client_123",
        fortnox_client_secret="secret_abc",
        fortnox_redirect_uri="http://localhost:8000/api/fortnox/callback",
    )
    oauth = FortnoxOAuthService(settings=cfg, store=store)
    client = FortnoxClient(settings=cfg, oauth=oauth, max_retries=3, base_backoff_seconds=0.01)

    # Seed an expired access token with refresh_token_v1
    await store.upsert_oauth_token(
        access_token="expired_access_v1",
        refresh_token="refresh_v1",
        expires_in_seconds=-120,  # Already expired
        mode="live_oauth2",
    )

    call_log: list[tuple[str, str]] = []
    sie_attempts = 0
    fixture_bytes = (FIXTURES_DIR / "healthy_saas_ab.se").read_bytes()

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal sie_attempts
        call_log.append((request.method, str(request.url)))

        if str(request.url) == "https://apps.fortnox.se/oauth-v1/token":
            assert request.headers["Authorization"].startswith("Basic ")
            assert b"grant_type=refresh_token" in request.content
            assert b"refresh_token=refresh_v1" in request.content
            return httpx.Response(
                200,
                json={
                    "access_token": "fresh_access_v2",
                    "refresh_token": "rotated_refresh_v2",
                    "token_type": "Bearer",
                    "expires_in": 3600,
                    "scope": "bookkeeping companyinformation",
                },
            )

        if str(request.url) == "https://api.fortnox.se/3/sie/4":
            assert request.headers["Authorization"] == "Bearer fresh_access_v2"
            sie_attempts += 1
            if sie_attempts <= 2:
                return httpx.Response(429, headers={"Retry-After": "0.01"}, text="Rate limit")
            return httpx.Response(200, content=fixture_bytes)

        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(transport=transport) as mock_http:
        raw_sie, tag = await client.fetch_sie4(http_client=mock_http)

    assert tag == "FORTNOX_LIVE"
    assert raw_sie == fixture_bytes
    assert sie_attempts == 3  # Retried twice on HTTP 429 before succeeding

    # Verify strict atomic refresh token rotation persisted rotated_refresh_v2 and discarded refresh_v1
    stored = await store.get_oauth_token("fortnox")
    assert stored is not None
    assert stored.access_token == "fresh_access_v2"
    assert stored.refresh_token == "rotated_refresh_v2"
    assert datetime.fromisoformat(stored.expires_at) > datetime.now(timezone.utc) + timedelta(minutes=50)
