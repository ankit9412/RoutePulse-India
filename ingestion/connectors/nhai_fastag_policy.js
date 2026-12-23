import { safeFetch } from './http.js';

/**
 * Checks public NHAI/PIB endpoint availability for toll & FASTag policy updates.
 * Does NOT bypass anti-bot controls or fabricate toll rate hike events.
 */
export async function fetchNhaiFastagPolicy(sourceConfig, { fetchImpl = safeFetch, fetchedAt = new Date() } = {}) {
  const res = await fetchImpl(sourceConfig.source_url, {
    accept: 'application/rss+xml,application/xml,text/html;q=0.9,*/*;q=0.8',
    timeoutMs: 6000,
  });

  if (!res.ok) {
    return {
      status: res.status === 'blocked' ? 'blocked' : 'error',
      error_reason: `NHAI policy endpoint unreachable (${res.errorReason}). No toll hikes fabricated.`,
      raw_payload: null,
      raw_ext: 'json',
      signals: [
        {
          id: 'missing_nhai_toll_policy',
          corridor_or_scope: 'All-India',
          origin: 'All-India',
          destination: 'All-India',
          signal_type: 'toll_policy',
          value: null,
          unit: 'index',
          observed_at: fetchedAt.toISOString().slice(0, 10),
          cadence: 'event',
          tier: 'missing',
          confidence_note: `NHAI toll/FASTag automated check failed (${res.errorReason}). Tracked honestly as missing until verified manual/RSS parser feed is connected.`,
          source_id: sourceConfig.id,
          source_url: sourceConfig.source_url,
          fetched_at: fetchedAt.toISOString(),
        },
      ],
    };
  }

  // If HTML returned, note honestly that structured toll-revision parsing is unavailable (avoid guessing numbers from HTML).
  return {
    status: 'stale',
    error_reason: 'Public homepage reachable, but no structured machine-readable toll-rate revision JSON/RSS feed exposed; manual review required.',
    raw_payload: { checked_at: fetchedAt.toISOString(), http_status: res.httpStatus, bytes: res.body?.length || 0 },
    raw_ext: 'json',
    signals: [
      {
        id: 'missing_nhai_toll_policy',
        corridor_or_scope: 'All-India',
        origin: 'All-India',
        destination: 'All-India',
        signal_type: 'toll_policy',
        value: null,
        unit: 'index',
        observed_at: fetchedAt.toISOString().slice(0, 10),
        cadence: 'event',
        tier: 'missing',
        confidence_note: 'NHAI site returned HTML without structured toll-fee delta feed. No toll hike percentage fabricated.',
        source_id: sourceConfig.id,
        source_url: sourceConfig.source_url,
        fetched_at: fetchedAt.toISOString(),
      },
    ],
  };
}
