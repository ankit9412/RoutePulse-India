import express from 'express';
import { buildOverview } from '../analytics.js';
import { signalsToCsv } from '../csv.js';
import { answerAssistantQuery } from '../assistant.js';
import { daysBetweenIso } from '../../../../ingestion/sanity.js';
import { loadSourcesConfig, runIngestion } from '../../../../ingestion/runner.js';

function createTtlCache() {
  const store = new Map();
  return {
    get(key) {
      const entry = store.get(key);
      if (!entry) return null;
      if (Date.now() > entry.expiresAt) {
        store.delete(key);
        return null;
      }
      return entry.value;
    },
    set(key, value, ttlMs) {
      store.set(key, { value, expiresAt: Date.now() + ttlMs });
    },
    clear() {
      store.clear();
    },
  };
}

function buildSignalsQuery(query = {}) {
  const where = [];
  const params = [];

  if (query.corridor && query.corridor !== 'all') {
    if (query.corridor === 'All-India') {
      where.push('corridor_or_scope = ?');
      params.push('All-India');
    } else {
      where.push('(corridor_or_scope = ? OR corridor_or_scope = ?)');
      params.push(query.corridor, 'All-India');
    }
  }
  if (query.signal_type && query.signal_type !== 'all') {
    where.push('signal_type = ?');
    params.push(query.signal_type);
  }
  if (query.unit && query.unit !== 'all') {
    where.push('normalized_unit = ?');
    params.push(query.unit);
  }
  if (query.tier && query.tier !== 'all') {
    where.push('tier = ?');
    params.push(query.tier);
  }
  if (query.cadence && query.cadence !== 'all') {
    where.push('cadence = ?');
    params.push(query.cadence);
  }
  if (query.from) {
    where.push('observed_at >= ?');
    params.push(String(query.from));
  }
  if (query.to) {
    where.push('observed_at <= ?');
    params.push(String(query.to));
  }
  if (query.include_outliers === 'false' || query.include_outliers === '0') {
    where.push('is_outlier = 0');
  }

  const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  return { clause, params };
}

