import { safeFetch } from './http.js';

/**
 * Fetches real road driving distance (km) and estimated travel time (hours)
 * for all 6 Indian freight corridors using the public OSRM demo routing server.
 * Caches cleanly on the corridor record date; zero mock distances on failure.
 */
export async function fetchOsrmCorridorRoutes(
  sourceConfig,
  { corridors = [], fetchImpl = safeFetch, fetchedAt = new Date() } = {}
) {
  const signals = [];
  const rawPayloads = {};
  let failed = 0;
  let lastError = null;
  const obsDate = fetchedAt.toISOString().slice(0, 10);

  for (const c of corridors) {
    if (
      c.origin_lon === undefined ||
      c.origin_lat === undefined ||
      c.dest_lon === undefined ||
      c.dest_lat === undefined
    ) {
      continue;
    }

    const url =
      `https://router.project-osrm.org/route/v1/driving/` +
      `${c.origin_lon},${c.origin_lat};${c.dest_lon},${c.dest_lat}?overview=false`;

    const res = await fetchImpl(url, { timeoutMs: 8000 });
    if (!res.ok) {
      failed += 1;
      lastError = `${c.id}: ${res.errorReason}`;
      continue;
    }

    let json;
    try {
      json = JSON.parse(res.body);
    } catch {
      failed += 1;
      lastError = `${c.id}: Malformed JSON`;
      continue;
    }

    const route = json?.routes?.[0];
    if (json?.code !== 'Ok' || !route || !Number.isFinite(route.distance)) {
      failed += 1;
      lastError = `${c.id}: No route returned`;
      continue;
    }

    rawPayloads[c.id] = route;
    const distanceKm = Number((route.distance / 1000).toFixed(1));
    const durationHrs = Number((route.duration / 3600).toFixed(1));

    signals.push({
      id: `osrm_dist_${c.id.replace(/[^a-zA-Z0-9]/g, '_')}`,
      corridor_or_scope: c.id,
      origin: c.origin,
      destination: c.destination,
      signal_type: 'corridor_route',
      value: distanceKm,
      unit: 'km',
      observed_at: obsDate,
      cadence: 'monthly',
      tier: 'reported',
      confidence_note: `OSRM driving distance (${c.highway}): ${distanceKm} km, est. light-vehicle duration ${durationHrs} hrs (add ~25–40% for HCV stops/tolls). Demo server — cache results.`,
      source_id: sourceConfig.id,
      source_url: url,
      fetched_at: fetchedAt.toISOString(),
    });
  }

  if (signals.length === 0) {
    return {
      status: 'error',
      error_reason: lastError || 'No OSRM corridor routes fetched',
      raw_payload: null,
      raw_ext: 'json',
      signals: [],
    };
  }

  return {
    status: failed > 0 ? 'stale' : 'ok',
    error_reason: failed > 0 ? `Partial route fetch (${failed}/${corridors.length} failed): ${lastError}` : null,
    raw_payload: rawPayloads,
    raw_ext: 'json',
    signals,
  };
}
