# RoutePulse India — Freight Tiger Internship Assignment Submission

> Live stats snapshot generated from SQLite on `2026-12-23T04:58Z` (`npm run submission:stats` refreshes this table anytime).

## 1. What I Built and Why

**RoutePulse India** is a public, zero-login-wall Indian road-freight rate & signal intelligence web app built around one strict engineering rule: **honest provenance beats fake polish**.

Most public logistics demos silently invent `₹/trip` lane rates when commercial Indian freight exchanges are gated. RoutePulse India never fabricates rates or falls back to mock data when a feed fails:
- Every signal row explicitly carries `tier` (`REPORTED` | `PROXY` | `MISSING`), native `signal_type`, raw `value`/`unit` separated from `normalized_value`/`normalized_unit`, `cadence`, `observed_at`, `days_since_observation` lag, `fetched_at`, `source_name`, `source_url`, and transformation notes.
- Incompatible units (`INR/quintal`, `INR/L`, `INR/USD`, `USD/bbl`, `km`, `disruption_idx`, `%`, `score_1_5`, `index`) are explicitly separated in both the ingestion layer and the Corridor / Lane Matrix & Signal Query Table (with a Unit filter and mixed-unit warning banner).
- Disagreements between independent live sources on the same scope, unit, and date are preserved side-by-side via `conflict_group_id` — with exact peer source, value, delta, and timestamps embedded directly inside both the Conflict Inspector and each row's provenance drawer.
- Direct Indian FTL lane rates (`INR/trip`, `INR/MT-km`) and MoRTH VAHAN CV sales (`vehicle_sales`) are explicitly marked **`MISSING`** because they are paywalled or CAPTCHA-gated.
- Includes a **bounded, SQL-grounded AI Query Assistant** (English + Hinglish) supporting OpenRouter (`OPENROUTER_API_KEY`) or deterministic SQL-only mode (`0` tokens / `$0.0000`), with numeric grounding verification and cost logging.

**Stack:** Node.js + Express + SQLite (`sql.js` pure JS/WASM, zero native build deps) + modular connectors (`ingestion/`) + React 18 / Vite frontend in plain CSS with custom synchronized SVG multi-series charts. Ready for split **Render (backend API)** + **Vercel (frontend SPA)** hosting with strict `CORS_ORIGIN` allowlisting.

---

## 2. The Sources I Found (Format, Access Method, Limitations)

