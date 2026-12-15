# NordicCredit Terminal — SIE4-to-Credit-Limit B2B Underwriting Engine

https://nordiccredit-terminal-sie4-to-credi.vercel.app

Full-stack institutional B2B corporate card underwriting engine and web-based Credit Underwriting Terminal for Swedish companies (*Aktiebolag*).

Ingest raw Swedish **SIE4 bookkeeping files (`.se` / `.si`)** via drag-and-drop or connect a live **Fortnox OAuth2** ledger (`GET /3/sie/4`) to deterministically reconstruct BAS 2024/2026 financial statements, calculate Swedish institutional credit ratios and Altman Z''-score, execute Knock-Out and Soft-Flag underwriting rules, run live stress tests, and export auditable JSON / HTML / PDF Credit Memos.

## Architecture

- **`backend/`** — Python 3.12, FastAPI, Pydantic v2, `aiosqlite`, `httpx`, Jinja2, `pytest` (lightweight pure-Python/wheel dependencies with zero native C PDF libraries for clean Vercel builds)
  - **`backend/app/core/`** — 100% deterministic, stateless, I/O-free underwriting domain core:
    - `sie4_parser.py`: Byte-level encoding detection (UTF-8 / CP437 `#FORMAT PC8` / CP1252 / Latin-1) & `#VER` double-entry balance validator
    - `bas_mapper.py`: Swedish BAS 2024/2026 Balance Sheet (BR) & Income Statement (RR) reconstruction, 79.4% / 20.6% Untaxed Reserves split (`21xx`), credit `1630` Skattekonto debt reclassification, and `#VER` monthly time series
    - `ratios.py`: Kassalikviditet, Soliditet, Skuldsättningsgrad, Räntetäckningsgrad (ICR), EBITDA/Margin, Cash Runway, and Private Altman Z''-Score
    - `underwriting_engine.py`: Hard Stops (`KO_KBR_RISK` per ABL 25 kap. 13 §, `KO_TAX_ARREARS`, `KO_BOOKKEEPING_INTEGRITY`, `KO_CRITICAL_INSOLVENCY`), Soft Flags with haircuts, Risk Grading (`AAA`–`D`), transparent Limit Waterfall, and deterministic stress-test engine
    - `report_generator.py`: Structured JSON and print-ready A4 HTML Credit Memo renderer (browser Print / Save as PDF)
  - **`backend/app/integrations/`** — Fortnox OAuth2 Authorization Code flow with atomic single-use refresh-token rotation, HTTP 429 exponential backoff, and graceful `demo_sandbox` fallback when credentials are unconfigured
  - **`backend/app/db/store.py`** — Async SQLite persistence for OAuth2 tokens & immutable underwriting audit logs (automatically uses `/tmp/app.db` when `VERCEL` env var is set)
- **`frontend/`** — Next.js 15 (App Router, TypeScript), Tailwind CSS, `lucide-react`, `recharts` dark financial terminal UI (defaults to relative `/api` in production; proxies to `localhost:8000` only in local development)
- **`fixtures/`** — Deterministic generator (`generate_fixtures.py`) and 3 balanced CP437 synthetic Swedish SIE4 test files:
  - `healthy_saas_ab.se` — **NordicFlow SaaS AB** (`APPROVED`, Grade `AA`)
  - `liquidity_strain_bygg_ab.se` — **SveaBygg Entreprenad AB** (`MANUAL_REVIEW`, Grade `B`)
  - `tax_kbr_distress_ab.se` — **SnabbHandel Retail AB** (`DECLINED`, Grade `D`, `0 SEK`)

## Quick Start

### 1. Backend (FastAPI on port 8000)
```bash
cd backend
cp .env.example .env  # Optional: add FORTNOX_CLIENT_ID & FORTNOX_CLIENT_SECRET for live OAuth2
uv venv .venv && uv pip install -e ".[dev]" --python .venv/bin/python
.venv/bin/uvicorn app.main:app --reload --port 8000
```

### 2. Frontend (Next.js 15 on port 3000)
```bash
cd frontend
npm install
npm run dev
```

### 3. Run Verification Tests
```bash
cd backend
.venv/bin/pytest -v tests/
```

### 4. Regenerate Synthetic SIE4 Fixtures
```bash
backend/.venv/bin/python fixtures/generate_fixtures.py
```
