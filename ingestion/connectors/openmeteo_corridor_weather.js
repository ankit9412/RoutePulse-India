import { safeFetch } from './http.js';
import { computeWeatherDisruptionIndex } from '../normalizer.js';

/**
 * Fetches real daily weather observations (rainfall & peak wind) from Open-Meteo
 * for the midpoint of each tracked Indian national highway freight corridor.
 * Tagged strictly as tier='proxy', signal_type='demand_proxy' (transit disruption cue).
 */
export async function fetchOpenMeteoCorridorWeather(
  sourceConfig,
  { corridors = [], fetchImpl = safeFetch, fetchedAt = new Date() } = {}
) {
  const signals = [];
  const rawPayloads = {};
  let failedCount = 0;
  let lastError = null;

  for (const corridor of corridors) {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${corridor.lat}&longitude=${corridor.lon}` +
      `&daily=precipitation_sum,wind_speed_10m_max&past_days=30&forecast_days=1&timezone=Asia%2FKolkata`;

    const res = await fetchImpl(url);
    if (!res.ok) {
      failedCount += 1;
      lastError = `${corridor.id}: ${res.errorReason}`;
      continue;
    }

    let json;
    try {
      json = JSON.parse(res.body);
    } catch {
      failedCount += 1;
      lastError = `${corridor.id}: Malformed JSON`;
      continue;
    }

    rawPayloads[corridor.id] = json;
    const dates = json?.daily?.time || [];
    const precip = json?.daily?.precipitation_sum || [];
    const wind = json?.daily?.wind_speed_10m_max || [];

    const todayStr = fetchedAt.toISOString().slice(0, 10);
    for (let i = 0; i < dates.length; i += 1) {
      const d = dates[i];
      if (!d || d > todayStr) continue;
      const rain = Number(precip[i] ?? 0);
      const maxWind = Number(wind[i] ?? 0);
      const idx = computeWeatherDisruptionIndex(rain, maxWind);
      signals.push({
        id: `weather_${corridor.id.replace(/[^a-zA-Z0-9]/g, '_')}_${d}`,
        corridor_or_scope: corridor.id,
        origin: corridor.origin,
        destination: corridor.destination,
        signal_type: 'weather_disruption',
        value: idx,
        unit: 'disruption_idx',
        observed_at: d,
        cadence: 'daily',
        tier: 'proxy',
        confidence_note: `Weather transit-disruption proxy at ${corridor.highway} midpoint (${rain.toFixed(1)} mm rain, ${maxWind.toFixed(1)} km/h wind). Formula: min(70, rain/70×70) + min(30, max(0, wind−20)/45×30). Not a freight rate or demand-volume figure.`,
        source_id: sourceConfig.id,
        source_url: url,
        fetched_at: fetchedAt.toISOString(),
      });
    }
  }

  if (signals.length === 0) {
    return {
      status: 'error',
      error_reason: lastError || 'No Open-Meteo corridor weather observations fetched',
      raw_payload: null,
      raw_ext: 'json',
      signals: [],
    };
  }

  return {
    status: failedCount > 0 ? 'stale' : 'ok',
    error_reason: failedCount > 0 ? `Partial fetch (${failedCount}/${corridors.length} corridors failed): ${lastError}` : null,
    raw_payload: rawPayloads,
    raw_ext: 'json',
    signals,
  };
}
