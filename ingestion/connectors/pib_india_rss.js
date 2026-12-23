import crypto from 'node:crypto';
import { safeFetch } from './http.js';

function decodeEntities(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseRssItems(xml) {
  const items = [];
  const itemMatches = String(xml || '').match(/<item\b[\s\S]*?<\/item>/gi) || [];
  for (const block of itemMatches) {
    const title = decodeEntities((block.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]);
    const link = decodeEntities((block.match(/<link[^>]*>([\s\S]*?)<\/link>/i) || [])[1]);
    const pubDateRaw = decodeEntities((block.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i) || [])[1]);
    if (!title || !link) continue;
    const parsedDate = pubDateRaw ? new Date(pubDateRaw) : null;
    const observedAt =
      parsedDate && !Number.isNaN(parsedDate.getTime())
        ? parsedDate.toISOString().slice(0, 10)
        : new Date().toISOString().slice(0, 10);
    items.push({ title, link, observedAt });
  }
  return items;
}

const FREIGHT_KEYWORDS = /road|highway|nhai|fastag|toll|freight|logistics|transport|diesel|fuel|petrol|port|cargo|truck|vehicle|morth|corridor|expressway|railway/i;

/**
 * Fetches official Press Information Bureau (Government of India) RSS releases.
 * Surfaces transport/logistics/fuel/infrastructure releases verbatim with official PIB URLs.
 */
export async function fetchPibIndiaRss(
  sourceConfig,
  { fetchImpl = safeFetch, fetchedAt = new Date() } = {}
) {
  const url = sourceConfig.source_url;
  const res = await fetchImpl(url, {
    accept: 'application/rss+xml,application/xml,text/xml;q=0.9,*/*;q=0.8',
    timeoutMs: 9000,
  });

  if (!res.ok) {
    return {
      status: res.status,
      error_reason: res.errorReason,
      raw_payload: null,
      raw_ext: 'json',
      signals: [],
    };
  }

  const allItems = parseRssItems(res.body);
  if (allItems.length === 0) {
    return {
      status: 'stale',
      error_reason: 'PIB RSS reachable but returned 0 items in current feed window.',
      raw_payload: { checked_at: fetchedAt.toISOString(), bytes: res.body?.length || 0 },
      raw_ext: 'json',
      signals: [],
    };
  }

  const relevant = allItems.filter((it) => FREIGHT_KEYWORDS.test(it.title));
  const selected = (relevant.length > 0 ? relevant : allItems.slice(0, 6)).slice(0, 12);

  const signals = selected.map((item) => {
    const hash = crypto.createHash('sha1').update(`${item.link}|${item.title}`).digest('hex').slice(0, 10);
    const isDirect = FREIGHT_KEYWORDS.test(item.title);
    return {
      id: `pib_${hash}`,
      corridor_or_scope: 'All-India',
      origin: 'All-India',
      destination: 'All-India',
      signal_type: isDirect ? 'toll_policy' : 'macro_index',
      value: isDirect ? 1 : 0,
      unit: 'index',
      observed_at: item.observedAt,
      cadence: 'event',
      tier: 'reported',
      confidence_note: `[Official PIB India] ${item.title}${isDirect ? ' (freight/infra/fuel match)' : ' (general release — no freight-specific release in latest RSS window)'}.`,
      source_id: sourceConfig.id,
      source_url: item.link,
      fetched_at: fetchedAt.toISOString(),
    };
  });

  return {
    status: 'ok',
    error_reason: null,
    raw_payload: { fetched_at: fetchedAt.toISOString(), total_in_feed: allItems.length, matched_freight: relevant.length, items: selected },
    raw_ext: 'json',
    signals,
  };
}
