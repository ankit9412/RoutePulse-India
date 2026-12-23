# GitLab, Render (Backend) & Vercel (Frontend) Deployment Guide — RoutePulse India

This guide deploys **RoutePulse India** with **Render free-tier backend API** + **Vercel free-tier frontend SPA**, strict `CORS_ORIGIN` lock, zero login wall, and zero exposed secrets.

## 1. GitLab Hygiene & Read Access

1. Verify `.env`, `node_modules/`, `data/*.sqlite`, and `data/raw/*` are gitignored (already in `.gitignore`).
2. Confirm no API keys (`DATA_GOV_IN_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`) exist in any tracked file.
3. Push to GitLab:
   ```bash
   git init
   git add .
   git commit -m "feat: RoutePulse India honest freight signal intelligence"
   git remote add origin https://gitlab.com/<your-namespace>/routepulse-india.git
   git branch -M main
   git push -u origin main
   ```
4. **Grant read access** for reviewers:
   - **Public repo:** **Settings → General → Visibility** → set to **Public**, OR
   - **Private repo:** **Manage → Members → Invite members** → add reviewer with role **Reporter** (read-only).

## 2. Deploy Backend API on Render (Free Tier)

1. Go to [Render](https://render.com/) → **New → Blueprint** and select your GitLab repo (`render.yaml` is pre-configured).
2. Confirm service settings:
   - **Service name:** `routepulse-india-api`
   - **Region:** Singapore
   - **Plan:** Free
   - **Health check:** `/api/health`
3. Set server-side environment variables in Render Dashboard:
   - `NODE_ENV=production`
   - `ALLOW_OFFLINE_FIXTURES=false` *(critical — never enable fixtures in prod)*
   - `RAW_SNAPSHOTS_ENABLED=false` *(avoids useless writes on Render's ephemeral disk)*
   - `REFRESH_COOLDOWN_MS=60000` *(respects bhavdekho.in 1 req/min guidance)*
   - `CORS_ORIGIN=https://<your-vercel-app>.vercel.app` *(exact origin, no trailing slash; add `,http://localhost:5173` only for local dev against prod API)*
   - `DATA_GOV_IN_API_KEY=<your key>` *(server-side only)*
   - `DATA_GOV_IN_MANDI_RESOURCE_ID=35985678-0d79-46b4-9ed6-6f13308a1d24`
   - Optional AI synthesis (server-side only):
     - `AI_BRIEF_ENABLED=true`
     - `OPENROUTER_API_KEY=<your key>`
     - `OPENROUTER_MODEL=openai/gpt-4o-mini`
4. Deploy and copy your live Render URL, e.g. `https://routepulse-india-api.onrender.com`.

> **Render free-tier cold starts:** Free services spin down after inactivity (~15 min). The frontend automatically uses a 45s timeout, retries once on `502`/`503`/`504`, and shows a cold-start message. CSV export (`GET /api/export/signals.csv`) streams directly from in-memory `sql.js` with zero temp disk writes. Because container SQLite resets on redeploy/restart, boot ingestion automatically re-fetches live public APIs when the DB is empty.

## 3. Deploy Frontend SPA on Vercel (Free Tier)

1. Go to [Vercel](https://vercel.com/) → **Add New → Project** → import your GitLab repo.
2. Configure:
   - **Root Directory:** `apps/web` (`vercel.json` is already inside `apps/web` for SPA rewrites & security headers)
   - **Framework Preset:** Vite
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
3. Add **only** the public API URL variable (never put API keys in `VITE_*`!):
   - `VITE_API_BASE_URL=https://routepulse-india-api.onrender.com` *(no trailing slash)*
4. Deploy and copy your exact Vercel URL (e.g. `https://routepulse-india.vercel.app`).
5. Paste that exact Vercel URL into Render's `CORS_ORIGIN` env var and redeploy/restart Render so CORS locks cleanly.

## 4. Incognito Smoke-Check Checklist

Open your Vercel URL in a fresh **Incognito / Private browser window**:

- [ ] Page loads cleanly with **zero login wall** and displays **Public Read-Only Mode**.
- [ ] **No amber `OFFLINE FIXTURE MODE` banner** is visible.
- [ ] `GET https://<render-url>/api/health` returns `status: "ok"`, `cors_mode: "allowlist"`, `ephemeral_snapshots_enabled: false`, and matching `source_health` counts.
- [ ] A browser request from a disallowed origin returns `403` JSON from CORS middleware.
- [ ] Source counts (`ok / stale / blocked / error`) match identically across refresh toast, `Source Health & Freshness` KPI card, tab badge, and Founder Brief.
- [ ] `Mandi Commodity Price` (`INR/quintal`) is clearly labeled separately from `Weather Disruption Proxy` (`disruption_idx`), `Fuel / Energy` (`INR/L`, `USD/bbl`), `Macro / FX Reference` (`INR/USD`), and `Corridor Road Distance` (`km`).
- [ ] Clicking any `CONFLICT` row opens the **Provenance Drawer** showing source name/URL, fetch timestamp, tier, raw unit, cadence/lag, transformation notes, **and side-by-side peer conflict value + delta**.
- [ ] Direct FTL lane rates (`INR/trip`) and VAHAN CV sales show honestly as `MISSING`.
- [ ] **Export CSV** downloads `routepulse-india-signals.csv` with `X-Export-Source: in-memory-sqlite` and all provenance columns.
- [ ] **AI Query Assistant** works without exposing any OpenRouter key in the browser bundle/network tab.
- [ ] GitLab repo opens cleanly in incognito (or with the invited `Reporter` account), with `SUBMISSION.md` and zero committed secrets.
