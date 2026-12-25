"""Async SQLite store for multi-tenant Fortnox OAuth2 tokens, credit applications, and underwriting audit logs."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import aiosqlite

from app.core.models import (
    ApplicationStatus,
    CreditApplicationSummary,
    OfficerDecisionType,
    ProductType,
    UnderwritingDecision,
)


@dataclass
class OAuthTokenRecord:
    provider: str
    access_token: str
    refresh_token: str
    token_type: str
    scope: str
    expires_at: str  # ISO UTC
    refresh_expires_at: str  # ISO UTC
    company_name: str | None = None
    org_nr: str | None = None
    mode: str = "live_oauth2"
    updated_at: str = ""

    def is_access_expired(self, skew_seconds: int = 60) -> bool:
        exp = datetime.fromisoformat(self.expires_at)
        return datetime.now(timezone.utc) + timedelta(seconds=skew_seconds) >= exp


class SQLiteStore:
    """Async SQLite persistence layer for OAuth tokens, CSRF states, credit applications, and audit logs."""

    def __init__(self, db_path: str | Path) -> None:
        self.db_path = str(db_path)
        self._initialized = False

    async def init_db(self) -> None:
        parent = Path(self.db_path).parent
        if str(parent) not in ("", "."):
            parent.mkdir(parents=True, exist_ok=True)
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute(
                """
                CREATE TABLE IF NOT EXISTS oauth_tokens (
                    provider TEXT PRIMARY KEY,
                    access_token TEXT NOT NULL,
                    refresh_token TEXT NOT NULL,
                    token_type TEXT NOT NULL DEFAULT 'Bearer',
                    scope TEXT NOT NULL DEFAULT '',
                    expires_at TEXT NOT NULL,
                    refresh_expires_at TEXT NOT NULL,
                    company_name TEXT,
                    org_nr TEXT,
                    mode TEXT NOT NULL DEFAULT 'live_oauth2',
                    updated_at TEXT NOT NULL
                )
                """
            )
            await db.execute(
                """
                CREATE TABLE IF NOT EXISTS oauth_states (
                    state TEXT PRIMARY KEY,
                    created_at TEXT NOT NULL,
                    application_id TEXT
                )
                """
            )
            # Safe schema migration for existing DB files created before application_id column existed
            cursor = await db.execute("PRAGMA table_info(oauth_states)")
            cols = {row[1] for row in await cursor.fetchall()}
            if "application_id" not in cols:
                await db.execute("ALTER TABLE oauth_states ADD COLUMN application_id TEXT")

            await db.execute(
                """
                CREATE TABLE IF NOT EXISTS underwriting_audits (
                    audit_id TEXT PRIMARY KEY,
                    created_at TEXT NOT NULL,
                    company_name TEXT NOT NULL,
                    org_nr TEXT NOT NULL,
                    data_source TEXT NOT NULL,
                    source_filename TEXT,
                    verdict TEXT NOT NULL,
                    risk_grade TEXT NOT NULL,
                    recommended_limit_sek INTEGER NOT NULL,
                    decision_json TEXT NOT NULL
                )
                """
            )
            await db.execute(
                """
                CREATE TABLE IF NOT EXISTS credit_applications (
                    application_id TEXT PRIMARY KEY,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    applicant_name TEXT NOT NULL,
                    applicant_email TEXT NOT NULL,
                    applicant_phone TEXT NOT NULL DEFAULT '',
                    applicant_role TEXT NOT NULL DEFAULT 'VD / Firmatecknare',
                    company_name TEXT NOT NULL DEFAULT '',
                    org_nr TEXT NOT NULL DEFAULT '',
                    product_type TEXT NOT NULL DEFAULT 'CORPORATE_CARD',
                    requested_limit_sek INTEGER NOT NULL,
                    purpose TEXT NOT NULL DEFAULT '',
                    consent_accepted INTEGER NOT NULL DEFAULT 1,
                    consent_timestamp TEXT NOT NULL,
                    fortnox_connected INTEGER NOT NULL DEFAULT 0,
                    fortnox_connection_mode TEXT,
                    fortnox_sandbox_profile TEXT,
                    fortnox_last_synced_at TEXT,
                    status TEXT NOT NULL DEFAULT 'AWAITING_FORTNOX',
                    latest_audit_id TEXT,
                    engine_verdict TEXT,
                    engine_risk_grade TEXT,
                    engine_recommended_limit_sek INTEGER,
                    officer_decision TEXT,
                    officer_approved_limit_sek INTEGER,
                    officer_name TEXT,
                    officer_notes TEXT,
                    officer_decided_at TEXT
                )
                """
            )
            await db.commit()
        self._initialized = True

    async def _ensure_initialized(self) -> None:
        if not self._initialized:
            await self.init_db()

    # ------------------------------------------------------------------
    # CSRF OAuth State (supports linking to a specific credit application)
    # ------------------------------------------------------------------
    async def save_oauth_state(self, state: str, *, application_id: str | None = None) -> None:
        await self._ensure_initialized()
        now = datetime.now(timezone.utc).isoformat()
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute(
                "INSERT OR REPLACE INTO oauth_states (state, created_at, application_id) VALUES (?, ?, ?)",
                (state, now, application_id),
            )
            await db.commit()

    async def consume_oauth_state_with_context(self, state: str) -> tuple[bool, str | None]:
        await self._ensure_initialized()
        async with aiosqlite.connect(self.db_path) as db:
            cursor = await db.execute(
                "SELECT created_at, application_id FROM oauth_states WHERE state = ?",
                (state,),
            )
            row = await cursor.fetchone()
            if not row:
                return False, None
            await db.execute("DELETE FROM oauth_states WHERE state = ?", (state,))
            await db.commit()
            created = datetime.fromisoformat(row[0])
            valid = (datetime.now(timezone.utc) - created) <= timedelta(minutes=15)
            return valid, row[1]

    async def consume_oauth_state(self, state: str) -> bool:
        valid, _ = await self.consume_oauth_state_with_context(state)
        return valid

    # ------------------------------------------------------------------
    # OAuth Token Storage (Multi-Tenant + Strict Atomic Refresh Rotation)
    # ------------------------------------------------------------------
    async def upsert_oauth_token(
        self,
        *,
        provider: str = "fortnox",
        access_token: str,
        refresh_token: str,
        token_type: str = "Bearer",
        scope: str = "bookkeeping companyinformation",
        expires_in_seconds: int = 3600,
        refresh_ttl_days: int = 45,
        company_name: str | None = None,
        org_nr: str | None = None,
        mode: str = "live_oauth2",
    ) -> OAuthTokenRecord:
        await self._ensure_initialized()
        now = datetime.now(timezone.utc)
        expires_at = (now + timedelta(seconds=expires_in_seconds)).isoformat()
        refresh_expires_at = (now + timedelta(days=refresh_ttl_days)).isoformat()
        updated_at = now.isoformat()

        async with aiosqlite.connect(self.db_path) as db:
            await db.execute("BEGIN IMMEDIATE")
            try:
                await db.execute(
                    """
                    INSERT INTO oauth_tokens (
                        provider, access_token, refresh_token, token_type, scope,
                        expires_at, refresh_expires_at, company_name, org_nr, mode, updated_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(provider) DO UPDATE SET
                        access_token = excluded.access_token,
                        refresh_token = excluded.refresh_token,
                        token_type = excluded.token_type,
                        scope = excluded.scope,
                        expires_at = excluded.expires_at,
                        refresh_expires_at = excluded.refresh_expires_at,
                        company_name = COALESCE(excluded.company_name, oauth_tokens.company_name),
                        org_nr = COALESCE(excluded.org_nr, oauth_tokens.org_nr),
                        mode = excluded.mode,
                        updated_at = excluded.updated_at
                    """,
                    (
                        provider,
                        access_token,
                        refresh_token,
                        token_type,
                        scope,
                        expires_at,
                        refresh_expires_at,
                        company_name,
                        org_nr,
                        mode,
                        updated_at,
                    ),
                )
                await db.commit()
            except Exception:
                await db.rollback()
                raise

        return OAuthTokenRecord(
            provider=provider,
            access_token=access_token,
            refresh_token=refresh_token,
            token_type=token_type,
            scope=scope,
            expires_at=expires_at,
            refresh_expires_at=refresh_expires_at,
            company_name=company_name,
            org_nr=org_nr,
            mode=mode,
            updated_at=updated_at,
        )

    async def get_oauth_token(self, provider: str = "fortnox") -> OAuthTokenRecord | None:
        await self._ensure_initialized()
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            cursor = await db.execute(
                "SELECT * FROM oauth_tokens WHERE provider = ?",
                (provider,),
            )
            row = await cursor.fetchone()
            if not row:
                return None
            return OAuthTokenRecord(**dict(row))

    async def delete_oauth_token(self, provider: str = "fortnox") -> None:
        await self._ensure_initialized()
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute("DELETE FROM oauth_tokens WHERE provider = ?", (provider,))
            await db.commit()

    # ------------------------------------------------------------------
    # Immutable Underwriting Audit Log
    # ------------------------------------------------------------------
    async def save_audit(self, decision: UnderwritingDecision) -> None:
        await self._ensure_initialized()
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute(
                """
                INSERT INTO underwriting_audits (
                    audit_id, created_at, company_name, org_nr, data_source,
                    source_filename, verdict, risk_grade, recommended_limit_sek, decision_json
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    decision.audit_id,
                    decision.created_at,
                    decision.statements.company_name,
                    decision.statements.org_nr,
                    decision.data_source,
                    decision.source_filename,
                    decision.verdict,
                    decision.risk_grade,
                    decision.recommended_limit_sek,
                    decision.model_dump_json(),
                ),
            )
            await db.commit()

    async def get_audit(self, audit_id: str) -> UnderwritingDecision | None:
        await self._ensure_initialized()
        async with aiosqlite.connect(self.db_path) as db:
            cursor = await db.execute(
                "SELECT decision_json FROM underwriting_audits WHERE audit_id = ?",
                (audit_id,),
            )
            row = await cursor.fetchone()
            if not row:
                return None
            return UnderwritingDecision.model_validate_json(row[0])

    async def list_audits(self, limit: int = 25) -> list[dict[str, Any]]:
        await self._ensure_initialized()
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            cursor = await db.execute(
                """
                SELECT audit_id, created_at, company_name, org_nr, data_source,
                       source_filename, verdict, risk_grade, recommended_limit_sek
                FROM underwriting_audits
                ORDER BY created_at DESC
                LIMIT ?
                """,
                (limit,),
            )
            rows = await cursor.fetchall()
            return [dict(r) for r in rows]

    # ------------------------------------------------------------------
    # Credit Applications (Customer Portal <-> Credit Institution Queue)
    # ------------------------------------------------------------------
    @staticmethod
    def _row_to_application(row: aiosqlite.Row) -> CreditApplicationSummary:
        d = dict(row)
        d["consent_accepted"] = bool(d["consent_accepted"])
        d["fortnox_connected"] = bool(d["fortnox_connected"])
        return CreditApplicationSummary(**d)

    async def create_application(
        self,
        *,
        application_id: str,
        applicant_name: str,
        applicant_email: str,
        applicant_phone: str = "",
        applicant_role: str = "VD / Firmatecknare",
        company_name: str = "",
        org_nr: str = "",
        product_type: ProductType = "CORPORATE_CARD",
        requested_limit_sek: int,
        purpose: str = "",
        consent_accepted: bool = True,
        created_at: str | None = None,
    ) -> CreditApplicationSummary:
        await self._ensure_initialized()
        now = created_at or datetime.now(timezone.utc).isoformat()
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute(
                """
                INSERT INTO credit_applications (
                    application_id, created_at, updated_at,
                    applicant_name, applicant_email, applicant_phone, applicant_role,
                    company_name, org_nr, product_type, requested_limit_sek, purpose,
                    consent_accepted, consent_timestamp, status
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'AWAITING_FORTNOX')
                """,
                (
                    application_id,
                    now,
                    now,
                    applicant_name,
                    applicant_email,
                    applicant_phone,
                    applicant_role,
                    company_name,
                    org_nr,
                    product_type,
                    requested_limit_sek,
                    purpose,
                    1 if consent_accepted else 0,
                    now,
                ),
            )
            await db.commit()
        app_row = await self.get_application(application_id)
        assert app_row is not None
        return app_row

    async def get_application(self, application_id: str) -> CreditApplicationSummary | None:
        await self._ensure_initialized()
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            cursor = await db.execute(
                "SELECT * FROM credit_applications WHERE application_id = ?",
                (application_id,),
            )
            row = await cursor.fetchone()
            if not row:
                return None
            return self._row_to_application(row)

    async def list_applications(
        self,
        *,
        status: ApplicationStatus | None = None,
        limit: int = 50,
    ) -> list[CreditApplicationSummary]:
        await self._ensure_initialized()
        async with aiosqlite.connect(self.db_path) as db:
            db.row_factory = aiosqlite.Row
            if status:
                cursor = await db.execute(
                    """
                    SELECT * FROM credit_applications
                    WHERE status = ?
                    ORDER BY created_at DESC
                    LIMIT ?
                    """,
                    (status, limit),
                )
            else:
                cursor = await db.execute(
                    """
                    SELECT * FROM credit_applications
                    ORDER BY created_at DESC
                    LIMIT ?
                    """,
                    (limit,),
                )
            rows = await cursor.fetchall()
            return [self._row_to_application(r) for r in rows]

    async def count_applications(self) -> int:
        await self._ensure_initialized()
        async with aiosqlite.connect(self.db_path) as db:
            cursor = await db.execute("SELECT COUNT(*) FROM credit_applications")
            row = await cursor.fetchone()
            return int(row[0]) if row else 0

    async def update_application_underwriting(
        self,
        *,
        application_id: str,
        decision: UnderwritingDecision,
        fortnox_connected: bool,
        fortnox_connection_mode: str | None,
        fortnox_sandbox_profile: str | None = None,
        preserve_officer_decision: bool = False,
    ) -> CreditApplicationSummary | None:
        await self._ensure_initialized()
        existing = await self.get_application(application_id)
        if existing is None:
            return None

        now = datetime.now(timezone.utc).isoformat()
        next_status: ApplicationStatus = (
            existing.status
            if preserve_officer_decision and existing.officer_decision is not None
            else "PENDING_REVIEW"
        )
        company_name = decision.statements.company_name or existing.company_name
        org_nr = decision.statements.org_nr or existing.org_nr
        sandbox_prof = (
            fortnox_sandbox_profile
            if fortnox_sandbox_profile is not None
            else existing.fortnox_sandbox_profile
        )

        async with aiosqlite.connect(self.db_path) as db:
            await db.execute(
                """
                UPDATE credit_applications
                SET updated_at = ?,
                    company_name = ?,
                    org_nr = ?,
                    fortnox_connected = ?,
                    fortnox_connection_mode = COALESCE(?, fortnox_connection_mode),
                    fortnox_sandbox_profile = ?,
                    fortnox_last_synced_at = ?,
                    status = ?,
                    latest_audit_id = ?,
                    engine_verdict = ?,
                    engine_risk_grade = ?,
                    engine_recommended_limit_sek = ?
                WHERE application_id = ?
                """,
                (
                    now,
                    company_name,
                    org_nr,
                    1 if fortnox_connected else 0,
                    fortnox_connection_mode,
                    sandbox_prof,
                    now if fortnox_connected else existing.fortnox_last_synced_at,
                    next_status,
                    decision.audit_id,
                    decision.verdict,
                    decision.risk_grade,
                    decision.recommended_limit_sek,
                    application_id,
                ),
            )
            await db.commit()
        return await self.get_application(application_id)

    async def record_officer_decision(
        self,
        *,
        application_id: str,
        officer_decision: OfficerDecisionType,
        approved_limit_sek: int,
        officer_name: str,
        officer_notes: str = "",
    ) -> CreditApplicationSummary | None:
        await self._ensure_initialized()
        existing = await self.get_application(application_id)
        if existing is None:
            return None

        now = datetime.now(timezone.utc).isoformat()
        effective_limit = 0 if officer_decision == "DECLINED_FINAL" else max(0, approved_limit_sek)

        async with aiosqlite.connect(self.db_path) as db:
            await db.execute(
                """
                UPDATE credit_applications
                SET updated_at = ?,
                    status = ?,
                    officer_decision = ?,
                    officer_approved_limit_sek = ?,
                    officer_name = ?,
                    officer_notes = ?,
                    officer_decided_at = ?
                WHERE application_id = ?
                """,
                (
                    now,
                    officer_decision,
                    officer_decision,
                    effective_limit,
                    officer_name,
                    officer_notes,
                    now,
                    application_id,
                ),
            )
            await db.commit()
        return await self.get_application(application_id)

    async def mark_application_fortnox_revoked(self, application_id: str) -> CreditApplicationSummary | None:
        await self._ensure_initialized()
        now = datetime.now(timezone.utc).isoformat()
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute(
                """
                UPDATE credit_applications
                SET updated_at = ?,
                    fortnox_connected = 0
                WHERE application_id = ?
                """,
                (now, application_id),
            )
            await db.commit()
        return await self.get_application(application_id)
