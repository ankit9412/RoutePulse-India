import { safeFetch } from './http.js';

/**
 * Optional real connector for India retail diesel prices via data.gov.in OGD API.
 * Strictly NO fabricated diesel numbers when API key/resource ID is unconfigured or blocked.
 */
export async function fetchOgdIndiaDiesel(sourceConfig, { fetchImpl = safeFetch, fetchedAt = new Date() } = {}) {
  const apiKey = (process.env.DATA_GOV_IN_API_KEY || '').trim();
  const resourceId = (process.env.DATA_GOV_IN_DIESEL_RESOURCE_ID || '').trim();

  if (!apiKey || !resourceId) {
    return {
      status: 'blocked',
      error_reason:
        'DATA_GOV_IN_API_KEY or DATA_GOV_IN_DIESEL_RESOURCE_ID not set. Zero mock fallback emitted; diesel retail slot marked missing.',
      raw_payload: null,
      raw_ext: 'json',
      signals: [
        {
          id: 'missing_ogd_india_diesel',
          corridor_or_scope: 'All-India',
          origin: 'All-India',
          destination: 'All-India',
          signal_type: 'fuel',
          value: null,
          unit: 'INR/L',
          observed_at: fetchedAt.toISOString().slice(0, 10),
          cadence: 'daily',
          tier: 'missing',
          confidence_note:
            'Missing retail INR/L diesel price: requires free data.gov.in API key & resource ID. Brent Crude USD/bbl is surfaced separately as a reported upstream cost-push cue.',
          source_id: sourceConfig.id,
          source_url: sourceConfig.source_url,
          fetched_at: fetchedAt.toISOString(),
        },
      ],
    };
  }

  const url = `https://api.data.gov.in/resource/${encodeURIComponent(resourceId)}?api-key=${encodeURIComponent(apiKey)}&format=json&limit=20`;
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
      error_reason: 'Malformed JSON from data.gov.in',
      raw_payload: res.body,
      raw_ext: 'json',
      signals: [],
    };
  }

  const records = Array.isArray(json?.records) ? json.records : [];
  const signals = [];
  for (const r of records) {
    const city = String(r.city || r.state || 'All-India').trim();
    const rawPrice = r.diesel_price ?? r.price ?? r.rate;
    const price = Number(rawPrice);
    if (!Number.isFinite(price) || price <= 0) continue;
    const obsDate = String(r.date || r.updated_date || fetchedAt.toISOString().slice(0, 10)).slice(0, 10);
    signals.push({
      id: `ogd_diesel_${city.replace(/[^a-zA-Z0-9]/g, '_')}_${obsDate}`,
      corridor_or_scope: city === 'All-India' ? 'All-India' : `City:${city}`,
      origin: city,
      destination: city,
      signal_type: 'fuel',
      value: price,
      unit: 'INR/L',
      observed_at: obsDate,
      cadence: 'daily',
      tier: 'reported',
      confidence_note: `Reported retail diesel price from data.gov.in OGD API (${city}).`,
      source_id: sourceConfig.id,
      source_url: sourceConfig.source_url,
      fetched_at: fetchedAt.toISOString(),
    });
  }

  if (signals.length === 0) {
    return {
      status: 'error',
      error_reason: 'data.gov.in resource returned 0 parseable diesel price records (verify resource schema)',
      raw_payload: json,
      raw_ext: 'json',
      signals: [],
    };
  }

  return {
    status: 'ok',
    error_reason: null,
    raw_payload: json,
    raw_ext: 'json',
    signals,
  };
}
