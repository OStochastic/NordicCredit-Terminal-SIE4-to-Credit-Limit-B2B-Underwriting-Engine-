"""FastAPI entrypoint for the NordicCredit Terminal B2B Underwriting Engine."""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes_applications import router as applications_router
from app.api.routes_fortnox import router as fortnox_router
from app.api.routes_reports import router as reports_router
from app.api.routes_underwrite import router as underwrite_router
from app.config import settings
from app.db.store import SQLiteStore
from app.integrations.fortnox_client import FortnoxClient
from app.integrations.fortnox_oauth import FortnoxOAuthService


def create_app(db_path: str | None = None) -> FastAPI:
    effective_db = db_path or settings.effective_database_path
    store = SQLiteStore(effective_db)
    oauth = FortnoxOAuthService(settings=settings, store=store)
    fortnox_client = FortnoxClient(settings=settings, oauth=oauth)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        await store.init_db()
        yield

    app = FastAPI(
        title="NordicCredit Terminal API",
        description="Deterministic Swedish SIE4-to-Credit-Limit B2B Underwriting Engine & Credit Institution Portal",
        version="2.0.0",
        lifespan=lifespan,
    )

    app.state.store = store
    app.state.fortnox_oauth = oauth
    app.state.fortnox_client = fortnox_client

    cors_origins = [
        origin
        for origin in [
            settings.effective_frontend_url,
            "http://localhost:3000",
            "http://127.0.0.1:3000",
        ]
        if origin
    ]

    app.add_middleware(
        CORSMiddleware,
        allow_origins=cors_origins,
        allow_origin_regex=r"https://.*\.vercel\.app",
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(applications_router)
    app.include_router(underwrite_router)
    app.include_router(fortnox_router)
    app.include_router(reports_router)

    @app.get("/api/health")
    async def health() -> dict[str, str]:
        return {
            "status": "ok",
            "engine": "nordic-credit-terminal",
            "fortnox_mode": settings.fortnox_mode,
        }

    return app


app = create_app()
