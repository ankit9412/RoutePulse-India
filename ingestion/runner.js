import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { CONNECTOR_MAP } from './connectors/index.js';
import { normalizeSignalValue } from './normalizer.js';
import { validateSignalRecord, flagOutliers } from './sanity.js';
import { detectConflicts } from './conflict.js';
import { writeRawSnapshot } from './snapshot.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_PATH = path.join(ROOT_DIR, 'ingestion/sources.config.json');
const FIXTURE_PATH = path.join(ROOT_DIR, 'ingestion/fixtures/offline_snapshot.json');

export function loadSourcesConfig() {
  return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
}

export function reconcileDatabaseSignals(db) {
  const allSignals = db.all('SELECT * FROM signals ORDER BY observed_at ASC, id ASC');
  // Re-run outlier flagging and pairwise conflict detection cleanly across all stored rows
  const cleared = allSignals.map((s) => ({
    ...s,
    is_outlier: 0,
    conflict_group_id: null,
    confidence_note: String(s.confidence_note || '').replace(/\s*·\s*Outlier flagged \([^)]*\)/g, '').trim() || null,
  }));
  const flagged = flagOutliers(cleared);
  const { signals: reconciled, conflicts } = detectConflicts(flagged);

  db.transaction(() => {
    for (const s of reconciled) {
      db.run(
        'UPDATE signals SET is_outlier = ?, conflict_group_id = ?, confidence_note = ? WHERE id = ?',
        [s.is_outlier ? 1 : 0, s.conflict_group_id || null, s.confidence_note || null, s.id]
      );
    }
    db.replaceConflicts(conflicts);

    // Refresh accurate record_count per source
    const counts = db.all('SELECT source_id, COUNT(*) AS cnt FROM signals GROUP BY source_id');
    const countMap = new Map(counts.map((r) => [r.source_id, Number(r.cnt)]));
    const sources = db.all('SELECT id FROM sources');
    for (const src of sources) {
      db.run('UPDATE sources SET record_count = ? WHERE id = ?', [countMap.get(src.id) || 0, src.id]);
    }
  });

  return { signalsCount: reconciled.length, conflictsCount: conflicts.length };
}

/**
 * Ensures all configured sources exist in SQLite on cold start without fabricating any signal values.
 */
export function registerConfiguredSources(db) {
  const config = loadSourcesConfig();
  db.transaction(() => {
    for (const src of config.sources) {
      const exists = db.get('SELECT id FROM sources WHERE id = ?', [src.id]);
      if (!exists) {
        db.upsertSource({
          ...src,
          status: 'stale',
          last_ok_at: null,
          fetched_at: null,
          error_reason: 'Not yet ingested. Trigger refresh to query live source.',
          record_count: 0,
        });
      }
    }
  });
  return config;
}

/**
 * Runs a full live ingestion pass across all configured connectors.
 * Guarantees:
 *  - Zero silent mock fallback on failure.
 *  - Good historical rows are NEVER wiped when a connector errors or gets blocked.
 *  - Raw immutable snapshots saved under data/raw/<source_id>/<timestamp>.<ext>.
 */
