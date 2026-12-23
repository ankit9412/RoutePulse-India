import { safeFetch } from './http.js';

/**
 * Fetches live USD/INR from Fawaz Ahmed's public CDN currency API (no API key).
 * Intentionally paired with ECB Frankfurter & Open Exchange Rates to detect real
 * cross-source FX spreads in the Conflict Inspector.
 */
export async function fetchFawazUsdInr(sourceConfig, { fetchImpl = safeFetch, fetchedAt = new Date() } = {}) {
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
      error_reason: 'Malformed JSON from currency-api CDN',
      raw_payload: res.body,
      raw_ext: 'json',
      signals: [],
    };
  }

  const inrRate = Number(json?.usd?.inr);
  if (!Number.isFinite(inrRate) || inrRate <= 0) {
    return {
      status: 'error',
      error_reason: 'Missing or invalid usd.inr value in currency-api payload',
      raw_payload: json,
      raw_ext: 'json',
      signals: [],
    };
  }

  const obsDate = /^\d{4}-\d{2}-\d{2}$/.test(String(json?.date || ''))
    ? String(json.date)
    : fetchedAt.toISOString().slice(0, 10);

  return {
    status: 'ok',
    error_reason: null,
    raw_payload: json,
    raw_ext: 'json',
    signals: [
      {
        id: `fawaz_usdinr_${obsDate}`,
        corridor_or_scope: 'All-India',
        origin: 'Global',
        destination: 'All-India',
        signal_type: 'macro_index',
        value: Number(inrRate.toFixed(4)),
        unit: 'INR/USD',
        observed_at: obsDate,
        cadence: 'daily',
        tier: 'reported',
        confidence_note: 'Daily open currency-api USD/INR quote (cross-checked against open.er-api.com & ECB Frankfurter).',
        source_id: sourceConfig.id,
        source_url: url,
        fetched_at: fetchedAt.toISOString(),
      },
    ],
  };
}
