# NordicCredit Institut — SIE4-to-Credit-Limit B2B Underwriting Engine

**Live Deployment:** https://nordiccredit-terminal-sie4-to-credi.vercel.app  
- **Credit Institution Officer Terminal:** `/`  
- **Customer Credit Application Portal (Fortnox Login):** `/apply`

Full-stack institutional B2B underwriting engine and two-sided credit platform for Swedish limited companies (*Aktiebolag*).

Business applicants apply for a corporate card, credit line, or invoice credit by **signing in with Fortnox (OAuth2)**—granting the credit institution persistent read-only access to their ledger (`GET /3/sie/4` and `/3/companyinformation`)—or by uploading a raw Swedish **SIE4 (`.se` / `.si`)** file. The engine deterministically reconstructs Swedish BAS 2024/2026 financial statements, computes institutional credit ratios and Altman Z''-score, executes Knock-Out and Soft-Flag policy rules, calculates a transparent monthly credit limit waterfall, and lets credit officers re-sync fresh bookkeeping data and issue final **Approve / Counter-Offer / Decline** decisions.

---

## Core Design Principle

All financial parsing, BAS mapping, ratio calculations, policy checks, stress simulations, and limit calculations inside [`backend/app/core/`](backend/app/core/) are **100% deterministic, stateless, and I/O-free**. Zero LLM guesswork is used in credit decisions—every krona of recommended limit and every triggered rule is traceable to exact BAS accounts and balanced `#VER` vouchers.

---

## Two-Sided Platform Architecture

### 1. Customer Credit Application Portal (`/apply`)
Designed for a Swedish company's CEO/CFO applying for B2B credit:
1. **Company & Credit Request**: Choose credit product (`Företagskort`, `Rörelsekredit`, `Fakturakredit`), requested monthly limit (`25 000–1 000 000 SEK`), contact details, purpose, and explicit GDPR/Fortnox read-access consent.
2. **Log in with Fortnox (OAuth2)**:
   - Generates a CSRF `state` bound to the specific `application_id` (`scope=bookkeeping companyinformation`, `access_type=offline`).
   - In **live mode** (`FORTNOX_CLIENT_ID` configured), redirects to `apps.fortnox.se/oauth-v1/auth`; on callback (`/api/fortnox/callback`), the backend atomically stores the applicant's scoped token (`fortnox:{application_id}`), pulls `/3/companyinformation` + `/3/sie/4`, runs underwriting immediately, and returns the applicant to `/apply?application_id=...`.
   - In **sandbox mode** (default when Fortnox credentials are unset), presents a realistic Fortnox OAuth2 consent modal backed by synthetic CP437 Swedish SIE4 ledgers.
   - Non-Fortnox applicants (Visma, Bokio, etc.) can upload a raw `.se` SIE4 file directly into their application.
3. **Instant Preliminary & Live Final Decision**: Displays verified company identity, application reference (`APP-YYYY-XXXXXX`), indicative vs. requested limit, and live updates once the Credit Committee records a final approval, counter-offer, or decline.

