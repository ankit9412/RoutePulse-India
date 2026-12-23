import { safeFetch } from './http.js';

const INDICATORS = [
  {
    code: 'FP.CPI.TOTL.ZG',
    idPrefix: 'wb_cpi',
    unit: '%',
    note: 'World Bank India annual CPI inflation (%) — macro cost-push context (annual lag noted explicitly).',
  },
  {
    code: 'NY.GDP.MKTP.KD.ZG',
    idPrefix: 'wb_gdp',
    unit: '%',
    note: 'World Bank India annual real GDP growth (%) — aggregate freight demand proxy.',
  },
  {
    code: 'LP.LPI.OVRL.XQ',
    idPrefix: 'wb_lpi',
    unit: 'score_1_5',
    note: 'World Bank Logistics Performance Index for India (1–5 scale, periodic survey).',
  },
  {
    code: 'NV.IND.MANF.KD.ZG',
    idPrefix: 'wb_mfg',
    unit: '%',
    note: 'World Bank India Manufacturing value-added annual growth (%) — industrial freight demand proxy.',
  },
];

/**
 * Fetches official India macroeconomic & logistics indicators from World Bank Open Data API v2.
 * No API key required. Dates use real year-end observation dates so lag is surfaced honestly.
 */
export async function fetchWorldBankIndiaMacro(sourceConfig, { fetchImpl = safeFetch, fetchedAt = new Date() } = {}) {
  const signals = [];
  const rawPayloads = {};
  let errors = [];

  for (const ind of INDICATORS) {
    const url = `https://api.worldbank.org/v2/country/IND/indicator/${ind.code}?format=json&per_page=10`;
    const res = await fetchImpl(url);
    if (!res.ok) {
      errors.push(`${ind.code}: ${res.errorReason}`);
      continue;
    }

    let json;
    try {
      json = JSON.parse(res.body);
    } catch {
      errors.push(`${ind.code}: Malformed JSON`);
      continue;
    }

    rawPayloads[ind.code] = json;
    const rows = Array.isArray(json) && Array.isArray(json[1]) ? json[1] : [];
    for (const row of rows) {
      if (row?.value === null || row?.value === undefined) continue;
      const num = Number(row.value);
      if (!Number.isFinite(num)) continue;
      const year = String(row.date || '').trim();
      if (!/^\d{4}$/.test(year)) continue;
      // Only include up to current year - 0
      const observedAt = `${year}-12-31`;
      if (new Date(`${observedAt}T00:00:00Z`) > fetchedAt) continue;
      signals.push({
        id: `${ind.idPrefix}_${year}`,
        corridor_or_scope: 'All-India',
        origin: 'All-India',
        destination: 'All-India',
        signal_type: 'macro_index',
        value: Number(num.toFixed(3)),
        unit: ind.unit,
        observed_at: observedAt,
        cadence: 'quarterly',
        tier: 'reported',
        confidence_note: `${ind.note} Source series published annually (mapped to year-end ${observedAt}).`,
        source_id: sourceConfig.id,
        source_url: url,
        fetched_at: fetchedAt.toISOString(),
      });
    }
  }

  if (signals.length === 0) {
    return {
      status: 'error',
      error_reason: errors.join('; ') || 'No World Bank India observations available',
      raw_payload: null,
      raw_ext: 'json',
      signals: [],
    };
  }

  return {
    status: errors.length > 0 ? 'stale' : 'ok',
    error_reason: errors.length > 0 ? `Partial indicator fetch: ${errors.join('; ')}` : null,
    raw_payload: rawPayloads,
    raw_ext: 'json',
    signals,
  };
}
