import { safeFetch } from './http.js';

const DEFAULT_MANDI_RESOURCE_ID = '35985678-0d79-46b4-9ed6-6f13308a1d24';

function formatDmy(dateObj, sep = '-') {
  const dd = String(dateObj.getUTCDate()).padStart(2, '0');
  const mm = String(dateObj.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = dateObj.getUTCFullYear();
  return `${dd}${sep}${mm}${sep}${yyyy}`;
}

function parseArrivalIso(rawArrival, fallbackIso) {
  const str = String(rawArrival || '').trim();
  const m = str.match(/^(\d{2})[\/-](\d{2})[\/-](\d{4})$/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  return fallbackIso;
}

/**
 * Fetches live Government of India Agmarknet variety-wise mandi commodity prices
 * (Min_Price, Max_Price, Modal_Price INR/quintal) from data.gov.in OGD API.
 * Strictly reads DATA_GOV_IN_API_KEY from env (never hardcoded). Zero mock fallback.
 */
export async function fetchOgdIndiaMandi(
  sourceConfig,
  { fetchImpl = safeFetch, fetchedAt = new Date() } = {}
) {
  const apiKey = (process.env.DATA_GOV_IN_API_KEY || '').trim();
  const resourceId = (process.env.DATA_GOV_IN_MANDI_RESOURCE_ID || DEFAULT_MANDI_RESOURCE_ID).trim();
  const obsDate = fetchedAt.toISOString().slice(0, 10);

  if (!apiKey) {
    return {
      status: 'blocked',
      error_reason: `DATA_GOV_IN_API_KEY not set in .env yet. Ready for instant activation (resource ${resourceId}).`,
      raw_payload: null,
      raw_ext: 'json',
      signals: [
        {
          id: 'missing_ogd_mandi_api',
          corridor_or_scope: 'All-India',
          origin: 'Agmarknet',
          destination: 'All-India',
          signal_type: 'commodity_price',
          value: null,
          unit: 'INR/quintal',
          observed_at: obsDate,
          cadence: 'daily',
          tier: 'missing',
          confidence_note:
            'Granular mandi-level commodity price API awaits free DATA_GOV_IN_API_KEY. Summary crop modal ranges are surfaced separately via bhavdekho_india_prices.',
          source_id: sourceConfig.id,
          source_url: sourceConfig.source_url,
          fetched_at: fetchedAt.toISOString(),
        },
      ],
    };
  }

  // Try freshest complete reporting dates first (0d, 1d, 2d, 3d ago) using DD-MM-YYYY filter.
  // Merge any partial-day uploads (e.g., 1 early row today) with the latest full market day (>=10 rows).
  let mergedRecords = [];
  let chosenMeta = null;
  let chosenUrl = `https://api.data.gov.in/resource/${encodeURIComponent(resourceId)}`;
  let lastFail = null;

  for (const offsetDays of [0, 1, 2, 3]) {
    const d = new Date(fetchedAt.getTime() - offsetDays * 86400000);
    const dmy = formatDmy(d, '-');
    const url =
      `https://api.data.gov.in/resource/${encodeURIComponent(resourceId)}` +
      `?api-key=${encodeURIComponent(apiKey)}&format=json&limit=50&filters[Arrival_Date]=${encodeURIComponent(dmy)}`;

    const res = await fetchImpl(url, { timeoutMs: 10000 });
    if (!res.ok) {
      lastFail = res;
      continue;
    }
    try {
      const parsed = JSON.parse(res.body);
      const recs = Array.isArray(parsed?.records) ? parsed.records : [];
      if (recs.length > 0) {
        if (!chosenMeta) chosenMeta = parsed;
        mergedRecords = mergedRecords.concat(recs);
        if (recs.length >= 10 || mergedRecords.length >= 50) {
          chosenMeta = { ...parsed, records: mergedRecords.slice(0, 50) };
          break;
        }
      }
    } catch {
      lastFail = { status: 'error', errorReason: 'Malformed JSON from data.gov.in mandi API' };
    }
  }

  let chosenJson = mergedRecords.length > 0 ? { ...chosenMeta, records: mergedRecords.slice(0, 50) } : null;

  // Fallback: unfiltered sample if date filter returned empty (lag stays explicit on each row)
  if (!chosenJson) {
    const url =
      `https://api.data.gov.in/resource/${encodeURIComponent(resourceId)}` +
      `?api-key=${encodeURIComponent(apiKey)}&format=json&limit=30&offset=0`;
    const res = await fetchImpl(url, { timeoutMs: 10000 });
    if (!res.ok) {
      return {
        status: res.status,
        error_reason: res.errorReason || lastFail?.errorReason || 'data.gov.in mandi fetch failed',
        raw_payload: null,
        raw_ext: 'json',
        signals: [],
      };
    }
    try {
      chosenJson = JSON.parse(res.body);
      chosenUrl = `https://api.data.gov.in/resource/${encodeURIComponent(resourceId)}`;
    } catch {
      return {
        status: 'error',
        error_reason: 'Malformed JSON from data.gov.in mandi API',
        raw_payload: res.body,
        raw_ext: 'json',
        signals: [],
      };
    }
  }

  const records = Array.isArray(chosenJson?.records) ? chosenJson.records : [];
  const signals = [];

  for (const r of records.slice(0, 50)) {
    const commodity = String(r.Commodity ?? r.commodity ?? '').trim();
    const variety = String(r.Variety ?? r.variety ?? '').trim();
    const state = String(r.State ?? r.state ?? 'India').trim();
    const district = String(r.District ?? r.district ?? '').trim();
    const market = String(r.Market ?? r.market ?? '').trim();
    const minP = r.Min_Price ?? r.min_price ?? 'n/a';
    const maxP = r.Max_Price ?? r.max_price ?? 'n/a';
    const modalRaw = r.Modal_Price ?? r.modal_price;
    const modal = Number(modalRaw);
    if (!commodity || !Number.isFinite(modal) || modal <= 0) continue;

    const arrivalIso = parseArrivalIso(r.Arrival_Date ?? r.arrival_date, obsDate);
    const safeSlug = `${state}_${market}_${commodity}_${variety}`.replace(/[^a-zA-Z0-9]/g, '_').slice(0, 52);

    signals.push({
      id: `mandi_${safeSlug}_${arrivalIso}`,
      corridor_or_scope: `State:${state}`,
      origin: market || district || state,
      destination: commodity,
      signal_type: 'commodity_price',
      value: modal,
      unit: 'INR/quintal',
      observed_at: arrivalIso,
      cadence: 'daily',
      tier: 'reported',
      confidence_note: `Agmarknet ${commodity}${variety && variety !== commodity ? ` (${variety})` : ''} at ${market} (${district}, ${state}) — Min ₹${minP} / Max ₹${maxP} / Modal ₹${modal}/qtl (data.gov.in). Raw agricultural commodity price — NOT a freight rate or disruption proxy.`,
      source_id: sourceConfig.id,
      // Never embed api-key in persisted source_url!
      source_url: chosenUrl,
      fetched_at: fetchedAt.toISOString(),
    });
  }

  if (signals.length === 0) {
    return {
      status: 'error',
      error_reason: 'data.gov.in mandi API returned 0 parseable price rows',
      raw_payload: chosenJson,
      raw_ext: 'json',
      signals: [],
    };
  }

  return {
    status: 'ok',
    error_reason: null,
    // Strip nothing sensitive (key is not inside JSON body)
    raw_payload: chosenJson,
    raw_ext: 'json',
    signals,
  };
}
