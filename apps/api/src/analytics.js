import { daysBetweenIso } from '../../../ingestion/sanity.js';
import { loadSourcesConfig } from '../../../ingestion/runner.js';

function pctChange(curr, prev) {
  if (!Number.isFinite(curr) || !Number.isFinite(prev) || prev === 0) return null;
  return Number((((curr - prev) / Math.abs(prev)) * 100).toFixed(2));
}

function getLatestAndPrev(rows) {
  if (!rows || rows.length === 0) return { latest: null, prev: null, deltaPct: null };
  const sorted = [...rows].sort((a, b) => String(b.observed_at || '').localeCompare(String(a.observed_at || '')));
  const latest = sorted[0];
  const prev = sorted.length > 1 ? sorted[Math.min(sorted.length - 1, 7)] : null;
  return {
    latest,
    prev,
    deltaPct: prev ? pctChange(Number(latest.normalized_value), Number(prev.normalized_value)) : null,
  };
}

/**
 * Computes strictly deterministic executive overview KPIs, driver attribution,
 * completeness stats, and a 5-line founder brief derived ONLY from persisted SQLite rows.
 */
export function buildOverview(db, { corridor = null } = {}) {
  const config = loadSourcesConfig();
  const sources = db.all('SELECT * FROM sources ORDER BY id ASC');
  const conflictsCountRow = db.get('SELECT COUNT(*) AS cnt FROM conflicts');
  const openConflicts = Number(conflictsCountRow?.cnt || 0);
  const runs = db.all('SELECT * FROM ingestion_runs ORDER BY started_at DESC LIMIT 20');

  const hasOfflineFixture = sources.some((s) => s.access_method === 'fixture_offline');

  // Counts by tier
  const tierRows = db.all(
    corridor
      ? 'SELECT tier, COUNT(*) AS cnt FROM signals WHERE corridor_or_scope = ? OR corridor_or_scope = ? GROUP BY tier'
      : 'SELECT tier, COUNT(*) AS cnt FROM signals GROUP BY tier',
    corridor ? [corridor, 'All-India'] : []
  );
  const tierCounts = { reported: 0, proxy: 0, missing: 0 };
  for (const r of tierRows) {
    tierCounts[r.tier] = Number(r.cnt);
  }

  const totalObserved = tierCounts.reported + tierCounts.proxy;
  const totalWithMissing = totalObserved + tierCounts.missing;
  const completenessPct = totalWithMissing > 0 ? Math.round((totalObserved / totalWithMissing) * 100) : 0;

  // Source health counts (single canonical source of truth across API, banner, tabs & KPIs)
  const sourceStatus = { total: sources.length, ok: 0, stale: 0, blocked: 0, error: 0 };
  for (const s of sources) {
    sourceStatus[s.status] = (sourceStatus[s.status] || 0) + 1;
  }
  sourceStatus.not_ok = sourceStatus.stale + sourceStatus.blocked + sourceStatus.error;

  // Primary lane-rate or fallback cost-push headline card
  const laneRates = db.all(
    `SELECT * FROM signals WHERE signal_type = 'freight_rate' AND tier != 'missing' AND normalized_value IS NOT NULL
     ${corridor ? 'AND corridor_or_scope = ?' : ''}
     ORDER BY observed_at DESC`,
    corridor ? [corridor] : []
  );
  const laneStats = getLatestAndPrev(laneRates);

  const brentRows = db.all(
    "SELECT * FROM signals WHERE signal_type = 'fuel' AND normalized_unit = 'USD/bbl' AND tier != 'missing' AND normalized_value IS NOT NULL ORDER BY observed_at DESC"
  );
  const brentStats = getLatestAndPrev(brentRows);

  const dieselRows = db.all(
    "SELECT * FROM signals WHERE signal_type = 'fuel' AND normalized_unit = 'INR/L' AND tier != 'missing' AND normalized_value IS NOT NULL ORDER BY observed_at DESC"
  );
  const dieselStats = getLatestAndPrev(dieselRows);
  const avgDieselInr = dieselRows.length > 0
    ? Number(
        (
          dieselRows
            .filter((r) => r.observed_at === dieselRows[0].observed_at)
            .reduce((acc, r) => acc + Number(r.normalized_value), 0) /
          dieselRows.filter((r) => r.observed_at === dieselRows[0].observed_at).length
        ).toFixed(2)
      )
    : null;

  const fxRows = db.all(
    "SELECT * FROM signals WHERE signal_type = 'macro_index' AND normalized_unit = 'INR/USD' AND source_id = 'frankfurter_usd_inr' AND tier != 'missing' ORDER BY observed_at DESC"
  );
  const fxStats = getLatestAndPrev(fxRows);

  const weatherRows = db.all(
    `SELECT * FROM signals WHERE signal_type IN ('weather_disruption', 'demand_proxy') AND normalized_unit = 'disruption_idx' AND tier != 'missing' AND normalized_value IS NOT NULL
     ${corridor ? 'AND corridor_or_scope = ?' : ''}
     ORDER BY observed_at DESC`,
    corridor ? [corridor] : []
  );
  const weatherStats = getLatestAndPrev(weatherRows);

  const commodityCountRow = db.get("SELECT COUNT(*) AS cnt FROM signals WHERE signal_type = 'commodity_price' AND tier != 'missing'");
  const commodityCount = Number(commodityCountRow?.cnt || 0);
  const vehicleSalesPresent = Number(db.get("SELECT COUNT(*) AS cnt FROM signals WHERE signal_type = 'vehicle_sales' AND tier != 'missing'")?.cnt || 0) > 0;

  const macroCpiRow = db.get(
    "SELECT * FROM signals WHERE id LIKE 'wb_cpi_%' AND tier != 'missing' ORDER BY observed_at DESC LIMIT 1"
  );
  const macroGdpRow = db.get(
    "SELECT * FROM signals WHERE id LIKE 'wb_gdp_%' AND tier != 'missing' ORDER BY observed_at DESC LIMIT 1"
  );
  const macroLpiRow = db.get(
    "SELECT * FROM signals WHERE id LIKE 'wb_lpi_%' AND tier != 'missing' ORDER BY observed_at DESC LIMIT 1"
  );

  // Average weather disruption across latest day per corridor
  const latestWeatherDate = weatherStats.latest?.observed_at || null;
  let avgWeatherDisruption = null;
  if (latestWeatherDate) {
    const dayRows = weatherRows.filter((r) => r.observed_at === latestWeatherDate);
    if (dayRows.length > 0) {
      avgWeatherDisruption = Number(
        (dayRows.reduce((acc, r) => acc + Number(r.normalized_value), 0) / dayRows.length).toFixed(1)
      );
    }
  }

  // Outlier count
  const outlierRow = db.get('SELECT COUNT(*) AS cnt FROM signals WHERE is_outlier = 1');
  const outlierCount = Number(outlierRow?.cnt || 0);

  // Top movers across tracked corridors (weather disruption delta)
  const movers = [];
  for (const c of config.corridors) {
    const cRows = db.all(
      "SELECT normalized_value, observed_at FROM signals WHERE corridor_or_scope = ? AND signal_type IN ('weather_disruption', 'demand_proxy') AND normalized_unit = 'disruption_idx' AND tier != 'missing' ORDER BY observed_at DESC LIMIT 8",
      [c.id]
    );
    if (cRows.length >= 2) {
      const latestVal = Number(cRows[0].normalized_value);
      const prevVal = Number(cRows[cRows.length - 1].normalized_value);
      movers.push({
        corridor: c.id,
        signal_type: 'weather_disruption',
        latest_value: latestVal,
        prev_value: prevVal,
        delta_abs: Number((latestVal - prevVal).toFixed(1)),
        unit: 'disruption_idx',
        observed_at: cRows[0].observed_at,
        tier: 'proxy',
      });
    }
  }
  movers.sort((a, b) => Math.abs(b.delta_abs) - Math.abs(a.delta_abs));

  // Honest lag breakdown across key daily feeds (avoid hiding Brent 7d lag behind 0d diesel lag!)
  const dieselLagDays = dieselStats.latest ? daysBetweenIso(dieselStats.latest.observed_at) : null;
  const brentLagDays = brentStats.latest ? daysBetweenIso(brentStats.latest.observed_at) : null;
  const fxLagDays = fxStats.latest ? daysBetweenIso(fxStats.latest.observed_at) : null;
  const weatherLagDays = weatherStats.latest ? daysBetweenIso(weatherStats.latest.observed_at) : null;
  const candidateLags = [dieselLagDays, weatherLagDays, fxLagDays, brentLagDays].filter((v) => v !== null);
  const lagDays = candidateLags.length > 0 ? Math.min(...candidateLags) : null;

  // Deterministic "Why Rates Are Moving" driver breakdown
  const drivers = [];
  if (brentStats.latest) {
    const dir = brentStats.deltaPct > 1 ? 'upward' : brentStats.deltaPct < -1 ? 'downward' : 'neutral';
    drivers.push({
      category: 'Fuel Cost-Push (Upstream)',
      direction: dir,
      tier: brentStats.latest.tier,
      cadence: brentStats.latest.cadence,
      observed_at: brentStats.latest.observed_at,
      lag_days: daysBetweenIso(brentStats.latest.observed_at),
      metric: `Brent Crude ${brentStats.latest.normalized_value} USD/bbl (${brentStats.deltaPct !== null ? `${brentStats.deltaPct >= 0 ? '+' : ''}${brentStats.deltaPct}% vs ~1w prior` : 'single obs'})`,
      explanation:
        dir === 'upward'
          ? 'Rising crude import benchmark exerts delayed upward pressure on Indian diesel & FTL cost structures.'
          : dir === 'downward'
          ? 'Softer global crude eases imported fuel cost pressure, though retail Indian diesel prices are sticky.'
          : 'Brent crude is trading near prior-week levels, signaling steady upstream fuel cost pressure.',
      source_id: brentStats.latest.source_id,
    });
  } else {
    drivers.push({
      category: 'Fuel Cost-Push (Upstream)',
      direction: 'missing',
      tier: 'missing',
      cadence: 'daily',
      observed_at: null,
      lag_days: null,
      metric: 'No live crude or retail diesel observations loaded',
      explanation: 'Upstream fuel data unavailable; refresh live sources or configure DATA_GOV_IN_API_KEY.',
      source_id: 'fred_brent_crude',
    });
  }

  if (fxStats.latest) {
    const dir = fxStats.deltaPct > 0.3 ? 'upward' : fxStats.deltaPct < -0.3 ? 'downward' : 'neutral';
    drivers.push({
      category: 'FX / Imported Input Cost (USD/INR)',
      direction: dir,
      tier: fxStats.latest.tier,
      cadence: fxStats.latest.cadence,
      observed_at: fxStats.latest.observed_at,
      lag_days: daysBetweenIso(fxStats.latest.observed_at),
      metric: `USD/INR ${Number(fxStats.latest.normalized_value).toFixed(2)} (${fxStats.deltaPct !== null ? `${fxStats.deltaPct >= 0 ? '+' : ''}${fxStats.deltaPct}%` : 'single obs'})`,
      explanation:
        dir === 'upward'
          ? 'Rupee depreciation increases landed rupee cost of imported crude, tires, and OEM spares.'
          : dir === 'downward'
          ? 'Rupee strengthening slightly offsets imported fuel and spare-parts inflation.'
          : 'Stable USD/INR exchange rate keeps imported logistics cost translation flat.',
      source_id: fxStats.latest.source_id,
    });
  }

  if (weatherStats.latest) {
    const val = avgWeatherDisruption ?? Number(weatherStats.latest.normalized_value);
    const dir = val >= 30 ? 'upward' : val <= 5 ? 'neutral' : 'mild';
    drivers.push({
      category: 'Corridor Disruption / Weather Proxy',
      direction: dir,
      tier: 'proxy',
      cadence: 'daily',
      observed_at: weatherStats.latest.observed_at,
      lag_days: daysBetweenIso(weatherStats.latest.observed_at),
      metric: `Avg NH Disruption Index ${val}/100 (${corridor || '6 corridors'})`,
      explanation:
        val >= 30
          ? 'Elevated rainfall/wind across tracked highway midpoints raises turnaround delays and short-term spot-truck premiums.'
          : 'Clear/low-severity corridor weather keeps transit-time disruption risk minimal across major national highways.',
      source_id: weatherStats.latest.source_id,
    });
  }

  drivers.push({
    category: 'Direct FTL Lane Rates & Fleet Supply',
    direction: laneStats.latest ? 'reported' : 'missing',
    tier: laneStats.latest ? laneStats.latest.tier : 'missing',
    cadence: 'daily',
    observed_at: laneStats.latest?.observed_at || null,
    lag_days: laneStats.latest ? daysBetweenIso(laneStats.latest.observed_at) : null,
    metric: laneStats.latest
      ? `${laneStats.latest.normalized_value} ${laneStats.latest.normalized_unit}`
      : 'Gated (Freight Tiger / BlackBuck / VAHAN)',
    explanation: laneStats.latest
      ? 'Observed lane-rate signal present in DB (check tier/fixture badge before citing commercially).'
      : 'Direct ₹/trip Indian spot/contract lane quotes and MoRTH VAHAN CV registrations are gated; we intentionally surface this gap rather than estimating fake rates.',
    source_id: laneStats.latest?.source_id || 'gated_indian_ftl_lanes',
  });

  // 5-line founder update strictly derived from DB metrics
  const aiTotals = runs.reduce(
    (acc, r) => ({
      tokens: acc.tokens + Number(r.ai_tokens_est || 0),
      costUsd: acc.costUsd + Number(r.ai_cost_usd_est || 0),
      runs: acc.runs + 1,
    }),
    { tokens: 0, costUsd: 0, runs: 0 }
  );
  let assistantTotals = { tokens: 0, costUsd: 0, count: 0 };
  try {
    const aq = db.get('SELECT COUNT(*) AS cnt, COALESCE(SUM(ai_tokens_est), 0) AS t, COALESCE(SUM(ai_cost_usd_est), 0) AS c FROM ai_queries');
    if (aq) {
      assistantTotals = {
        tokens: Number(aq.t || 0),
        costUsd: Number(aq.c || 0),
        count: Number(aq.cnt || 0),
      };
    }
  } catch {
    // Table optional for older snapshots
  }
  const combinedTokens = aiTotals.tokens + assistantTotals.tokens;
  const combinedCostUsd = aiTotals.costUsd + assistantTotals.costUsd;

  const founderBriefLines = [
    `1. Sources: ${sourceStatus.ok}/${sources.length} live OK (${sourceStatus.stale} stale, ${sourceStatus.blocked} blocked, ${sourceStatus.error} error; ${tierCounts.reported} reported, ${tierCounts.proxy} proxy, ${tierCounts.missing} missing rows; ${openConflicts} open conflicts, ${outlierCount} outliers).`,
    `2. Freight Rates: Direct Indian FTL ₹/trip quotes remain honestly marked MISSING (commercial feeds gated); ${laneStats.latest ? `active DB lane value: ${laneStats.latest.normalized_value} ${laneStats.latest.normalized_unit} (${laneStats.latest.tier}).` : 'zero fabricated lane rates served; VAHAN CV sales also excluded (CAPTCHA).'}`,
    `3. Cost-Push: ${avgDieselInr !== null ? `PPAC metro diesel avg ₹${avgDieselInr}/L (${dieselStats.latest.observed_at}, ${dieselLagDays}d lag). ` : ''}${brentStats.latest ? `Brent Crude ${brentStats.latest.normalized_value} USD/bbl (${brentStats.latest.observed_at}, ${brentLagDays}d lag).` : 'Brent Crude not yet fetched.'} ${fxStats.latest ? `ECB USD/INR ${Number(fxStats.latest.normalized_value).toFixed(2)} (${fxStats.latest.observed_at}).` : ''}`.trim(),
    `4. Context: ${avgWeatherDisruption !== null ? `NH weather disruption proxy avg ${avgWeatherDisruption}/100 (${latestWeatherDate})` : 'Weather proxy awaiting refresh'}; ${commodityCount} raw Agmarknet/data.gov.in commodity price rows (INR/quintal, NOT disruption proxy)${macroCpiRow ? `; India CPI ${macroCpiRow.normalized_value}% (${macroCpiRow.observed_at.slice(0, 4)})` : ''}.`,
    `5. Integrity & AI: Deterministic SQLite metrics (${combinedTokens} est. AI tokens / $${combinedCostUsd.toFixed(4)} across ${aiTotals.runs} runs + ${assistantTotals.count} AI queries); every row preserves source_url, fetched_at, unit, and conflict metadata.`,
  ];

  // Implied INR/bbl calculated deterministically from real Brent × real ECB USD/INR (labeled proxy!)
  let impliedBrentInr = null;
  if (brentStats.latest && fxStats.latest) {
    impliedBrentInr = Number(
      (Number(brentStats.latest.normalized_value) * Number(fxStats.latest.normalized_value)).toFixed(0)
    );
  }

  return {
    generated_at: new Date().toISOString(),
    has_offline_fixture: hasOfflineFixture,
    active_corridor: corridor || 'All-India',
    last_refresh_at: runs[0]?.finished_at || runs[0]?.started_at || null,
    source_health: sourceStatus,
    freshness: {
      freshest_lag_days: lagDays,
      diesel_lag_days: dieselLagDays,
      brent_lag_days: brentLagDays,
      fx_lag_days: fxLagDays,
      weather_lag_days: weatherLagDays,
    },
    coverage_caveats: {
      direct_ftl_lanes: laneStats.latest ? 'present' : 'missing',
      vehicle_sales_proxy: vehicleSalesPresent ? 'present' : 'excluded_missing',
      commodity_prices_note:
        'Agmarknet/data.gov.in mandi rows (INR/quintal) are raw agricultural commodity prices — NOT freight rates, demand-volume counts, or weather disruption proxies.',
      weather_proxy_formula:
        'min(70, rain_mm/70×70) + min(30, max(0, wind_kmh−20)/45×30) — transit-risk proxy only.',
      direct_ftl_missing_reason:
        'Commercial Indian FTL spot/contract lane quotes (Freight Tiger, BlackBuck, TruckSuvidha, CRISIL) are gated behind paid subscriptions or authenticated partner APIs. No scraping or fabrication is performed.',
    },
    completeness: {
      reported: tierCounts.reported,
      proxy: tierCounts.proxy,
      missing: tierCounts.missing,
      completeness_pct: completenessPct,
      sources_ok: sourceStatus.ok,
      sources_stale: sourceStatus.stale,
      sources_blocked: sourceStatus.blocked,
      sources_error: sourceStatus.error,
      sources_not_ok: sourceStatus.not_ok,
      sources_total: sources.length,
      source_coverage_pct: sources.length > 0 ? Math.round((sourceStatus.ok / sources.length) * 100) : 0,
      direct_ftl_coverage_pct: laneStats.latest ? 100 : 0,
      open_conflicts: openConflicts,
      outliers_flagged: outlierCount,
      fresh_lag_days: lagDays,
      brent_lag_days: brentLagDays,
      diesel_lag_days: dieselLagDays,
    },
    kpis: {
      primary_signal: laneStats.latest
        ? {
            label: 'Observed Lane Freight Rate',
            value: laneStats.latest.normalized_value,
            unit: laneStats.latest.normalized_unit,
            delta_pct: laneStats.deltaPct,
            observed_at: laneStats.latest.observed_at,
            lag_days: daysBetweenIso(laneStats.latest.observed_at),
            tier: laneStats.latest.tier,
            cadence: laneStats.latest.cadence,
            source_id: laneStats.latest.source_id,
          }
        : {
            label: 'Direct FTL Lane Rate',
            value: null,
            unit: 'INR/MT-km',
            delta_pct: null,
            observed_at: null,
            lag_days: null,
            tier: 'missing',
            cadence: 'daily',
            source_id: 'gated_indian_ftl_lanes',
            note: 'Gated feeds — zero mock values',
          },
      fuel_cost_push: avgDieselInr !== null
        ? {
            label: 'PPAC Metro Diesel Avg',
            value: avgDieselInr,
            unit: 'INR/L',
            secondary_label: brentStats.latest
              ? `Brent ${brentStats.latest.normalized_value} USD/bbl`
              : 'Credit: bhavdekho.in',
            delta_pct: brentStats.deltaPct,
            observed_at: dieselStats.latest.observed_at,
            lag_days: daysBetweenIso(dieselStats.latest.observed_at),
            tier: dieselStats.latest.tier,
            cadence: dieselStats.latest.cadence,
            source_id: dieselStats.latest.source_id,
          }
        : brentStats.latest
        ? {
            label: 'Brent Crude Spot (Cost-Push)',
            value: brentStats.latest.normalized_value,
            unit: brentStats.latest.normalized_unit,
            secondary_label: impliedBrentInr ? `~₹${impliedBrentInr.toLocaleString('en-IN')}/bbl implied` : null,
            delta_pct: brentStats.deltaPct,
            observed_at: brentStats.latest.observed_at,
            lag_days: daysBetweenIso(brentStats.latest.observed_at),
            tier: brentStats.latest.tier,
            cadence: brentStats.latest.cadence,
            source_id: brentStats.latest.source_id,
          }
        : {
            label: 'Fuel / Cost-Push',
            value: null,
            unit: 'USD/bbl',
            delta_pct: null,
            observed_at: null,
            lag_days: null,
            tier: 'missing',
            cadence: 'daily',
            source_id: 'fred_brent_crude',
          },
      demand_proxy: {
        label: corridor ? `Weather Proxy (${corridor})` : 'NH Weather Disruption Proxy',
        value: avgWeatherDisruption,
        unit: 'disruption_idx',
        delta_pct: weatherStats.deltaPct,
        observed_at: latestWeatherDate,
        lag_days: weatherLagDays,
        tier: avgWeatherDisruption !== null ? 'proxy' : 'missing',
        cadence: 'daily',
        source_id: weatherStats.latest?.source_id || 'openmeteo_corridor_weather',
      },
      fx_macro: {
        label: 'USD/INR FX Reference',
        value: fxStats.latest ? Number(fxStats.latest.normalized_value) : null,
        unit: 'INR/USD',
        delta_pct: fxStats.deltaPct,
        observed_at: fxStats.latest?.observed_at || null,
        lag_days: fxStats.latest ? daysBetweenIso(fxStats.latest.observed_at) : null,
        tier: fxStats.latest ? fxStats.latest.tier : 'missing',
        cadence: 'daily',
        source_id: fxStats.latest?.source_id || 'frankfurter_usd_inr',
      },
      open_conflicts: {
        label: 'Open Source Conflicts',
        value: openConflicts,
        unit: 'pairs',
        observed_at: runs[0]?.finished_at?.slice(0, 10) || new Date().toISOString().slice(0, 10),
        lag_days: 0,
        tier: 'reported',
        cadence: 'event',
      },
    },
    macro_context: {
      cpi_pct: macroCpiRow ? { value: macroCpiRow.normalized_value, year: macroCpiRow.observed_at.slice(0, 4), lag_days: daysBetweenIso(macroCpiRow.observed_at) } : null,
      gdp_pct: macroGdpRow ? { value: macroGdpRow.normalized_value, year: macroGdpRow.observed_at.slice(0, 4), lag_days: daysBetweenIso(macroGdpRow.observed_at) } : null,
      lpi_score: macroLpiRow ? { value: macroLpiRow.normalized_value, year: macroLpiRow.observed_at.slice(0, 4), lag_days: daysBetweenIso(macroLpiRow.observed_at) } : null,
    },
    drivers,
    top_movers: movers.slice(0, 6),
    founder_brief: {
      lines: founderBriefLines,
      text: founderBriefLines.join('\n'),
      verification: {
        mode: 'deterministic_sql_only',
        ai_tokens_est: combinedTokens,
        ai_cost_usd_est: Number(combinedCostUsd.toFixed(6)),
        checked_against_db_rows: tierCounts.reported + tierCounts.proxy + tierCounts.missing,
        ingestion_runs_count: aiTotals.runs,
        ai_queries_count: assistantTotals.count,
      },
    },
  };
}