| Source ID | What It Gives | Format | Access Method | Live Status | Rows | Key Limitations |
|---|---|---|---|---|---:|---|
| `bhavdekho_india_prices` | Official PPAC metro retail diesel (`INR/L`: Delhi, Mumbai, Chennai, Kolkata), FBIL `USD/INR` FX reference, and 10 Agmarknet crop modal price ranges (`INR/quintal`, `commodity_price`) | JSON | Public REST (`bhavdekho.in/api/v1/prices.json`), no key, attribution link required | **ok** | 23 | Respects 1 req/min guidance (`REFRESH_COOLDOWN_MS=60000`); mandi crop values are summary min/high modal midpoints, **not** demand volume or freight rates |
| `ogd_india_mandi` | Variety-wise daily Indian APMC mandi prices (`Min_Price`, `Max_Price`, `Modal_Price` in `INR/quintal`, `commodity_price`) | JSON | `data.gov.in` OGD API (`resource/35985678-0d79-46b4-9ed6-6f13308a1d24`), free server-side `DATA_GOV_IN_API_KEY` | **ok** | 60 | Raw agricultural commodity prices only — **not** freight rates or verified demand-volume counts; morning uploads can be partial, so connector merges up to 50 rows across freshest dates |
| `osrm_corridor_routes` | Driving road distances (`km`, `corridor_route`) & light-vehicle duration across 6 NH corridors (`NH48`, `NH44`, `NH19`) | JSON | Public OSRM demo server (`router.project-osrm.org`), no key | **ok** | 6 | Public demo server has no production SLA (cache results); light-vehicle duration understates HCV transit time (~25–40% slower with stops/tolls) |
| `fred_brent_crude` | Daily Brent Crude oil spot price (`USD/bbl`, `fuel`) | CSV | Public HTTP CSV (`fred.stlouisfed.org`), no key | **ok** | 60 | Upstream global crude benchmark with ~5–8d publication lag (`2026-12-15` = 8d lag on `2026-12-23`); not retail Indian pump diesel |
| `frankfurter_usd_inr` | ECB official daily `USD/INR` reference FX (`macro_index`) | JSON | Public REST (`api.frankfurter.app`), no key | **ok** | 65 | Published on European business days only (1-day lag vs live market quotes on mornings/weekends) |
| `open_er_usd_inr` | Live `USD/INR` market mid-rate (`macro_index`) | JSON | Public REST (`open.er-api.com`), no key | **ok** | 2 | Paired with ECB & FBIL to surface genuine cross-source FX spreads in the Conflict Inspector |
| `fawaz_usd_inr` | Independent daily `USD/INR` quote (`macro_index`) | JSON | Public jsDelivr CDN (`@fawazahmed0/currency-api`), no key | **ok** | 2 | Third independent FX feed for live conflict detection |
| `openmeteo_corridor_weather` | Daily precipitation (`mm`) & max wind (`km/h`) at 6 NH corridor midpoints → `weather_disruption` proxy (`0–100`) | JSON | Public REST (`api.open-meteo.com/v1/forecast`), no key | **ok** | 192 | Explicit transit-risk proxy formula (`min(70, rain/70×70) + min(30, max(0, wind−20)/45×30)`); **not** freight demand volume or lane pricing |
| `worldbank_india_macro` | India CPI inflation (`%`), Real GDP growth (`%`), Logistics Performance Index (`1–5`), Manufacturing growth (`%`) | JSON | Public REST (`api.worldbank.org/v2`), no key | **ok** | 33 | Annual series mapped to `YYYY-12-31` — high publication lag surfaced explicitly |
| `google_news_india_freight_rss` | Live Indian freight, NHAI toll, FASTag & diesel headlines (`toll_policy` / `policy_news`, keyword cue `-1/0/+1`) | RSS XML | Public Google News India RSS search, no key | **ok** | 22 | Unstructured media headlines scored deterministically by keyword (`-1/0/+1`); **not** quantitative freight rates |
| `pib_india_rss` | Official Press Information Bureau (Govt. of India) RSS | RSS XML | Public RSS check (`pib.gov.in`) | **blocked** | 0 | Returned `HTTP 403 Forbidden` with descriptive bot User-Agent; no bypassing attempted |
| `ogd_india_diesel` | Alternate `data.gov.in` diesel resource | JSON | `data.gov.in` API (requires `DATA_GOV_IN_DIESEL_RESOURCE_ID`) | **blocked** | 1 (`MISSING`) | Redundant slot while `bhavdekho_india_prices` serves live PPAC metro diesel (`INR/L`); kept explicit until a separate resource ID is configured |
| `nhai_fastag_policy` | NHAI / MoRTH toll plaza & FASTag tariff revisions | HTML | Public endpoint check (`nhai.gov.in`) | **stale** | 1 (`MISSING`) | Public homepage exposes HTML only, no machine-readable toll revision JSON/RSS feed |
| `vahan_cv_sales` | MoRTH VAHAN monthly MHCV/LCV registrations (`vehicle_sales`) | JSF HTML | Interactive portal (`vahan.parivahan.gov.in`) | **blocked** | 1 (`MISSING`) | Session tokens + CAPTCHA protect the dashboard; **intentionally excluded (`MISSING`)** to respect access controls |
| `gated_indian_ftl_lanes` | Direct Indian FTL spot/contract `₹/trip` lane quotes (Freight Tiger, BlackBuck, TruckSuvidha, CRISIL) | Paywalled API | Commercial subscription / partner auth | **blocked** | 6 (`MISSING`) | Gated non-public feeds; **zero scraping or fabrication** performed |

