"""Async SQLite store for Fortnox OAuth2 tokens (with atomic refresh rotation) and immutable underwriting audit logs."""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import aiosqlite

from app.core.models import UnderwritingDecision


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
    """Async SQLite persistence layer for OAuth tokens, CSRF states, and underwriting audit logs."""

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
                    created_at TEXT NOT NULL
                )
                """
            )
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
            await db.commit()
        self._initialized = True

    async def _ensure_initialized(self) -> None:
        if not self._initialized:
            await self.init_db()

    # ------------------------------------------------------------------
    # CSRF OAuth State
    # ------------------------------------------------------------------
    async def save_oauth_state(self, state: str) -> None:
        await self._ensure_initialized()
        now = datetime.now(timezone.utc).isoformat()
        async with aiosqlite.connect(self.db_path) as db:
            await db.execute(
                "INSERT OR REPLACE INTO oauth_states (state, created_at) VALUES (?, ?)",
                (state, now),
            )
            await db.commit()

    async def consume_oauth_state(self, state: str) -> bool:
        await self._ensure_initialized()
        async with aiosqlite.connect(self.db_path) as db:
            cursor = await db.execute(
                "SELECT created_at FROM oauth_states WHERE state = ?",
                (state,),
            )
            row = await cursor.fetchone()
            if not row:
                return False
            await db.execute("DELETE FROM oauth_states WHERE state = ?", (state,))
            await db.commit()
            created = datetime.fromisoformat(row[0])
            return (datetime.now(timezone.utc) - created) <= timedelta(minutes=15)

    # ------------------------------------------------------------------
    # OAuth Token Storage (Strict Atomic Refresh Rotation)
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
            # Atomic replacement ensures the rotated refresh_token overwrites the previous token immediately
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
