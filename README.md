# RoutePulse India

**Honest Indian road-freight rate & signal intelligence web app** built for the **Freight Tiger internship assignment**.

> **Zero fabricated freight rates · Zero silent mock fallbacks · Public read-only access (no login wall)**

RoutePulse India aggregates real, free Indian & global public data sources into a single provenance-first intelligence dashboard — strictly separating `REPORTED`, `PROXY`, and `MISSING` signals, keeping incompatible units apart, preserving conflicting quotes side-by-side instead of silently averaging them, and offering a **bounded, SQL-grounded AI Query Assistant** (English & Hinglish, OpenRouter-ready).

---

## Core Integrity Principles

| Principle | How It Is Enforced in Code |
|---|---|
| **Zero fabricated data** | Commercial FTL lane rates (`INR/trip`, `INR/MT-km`) and CAPTCHA-gated `VAHAN` CV sales stay honestly marked **`MISSING`** with shaded chart gaps. |
| **Strict provenance tiers** | Every row carries `tier` (`reported` \| `proxy` \| `missing`), `source_id`, `source_name`, `source_url`, `observed_at`, `fetched_at`, `cadence`, `days_since_observation`, and `confidence_note`. |
| **Honest signal taxonomy & unit separation** | Raw mandi prices (`INR/quintal`) are typed as `commodity_price` (`REPORTED`) — never mislabeled as `Disruption Proxy`. Table defaults to **Raw Units** with a dedicated **Unit** column, **Unit filter**, and mixed-unit warning banner. |
| **Conflict preservation** | Disagreements across independent live sources on the same `(scope, signal_type, unit, date)` keep **both** records, link them via `conflict_group_id`, compute exact `delta_abs` & `delta_pct`, and display peer metadata in both the Conflict Inspector and row Provenance Drawer. |
| **Deterministic numbers, bounded AI** | KPIs, driver attribution, outlier flags, and the 5-line founder brief come strictly from SQLite. Optional OpenRouter LLM synthesis passes `verifyNumericGrounding()` and reverts to SQL output if any ungrounded number appears. |
| **Zero secret exposure** | `DATA_GOV_IN_API_KEY` and `OPENROUTER_API_KEY` live strictly server-side in gitignored `.env` / Render env vars — stripped from persisted `source_url`s and never prefixed with `VITE_*`. |

---

## System Architecture

```mermaid
flowchart TB
    subgraph Sources["External Public & Gated Sources (15 Configured)"]
        S1["PPAC Diesel, FBIL FX & Agmarknet\n(bhavdekho.in JSON)"]
        S2["data.gov.in Mandi API\n(Resource 35985678, server key)"]
        S3["OSRM Routing API\n(6 NH Corridor Distances)"]
        S4["Open-Meteo Weather\n(Rain + Wind Proxy)"]
        S5["FRED Brent, ECB FX, Open-ER,\nCurrency-API, World Bank, News RSS"]
        S6["Gated / Blocked Feeds\n(FTL Exchanges, VAHAN, NHAI, PIB)"]
    end

    subgraph Pipeline["Ingestion & Reconciliation Engine (ingestion/)"]
        CON["Modular Connectors\n(timeout, User-Agent, no bypass)"]
        NORM["Unit Normalizer\n(raw vs canonical units)"]
        SAN["Sanity & Outlier Engine\n(NaN/neg reject, IQR + z-score)"]
        CONF["Conflict Detector\n(pairwise spread, no averaging)"]
        SNAP["Optional Raw Snapshot Writer\n(off when RAW_SNAPSHOTS_ENABLED=false)"]
    end

    subgraph Storage["Persistence (Pure JS/WASM)"]
        DB[("SQLite (sql.js)\nsources · signals · conflicts\ningestion_runs · ai_queries")]
    end

    subgraph API["Express API Backend (Render Free Tier)"]
        ROUTES["REST Endpoints + TTL Cache\nRate-limited Refresh · Strict CORS"]
        CSV["In-Memory CSV Streamer\n(zero temp disk writes)"]
        AI["Grounded AI Query Assistant\n(Deterministic SQL + Optional OpenRouter)"]
        VERIFY["Numeric Grounding Verifier\n(reverts on ungrounded figure)"]
    end

    subgraph UI["React + Plain CSS SPA (Vercel Free Tier)"]
        DASH["Command Bar · Executive KPIs\nMulti-Series SVG Chart · Driver Panel"]
        TBL["Lane Matrix & Query Table\n(Raw/Norm + Unit Filter + Drawer)"]
        HEALTH["Source Health · Conflict Inspector\nWhat Is Missing & Why"]
        CHAT["AI Query Assistant\n(Tab + Floating Drawer)"]
    end

    S1 & S2 & S3 & S4 & S5 & S6 --> CON
    CON --> NORM --> SAN --> CONF
    CON -. "local audit mode" .-> SNAP
    CONF --> DB
    DB --> ROUTES
    DB --> CSV
    DB --> AI --> VERIFY
    ROUTES & CSV & VERIFY -->|"HTTPS + CORS_ORIGIN lock"| DASH & TBL & HEALTH & CHAT
```