---

## 3. Assumptions and Judgment Calls

1. **Zero silent mock fallback:** Offline test fixtures live strictly under `ingestion/fixtures/offline_snapshot.json` (`fixture_offline`), are never loaded in production (`ALLOW_OFFLINE_FIXTURES=false`), and trigger an unmistakable amber banner if loaded manually.
2. **Strict signal-type taxonomy (fixing earlier overload):** Raw mandi prices (`INR/quintal`) are classified as `commodity_price` (`REPORTED`) — never `demand_proxy` or `Disruption Proxy`. Only `weather_disruption` uses `tier=PROXY` with a documented linear formula. `corridor_route` holds OSRM `km` distances, and `policy_news`/`toll_policy` hold RSS headline event scores (`-1/0/+1`).
3. **Demand / vehicle-sales proxy transparency:** No live public commercial-vehicle sales API exists without CAPTCHA/session gating, so `vehicle_sales` (VAHAN) is **intentionally excluded (`MISSING`)** rather than proxied silently with unrelated metrics.
4. **Fuel-only HCV floor (AI assistant & context):** When asked for corridor fuel cost, the assistant computes `distance_km ÷ 4.0 km/L × diesel INR/L` explicitly labeled as a **fuel-only cost floor (`PROXY`)** excluding driver salary, tolls, permits, maintenance, return-load risk, and margin.
5. **Ephemeral hosting assumptions:** On Render free tier, container disk resets on redeploy/sleep. Setting `RAW_SNAPSHOTS_ENABLED=false` skips ephemeral raw snapshot writes cleanly, `GET /api/export/signals.csv` streams directly from in-memory `sql.js` (zero temp files), and cold boot auto-runs live ingestion on an empty DB.
6. **Public read-only access:** Zero login wall for reviewers; `DATA_GOV_IN_API_KEY` and `OPENROUTER_API_KEY` remain strictly server-side environment variables.

---

## 4. How I Used AI (Tools, Models, Rough Cost, Verification)

- **Development assistance:** Used Antigravity (AI coding assistant) for monorepo scaffolding, connector adapters, SQLite reconciliation, UI components, CORS/cold-start hardening, and automated test authoring.
- **Runtime AI Query Assistant (optional, bounded):**
  - Default mode: **`deterministic_sql_grounded`** (`0` tokens / **`$0.0000`**) — answers strictly from SQLite queries with zero LLM dependency.
  - Optional LLM mode (enabled via `.env` `AI_BRIEF_ENABLED=true` + `OPENROUTER_API_KEY`): uses **OpenRouter** (`openai/gpt-4o-mini` by default; supports `:free` models at `$0.0000`).
  - **Logged runtime usage so far:** **`813` est. tokens / `$0.0002`** across `9` ingestion runs + `10` verified AI queries (tracked in `ai_queries` & `ingestion_runs`, visible in the UI **Founder Brief & Cost** modal).
- **Verification method:**
  1. Every LLM reply passes **`verifyNumericGrounding()`**, which extracts every numeric figure from the LLM response and checks it against the retrieved SQL fact context — reverting cleanly to the deterministic SQL answer if any ungrounded number appears.
  2. Automated test suite (`npm test` — **11/11 passing**): unit normalization, NaN/negative/stale validation, cross-crop outlier isolation, conflict preservation & spread math, no-mock-on-failure retention, strict `CORS_ORIGIN` allowlisting, API contracts, enriched conflict metadata, and in-memory CSV headers.
  3. Live endpoint probing against real public APIs and production Vite bundle check.

---

## 5. How I Handled Messy, Missing, or Conflicting Data