export async function runIngestion(
  db,
  {
    triggerType = 'manual',
    connectors = CONNECTOR_MAP,
    fetchImpl = undefined,
    writeSnapshots = true,
    now = new Date(),
  } = {}
) {
  const config = loadSourcesConfig();
  const corridorById = new Map(config.corridors.map((c) => [c.id, c]));
  const runId = `run_${now.toISOString().replace(/[:.]/g, '-')}_${crypto.randomBytes(3).toString('hex')}`;
  const startedAt = now.toISOString();

  let sourcesOk = 0;
  let sourcesFailed = 0;
  let recordsUpserted = 0;
  const sourceSummaries = [];

  for (const src of config.sources) {
    const fn = connectors[src.id];
    const fetchedAt = new Date();

    if (!fn) {
      sourcesFailed += 1;
      db.upsertSource({
        ...src,
        status: 'error',
        fetched_at: fetchedAt.toISOString(),
        error_reason: `No connector adapter registered for source id=${src.id}`,
      });
      sourceSummaries.push({ id: src.id, status: 'error', upserted: 0 });
      continue;
    }

    let result;
    try {
      result = await fn(src, {
        corridors: config.corridors,
        fetchedAt,
        ...(fetchImpl ? { fetchImpl } : {}),
      });
    } catch (err) {
      result = {
        status: 'error',
        error_reason: err?.message || 'Unhandled connector exception',
        raw_payload: null,
        raw_ext: 'json',
        signals: [],
      };
    }

    let snapshotPath = null;
    if (writeSnapshots && result.raw_payload !== null && result.raw_payload !== undefined) {
      try {
        snapshotPath = writeRawSnapshot(src.id, result.raw_payload, result.raw_ext || 'json', fetchedAt);
      } catch {
        snapshotPath = null;
      }
    }

    const candidates = Array.isArray(result.signals) ? result.signals : [];
    const validRecords = [];
    const rejectedErrors = [];

    for (const raw of candidates) {
      const corridor = corridorById.get(raw.corridor_or_scope);
      const norm = normalizeSignalValue({
        signal_type: raw.signal_type,
        value: raw.value,
        unit: raw.unit,
        tier: raw.tier,
        distance_km: raw.distance_km ?? corridor?.distance_km ?? null,
        payload_mt: raw.payload_mt ?? 16,
      });

      if (norm.error) {
        rejectedErrors.push(norm.error);
        continue;
      }

      const check = validateSignalRecord(raw, {
        expectedMaxLagDays: src.expected_max_lag_days ?? null,
        now: fetchedAt,
      });

      if (!check.valid) {
        rejectedErrors.push(`${raw.id}: ${check.errors.join(', ')}`);
        continue;
      }

      const noteParts = [
        raw.confidence_note,
        norm.conversion_note && norm.conversion_note !== raw.confidence_note ? norm.conversion_note : null,
        ...check.warnings,
      ].filter(Boolean);

      validRecords.push({
        ...raw,
        unit: raw.unit,
        normalized_value: norm.normalized_value,
        normalized_unit: norm.normalized_unit,
        confidence_note: noteParts.join(' · '),
        fetched_at: raw.fetched_at || fetchedAt.toISOString(),
        raw_snapshot_path: snapshotPath,
        is_outlier: 0,
        conflict_group_id: null,
      });
    }

    // Never wipe existing valid data on partial failure; only upsert valid new records
    db.transaction(() => {
      for (const rec of validRecords) {
        db.upsertSignal(rec);
      }

      // If this source succeeded live and returned real observations, clear its stale missing_<id> placeholder sentinel
      if (result.status === 'ok' && validRecords.some((r) => r.tier !== 'missing')) {
        db.run("DELETE FROM signals WHERE source_id = ? AND tier = 'missing' AND id LIKE 'missing_%'", [src.id]);
      }

      const combinedError = [
        result.error_reason,
        rejectedErrors.length > 0 ? `Sanity rejected ${rejectedErrors.length} rows (${rejectedErrors[0]})` : null,
      ]
        .filter(Boolean)
        .join(' | ');

      const countRow = db.get('SELECT COUNT(*) AS cnt FROM signals WHERE source_id = ?', [src.id]);
      db.upsertSource({
        ...src,
        status: result.status,
        last_ok_at: result.status === 'ok' ? fetchedAt.toISOString() : null,
        fetched_at: fetchedAt.toISOString(),
        error_reason: combinedError || null,
        record_count: Number(countRow?.cnt || 0),
      });
    });

    if (result.status === 'ok') {
      sourcesOk += 1;
    } else {
      sourcesFailed += 1;
    }
    recordsUpserted += validRecords.length;
    sourceSummaries.push({
      id: src.id,
      status: result.status,
      upserted: validRecords.length,
      rejected: rejectedErrors.length,
      error_reason: result.error_reason || null,
    });
  }

  const reconciliation = reconcileDatabaseSignals(db);
  const finishedAt = new Date().toISOString();

  const statusRows = db.all('SELECT status, COUNT(*) AS cnt FROM sources GROUP BY status');
  const sourceHealth = { total: config.sources.length, ok: 0, stale: 0, blocked: 0, error: 0 };
  for (const r of statusRows) {
    sourceHealth[r.status] = Number(r.cnt);
  }
  const actualSourcesOk = sourceHealth.ok;
  const actualSourcesNotOk = sourceHealth.stale + sourceHealth.blocked + sourceHealth.error;

  db.transaction(() => {
    db.insertIngestionRun({
      run_id: runId,
      started_at: startedAt,
      finished_at: finishedAt,
      trigger_type: triggerType,
      sources_ok: actualSourcesOk,
      sources_failed: actualSourcesNotOk,
      records_upserted: recordsUpserted,
      ai_tokens_est: 0,
      ai_cost_usd_est: 0,
    });
  });

  return {
    run_id: runId,
    started_at: startedAt,
    finished_at: finishedAt,
    trigger_type: triggerType,
    sources_ok: actualSourcesOk,
    sources_failed: actualSourcesNotOk,
    source_health: sourceHealth,
    records_upserted: recordsUpserted,
    conflicts_detected: reconciliation.conflictsCount,
    sources: sourceSummaries,
  };
}

/**
 * Explicitly loads offline test fixtures (labeled fixture_offline).
 * NEVER called automatically in production.
 */
export function loadOfflineFixtures(db, { fixturePath = FIXTURE_PATH } = {}) {
  const payload = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
  const fetchedAt = new Date().toISOString();

  db.transaction(() => {
    for (const src of payload.sources) {
      db.upsertSource({
        ...src,
        last_ok_at: fetchedAt,
        fetched_at: fetchedAt,
        error_reason: null,
        record_count: 0,
      });
    }
    for (const raw of payload.signals) {
      const norm = normalizeSignalValue({
        signal_type: raw.signal_type,
        value: raw.value,
        unit: raw.unit,
        tier: raw.tier,
        distance_km: raw.distance_km ?? null,
        payload_mt: raw.payload_mt ?? 16,
      });
      if (norm.error) continue;
      db.upsertSignal({
        ...raw,
        normalized_value: norm.normalized_value,
        normalized_unit: norm.normalized_unit,
        confidence_note: [raw.confidence_note, norm.conversion_note].filter(Boolean).join(' · '),
        fetched_at: fetchedAt,
        conflict_group_id: null,
        is_outlier: 0,
        raw_snapshot_path: 'ingestion/fixtures/offline_snapshot.json',
      });
    }
    db.insertIngestionRun({
      run_id: `fixture_${Date.now()}`,
      started_at: fetchedAt,
      finished_at: fetchedAt,
      trigger_type: 'fixture_offline',
      sources_ok: payload.sources.length,
      sources_failed: 0,
      records_upserted: payload.signals.length,
      ai_tokens_est: 0,
      ai_cost_usd_est: 0,
    });
  });

  return reconcileDatabaseSignals(db);
}
