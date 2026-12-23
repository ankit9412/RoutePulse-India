import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import initSqlJs from 'sql.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  format TEXT NOT NULL,
  access_method TEXT NOT NULL,
  cadence TEXT NOT NULL,
  source_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'error',
  last_ok_at TEXT,
  fetched_at TEXT,
  error_reason TEXT,
  record_count INTEGER NOT NULL DEFAULT 0,
  robots_or_access_note TEXT
);

CREATE TABLE IF NOT EXISTS signals (
  id TEXT PRIMARY KEY,
  corridor_or_scope TEXT NOT NULL,
  origin TEXT,
  destination TEXT,
  signal_type TEXT NOT NULL,
  value REAL,
  unit TEXT NOT NULL,
  normalized_value REAL,
  normalized_unit TEXT NOT NULL,
  observed_at TEXT,
  cadence TEXT NOT NULL,
  tier TEXT NOT NULL CHECK (tier IN ('reported', 'proxy', 'missing')),
  confidence_note TEXT,
  source_id TEXT NOT NULL,
  source_url TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  conflict_group_id TEXT,
  is_outlier INTEGER NOT NULL DEFAULT 0,
  raw_snapshot_path TEXT,
  FOREIGN KEY (source_id) REFERENCES sources(id)
);

CREATE INDEX IF NOT EXISTS idx_signals_corridor ON signals(corridor_or_scope);
CREATE INDEX IF NOT EXISTS idx_signals_type ON signals(signal_type);
CREATE INDEX IF NOT EXISTS idx_signals_tier ON signals(tier);
CREATE INDEX IF NOT EXISTS idx_signals_observed ON signals(observed_at);
CREATE INDEX IF NOT EXISTS idx_signals_source ON signals(source_id);
CREATE INDEX IF NOT EXISTS idx_signals_conflict ON signals(conflict_group_id);

CREATE TABLE IF NOT EXISTS conflicts (
  conflict_group_id TEXT PRIMARY KEY,
  scope_key TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  signal_a_id TEXT NOT NULL,
  signal_b_id TEXT NOT NULL,
  delta_abs REAL NOT NULL,
  delta_pct REAL NOT NULL,
  resolution_note TEXT
);