- **Messy units & schemas:** `ingestion/normalizer.js` normalizes unit aliases cleanly while preserving raw `value` & `unit` alongside `normalized_value` & `normalized_unit`. `ogd_india_mandi.js` handles both Title-Case (`Modal_Price`, `Arrival_Date`) and snake_case fields, merges partial morning uploads with the latest complete day (`>=10` rows), and strips API keys from persisted `source_url`s.
- **Invalid / stale rows:** `ingestion/sanity.js` rejects `NaN`, `Infinity`, future timestamps, negative values on non-negative types, and implausible FX/crude/diesel bounds, and attaches stale warnings when `days_since_observation > expected_max_lag_days`.
- **Statistically valid outliers:** `flagOutliers()` computes IQR fences and z-scores (`|z| >= 2.5`) **only within comparable time series** (e.g., matching commodity crop + state; skips discrete `-1/0/+1` RSS cues and static OSRM distances), preserving flagged rows with `is_outlier=1` rather than silently deleting them. Currently **`14`** real time-series outliers are flagged across `474` rows.
- **Conflicting sources:** `detectConflicts()` compares distinct sources reporting the same `(corridor_or_scope, signal_type, normalized_unit, observed_at)`. Both records remain persisted, linked via `conflict_group_id`, with `delta_abs`, `delta_pct`, and peer provenance metadata returned directly by `GET /api/signals` and rendered in both the **Conflict Inspector** and the **row-click Provenance Drawer**. Currently **`5`** real live `INR/USD` FX conflicts are preserved.
- **Partial connector failures:** `runIngestion()` never wipes historical valid rows when a source returns `403`, times out, or lacks an API key. All status counters (`ok` / `stale` / `blocked` / `error`) share a single canonical `source_health` object across `/api/health`, `/api/overview`, `/api/refresh`, KPI cards, tab badges, and refresh toasts.
- **Missing data honesty:** Blocked/gated sources emit explicit `MISSING` sentinel rows (and shaded gap bands on the multi-series chart) instead of fake interpolated lines.

---

## 6. What I Would Build With Two More Days

1. **Managed Postgres persistence + scheduled cron ingestion:** Replace ephemeral container SQLite with free-tier Neon/Supabase Postgres + GitLab CI/cron hourly ingestion so multi-quarter historical PPAC diesel, FX, and mandi time series accumulate durably across Render redeploys.
2. **Official PIB / NHAI Toll Gazette Watcher:** Build a structured parser (or manual curated CSV upload tab) for annual NHAI toll-plaza tariff revisions marked as `event` markers on the synchronized chart timeline.
3. **Authorized Partner FTL Lane Feed:** Plug real Freight Tiger / Delhivery / partner `INR/trip` quotes into the existing `freight_rate` schema so `direct_ftl_coverage_pct` moves above `0%` without changing any downstream UI or conflict logic.
4. **Validated Manual Upload for VAHAN & Broker Quotes:** Allow operators to upload CSV exports tagged explicitly as `manual_upload` with uploader timestamp, checksum, and audit trail.
5. **Anomaly Alerts & Correlation View:** Send webhook/email digests when PPAC diesel or implied Brent × USD/INR shifts >3% in 7 days or when cross-source FX conflict spreads widen unexpectedly.

---

## 7. 5-Line Founder Update

1. Sources: 10/15 live OK (1 stale, 4 blocked, 0 error; 251 reported, 214 proxy, 9 missing rows; 5 open conflicts, 14 outliers).
2. Freight Rates: Direct Indian FTL ₹/trip quotes remain honestly marked MISSING (commercial feeds gated); zero fabricated lane rates served; VAHAN CV sales also excluded (CAPTCHA).
3. Cost-Push: PPAC metro diesel avg ₹98.1/L (2026-12-22, 1d lag). Brent Crude 83.33 USD/bbl (2026-12-15, 8d lag). ECB USD/INR 92.80 (2026-12-22).
4. Context: NH weather disruption proxy avg 0/100 (2026-12-23); 78 raw Agmarknet/data.gov.in commodity price rows (INR/quintal, NOT disruption proxy); India CPI 2.399% (2025).
5. Integrity & AI: Deterministic SQLite metrics (813 est. AI tokens / $0.0002 across 9 runs + 10 AI queries); every row preserves source_url, fetched_at, unit, and conflict metadata.
