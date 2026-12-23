import { safeFetch } from './http.js';

/**
 * Fetches latest USD/INR mid-market rate from Open Exchange Rates API (open.er-api.com).
 * Intentionally paired with ECB Frankfurter USD/INR on the same observation date
 * to surface genuine inter-source rate spreads in the Conflicts view.
 */
export async function fetchOpenErUsdInr(sourceConfig, { fetchImpl = safeFetch, fetchedAt = new Date() } = {}) {
  const url = sourceConfig.source_url;
  const res = await fetchImpl(url);

  if (!res.ok) {
    return {
      status: res.status,
      error_reason: res.errorReason,
      raw_payload: null,
      raw_ext: 'json',
      signals: [],
    };
  }

  let json;
  try {
    json = JSON.parse(res.body);
  } catch {
    return {
      status: 'error',
      error_reason: 'Malformed JSON from open.er-api.com',
      raw_payload: res.body,
      raw_ext: 'json',
      signals: [],
    };
  }

  const inrRate = Number(json?.rates?.INR);
  if (json?.result !== 'success' || !Number.isFinite(inrRate) || inrRate <= 0) {
    return {
      status: 'error',
      error_reason: 'Unexpected response payload or missing INR rate',
      raw_payload: json,
      raw_ext: 'json',
      signals: [],
    };
  }

  const observedDate = json.time_last_update_unix
    ? new Date(json.time_last_update_unix * 1000).toISOString().slice(0, 10)
    : fetchedAt.toISOString().slice(0, 10);

  return {
    status: 'ok',
    error_reason: null,
    raw_payload: json,
    raw_ext: 'json',
    signals: [
      {
        id: `opener_usdinr_${observedDate}`,
        corridor_or_scope: 'All-India',
        origin: 'Global',
        destination: 'All-India',
        signal_type: 'macro_index',
        value: inrRate,
        unit: 'INR/USD',
        observed_at: observedDate,
        cadence: 'daily',
        tier: 'reported',
        confidence_note: 'Market mid-rate snapshot (paired against ECB reference rate for conflict/spread visibility).',
        source_id: sourceConfig.id,
        source_url: url,
        fetched_at: fetchedAt.toISOString(),
      },
    ],
  };
}