export function createApiRouter(db, options = {}) {
  const router = express.Router();
  const cache = createTtlCache();
  const overviewTtlMs = Number(options.overviewTtlMs ?? process.env.OVERVIEW_CACHE_TTL_MS ?? 60000);
  const signalsTtlMs = Number(options.signalsTtlMs ?? process.env.SIGNALS_CACHE_TTL_MS ?? 30000);
  const refreshCooldownMs = Number(options.refreshCooldownMs ?? process.env.REFRESH_COOLDOWN_MS ?? 30000);
  const ingestionFn = options.runIngestionFn || ((targetDb) => runIngestion(targetDb, { triggerType: 'api_refresh' }));

  let lastRefreshMs = 0;
  let refreshInFlight = false;

  // GET /api/health
  router.get('/health', (_req, res) => {
    try {
      const statusRows = db.all('SELECT status, COUNT(*) AS cnt FROM sources GROUP BY status');
      const sourceHealth = { total: 0, ok: 0, stale: 0, blocked: 0, error: 0 };
      for (const r of statusRows) {
        const cnt = Number(r.cnt);
        sourceHealth[r.status] = cnt;
        sourceHealth.total += cnt;
      }
      const counts = {
        sources: Number(db.get('SELECT COUNT(*) AS cnt FROM sources')?.cnt || 0),
        signals: Number(db.get('SELECT COUNT(*) AS cnt FROM signals')?.cnt || 0),
        conflicts: Number(db.get('SELECT COUNT(*) AS cnt FROM conflicts')?.cnt || 0),
        ingestion_runs: Number(db.get('SELECT COUNT(*) AS cnt FROM ingestion_runs')?.cnt || 0),
      };
      const lastRun = db.get('SELECT * FROM ingestion_runs ORDER BY started_at DESC LIMIT 1');
      const rawOrigin = (process.env.CORS_ORIGIN || process.env.ALLOWED_ORIGINS || '').trim();
      res.json({
        status: 'ok',
        service: 'RoutePulse India API',
        access: 'public_read_only',
        db_connected: true,
        ephemeral_snapshots_enabled: String(process.env.RAW_SNAPSHOTS_ENABLED ?? 'true').toLowerCase() !== 'false',
        cors_mode: !rawOrigin || rawOrigin === '*' ? 'open' : 'allowlist',
        last_refresh_at: lastRun?.finished_at || lastRun?.started_at || null,
        source_health: sourceHealth,
        counts,
      });
    } catch (err) {
      res.status(500).json({ status: 'error', db_connected: false, error: err.message });
    }
  });

  // GET /api/overview
  router.get('/overview', (req, res) => {
    const corridor = req.query.corridor && req.query.corridor !== 'all' ? String(req.query.corridor) : null;
    const cacheKey = `overview:${corridor || 'all'}`;
    const cached = cache.get(cacheKey);
    if (cached) {
      return res.json({ ...cached, cached: true });
    }
    const overview = buildOverview(db, { corridor });
    cache.set(cacheKey, overview, overviewTtlMs);
    return res.json({ ...overview, cached: false });
  });

  // GET /api/signals
  router.get('/signals', (req, res) => {
    const cacheKey = `signals:${JSON.stringify(req.query)}`;
    const cached = cache.get(cacheKey);
    if (cached) {
      return res.json(cached);
    }

    const { clause, params } = buildSignalsQuery(req.query);
    const limit = Math.min(2000, Math.max(1, Number(req.query.limit || 1000)));
    const rows = db.all(
      `SELECT * FROM signals ${clause} ORDER BY observed_at DESC, source_id ASC LIMIT ?`,
      [...params, limit]
    );

    // Build source lookup & structured conflict lookup so EVERY conflicting row carries full metadata
    const sourcesRows = db.all('SELECT id, name, category, access_method FROM sources');
    const sourceById = new Map(sourcesRows.map((s) => [s.id, s]));

    const allConflicts = db.all('SELECT * FROM conflicts ORDER BY observed_at DESC, ABS(delta_pct) DESC');
    const conflictsBySignalId = new Map();
    if (allConflicts.length > 0) {
      const involvedIds = new Set();
      for (const c of allConflicts) {
        involvedIds.add(c.signal_a_id);
        involvedIds.add(c.signal_b_id);
      }
      const placeholders = [...involvedIds].map(() => '?').join(',');
      const peerRows = db.all(`SELECT * FROM signals WHERE id IN (${placeholders})`, [...involvedIds]);
      const peerById = new Map(peerRows.map((p) => [p.id, p]));

      for (const c of allConflicts) {
        const sigA = peerById.get(c.signal_a_id);
        const sigB = peerById.get(c.signal_b_id);

        const attach = (selfId, peerSig, sign) => {
          if (!conflictsBySignalId.has(selfId)) conflictsBySignalId.set(selfId, []);
          const peerSource = peerSig ? sourceById.get(peerSig.source_id) : null;
          conflictsBySignalId.get(selfId).push({
            conflict_group_id: c.conflict_group_id,
            scope_key: c.scope_key,
            observed_at: c.observed_at,
            delta_abs: sign === 1 ? c.delta_abs : Number((-c.delta_abs).toFixed(4)),
            delta_pct: sign === 1 ? c.delta_pct : Number((-c.delta_pct).toFixed(4)),
            resolution_note: c.resolution_note,
            signal_a_id: c.signal_a_id,
            signal_b_id: c.signal_b_id,
            peer_signal_id: peerSig?.id || null,
            peer_source_id: peerSig?.source_id || null,
            peer_source_name: peerSource?.name || peerSig?.source_id || null,
            peer_source_url: peerSig?.source_url || null,
            peer_value: peerSig?.normalized_value ?? peerSig?.value ?? null,
            peer_unit: peerSig?.normalized_unit || peerSig?.unit || null,
            peer_tier: peerSig?.tier || null,
            peer_fetched_at: peerSig?.fetched_at || null,
          });
        };

        attach(c.signal_a_id, sigB, 1);
        attach(c.signal_b_id, sigA, -1);
      }
    }

    const enriched = rows.map((r) => {
      const srcMeta = sourceById.get(r.source_id);
      const conflictList = conflictsBySignalId.get(r.id) || [];
      return {
        ...r,
        source_name: srcMeta?.name || r.source_id,
        is_outlier: Boolean(r.is_outlier),
        days_since_observation: daysBetweenIso(r.observed_at),
        unit_changed: r.unit !== r.normalized_unit,
        conflict: conflictList[0] || null,
        conflicts: conflictList,
      };
    });

    const unitsAvailable = [...new Set(enriched.map((r) => r.normalized_unit).filter(Boolean))].sort();

    const payload = {
      count: enriched.length,
      units_available: unitsAvailable,
      signals: enriched,
    };
    cache.set(cacheKey, payload, signalsTtlMs);
    return res.json(payload);
  });

  // GET /api/corridors
  router.get('/corridors', (_req, res) => {
    const config = loadSourcesConfig();
    const corridorList = [];

    for (const c of config.corridors) {
      const stats = db.all(
        'SELECT tier, COUNT(*) AS cnt FROM signals WHERE corridor_or_scope = ? GROUP BY tier',
        [c.id]
      );
      const map = { reported: 0, proxy: 0, missing: 0 };
      for (const s of stats) map[s.tier] = Number(s.cnt);
      const total = map.reported + map.proxy + map.missing;
      const latestObs = db.get(
        'SELECT MAX(observed_at) AS max_date FROM signals WHERE corridor_or_scope = ? AND tier != ?',
        [c.id, 'missing']
      );
      corridorList.push({
        ...c,
        reported_count: map.reported,
        proxy_count: map.proxy,
        missing_count: map.missing,
        completeness_pct: total > 0 ? Math.round(((map.reported + map.proxy) / total) * 100) : 0,
        latest_observed_at: latestObs?.max_date || null,
      });
    }

    // Add All-India macro scope
    const macroStats = db.all(
      'SELECT tier, COUNT(*) AS cnt FROM signals WHERE corridor_or_scope = ? GROUP BY tier',
      ['All-India']
    );
    const mMap = { reported: 0, proxy: 0, missing: 0 };
    for (const s of macroStats) mMap[s.tier] = Number(s.cnt);
    const mTotal = mMap.reported + mMap.proxy + mMap.missing;

    corridorList.push({
      id: 'All-India',
      origin: 'All-India',
      destination: 'All-India',
      highway: 'National Macro',
      distance_km: null,
      reported_count: mMap.reported,
      proxy_count: mMap.proxy,
      missing_count: mMap.missing,
      completeness_pct: mTotal > 0 ? Math.round(((mMap.reported + mMap.proxy) / mTotal) * 100) : 0,
      latest_observed_at:
        db.get('SELECT MAX(observed_at) AS max_date FROM signals WHERE corridor_or_scope = ? AND tier != ?', [
          'All-India',
          'missing',
        ])?.max_date || null,
    });

    res.json({ corridors: corridorList });
  });

  // GET /api/sources/status
  router.get('/sources/status', (_req, res) => {
    const sources = db.all('SELECT * FROM sources ORDER BY CASE status WHEN \'ok\' THEN 0 WHEN \'stale\' THEN 1 WHEN \'blocked\' THEN 2 ELSE 3 END, id ASC');
    const runs = db.all('SELECT * FROM ingestion_runs ORDER BY started_at DESC LIMIT 10');
    res.json({
      sources,
      recent_runs: runs,
      no_mock_guarantee:
        'RoutePulse India never fabricates lane freight rates or silently falls back to mock data when a source fails or is blocked.',
    });
  });

  // GET /api/conflicts
  router.get('/conflicts', (_req, res) => {
    const rows = db.all('SELECT * FROM conflicts ORDER BY observed_at DESC, ABS(delta_pct) DESC');
    const enriched = rows.map((c) => {
      const signalA = db.get('SELECT * FROM signals WHERE id = ?', [c.signal_a_id]);
      const signalB = db.get('SELECT * FROM signals WHERE id = ?', [c.signal_b_id]);
      return {
        ...c,
        signal_a: signalA ? { ...signalA, is_outlier: Boolean(signalA.is_outlier) } : null,
        signal_b: signalB ? { ...signalB, is_outlier: Boolean(signalB.is_outlier) } : null,
      };
    });
    res.json({ count: enriched.length, conflicts: enriched });
  });

  // POST /api/refresh (rate-limited, never wipes good data on partial failure)
  router.post('/refresh', async (_req, res) => {
    if (refreshInFlight) {
      return res.status(409).json({
        status: 'busy',
        message: 'An ingestion refresh is already running. Please wait.',
      });
    }
    const elapsed = Date.now() - lastRefreshMs;
    if (lastRefreshMs > 0 && elapsed < refreshCooldownMs) {
      const retryAfterSec = Math.ceil((refreshCooldownMs - elapsed) / 1000);
      return res.status(429).json({
        status: 'rate_limited',
        retry_after_seconds: retryAfterSec,
        message: `Refresh rate-limited. Retry in ${retryAfterSec}s.`,
      });
    }

    refreshInFlight = true;
    try {
      const summary = await ingestionFn(db);
      lastRefreshMs = Date.now();
      cache.clear();
      return res.json({ status: 'ok', ...summary });
    } catch (err) {
      return res.status(500).json({
        status: 'error',
        message: err?.message || 'Refresh failed; existing DB data preserved.',
      });
    } finally {
      refreshInFlight = false;
    }
  });

  // GET /api/export/signals.csv — streamed directly from in-memory SQLite (zero temp disk writes)
  router.get('/export/signals.csv', (req, res) => {
    const { clause, params } = buildSignalsQuery(req.query);
    const rows = db.all(
      `SELECT * FROM signals ${clause} ORDER BY observed_at DESC, source_id ASC LIMIT 5000`,
      params
    );
    const csv = signalsToCsv(rows);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="routepulse-india-signals.csv"');
    res.setHeader('X-Export-Source', 'in-memory-sqlite');
    res.send(csv);
  });

  // POST /api/assistant/query — bounded, SQL-grounded AI query assistant
  router.post('/assistant/query', async (req, res) => {
    try {
      const { question, corridor } = req.body || {};
      if (!question || !String(question).trim()) {
        return res.status(400).json({ status: 'error', message: 'Please provide a question.' });
      }
      const reply = await answerAssistantQuery(db, { question, corridor });
      return res.json(reply);
    } catch (err) {
      return res.status(500).json({ status: 'error', message: err?.message || 'Assistant query failed.' });
    }
  });

  // GET /api/assistant/history — recent verified AI queries + cumulative token/cost totals
  router.get('/assistant/history', (_req, res) => {
    const rows = db.all('SELECT * FROM ai_queries ORDER BY created_at DESC LIMIT 20');
    const totals = db.get(
      'SELECT COUNT(*) AS count, COALESCE(SUM(ai_tokens_est), 0) AS tokens, COALESCE(SUM(ai_cost_usd_est), 0) AS cost_usd FROM ai_queries'
    );
    return res.json({
      totals: {
        count: Number(totals?.count || 0),
        ai_tokens_est: Number(totals?.tokens || 0),
        ai_cost_usd_est: Number(Number(totals?.cost_usd || 0).toFixed(6)),
      },
      queries: rows.map((r) => ({
        ...r,
        verification_passed: Boolean(r.verification_passed),
        citations: JSON.parse(r.citations_json || '[]'),
      })),
    });
  });

  return router;
}
