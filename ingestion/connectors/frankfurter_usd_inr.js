import { safeFetch, isoDateOffsetDays } from './http.js';

/**
 * Fetches real daily USD/INR reference FX rates from ECB-backed Frankfurter API.
 * Used for landed-fuel cost context AND cross-source FX conflict detection against open.er-api.com.
 */
export async function fetchFrankfurterUsdInr(sourceConfig, { fetchImpl = safeFetch, fetchedAt = new Date() } = {}) {
  const start = isoDateOffsetDays(-90);
  const end = isoDateOffsetDays(0);
  const url = `https://api.frankfurter.app/${start}..${end}?from=USD&to=INR`;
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
      error_reason: 'Malformed JSON from Frankfurter API',
      raw_payload: res.body,
      raw_ext: 'json',
      signals: [],
    };
  }

  const rates = json?.rates || {};
  const entries = Object.entries(rates)
    .map(([date, obj]) => ({ date, value: Number(obj?.INR) }))
    .filter((r) => Number.isFinite(r.value) && r.value > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  if (entries.length === 0) {
    return {
      status: 'error',
      error_reason: 'No INR rates returned by Frankfurter API',
      raw_payload: json,
      raw_ext: 'json',
      signals: [],
    };
  }

  const signals = entries.map((r) => ({
    id: `ecb_usdinr_${r.date}`,
    corridor_or_scope: 'All-India',
    origin: 'Global',
    destination: 'All-India',
    signal_type: 'macro_index',
    value: r.value,
    unit: 'INR/USD',
    observed_at: r.date,
    cadence: 'daily',
    tier: 'reported',
    confidence_note: 'ECB official daily reference rate (affects INR cost of imported crude & spares).',
    source_id: sourceConfig.id,
    source_url: url,
    fetched_at: fetchedAt.toISOString(),
  }));

  return {
    status: 'ok',
    error_reason: null,
    raw_payload: json,
    raw_ext: 'json',
    signals,
  };
}
