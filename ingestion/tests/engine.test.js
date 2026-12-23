import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSignalValue, computeWeatherDisruptionIndex } from '../normalizer.js';
import { validateSignalRecord, flagOutliers } from '../sanity.js';
import { detectConflicts } from '../conflict.js';
import { runIngestion, registerConfiguredSources, loadOfflineFixtures } from '../runner.js';
import { Database } from '../../apps/api/src/db.js';

test('normalizer converts INR/trip to INR/MT-km deterministically', () => {
  const res = normalizeSignalValue({
    signal_type: 'freight_rate',
    value: 64000,
    unit: 'INR/trip',
    distance_km: 1000,
    payload_mt: 16,
  });
  assert.equal(res.error, null);
  assert.equal(res.normalized_unit, 'INR/MT-km');
  assert.equal(res.normalized_value, 4);
  assert.match(res.conversion_note, /1000 km/);
});

test('normalizer rejects NaN values instead of coercing to 0', () => {
  const res = normalizeSignalValue({
    signal_type: 'fuel',
    value: 'not-a-number',
    unit: 'Rs/L',
  });
  assert.equal(res.normalized_value, null);
  assert.ok(res.error);
});

test('normalizer computes bounded weather disruption index', () => {
  assert.equal(computeWeatherDisruptionIndex(0, 10), 0);
  assert.equal(computeWeatherDisruptionIndex(100, 90), 100);
  const mid = computeWeatherDisruptionIndex(35, 20);
  assert.equal(mid, 35);
});

test('sanity rejects negative freight rates and warns on stale timestamps', () => {
  const neg = validateSignalRecord({
    source_id: 's1',
    corridor_or_scope: 'Mumbai-Delhi',
    signal_type: 'freight_rate',
    value: -500,
    unit: 'INR/trip',
    tier: 'reported',
    cadence: 'daily',
    observed_at: '2026-12-10',
  }, { now: new Date('2026-12-15T00:00:00Z') });
  assert.equal(neg.valid, false);
  assert.ok(neg.errors.some((e) => /Negative value rejected/.test(e)));

  const stale = validateSignalRecord({
    source_id: 's1',
    corridor_or_scope: 'All-India',
    signal_type: 'fuel',
    value: 75.5,
    unit: 'USD/bbl',
    tier: 'reported',
    cadence: 'daily',
    observed_at: '2026-11-01',
  }, { expectedMaxLagDays: 10, now: new Date('2026-12-15T00:00:00Z') });
  assert.equal(stale.valid, true);
  assert.ok(stale.warnings.some((w) => /Stale observation/.test(w)));
});

test('outlier flagger tags extreme spike without deleting the row', () => {
  const sample = [100, 101, 99, 102, 100, 98, 195].map((v, idx) => ({
    id: `sig_${idx}`,
    corridor_or_scope: 'Mumbai-Delhi',
    signal_type: 'freight_rate',
    normalized_value: v,
    normalized_unit: 'INR/MT-km',
    tier: 'proxy',
    confidence_note: 'test',
  }));
  const flagged = flagOutliers(sample);
  assert.equal(flagged.length, 7);
  assert.equal(flagged[6].is_outlier, 1);
  assert.match(flagged[6].confidence_note, /Outlier flagged/);
  assert.equal(flagged[0].is_outlier, 0);
});

test('conflict detector preserves both records and calculates exact spread', () => {
  const inputs = [
    {
      id: 'a1',
      source_id: 'frankfurter_usd_inr',
      corridor_or_scope: 'All-India',
      signal_type: 'macro_index',
      normalized_value: 84.50,
      normalized_unit: 'INR/USD',
      observed_at: '2026-12-15',
      tier: 'reported',
    },
    {
      id: 'b1',
      source_id: 'open_er_usd_inr',
      corridor_or_scope: 'All-India',
      signal_type: 'macro_index',
      normalized_value: 84.75,
      normalized_unit: 'INR/USD',
      observed_at: '2026-12-15',
      tier: 'reported',
    },
  ];
  const { signals, conflicts } = detectConflicts(inputs);
  assert.equal(signals.length, 2);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].delta_abs, 0.25);
  assert.ok(conflicts[0].delta_pct > 0.29 && conflicts[0].delta_pct < 0.30);
  assert.equal(signals[0].conflict_group_id, conflicts[0].conflict_group_id);
  assert.equal(signals[1].conflict_group_id, conflicts[0].conflict_group_id);
  assert.match(conflicts[0].resolution_note, /no silent averaging/);
});

