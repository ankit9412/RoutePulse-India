import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Database } from '../apps/api/src/db.js';
import { runIngestion, loadOfflineFixtures, registerConfiguredSources } from './runner.js';

// Load root .env if present (Node 22 native loadEnvFile, zero extra deps)
const envPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../.env');
if (fs.existsSync(envPath) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envPath);
}

const args = process.argv.slice(2);
const useFixtures = args.includes('--fixtures');

const db = await Database.open();
try {
  registerConfiguredSources(db);
  if (useFixtures) {
    console.warn('[RoutePulse] Loading EXPLICIT fixture_offline dataset (NOT live data)...');
    const res = loadOfflineFixtures(db);
    console.log('[RoutePulse] Fixture load complete:', res);
  } else {
    console.log('[RoutePulse] Running live public-source ingestion...');
    const summary = await runIngestion(db, { triggerType: 'cli' });
    console.log(JSON.stringify(summary, null, 2));
  }
} finally {
  db.close();
}