### 2. Credit Institution Officer Terminal (`/`)
Designed for credit analysts and the Credit Committee:
- **Incoming Applications Queue**: Filterable queue (`All / Pending / Approved / Declined`) showing Fortnox OAuth status, requested vs. recommended/approved limit, credit grade (`AAA`–`D`), and decision status. Auto-seeds 3 realistic Fortnox-linked Swedish B2B applications on fresh startup.
- **Customer Dossier & Continuous Fortnox Monitoring**: Displays applicant details, active multi-tenant Fortnox OAuth2 token status, one-click **"Hämta färsk SIE4"** live re-sync for ongoing covenant monitoring (using each customer's rotating 45-day refresh token), and GDPR token revocation.
- **Credit Committee Sign-Off**: Approve, Counter-Offer (with custom limit), or Decline with written conditions—persisted to SQLite and immediately visible in the applicant's `/apply` status view.
- **Full Underwriting Terminal**:
  - Decision Banner with expandable **Limit Calculation Waterfall** and **JSON / Print-Ready A4 HTML Credit Memo** exports
  - Institutional KPI Scorecard (**Altman Z''-Score** with zone gauge, **Kassalikviditet**, **Soliditet**, **Räntetäckningsgrad**, **Skuldsättningsgrad**, **Cash Buffer & Runway**)
  - Monthly `#VER` Time-Series Charts (Cash `19xx`, Revenue `3xxx`, Short-Term Debt `24xx–29xx`, Accounts Payable `2440`)
  - Interactive **Policy & Stress-Test Lab** (live sliders for Revenue Shock `-50%..+20%`, Short-Term Debt Shock `0%..+50%`, and Policy Cap `%` via `/api/underwrite/simulate`)
  - Bilingual (EN/SV) **Risk & Knock-Out Rule Log** citing exact BAS accounts
  - **BAS Financial Statement Inspector** (*Balansräkning*, *Resultaträkning*, searchable BAS account drilldown, and immutable SQLite Audit Log)
  - Toggleable **Ad-Hoc SIE4 Upload** drawer for manual `.se` underwriting outside the application queue

---

## Underwriting Engine Specification

### SIE4 Parsing & Swedish BAS 2024/2026 Reconstruction
- **Encoding Detection (`sie4_parser.py`)**: Detects UTF-8 BOM, strict UTF-8, IBM CP437 (`#FORMAT PC8`), and CP1252/Latin-1 without crashing on mojibake; preserves `åäöÅÄÖ`. Enforces double-entry integrity on every `#VER` block (`abs(sum(#TRANS)) < 0.01`, ignores struck `#RTRANS` lines).
- **Statement Reconstruction (`bas_mapper.py`)**:
  - Uses `#UB` / `#RES` for fiscal year `0` when present, or computes `#IB + sum(#TRANS)` for live mid-year SIE4 exports.
  - **Untaxed Reserves (*Obeskattade reserver* `2100–2199`)**: Split per Swedish institutional standard into **79.4% Adjusted Equity** and **20.6% Deferred Tax Liability**.
  - **Tax Account (*Skattekonto* `1630`)**: Positive (debit) balances stay in Current Assets; negative (credit) balances are reclassified as **Short-Term Tax Liabilities**.
  - **Unclosed Mid-Year Books**: Automatically folds unclosed YTD P&L (`-sum(3000–8999)`) into Equity so `Total Assets == Adjusted Equity + Adjusted Total Liabilities` (`diff < 0.01 SEK`).

### Ratios & Private Altman Z''-Score (`ratios.py`)
- **Kassalikviditet (Quick Ratio)**: `(Current Assets - Inventory) / Short-Term Liabilities` (`%`)
- **Soliditet (Equity Ratio)**: `Adjusted Equity / Total Assets` (`%`)
- **Skuldsättningsgrad (Debt-to-Equity)**: `Adjusted Total Liabilities / Adjusted Equity`
- **Räntetäckningsgrad (ICR)**: `(EBIT + Financial Income) / abs(Financial Expenses)` (`None` / `"Debt-free"` when interest is 0)
- **Altman Z''-Score (Private / Non-Manufacturing)**:
  - `Z'' = 6.56·X1 + 3.26·X2 + 6.72·X3 + 1.05·X4`
  - Zones: `SAFE (> 2.60)`, `GREY (1.10–2.60)`, `DISTRESS (< 1.10)`

### Deterministic Rules & Credit Limit Waterfall (`underwriting_engine.py`)

| Type | Rule Code | Condition & BAS Reference | Credit Impact |
| :--- | :--- | :--- | :--- |
| **Hard Stop** | `KO_KBR_RISK` | Adjusted Equity `< 50%` of Share Capital `2081` (*ABL 25 kap. 13 §*) | `DECLINED` · Grade `D` · `0 SEK` |
| **Hard Stop** | `KO_TAX_ARREARS` | Credit `1630` debt `> 15%` mo. rev **or** `2650+2710+2730 > 35%` qtr. rev | `DECLINED` · Grade `D` · `0 SEK` |
| **Hard Stop** | `KO_BOOKKEEPING_INTEGRITY` | Unbalanced `#VER` vouchers or `Total Assets <= 0` | `DECLINED` · Grade `D` · `0 SEK` |
| **Hard Stop** | `KO_CRITICAL_INSOLVENCY` | Negative Adjusted Equity **and** Quick Ratio `< 50%` | `DECLINED` · Grade `D` · `0 SEK` |
| **Soft Flag** | `FLAG_SURGING_ST_DEBT` | 3m Short-Term Debt (`24xx–29xx`) growth `> 30 pp` above revenue growth | `-15%` haircut |
| **Soft Flag** | `FLAG_LOW_LIQUIDITY` | Quick Ratio `< 100%` (`1500–1999` vs `2400–2999`) | `-25%` haircut |
| **Soft Flag** | `FLAG_WEAK_ICR` | Interest Coverage Ratio `< 1.5x` (`8300–8499`) | `-20%` haircut |
| **Soft Flag** | `FLAG_LOW_SOLIDITY` | Solidity `< 20%` (`2080–2199` / `1000–1999`) | `-15%` haircut |
| **Soft Flag** | `FLAG_DISTRESS_ZSCORE` | Altman `Z'' < 1.10` | `-30%` haircut + `MANUAL_REVIEW` |
| **Soft Flag** | `FLAG_THIN_CASH_BUFFER` | Cash (`1900–1999`) `< 1.5x` monthly OPEX + Payroll (`5000–7699`) | `-20%` haircut |

**Monthly Corporate Card Limit Formula:**
1. `Base Capacity = min(0.25 × Monthly Avg Revenue, 0.35 × Cash & Bank, 0.40 × max(Adjusted Equity, 0), Policy Max 1 000 000 SEK)`
2. Multiply by deterministic risk grade factor (`AAA: 1.00`, `AA: 0.90`, `A: 0.75`, `B: 0.50`, `C: 0.25`, `D: 0.00`).
3. Apply triggered Soft Flag haircuts sequentially.
4. Floor-round down to the nearest `5 000 SEK` increment (or `0 SEK` if any Hard Stop triggers).

---

## Synthetic Swedish SIE4 Fixtures & Seeded Queue

Generated deterministically in authentic CP437 (`#FORMAT PC8`) by [`fixtures/generate_fixtures.py`](fixtures/generate_fixtures.py) and bundled into both `fixtures/` and `backend/app/fixtures/` (for isolated Vercel service builds):

| Seeded Application | Fixture File | Company | Engine Verdict | Grade | Recommended Limit | Key Drivers |
| :--- | :--- | :--- | :--- | :---: | :---: | :--- |
| `APP-2026-NF01` | `healthy_saas_ab.se` | **NordicFlow SaaS AB** (`559214-8821`) | `APPROVED` | `AA` | `225 000 SEK` | Solidity `57.7%`, Quick Ratio `241.6%`, clean `1630` (`+45k`), `Z'' 9.10` |
| `APP-2026-SB02` | `liquidity_strain_bygg_ab.se` | **SveaBygg Entreprenad AB** (`556842-3190`) | `MANUAL_REVIEW` | `B` | `45 000 SEK` | Profitable, but Q4 AP (`2440`) surge `+66.6%`, Quick Ratio `84.4%`, thin cash `0.91x` OPEX |
| `APP-2026-SH03` | `tax_kbr_distress_ab.se` | **SnabbHandel Retail AB** (`559103-7745`) | `DECLINED` | `D` | `0 SEK` | `KO_KBR_RISK` (negative equity vs `500k` `2081`), `KO_TAX_ARREARS` (`1630` `-318.5k` + unpaid `2650/2710/2730`), `KO_CRITICAL_INSOLVENCY` |

---

## API Overview

- **Credit Applications & Institution Workflow (`/api/applications`)**
  - `POST /api/applications` — Create new B2B credit application (`AWAITING_FORTNOX`)
  - `GET /api/applications` / `GET /api/applications/{id}` — List officer queue / inspect full dossier
  - `GET /api/applications/{id}/public-status` — Customer-facing Swedish status & decision view
  - `GET /api/applications/{id}/fortnox/auth-url` — Application-scoped Fortnox OAuth2 URL
  - `POST /api/applications/{id}/fortnox/sandbox-authorize` — Simulated Fortnox customer login + auto-underwrite
  - `POST /api/applications/{id}/upload-sie4` — Alternative manual `.se` upload for non-Fortnox applicants
  - `POST /api/applications/{id}/resync` — Pull fresh SIE4 using customer's stored Fortnox OAuth2 token
  - `POST /api/applications/{id}/decision` — Record final Credit Committee decision (`APPROVED_FINAL`, `COUNTER_OFFER`, `DECLINED_FINAL`)
  - `POST /api/applications/{id}/fortnox/revoke` — Revoke stored Fortnox OAuth2 token for an application
- **Ad-Hoc Underwriting & Stress Testing (`/api/underwrite`)**
  - `POST /api/underwrite/upload`, `POST /api/underwrite/demo/{id}`, `POST /api/underwrite/simulate`, `GET /api/underwrite/audits`
- **Fortnox OAuth2 (`/api/fortnox`)**
  - `GET /api/fortnox/auth-url`, `GET /api/fortnox/callback`, `GET /api/fortnox/status`, `POST /api/fortnox/connect-sandbox`, `POST /api/fortnox/sync`
- **Credit Memo Exports (`/api/reports`)**
  - `GET /api/reports/{audit_id}/json` — Structured `UnderwritingDecision` JSON download
  - `GET /api/reports/{audit_id}/html` — Print-ready A4 HTML Credit Memo with **Print / Save as PDF** toolbar (`?download=1` for file download)

---

## Repository Layout

```text
├── vercel.json                        # Vercel Multi-Services config (FastAPI /api/* + Next.js /*)
├── backend/
│   ├── pyproject.toml & requirements.txt  # Lightweight pure-Python deps (no native WeasyPrint)
│   ├── app/
│   │   ├── main.py & config.py        # FastAPI entrypoint, CORS, /tmp/app.db on Vercel
│   │   ├── core/                      # Pure deterministic SIE4, BAS, ratios, rules & HTML memo
│   │   ├── integrations/              # Multi-tenant Fortnox OAuth2 (45d rotation) + 429 backoff client
│   │   ├── db/store.py                # Async SQLite store (applications, OAuth tokens, audits)
│   │   ├── api/                       # routes_applications, routes_underwrite, routes_fortnox, routes_reports
│   │   └── fixtures/                  # Bundled CP437 SIE4 fixtures for isolated Vercel service deploys
│   └── tests/                         # 21 pytest unit & integration tests
├── frontend/
│   └── src/
│       ├── app/page.tsx               # Credit Institution Officer Terminal (/)
│       ├── app/apply/page.tsx         # Customer Credit Application Portal with Fortnox login (/apply)
│       ├── components/                # Queue, OfficerDecisionPanel, DecisionBanner, Ratios, Charts, StressLab, RiskLog, Inspector
│       └── lib/api.ts                 # Typed relative /api client
└── fixtures/
    └── generate_fixtures.py           # Balanced CP437 Swedish SIE4 fixture generator
```

---

## Local Development & Vercel Deployment

### 1. Backend (FastAPI on port 8000)
```bash
cd backend
cp .env.example .env   # Optional: set FORTNOX_CLIENT_ID & FORTNOX_CLIENT_SECRET for live Fortnox OAuth2
uv venv .venv && uv pip install -e ".[dev]" --python .venv/bin/python
.venv/bin/uvicorn app.main:app --reload --port 8000
```

### 2. Frontend (Next.js 15 on port 3000)
```bash
cd frontend
npm install
npm run dev
```

### 3. Run Full Test Suite & Type Check
```bash
# Backend (21 unit & integration tests)
backend/.venv/bin/pytest -v backend/tests/

# Frontend TypeScript & production build check
cd frontend && npx tsc --noEmit && npm run build
```

### 4. Deploy on Vercel (Multi-Services)
The root [`vercel.json`](vercel.json) deploys `backend` (FastAPI at `/api/(.*)`) and `frontend` (Next.js at `/(.*)`) as a single unified Vercel project:
- Automatically switches SQLite storage to `/tmp/app.db` when `VERCEL` is set.
- Uses relative `/api` calls in production (no hardcoded `localhost:8000` rewrites).
- Uses print-ready A4 HTML Credit Memos with zero native C dependencies for fast, reliable Vercel Python builds.
- For live Fortnox OAuth2 in production, set `FORTNOX_CLIENT_ID`, `FORTNOX_CLIENT_SECRET`, and (optionally) `FORTNOX_REDIRECT_URI=https://<your-domain>/api/fortnox/callback` in Vercel Project Settings.