---

## Ingestion, Conflict & Grounded AI Flow

```mermaid
sequenceDiagram
    actor User
    participant Web as React SPA (Vercel)
    participant API as Express API (Render)
    participant SQL as SQLite (sql.js)
    participant OR as OpenRouter (Optional)

    User->>Web: Click "Refresh Data"
    Web->>API: POST /api/refresh
    API->>API: Guard cooldown (60s for bhavdekho.in)
    API->>API: Fetch 15 connectors (partial failures safe)
    API->>SQL: Upsert valid rows + preserve last_ok_at on failure
    API->>SQL: Re-run outlier flags (crop-isolated) & conflict pairs
    API-->>Web: Canonical source_health {total, ok, stale, blocked, error}

    User->>Web: Ask "Aaj ka diesel rate aur Ahmedabad-Mumbai fuel cost?"
    Web->>API: POST /api/assistant/query
    API->>SQL: Detect intent & fetch grounded SQL rows
    API->>OR: Synthesize ONLY provided SQL facts (if enabled)
    OR-->>API: Candidate reply + token usage
    API->>API: verifyNumericGrounding(reply, sqlFacts)
    API->>SQL: Log query, citations, tokens & USD cost
    API-->>Web: Verified answer + provenance citation chips
```

---

## Live Data Sources (`2026-12-23T04:58Z` Snapshot)

Current live health: **`10/15` OK · `1` stale · `4` blocked · `0` error** (`474` total rows: `251` reported, `214` proxy, `9` missing · **`5` real FX conflicts** · **`14` outliers**).