test('no mock fallback when connector fails and good data is preserved', async () => {
  const db = await Database.open(':memory:');
  try {
    registerConfiguredSources(db);
    // First run succeeds for fred_brent_crude
    const goodConnectors = {
      fred_brent_crude: async (src) => ({
        status: 'ok',
        error_reason: null,
        raw_payload: null,
        signals: [{
          id: 'fred_brent_2026-12-10',
          corridor_or_scope: 'All-India',
          origin: 'Global',
          destination: 'India-Import',
          signal_type: 'fuel',
          value: 74.2,
          unit: 'USD/bbl',
          observed_at: '2026-12-10',
          cadence: 'daily',
          tier: 'reported',
          confidence_note: 'ok test',
          source_id: src.id,
          source_url: src.source_url,
          fetched_at: '2026-12-15T00:00:00Z',
        }],
      }),
    };
    await runIngestion(db, { connectors: goodConnectors, writeSnapshots: false, now: new Date('2026-12-15T00:00:00Z') });
    assert.equal(db.all("SELECT * FROM signals WHERE source_id = 'fred_brent_crude'").length, 1);

    // Second run fails for fred_brent_crude — must NOT wipe prior good row or fabricate fake row
    const failingConnectors = {
      fred_brent_crude: async () => ({
        status: 'blocked',
        error_reason: 'HTTP 403 Forbidden',
        raw_payload: null,
        signals: [],
      }),
    };
    await runIngestion(db, { connectors: failingConnectors, writeSnapshots: false, now: new Date('2026-12-15T01:00:00Z') });
    const rowsAfter = db.all("SELECT * FROM signals WHERE source_id = 'fred_brent_crude'");
    assert.equal(rowsAfter.length, 1);
    assert.equal(rowsAfter[0].value, 74.2);

    const srcRow = db.get("SELECT * FROM sources WHERE id = 'fred_brent_crude'");
    assert.equal(srcRow.status, 'blocked');
    assert.ok(srcRow.last_ok_at); // Prior good timestamp retained
    assert.match(srcRow.error_reason, /403/);
  } finally {
    db.close();
  }
});

test('explicit offline fixture loads with conflict and outlier detected', async () => {
  const db = await Database.open(':memory:');
  try {
    registerConfiguredSources(db);
    const res = loadOfflineFixtures(db);
    assert.ok(res.signalsCount >= 8);
    assert.ok(res.conflictsCount >= 1);
    const outliers = db.all('SELECT * FROM signals WHERE is_outlier = 1');
    assert.ok(outliers.length >= 1);
    const fixtureNotes = db.all("SELECT confidence_note FROM signals WHERE source_id LIKE 'fixture_offline_%'");
    assert.ok(fixtureNotes.every((r) => String(r.confidence_note).includes('[FIXTURE_OFFLINE]')));
  } finally {
    db.close();
  }
});

test('commodity_price outlier detection does not compare incompatible crops', () => {
  const crops = [
    { id: 'c1', corridor_or_scope: 'All-India', destination: 'Paddy', signal_type: 'commodity_price', normalized_value: 2200, normalized_unit: 'INR/quintal', tier: 'reported' },
    { id: 'c2', corridor_or_scope: 'All-India', destination: 'Wheat', signal_type: 'commodity_price', normalized_value: 2500, normalized_unit: 'INR/quintal', tier: 'reported' },
    { id: 'c3', corridor_or_scope: 'All-India', destination: 'Maize', signal_type: 'commodity_price', normalized_value: 2100, normalized_unit: 'INR/quintal', tier: 'reported' },
    { id: 'c4', corridor_or_scope: 'All-India', destination: 'Garlic', signal_type: 'commodity_price', normalized_value: 18500, normalized_unit: 'INR/quintal', tier: 'reported' },
  ];
  const flagged = flagOutliers(crops);
  assert.ok(flagged.every((r) => r.is_outlier === 0));
});
