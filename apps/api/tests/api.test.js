import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Database } from '../src/db.js';
import { createApp } from '../src/server.js';
import { registerConfiguredSources, loadOfflineFixtures } from '../../../ingestion/runner.js';

async function startTestServer(db, apiOptions = {}) {
  const app = createApp(db, apiOptions);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  return { server, baseUrl };
}

test('API contracts return full provenance, filters, conflicts, and CSV export', async () => {
  const prevAi = process.env.AI_BRIEF_ENABLED;
  process.env.AI_BRIEF_ENABLED = 'false'; // Keep unit tests deterministic & zero-cost (no live LLM calls)
  const db = await Database.open(':memory:');
  registerConfiguredSources(db);
  loadOfflineFixtures(db);

  let refreshCalls = 0;
  const { server, baseUrl } = await startTestServer(db, {
    refreshCooldownMs: 60000,
    runIngestionFn: async () => {
      refreshCalls += 1;
      return { sources_ok: 1, sources_failed: 0, records_upserted: 0 };
    },
  });

  try {
    // Health
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.db_connected, true);
    assert.ok(health.counts.signals >= 8);

    // Overview
    const ovRes = await fetch(`${baseUrl}/api/overview`);
    assert.equal(ovRes.status, 200);
    const ov = await ovRes.json();
    assert.equal(ov.has_offline_fixture, true);
    assert.equal(ov.founder_brief.lines.length, 5);
    assert.equal(ov.founder_brief.verification.mode, 'deterministic_sql_only');

    // Signals filtering
    const sigRes = await fetch(`${baseUrl}/api/signals?corridor=Mumbai-Delhi&include_outliers=false`);
    assert.equal(sigRes.status, 200);
    const sigData = await sigRes.json();
    assert.ok(sigData.count >= 4);
    assert.ok(sigData.signals.every((s) => !s.is_outlier));

    // Corridors
    const corRes = await fetch(`${baseUrl}/api/corridors`);
    assert.equal(corRes.status, 200);
    const corData = await corRes.json();
    assert.ok(corData.corridors.some((c) => c.id === 'Mumbai-Delhi'));

    // Sources status
    const srcRes = await fetch(`${baseUrl}/api/sources/status`);
    assert.equal(srcRes.status, 200);
    const srcData = await srcRes.json();
    assert.ok(srcData.sources.length >= 12);
    assert.match(srcData.no_mock_guarantee, /never fabricates/i);

    // Grounded AI Query Assistant (English + Hinglish)
    const aqRes = await fetch(`${baseUrl}/api/assistant/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'Mumbai-Delhi ka freight rate kyu missing hai?' }),
    });
    assert.equal(aqRes.status, 200);
    const aq = await aqRes.json();
    assert.equal(aq.mode, 'deterministic_sql_grounded');
    assert.equal(aq.verification.passed, true);
    assert.ok(Array.isArray(aq.citations) && aq.citations.length > 0);
    assert.equal(aq.cost.ai_tokens_est, 0);

    const histRes = await fetch(`${baseUrl}/api/assistant/history`);
    assert.equal(histRes.status, 200);
    const hist = await histRes.json();
    assert.equal(hist.totals.count, 1);

    // Conflicts
    const cfRes = await fetch(`${baseUrl}/api/conflicts`);
    assert.equal(cfRes.status, 200);
    const cfData = await cfRes.json();
    assert.ok(cfData.count >= 1);
    assert.ok(cfData.conflicts[0].signal_a);
    assert.ok(cfData.conflicts[0].signal_b);

    // Signals carry enriched source_name & structured conflict metadata
    const allSigRes = await fetch(`${baseUrl}/api/signals?tier=proxy`);
    assert.equal(allSigRes.status, 200);
    const allSig = await allSigRes.json();
    const conflictRow = allSig.signals.find((s) => s.conflict_group_id);
    assert.ok(conflictRow, 'Expected at least one conflicting signal row');
    assert.ok(conflictRow.source_name);
    assert.ok(conflictRow.conflict);
    assert.ok(conflictRow.conflict.peer_source_id);
    assert.ok(typeof conflictRow.conflict.delta_abs === 'number');
    assert.ok(typeof conflictRow.conflict.delta_pct === 'number');

    // CSV export preserves required provenance columns & runs in-memory without temp files
    const csvRes = await fetch(`${baseUrl}/api/export/signals.csv`);
    assert.equal(csvRes.status, 200);
    assert.equal(csvRes.headers.get('x-export-source'), 'in-memory-sqlite');
    const csvText = await csvRes.text();
    const header = csvText.split(/\r?\n/)[0];
    for (const col of ['tier', 'cadence', 'source_url', 'fetched_at', 'conflict_group_id']) {
      assert.ok(header.includes(col), `CSV missing column: ${col}`);
    }

    // Refresh rate limit
    const r1 = await fetch(`${baseUrl}/api/refresh`, { method: 'POST' });
    assert.equal(r1.status, 200);
    assert.equal(refreshCalls, 1);

    const r2 = await fetch(`${baseUrl}/api/refresh`, { method: 'POST' });
    assert.equal(r2.status, 429);
    assert.equal(refreshCalls, 1);
  } finally {
    if (prevAi === undefined) delete process.env.AI_BRIEF_ENABLED;
    else process.env.AI_BRIEF_ENABLED = prevAi;
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});

test('CORS_ORIGIN allowlist allows exact origin and rejects unknown browser origins', async () => {
  const prevOrigin = process.env.CORS_ORIGIN;
  process.env.CORS_ORIGIN = 'https://routepulse-india.vercel.app,http://localhost:5173';
  const db = await Database.open(':memory:');
  registerConfiguredSources(db);
  const { server, baseUrl } = await startTestServer(db);
  try {
    const allowed = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://routepulse-india.vercel.app' },
    });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://routepulse-india.vercel.app');

    const vercelGitMain = await fetch(`${baseUrl}/api/assistant/query`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://web-git-main-ankit-kumars-projects-393b7953.vercel.app',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Content-Type',
      },
    });
    assert.equal(vercelGitMain.status, 204);
    assert.equal(
      vercelGitMain.headers.get('access-control-allow-origin'),
      'https://web-git-main-ankit-kumars-projects-393b7953.vercel.app'
    );

    const customDomain = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://routepulse-india-live-9412.vercel.app' },
    });
    assert.equal(customDomain.status, 200);
    assert.equal(
      customDomain.headers.get('access-control-allow-origin'),
      'https://routepulse-india-live-9412.vercel.app'
    );

    const denied = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://evil-site.example.com' },
    });
    assert.equal(denied.status, 403);
  } finally {
    if (prevOrigin === undefined) delete process.env.CORS_ORIGIN;
    else process.env.CORS_ORIGIN = prevOrigin;
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});