| Source ID | Data | Signal Type | Unit | Tier | Status | Access / Key |
|---|---|---|---|---|---|---|
| `bhavdekho_india_prices` | PPAC metro diesel (Delhi, Mumbai, Chennai, Kolkata), FBIL `USD/INR`, 10 crop modal midpoints | `fuel`, `macro_index`, `commodity_price` | `INR/L`, `INR/USD`, `INR/quintal` | `reported` | **ok** | Public JSON (credit: [bhavdekho.in](https://bhavdekho.in/), 1 req/min) |
| `ogd_india_mandi` | Variety-wise daily APMC mandi min/max/modal prices | `commodity_price` | `INR/quintal` | `reported` | **ok** | `data.gov.in` (`35985678-...`, server key) |
| `osrm_corridor_routes` | Driving distances & durations for 6 NH corridors | `corridor_route` | `km` | `reported` | **ok** | Public OSRM demo server (no key) |
| `fred_brent_crude` | Daily Brent Crude oil spot price | `fuel` | `USD/bbl` | `reported` | **ok** | Public FRED CSV (no key) |
| `frankfurter_usd_inr` | Daily ECB `USD/INR` reference FX | `macro_index` | `INR/USD` | `reported` | **ok** | Public REST API (no key) |
| `open_er_usd_inr` | Live `USD/INR` market mid-rate | `macro_index` | `INR/USD` | `reported` | **ok** | Public REST API (no key) |
| `fawaz_usd_inr` | Daily `USD/INR` CDN reference | `macro_index` | `INR/USD` | `reported` | **ok** | jsDelivr CDN (no key) |
| `openmeteo_corridor_weather` | Rain & peak wind along 6 NH midpoints | `weather_disruption` | `disruption_idx` | `proxy` | **ok** | Public Open-Meteo API (no key) |
| `worldbank_india_macro` | India CPI, GDP growth, LPI, Manufacturing growth | `macro_index` | `%`, `score_1_5` | `reported` | **ok** | Public World Bank v2 API (no key) |
| `google_news_india_freight_rss` | NHAI, FASTag, toll & diesel headlines | `toll_policy`, `policy_news` | `index` (`-1/0/+1`) | `proxy` | **ok** | Public RSS XML (no key) |
| `pib_india_rss` | Official Govt. of India PIB press releases | `toll_policy` | `index` | `missing` | **blocked** | `HTTP 403` on bot User-Agent (not bypassed) |
| `ogd_india_diesel` | Alternate `data.gov.in` diesel resource | `fuel` | `INR/L` | `missing` | **blocked** | Optional `DATA_GOV_IN_DIESEL_RESOURCE_ID` unset |
| `nhai_fastag_policy` | NHAI toll plaza revision notices | `toll_policy` | `index` | `missing` | **stale** | HTML only, no machine-readable feed |
| `vahan_cv_sales` | MoRTH VAHAN monthly CV registrations | `vehicle_sales` | `vehicles` | `missing` | **blocked** | Interactive JSF + CAPTCHA (intentionally excluded) |
| `gated_indian_ftl_lanes` | Direct FTL `₹/trip` lane quotes (Freight Tiger, BlackBuck, TruckSuvidha, CRISIL) | `freight_rate` | `INR/MT-km` | `missing` | **blocked** | Commercial/paywalled (zero scraping/fabrication) |

> **Honest Proxy Note:**
> - **Mandi prices (`INR/quintal`)** are raw agricultural commodity prices — **not** freight rates, demand volume, or disruption proxies.
> - **Weather disruption (`0–100`)** uses an explicit deterministic formula: `min(70, rain_mm / 70 × 70) + min(30, max(0, wind_kmh − 20) / 45 × 30)`.
> - **OSRM fuel-only floor** (in AI Assistant) uses `distance_km ÷ 4.0 km/L × diesel INR/L` and excludes driver wages, tolls, permits, maintenance, return-load risk, and operator margin.

---

## Monorepo Layout

```text
RoutePulse India/
├── apps/
│   ├── api/                        # Node.js + Express + sql.js API
│   │   ├── src/
│   │   │   ├── server.js           # Strict CORS allowlist, security headers, SPA fallback
│   │   │   ├── db.js               # sql.js schema, idempotent migrations, transactions
│   │   │   ├── analytics.js        # Deterministic KPIs, driver attribution, caveats, brief
│   │   │   ├── assistant.js        # SQL-grounded AI assistant + OpenRouter + verifier
│   │   │   ├── csv.js              # In-memory CSV serializer
│   │   │   └── routes/api.js       # REST endpoints + conflict enrichment + TTL cache
│   │   └── tests/api.test.js       # API, conflict metadata, CSV & CORS tests
│   └── web/                        # React 18 + Vite + plain CSS frontend
│       ├── vercel.json             # SPA rewrites + security headers
│       ├── .env.example            # Public VITE_API_BASE_URL only
│       └── src/
│           ├── App.jsx             # Command shell, tabs, caveat strip, cold-start UX
│           ├── api.js              # Timeout + retry client for Render free-tier cold starts
│           ├── styles.css          # Plain CSS design tokens & responsive layout
│           └── components/         # CommandBar, ExecutiveStrip, MultiSeriesChart,
│                                   # DriverBreakdown, SignalsTable, SignalDrawer,
│                                   # SourcesConflictsView, AiAssistantPanel, BriefModal
├── ingestion/
│   ├── sources.config.json         # 6 NH corridors + 15 source definitions
│   ├── connectors/                 # Modular adapters (no secret hardcoding)
│   ├── normalizer.js               # Deterministic unit conversion & weather index
│   ├── sanity.js                   # Validation, stale lag & crop-isolated outliers
│   ├── conflict.js                 # Pairwise cross-source conflict detector
│   ├── snapshot.js                 # Optional immutable snapshots (data/raw/)
│   ├── runner.js                   # Safe upsert orchestrator (never wipes good rows)
│   ├── fixtures/                   # Explicit fixture_offline test data ONLY
│   └── tests/engine.test.js        # Core engine unit tests
├── scripts/
│   └── update-submission-stats.js  # Prints live Markdown tables from SQLite
├── render.yaml                     # Render free-tier backend Blueprint
├── .env.example                    # Server-side env template
├── GITLAB_DEPLOY.md                # GitLab + Render + Vercel guide & incognito checklist
└── SUBMISSION.md                   # Complete 7-section assignment submission
```

---

## REST API Reference

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/health` | DB connectivity, `source_health` counts, `cors_mode`, `ephemeral_snapshots_enabled`, last refresh |
| `GET` | `/api/overview?corridor=` | Executive KPIs, canonical `source_health`, per-feed `freshness`, `coverage_caveats`, drivers, 5-line founder brief |
| `GET` | `/api/signals` | Filters: `corridor`, `signal_type`, `unit`, `tier`, `cadence`, `from`, `to`, `include_outliers`. Enriches `source_name` & structured `conflict` peer metadata |
| `GET` | `/api/corridors` | 6 NH corridors + `All-India` with tier & completeness counts |
| `GET` | `/api/sources/status` | Full connector health table, access notes, recent runs & AI cost audit |
| `GET` | `/api/conflicts` | Side-by-side conflicting record pairs with `delta_abs`, `delta_pct`, URLs & timestamps |
| `POST` | `/api/refresh` | Rate-limited (`REFRESH_COOLDOWN_MS`, default `60s`) safe ingestion run |
| `GET` | `/api/export/signals.csv` | Streams CSV directly from in-memory SQLite (`X-Export-Source: in-memory-sqlite`) preserving provenance & `conflict_group_id` |
| `POST` | `/api/assistant/query` | Bounded English/Hinglish AI Query Assistant with numeric grounding check |
| `GET` | `/api/assistant/history` | Recent verified queries + cumulative token & USD cost totals |

---

## Quick Start (Local)

```bash
# 1. Install dependencies (root, API, web)
npm run install:all

# 2. Configure local environment (optional keys for mandi & OpenRouter)
cp .env.example .env

# 3. Run automated test suite (11 tests)
npm test

# 4. Run live public-source ingestion (no mock fallback)
npm run ingest

# 5. Build frontend and start server on http://localhost:4000
npm run build:web
npm start
```

> **Note:** `npm run ingest:fixtures` explicitly loads clearly tagged `[FIXTURE_OFFLINE]` test records (`fixture_offline`) for offline UI inspection only. **Never** enable `ALLOW_OFFLINE_FIXTURES=true` in production.

### Useful Scripts
- `npm test` — Runs `node --test` across `ingestion/tests/engine.test.js` and `apps/api/tests/api.test.js` (`11/11` passing)
- `npm run submission:stats` — Prints live source-health table, 5-line founder update & AI cost summary from SQLite
- `npm run build:web` — Builds production Vite bundle to `apps/web/dist`

---

## Deployment (Render Backend + Vercel Frontend)

Full step-by-step instructions live in [GITLAB_DEPLOY.md](./GITLAB_DEPLOY.md):
- **Backend (Render free tier):** Uses [render.yaml](./render.yaml). Set `CORS_ORIGIN=https://<your-vercel-app>.vercel.app`, `RAW_SNAPSHOTS_ENABLED=false`, `ALLOW_OFFLINE_FIXTURES=false`, and optional server-side `DATA_GOV_IN_API_KEY` / `OPENROUTER_API_KEY`.
- **Frontend (Vercel free tier):** Root directory `apps/web` (uses [vercel.json](./apps/web/vercel.json) SPA rewrites). Set **only** `VITE_API_BASE_URL=https://<your-render-api>.onrender.com`.

---

## Documentation & Attribution

- [SUBMISSION.md](./SUBMISSION.md) — Complete 7-section Freight Tiger internship submission report
- [GITLAB_DEPLOY.md](./GITLAB_DEPLOY.md) — GitLab read-access, Render + Vercel setup & incognito checklist
- **Data Attribution:** Fuel/FX/Mandi summary credit to [bhavdekho.in](https://bhavdekho.in/) (PPAC, FBIL, Agmarknet); granular mandi data from `data.gov.in`; routing via OSRM public demo server; weather via Open-Meteo; macro series via World Bank Open Data & FRED.
