"""Async SQLite store for encrypted multi-tenant Fortnox OAuth2 tokens, Two-Stage BankID/KYC applications,
Four-Eyes governance, and cryptographically hashed underwriting audit logs.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import aiosqlite

from app.core.models import (
    FOUR_EYES_THRESHOLD_SEK,
    ApplicationStatus,
    BankIDReceipt,
    CreditAgreementSummary,
    CreditApplicationSummary,
    FourEyesReview,
    KYCPayload,
    OfficerDecisionType,
    ProductType,
    UnderwritingDecision,
)
from app.core.verification import (
    BureauVerificationSnapshot,
    FortnoxARSnapshot,
    PSD2BankSnapshot,
    SignatoryAuthority,
)
from app.db.crypto import TokenCipher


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
    """Async SQLite persistence layer with optional token encryption and safe schema migrations."""

    def __init__(self, db_path: str | Path, *, token_encryption_key: str = "") -> None:
        self.db_path = str(db_path)
        self.cipher = TokenCipher(token_encryption_key)
        self._initialized = False

    async def _ensure_columns(
        self, db: aiosqlite.Connection, table: str, required_cols: dict[str, str]
    ) -> None:
        cursor = await db.execute(f"PRAGMA table_info({table})")
        existing = {row[1] for row in await cursor.fetchall()}
        for col, col_def in required_cols.items():
            if col not in existing:
                await db.execute(f"ALTER TABLE {table} ADD COLUMN {col} {col_def}")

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
            await self._ensure_columns(db, "oauth_states", {"application_id": "TEXT"})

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
                    policy_version TEXT NOT NULL DEFAULT '2026.2',
                    sie4_sha256 TEXT NOT NULL DEFAULT '',
                    verification_snapshot_hash TEXT NOT NULL DEFAULT '',
                    decision_json TEXT NOT NULL
                )
                """
            )
            await self._ensure_columns(
                db,
                "underwriting_audits",
                {
                    "policy_version": "TEXT NOT NULL DEFAULT '2026.2'",
                    "sie4_sha256": "TEXT NOT NULL DEFAULT ''",
                    "verification_snapshot_hash": "TEXT NOT NULL DEFAULT ''",
                },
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
                    psd2_verified INTEGER NOT NULL DEFAULT 0,
                    signatory_authority TEXT,
                    kyc_completed INTEGER NOT NULL DEFAULT 0,
                    bankid_upfront_verified INTEGER NOT NULL DEFAULT 0,
                    contract_signed INTEGER NOT NULL DEFAULT 0,
                    requires_four_eyes INTEGER NOT NULL DEFAULT 0,
                    status TEXT NOT NULL DEFAULT 'DRAFT_KYC',
                    latest_audit_id TEXT,
                    engine_verdict TEXT,
                    engine_risk_grade TEXT,
                    engine_recommended_limit_sek INTEGER,
                    officer_decision TEXT,
                    officer_approved_limit_sek INTEGER,
                    officer_name TEXT,
                    officer_notes TEXT,
                    officer_decided_at TEXT,
                    bankid_upfront_json TEXT,
                    kyc_json TEXT,
                    psd2_json TEXT,
                    bureau_json TEXT,
                    fortnox_ar_json TEXT,
                    four_eyes_json TEXT,
                    agreement_json TEXT
                )
                """
            )
            await self._ensure_columns(
                db,
                "credit_applications",
                {
                    "psd2_verified": "INTEGER NOT NULL DEFAULT 0",
                    "signatory_authority": "TEXT",
                    "kyc_completed": "INTEGER NOT NULL DEFAULT 0",
                    "bankid_upfront_verified": "INTEGER NOT NULL DEFAULT 0",
                    "contract_signed": "INTEGER NOT NULL DEFAULT 0",
                    "requires_four_eyes": "INTEGER NOT NULL DEFAULT 0",
                    "bankid_upfront_json": "TEXT",
                    "kyc_json": "TEXT",
                    "psd2_json": "TEXT",
                    "bureau_json": "TEXT",
                    "fortnox_ar_json": "TEXT",
                    "four_eyes_json": "TEXT",
                    "agreement_json": "TEXT",
                },
            )
            await db.commit()
        self._initialized = True

    async def _ensure_initialized(self) -> None:
        if not self._initialized:
            await self.init_db()

    # ------------------------------------------------------------------
    # CSRF OAuth State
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
    # OAuth Token Storage (Multi-Tenant + Atomic Refresh Rotation + Optional Encryption)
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

        enc_access = self.cipher.encrypt(access_token)
        enc_refresh = self.cipher.encrypt(refresh_token)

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
                        enc_access,
                        enc_refresh,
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
            data = dict(row)
            data["access_token"] = self.cipher.decrypt(data["access_token"])
            data["refresh_token"] = self.cipher.decrypt(data["refresh_token"])
            return OAuthTokenRecord(**data)

    async def delete_oauth_token(self, provider: str = "fortnox") -> None:
        await self._ensure_initialized()
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute("DELETE FROM oauth_tokens WHERE provider = ?", (provider,))
            await db.commit()

    # ------------------------------------------------------------------
    # Immutable Cryptographically Hashed Underwriting Audit Log
    # ------------------------------------------------------------------
    async def save_audit(self, decision: UnderwritingDecision) -> None:
        await self._ensure_initialized()
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute(
                """
                INSERT INTO underwriting_audits (
                    audit_id, created_at, company_name, org_nr, data_source,
                    source_filename, verdict, risk_grade, recommended_limit_sek,
                    policy_version, sie4_sha256, verification_snapshot_hash, decision_json
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
                    decision.policy_version,
                    decision.sie4_sha256,
                    decision.verification_snapshot_hash,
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
                       source_filename, verdict, risk_grade, recommended_limit_sek,
                       policy_version, sie4_sha256, verification_snapshot_hash
                FROM underwriting_audits
                ORDER BY created_at DESC
                LIMIT ?
                """,
                (limit,),
            )
            rows = await cursor.fetchall()
            return [dict(r) for r in rows]

    # ------------------------------------------------------------------
    # Credit Applications (Two-Stage BankID, KYC/AML, PSD2, Bureau, Four-Eyes)
    # ------------------------------------------------------------------
    @staticmethod
    def _row_to_summary(row: aiosqlite.Row) -> CreditApplicationSummary:
        d = dict(row)
        # Normalize legacy statuses safely if reading an older SQLite file
        legacy_map = {
            "AWAITING_FORTNOX": "AWAITING_DATA",
            "UNDERWRITING": "UNDER_REVIEW",
            "PENDING_REVIEW": "UNDER_REVIEW",
            "APPROVED_FINAL": "APPROVED_AWAITING_SIGNATURE",
            "COUNTER_OFFER": "COUNTER_OFFER_PENDING",
        }
        if d.get("status") in legacy_map:
            d["status"] = legacy_map[d["status"]]
        d["consent_accepted"] = bool(d.get("consent_accepted", 1))
        d["fortnox_connected"] = bool(d.get("fortnox_connected", 0))
        d["psd2_verified"] = bool(d.get("psd2_verified", 0))
        d["kyc_completed"] = bool(d.get("kyc_completed", 0))
        d["bankid_upfront_verified"] = bool(d.get("bankid_upfront_verified", 0))
        d["contract_signed"] = bool(d.get("contract_signed", 0))
        d["requires_four_eyes"] = bool(d.get("requires_four_eyes", 0))
        return CreditApplicationSummary(**{k: v for k, v in d.items() if k in CreditApplicationSummary.model_fields})

    @staticmethod
    def _extract_blobs(row: aiosqlite.Row) -> dict[str, Any]:
        d = dict(row)
        return {
            "applicant_bankid_receipt": (
                BankIDReceipt.model_validate_json(d["bankid_upfront_json"])
                if d.get("bankid_upfront_json")
                else None
            ),
            "kyc_payload": (
                KYCPayload.model_validate_json(d["kyc_json"]) if d.get("kyc_json") else None
            ),
            "psd2_snapshot": (
                PSD2BankSnapshot.model_validate_json(d["psd2_json"])
                if d.get("psd2_json")
                else None
            ),
            "bureau_snapshot": (
                BureauVerificationSnapshot.model_validate_json(d["bureau_json"])
                if d.get("bureau_json")
                else None
            ),
            "fortnox_ar_snapshot": (
                FortnoxARSnapshot.model_validate_json(d["fortnox_ar_json"])
                if d.get("fortnox_ar_json")
                else None
            ),
            "four_eyes": (
                FourEyesReview.model_validate_json(d["four_eyes_json"])
                if d.get("four_eyes_json")
                else FourEyesReview(requires_dual_control=bool(d.get("requires_four_eyes", 0)))
            ),
            "credit_agreement": (
                CreditAgreementSummary.model_validate_json(d["agreement_json"])
                if d.get("agreement_json")
                else None
            ),
        }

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
        initial_status: ApplicationStatus = "DRAFT_KYC",
        created_at: str | None = None,
    ) -> CreditApplicationSummary:
        await self._ensure_initialized()
        now = created_at or datetime.now(timezone.utc).isoformat()
        requires_four_eyes = requested_limit_sek > FOUR_EYES_THRESHOLD_SEK
        four_eyes = FourEyesReview(requires_dual_control=requires_four_eyes)
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute(
                """
                INSERT INTO credit_applications (
                    application_id, created_at, updated_at,
                    applicant_name, applicant_email, applicant_phone, applicant_role,
                    company_name, org_nr, product_type, requested_limit_sek, purpose,
                    consent_accepted, consent_timestamp, requires_four_eyes, status,
                    four_eyes_json
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
                    1 if requires_four_eyes else 0,
                    initial_status,
                    four_eyes.model_dump_json(),
                ),
            )
            await db.commit()
        app_row = await self.get_application(application_id)
        assert app_row is not None
        return app_row

    async def get_application_row(self, application_id: str) -> tuple[CreditApplicationSummary, dict[str, Any]] | None:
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
            return self._row_to_summary(row), self._extract_blobs(row)

    async def get_application(self, application_id: str) -> CreditApplicationSummary | None:
        res = await self.get_application_row(application_id)
        return res[0] if res else None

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
            return [self._row_to_summary(r) for r in rows]

    async def count_applications(self) -> int:
        await self._ensure_initialized()
        async with aiosqlite.connect(self.db_path) as db:
            cursor = await db.execute("SELECT COUNT(*) FROM credit_applications")
            row = await cursor.fetchone()
            return int(row[0]) if row else 0

    async def save_upfront_bankid(
        self,
        *,
        application_id: str,
        receipt: BankIDReceipt,
        signatory_authority: SignatoryAuthority,
        org_nr: str | None = None,
        company_name: str | None = None,
        bureau_snapshot: BureauVerificationSnapshot | None = None,
    ) -> CreditApplicationSummary | None:
        await self._ensure_initialized()
        existing = await self.get_application(application_id)
        if existing is None:
            return None

        now = datetime.now(timezone.utc).isoformat()
        next_status: ApplicationStatus = (
            "AWAITING_DATA"
            if existing.status == "DRAFT_KYC" and existing.kyc_completed
            else existing.status
        )

        async with aiosqlite.connect(self.db_path) as db:
            await db.execute(
                """
                UPDATE credit_applications
                SET updated_at = ?,
                    applicant_name = COALESCE(NULLIF(?, ''), applicant_name),
                    org_nr = COALESCE(NULLIF(?, ''), org_nr),
                    company_name = COALESCE(NULLIF(?, ''), company_name),
                    signatory_authority = ?,
                    bankid_upfront_verified = 1,
                    bankid_upfront_json = ?,
                    bureau_json = COALESCE(?, bureau_json),
                    status = ?
                WHERE application_id = ?
                """,
                (
                    now,
                    receipt.signer_name,
                    org_nr or "",
                    company_name or "",
                    signatory_authority,
                    receipt.model_dump_json(),
                    bureau_snapshot.model_dump_json() if bureau_snapshot else None,
                    next_status,
                    application_id,
                ),
            )
            await db.commit()
        return await self.get_application(application_id)

    async def save_kyc_payload(
        self,
        *,
        application_id: str,
        kyc: KYCPayload,
    ) -> CreditApplicationSummary | None:
        await self._ensure_initialized()
        existing = await self.get_application(application_id)
        if existing is None:
            return None

        now = datetime.now(timezone.utc).isoformat()
        next_status: ApplicationStatus = (
            "AWAITING_DATA"
            if existing.status == "DRAFT_KYC" and existing.bankid_upfront_verified
            else existing.status
        )
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute(
                """
                UPDATE credit_applications
                SET updated_at = ?,
                    purpose = COALESCE(NULLIF(?, ''), purpose),
                    kyc_completed = 1,
                    kyc_json = ?,
                    status = ?
                WHERE application_id = ?
                """,
                (
                    now,
                    kyc.credit_purpose,
                    kyc.model_dump_json(),
                    next_status,
                    application_id,
                ),
            )
            await db.commit()
        return await self.get_application(application_id)

    async def save_verification_snapshots(
        self,
        *,
        application_id: str,
        psd2: PSD2BankSnapshot | None = None,
        bureau: BureauVerificationSnapshot | None = None,
        fortnox_ar: FortnoxARSnapshot | None = None,
        signatory_authority: SignatoryAuthority | None = None,
    ) -> CreditApplicationSummary | None:
        await self._ensure_initialized()
        existing = await self.get_application(application_id)
        if existing is None:
            return None

        now = datetime.now(timezone.utc).isoformat()
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute(
                """
                UPDATE credit_applications
                SET updated_at = ?,
                    psd2_verified = CASE WHEN ? IS NOT NULL THEN 1 ELSE psd2_verified END,
                    psd2_json = COALESCE(?, psd2_json),
                    bureau_json = COALESCE(?, bureau_json),
                    fortnox_ar_json = COALESCE(?, fortnox_ar_json),
                    signatory_authority = COALESCE(?, signatory_authority)
                WHERE application_id = ?
                """,
                (
                    now,
                    "1" if psd2 is not None else None,
                    psd2.model_dump_json() if psd2 else None,
                    bureau.model_dump_json() if bureau else None,
                    fortnox_ar.model_dump_json() if fortnox_ar else None,
                    signatory_authority,
                    application_id,
                ),
            )
            await db.commit()
        return await self.get_application(application_id)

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
            if preserve_officer_decision
            and existing.status
            in (
                "AWAITING_SECOND_APPROVAL",
                "APPROVED_AWAITING_SIGNATURE",
                "COUNTER_OFFER_PENDING",
                "AWAITING_CO_SIGNER",
                "ACTIVE_SIGNED",
                "DECLINED_FINAL",
            )
            else "UNDER_REVIEW"
        )
        company_name = decision.statements.company_name or existing.company_name
        org_nr = decision.statements.org_nr or existing.org_nr
        sandbox_prof = (
            fortnox_sandbox_profile
            if fortnox_sandbox_profile is not None
            else existing.fortnox_sandbox_profile
        )
        requires_four_eyes = (
            existing.requested_limit_sek > FOUR_EYES_THRESHOLD_SEK
            or decision.recommended_limit_sek > FOUR_EYES_THRESHOLD_SEK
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
                    psd2_verified = ?,
                    requires_four_eyes = ?,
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
                    1 if (decision.psd2_verified or existing.psd2_verified) else 0,
                    1 if requires_four_eyes else 0,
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

    async def save_officer_workflow_state(
        self,
        *,
        application_id: str,
        status: ApplicationStatus,
        officer_decision: OfficerDecisionType | None,
        approved_limit_sek: int | None,
        officer_name: str,
        officer_notes: str,
        requires_four_eyes: bool,
        four_eyes: FourEyesReview,
        agreement: CreditAgreementSummary | None = None,
    ) -> CreditApplicationSummary | None:
        await self._ensure_initialized()
        now = datetime.now(timezone.utc).isoformat()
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
                    officer_decided_at = ?,
                    requires_four_eyes = ?,
                    four_eyes_json = ?,
                    agreement_json = COALESCE(?, agreement_json)
                WHERE application_id = ?
                """,
                (
                    now,
                    status,
                    officer_decision,
                    approved_limit_sek,
                    officer_name,
                    officer_notes,
                    now,
                    1 if requires_four_eyes else 0,
                    four_eyes.model_dump_json(),
                    agreement.model_dump_json() if agreement else None,
                    application_id,
                ),
            )
            await db.commit()
        return await self.get_application(application_id)

    async def save_agreement_and_status(
        self,
        *,
        application_id: str,
        status: ApplicationStatus,
        agreement: CreditAgreementSummary,
        contract_signed: bool,
    ) -> CreditApplicationSummary | None:
        await self._ensure_initialized()
        now = datetime.now(timezone.utc).isoformat()
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute(
                """
                UPDATE credit_applications
                SET updated_at = ?,
                    status = ?,
                    contract_signed = ?,
                    agreement_json = ?
                WHERE application_id = ?
                """,
                (
                    now,
                    status,
                    1 if contract_signed else 0,
                    agreement.model_dump_json(),
                    application_id,
                ),
            )
            await db.commit()
        return await self.get_application(application_id)

    async def mark_application_fortnox_revoked(
        self, application_id: str
    ) -> CreditApplicationSummary | None:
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
