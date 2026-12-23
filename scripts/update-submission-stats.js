import { Database } from '../apps/api/src/db.js';
import { buildOverview } from '../apps/api/src/analytics.js';

const db = await Database.open();
try {
  const sources = db.all('SELECT id, category, format, access_method, cadence, status, record_count, last_ok_at, error_reason FROM sources ORDER BY id ASC');
  const overview = buildOverview(db);
  const runs = db.all('SELECT * FROM ingestion_runs ORDER BY started_at DESC LIMIT 10');

  console.log('### Auto-Generated Source Health Snapshot');
  console.log(`_Generated at ${new Date().toISOString()}_\n`);
  console.log('| Source ID | Format | Access | Cadence | Status | Rows | Last OK | Notes |');
  console.log('|---|---|---|---|---|---:|---|---|');
  for (const s of sources) {
    console.log(
      `| \`${s.id}\` | ${s.format} | ${s.access_method} | ${s.cadence} | **${s.status}** | ${s.record_count} | ${s.last_ok_at ? s.last_ok_at.slice(0, 16) + 'Z' : '—'} | ${String(s.error_reason || 'OK').replace(/\|/g, '/').slice(0, 110)} |`
    );
  }

  console.log('\n### Auto-Generated 5-Line Founder Update');
  console.log('```text');
  console.log(overview.founder_brief.text);
  console.log('```');

  console.log('\n### Auto-Generated Cost & Verification Summary');
  console.log(`- Mode: \`${overview.founder_brief.verification.mode}\``);
  console.log(`- Total DB rows checked: ${overview.founder_brief.verification.checked_against_db_rows}`);
  console.log(`- Recent ingestion runs logged: ${runs.length}`);
  console.log(`- Estimated AI tokens: ${overview.founder_brief.verification.ai_tokens_est}`);
  console.log(`- Estimated AI cost (USD): $${overview.founder_brief.verification.ai_cost_usd_est.toFixed(4)}`);
} finally {
  db.close();
}