CREATE TABLE IF NOT EXISTS ingestion_runs (
  run_id TEXT PRIMARY KEY,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  trigger_type TEXT NOT NULL,
  sources_ok INTEGER NOT NULL DEFAULT 0,
  sources_failed INTEGER NOT NULL DEFAULT 0,
  records_upserted INTEGER NOT NULL DEFAULT 0,
  ai_tokens_est INTEGER NOT NULL DEFAULT 0,
  ai_cost_usd_est REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS ai_queries (
  id TEXT PRIMARY KEY,
  question TEXT NOT NULL,
  intent TEXT NOT NULL,
  mode TEXT NOT NULL,
  answer_text TEXT NOT NULL,
  citations_json TEXT NOT NULL,
  sql_rows_checked INTEGER NOT NULL DEFAULT 0,
  verification_passed INTEGER NOT NULL DEFAULT 1,
  verification_note TEXT,
  ai_tokens_est INTEGER NOT NULL DEFAULT 0,
  ai_cost_usd_est REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
`;

let sqlPromise = null;

function getSql() {
  if (!sqlPromise) {
    sqlPromise = initSqlJs();
  }
  return sqlPromise;
}

export class Database {
  constructor(sqlDb, filePath) {
    this.db = sqlDb;
    this.filePath = filePath;
  }

  static async open(filePath = null) {
    const SQL = await getSql();
    const resolved =
      filePath === ':memory:'
        ? ':memory:'
        : path.resolve(ROOT_DIR, filePath || process.env.SQLITE_DB_PATH || 'data/routepulse.sqlite');

    let sqlDb;
    if (resolved !== ':memory:' && fs.existsSync(resolved)) {
      const fileBuf = fs.readFileSync(resolved);
      sqlDb = new SQL.Database(fileBuf);
    } else {
      sqlDb = new SQL.Database();
    }

    sqlDb.run(SCHEMA_SQL);
    // Idempotent migration: fix legacy signal_type labels on previously persisted historical rows
    sqlDb.run("UPDATE signals SET signal_type = 'commodity_price', tier = 'reported' WHERE (id LIKE 'bhav_mandi_%' OR id LIKE 'mandi_%') AND signal_type = 'demand_proxy'");
    sqlDb.run("UPDATE signals SET signal_type = 'weather_disruption' WHERE id LIKE 'weather_%' AND signal_type = 'demand_proxy'");
    sqlDb.run("UPDATE signals SET signal_type = 'corridor_route' WHERE id LIKE 'osrm_dist_%' AND signal_type = 'macro_index'");
    sqlDb.run("UPDATE signals SET signal_type = 'policy_news' WHERE id LIKE 'gnews_%' AND signal_type IN ('demand_proxy', 'fuel')");
    const instance = new Database(sqlDb, resolved);
    if (resolved !== ':memory:') {
      instance.save();
    }
    return instance;
  }

  save() {
    if (this.filePath === ':memory:') return;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const data = this.db.export();
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, Buffer.from(data));
    fs.renameSync(tmpPath, this.filePath);
  }

  run(sql, params = []) {
    this.db.run(sql, params);
  }

  exec(sql) {
    this.db.exec(sql);
  }

  all(sql, params = []) {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params);
      const rows = [];
      while (stmt.step()) {
        rows.push(stmt.getAsObject());
      }
      return rows;
    } finally {
      stmt.free();
    }
  }

  get(sql, params = []) {
    const rows = this.all(sql, params);
    return rows.length > 0 ? rows[0] : null;
  }

  transaction(fn) {
    this.db.run('BEGIN TRANSACTION;');
    try {
      const out = fn();
      this.db.run('COMMIT;');
      this.save();
      return out;
    } catch (err) {
      this.db.run('ROLLBACK;');
      throw err;
    }
  }

  upsertSource(src) {
    const existing = this.get('SELECT last_ok_at, record_count FROM sources WHERE id = ?', [src.id]);
    const lastOkAt = src.status === 'ok' ? src.last_ok_at || src.fetched_at : existing?.last_ok_at || null;
    const recordCount =
      src.record_count !== undefined && src.record_count !== null
        ? src.record_count
        : existing?.record_count || 0;

    this.run(
      `INSERT INTO sources (
        id, name, category, format, access_method, cadence, source_url,
        status, last_ok_at, fetched_at, error_reason, record_count, robots_or_access_note
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        category = excluded.category,
        format = excluded.format,
        access_method = excluded.access_method,
        cadence = excluded.cadence,
        source_url = excluded.source_url,
        status = excluded.status,
        last_ok_at = COALESCE(excluded.last_ok_at, sources.last_ok_at),
        fetched_at = excluded.fetched_at,
        error_reason = excluded.error_reason,
        record_count = excluded.record_count,
        robots_or_access_note = excluded.robots_or_access_note`,
      [
        src.id,
        src.name,
        src.category,
        src.format,
        src.access_method,
        src.cadence,
        src.source_url,
        src.status,
        lastOkAt,
        src.fetched_at || null,
        src.error_reason || null,
        recordCount,
        src.robots_or_access_note || null,
      ]
    );
  }

  upsertSignal(sig) {
    this.run(
      `INSERT INTO signals (
        id, corridor_or_scope, origin, destination, signal_type,
        value, unit, normalized_value, normalized_unit, observed_at,
        cadence, tier, confidence_note, source_id, source_url,
        fetched_at, conflict_group_id, is_outlier, raw_snapshot_path
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        corridor_or_scope = excluded.corridor_or_scope,
        origin = excluded.origin,
        destination = excluded.destination,
        signal_type = excluded.signal_type,
        value = excluded.value,
        unit = excluded.unit,
        normalized_value = excluded.normalized_value,
        normalized_unit = excluded.normalized_unit,
        observed_at = excluded.observed_at,
        cadence = excluded.cadence,
        tier = excluded.tier,
        confidence_note = excluded.confidence_note,
        source_id = excluded.source_id,
        source_url = excluded.source_url,
        fetched_at = excluded.fetched_at,
        conflict_group_id = excluded.conflict_group_id,
        is_outlier = excluded.is_outlier,
        raw_snapshot_path = excluded.raw_snapshot_path`,
      [
        sig.id,
        sig.corridor_or_scope,
        sig.origin || null,
        sig.destination || null,
        sig.signal_type,
        sig.value === undefined ? null : sig.value,
        sig.unit,
        sig.normalized_value === undefined ? null : sig.normalized_value,
        sig.normalized_unit,
        sig.observed_at || null,
        sig.cadence,
        sig.tier,
        sig.confidence_note || null,
        sig.source_id,
        sig.source_url,
        sig.fetched_at,
        sig.conflict_group_id || null,
        sig.is_outlier ? 1 : 0,
        sig.raw_snapshot_path || null,
      ]
    );
  }

  replaceConflicts(conflicts) {
    this.run('DELETE FROM conflicts');
    for (const c of conflicts) {
      this.run(
        `INSERT INTO conflicts (
          conflict_group_id, scope_key, observed_at,
          signal_a_id, signal_b_id, delta_abs, delta_pct, resolution_note
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          c.conflict_group_id,
          c.scope_key,
          c.observed_at,
          c.signal_a_id,
          c.signal_b_id,
          c.delta_abs,
          c.delta_pct,
          c.resolution_note || null,
        ]
      );
    }
  }

  insertIngestionRun(run) {
    this.run(
      `INSERT INTO ingestion_runs (
        run_id, started_at, finished_at, trigger_type,
        sources_ok, sources_failed, records_upserted, ai_tokens_est, ai_cost_usd_est
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        run.run_id,
        run.started_at,
        run.finished_at || null,
        run.trigger_type,
        run.sources_ok || 0,
        run.sources_failed || 0,
        run.records_upserted || 0,
        run.ai_tokens_est || 0,
        run.ai_cost_usd_est || 0,
      ]
    );
  }

  insertAiQuery(q) {
    this.run(
      `INSERT INTO ai_queries (
        id, question, intent, mode, answer_text, citations_json,
        sql_rows_checked, verification_passed, verification_note,
        ai_tokens_est, ai_cost_usd_est, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        q.id,
        q.question,
        q.intent,
        q.mode,
        q.answer_text,
        JSON.stringify(q.citations || []),
        q.sql_rows_checked || 0,
        q.verification_passed ? 1 : 0,
        q.verification_note || null,
        q.ai_tokens_est || 0,
        q.ai_cost_usd_est || 0,
        q.created_at,
      ]
    );
  }

  close() {
    this.db.close();
  }
}
