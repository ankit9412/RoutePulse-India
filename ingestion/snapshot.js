import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function resolveSnapshotDir() {
  return path.resolve(ROOT_DIR, process.env.RAW_SNAPSHOT_DIR || 'data/raw');
}

export function snapshotsEnabled() {
  return String(process.env.RAW_SNAPSHOTS_ENABLED ?? 'true').toLowerCase() !== 'false';
}

/**
 * Writes an immutable raw snapshot under data/raw/<source_id>/<timestamp>.<ext>.
 * Skips cleanly when RAW_SNAPSHOTS_ENABLED=false (recommended on ephemeral hosts like Render free tier).
 * Never overwrites an existing file; appends a short counter if called twice in the same millisecond.
 */
export function writeRawSnapshot(sourceId, payload, ext = 'json', fetchedAt = new Date()) {
  if (!snapshotsEnabled()) return null;
  const baseDir = path.join(resolveSnapshotDir(), sourceId.replace(/[^a-zA-Z0-9_-]/g, '_'));
  fs.mkdirSync(baseDir, { recursive: true });

  const ts = fetchedAt.toISOString().replace(/[:.]/g, '-');
  const safeExt = ext === 'csv' ? 'csv' : 'json';
  let filename = `${ts}.${safeExt}`;
  let fullPath = path.join(baseDir, filename);
  let attempt = 1;
  while (fs.existsSync(fullPath)) {
    filename = `${ts}_${attempt}.${safeExt}`;
    fullPath = path.join(baseDir, filename);
    attempt += 1;
  }

  const content =
    typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
  fs.writeFileSync(fullPath, content, { encoding: 'utf8', flag: 'wx' });

  return path.relative(ROOT_DIR, fullPath).replace(/\\/g, '/');
}
