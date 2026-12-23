import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { Database } from './db.js';
import { createApiRouter } from './routes/api.js';
import {
  registerConfiguredSources,
  runIngestion,
  loadOfflineFixtures,
} from '../../../ingestion/runner.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export function createApp(db, options = {}) {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  const rawOrigins = (process.env.CORS_ORIGIN || process.env.ALLOWED_ORIGINS || '').trim();
  const isProd = process.env.NODE_ENV === 'production';

  if (isProd && (!rawOrigins || rawOrigins === '*')) {
    console.warn(
      '[RoutePulse Security] CORS_ORIGIN is unset or wildcard "*" in production. Using scoped project Vercel allowlist.'
    );
  }

  const configuredList = rawOrigins && rawOrigins !== '*'
    ? rawOrigins
        .split(',')
        .map((s) => s.trim().replace(/\/$/, ''))
        .filter(Boolean)
    : [];

  // Default exact origins for local dev + this project's Vercel deployments (never wildcards like *.vercel.app)
  const defaultOrigins = new Set([
    'https://routepulse-india-live-9412.vercel.app',
    'https://routepulse-india-live9412.vercel.app',
    'https://web-git-main-ankit-kumars-projects-393b7953.vercel.app',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
  ]);
  const projectVercelPreviewRegex = /^https:\/\/[a-z0-9-]+-ankit-kumars-projects-393b7953\.vercel\.app$/i;

  const isOriginAllowed = (origin) => {
    if (!origin) return true; // Non-browser requests (health checks, curl, server-to-server)
    const normalized = origin.replace(/\/$/, '');
    if (rawOrigins === '*') return true;
    if (configuredList.includes(normalized)) return true;
    if (defaultOrigins.has(normalized)) return true;
    if (projectVercelPreviewRegex.test(normalized)) return true;
    return false;
  };

  const corsOptions = {
    origin(origin, callback) {
      if (isOriginAllowed(origin)) return callback(null, true);
      return callback(new Error(`Origin ${origin} not allowed by CORS_ORIGIN policy`));
    },
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    credentials: false,
    maxAge: 600,
    optionsSuccessStatus: 204,
  };

  app.use(cors(corsOptions));
  app.options('*', cors(corsOptions));

  // Return clean 403 JSON when CORS rejects a disallowed browser origin
  app.use((err, _req, res, next) => {
    if (err && /not allowed by CORS_ORIGIN/i.test(err.message)) {
      return res.status(403).json({ status: 'forbidden', message: err.message });
    }
    return next(err);
  });

  // Public read-only demo banner header (no auth wall)
  app.use((_req, res, next) => {
    res.setHeader('X-RoutePulse-Integrity', 'zero-fabricated-data');
    res.setHeader('X-RoutePulse-Access', 'public-read-only');
    next();
  });

  app.use('/api', createApiRouter(db, options));

  // Serve built React frontend if available (single-service deploy convenience)
  const webDist = path.join(ROOT_DIR, 'apps/web/dist');
  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) return next();
      return res.sendFile(path.join(webDist, 'index.html'));
    });
  }

  return app;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const port = Number(process.env.PORT || 4000);
  const db = await Database.open();
  registerConfiguredSources(db);

  const signalCount = Number(db.get('SELECT COUNT(*) AS cnt FROM signals')?.cnt || 0);
  if (signalCount === 0) {
    if (process.env.ALLOW_OFFLINE_FIXTURES === 'true') {
      console.warn('[RoutePulse] ALLOW_OFFLINE_FIXTURES=true — loading explicitly labeled fixture_offline data.');
      loadOfflineFixtures(db);
    } else {
      console.log('[RoutePulse] Empty DB detected — running initial live public-source ingestion...');
      try {
        const res = await runIngestion(db, { triggerType: 'boot' });
        console.log(`[RoutePulse] Boot ingest done: ${res.sources_ok} ok, ${res.sources_failed} failed/blocked, ${res.records_upserted} upserted, ${res.conflicts_detected} conflicts.`);
      } catch (err) {
        console.error('[RoutePulse] Boot ingest warning:', err.message);
      }
    }
  }

  const app = createApp(db);
  app.listen(port, '0.0.0.0', () => {
    console.log(`[RoutePulse India API] listening on http://localhost:${port}`);
  });
}
