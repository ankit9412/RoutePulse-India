import { safeFetch } from './http.js';

/**
 * Fetches real daily Brent Crude spot prices (USD/bbl) from St. Louis Fed FRED public CSV export.
 * No API key required. Zero mock fallback on failure.
 */
export async function fetchFredBrentCrude(sourceConfig, { fetchImpl = safeFetch, fetchedAt = new Date() } = {}) {
  const url = sourceConfig.source_url;
  const res = await fetchImpl(url, { accept: 'text/csv,text/plain;q=0.9,*/*;q=0.8' });

  if (!res.ok) {
    return {
      status: res.status,
      error_reason: res.errorReason,
      raw_payload: null,
      raw_ext: 'csv',
      signals: [],
    };
  }

  const lines = String(res.body || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2 || !lines[0].toLowerCase().includes('observation_date') && !lines[0].toLowerCase().includes('date')) {
    return {
      status: 'error',
      error_reason: 'Unexpected CSV header from FRED endpoint',
      raw_payload: res.body,
      raw_ext: 'csv',
      signals: [],
    };
  }

  // Keep the most recent 60 valid observations to keep the dashboard crisp and fast
  const parsed = [];
  for (let i = 1; i < lines.length; i += 1) {
    const [dateStr, valStr] = lines[i].split(',');
    if (!dateStr || !valStr || valStr === '.') continue;
    const num = Number(valStr);
    if (!Number.isFinite(num) || num <= 0) continue;
    parsed.push({ date: dateStr.trim(), value: num });
  }

  const recent = parsed.slice(-60);
  if (recent.length === 0) {
    return {
      status: 'error',
      error_reason: 'No valid numeric Brent crude observations found in CSV',
      raw_payload: res.body,
      raw_ext: 'csv',
      signals: [],
    };
  }

  const signals = recent.map((row) => ({
    id: `fred_brent_${row.date}`,
    corridor_or_scope: 'All-India',
    origin: 'Global',
    destination: 'India-Import',
    signal_type: 'fuel',
    value: row.value,
    unit: 'USD/bbl',
    observed_at: row.date,
    cadence: 'daily',
    tier: 'reported',
    confidence_note: 'Direct reported Brent Crude Europe spot price (leading cost-push driver for Indian diesel freight).',
    source_id: sourceConfig.id,
    source_url: url,
    fetched_at: fetchedAt.toISOString(),
  }));

  return {
    status: 'ok',
    error_reason: null,
    raw_payload: lines.slice(0, 1).concat(lines.slice(-90)).join('\n'),
    raw_ext: 'csv',
    signals,
  };
}
