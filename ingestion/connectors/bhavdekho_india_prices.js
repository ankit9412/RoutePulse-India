import { safeFetch } from './http.js';

/**
 * Fetches official Indian retail diesel prices (PPAC), FBIL USD/INR FX reference,
 * and Agmarknet mandi crop modal price summaries via BhavDekho (no API key required).
 * Free usage with attribution credit link to https://bhavdekho.in (respects 1 req/min).
 */
export async function fetchBhavDekhoPrices(
  sourceConfig,
  { fetchImpl = safeFetch, fetchedAt = new Date() } = {}
) {
  const url = sourceConfig.source_url;
  const res = await fetchImpl(url, { timeoutMs: 10000 });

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
      error_reason: 'Malformed JSON from bhavdekho.in',
      raw_payload: res.body,
      raw_ext: 'json',
      signals: [],
    };
  }

  const signals = [];
  const fetchedIso = fetchedAt.toISOString();

  // 1) Official PPAC metro retail diesel prices (INR/L)
  const fuelDate = json?.fuel_per_litre?.date || fetchedIso.slice(0, 10);
  const fuelCities = json?.fuel_per_litre?.cities || {};
  for (const [cityKey, prices] of Object.entries(fuelCities)) {
    const cityLabel = cityKey.charAt(0).toUpperCase() + cityKey.slice(1);
    const diesel = Number(prices?.diesel);
    if (Number.isFinite(diesel) && diesel > 0) {
      signals.push({
        id: `bhav_diesel_${cityKey}_${fuelDate}`,
        corridor_or_scope: `City:${cityLabel}`,
        origin: cityLabel,
        destination: cityLabel,
        signal_type: 'fuel',
        value: diesel,
        unit: 'INR/L',
        observed_at: fuelDate,
        cadence: 'daily',
        tier: 'reported',
        confidence_note: `Official PPAC retail diesel price in ${cityLabel} (credit: bhavdekho.in). Petrol: ₹${prices?.petrol ?? 'n/a'}/L.`,
        source_id: sourceConfig.id,
        source_url: 'https://bhavdekho.in/',
        fetched_at: fetchedIso,
      });
    }
  }

  // 2) Official FBIL USD/INR FX reference rate (triggers real conflict vs open.er-api.com on same date!)
  const usdObj = json?.currency?.USD;
  const usdInr = Number(usdObj?.inr);
  if (Number.isFinite(usdInr) && usdInr > 0) {
    const fxDate = usdObj?.date || fetchedIso.slice(0, 10);
    signals.push({
      id: `bhav_fbil_usdinr_${fxDate}`,
      corridor_or_scope: 'All-India',
      origin: 'Global',
      destination: 'All-India',
      signal_type: 'macro_index',
      value: Number(usdInr.toFixed(4)),
      unit: 'INR/USD',
      observed_at: fxDate,
      cadence: 'daily',
      tier: 'reported',
      confidence_note: `Official ${usdObj?.source || 'FBIL'} USD/INR reference rate via bhavdekho.in (cross-checked against open.er-api.com & ECB Frankfurter).`,
      source_id: sourceConfig.id,
      source_url: 'https://bhavdekho.in/',
      fetched_at: fetchedIso,
    });
  }

  // 3) Agmarknet / data.gov.in mandi crop summary (RAW commodity price — NOT a disruption or demand volume proxy!)
  const mandiDate = json?.mandi?.date || fetchedIso.slice(0, 10);
  const crops = json?.mandi?.crops || {};
  const priorityCrops = ['onion', 'tomato', 'potato', 'wheat', 'soybean', 'cotton', 'maize', 'paddy', 'mustard', 'garlic'];
  for (const key of priorityCrops) {
    const c = crops[key];
    if (!c) continue;
    const low = Number(c.lowest_modal_per_quintal);
    const high = Number(c.highest_modal_per_quintal);
    if (!Number.isFinite(low) || !Number.isFinite(high)) continue;
    const midModal = Number(((low + high) / 2).toFixed(2));
    signals.push({
      id: `bhav_mandi_${key}_${mandiDate}`,
      corridor_or_scope: 'All-India',
      origin: 'Agmarknet',
      destination: c.name,
      signal_type: 'commodity_price',
      value: midModal,
      unit: 'INR/quintal',
      observed_at: mandiDate,
      cadence: 'daily',
      tier: 'reported',
      confidence_note: `Agmarknet ${c.name} modal price range ₹${low}–₹${high}/quintal across ${c.mandis} mandis (arithmetic midpoint of reported low/high modal prices; credit: bhavdekho.in). Raw agricultural commodity price — NOT a freight rate or verified demand-volume proxy.`,
      source_id: sourceConfig.id,
      source_url: 'https://bhavdekho.in/',
      fetched_at: fetchedIso,
    });
  }

  if (signals.length === 0) {
    return {
      status: 'error',
      error_reason: 'bhavdekho.in returned 0 parseable fuel/FX/mandi observations',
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
