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

function parseRssItems(xml, maxItems = 18) {
  const items = [];
  const itemMatches = String(xml || '').match(/<item\b[\s\S]*?<\/item>/gi) || [];
  for (const block of itemMatches.slice(0, maxItems)) {
    const title = decodeEntities((block.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]);
    const link = decodeEntities((block.match(/<link[^>]*>([\s\S]*?)<\/link>/i) || [])[1]);
    const pubDateRaw = decodeEntities((block.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i) || [])[1]);
    const sourceName = decodeEntities((block.match(/<source[^>]*>([\s\S]*?)<\/source>/i) || [])[1]);
    if (!title || !link) continue;
    const parsedDate = pubDateRaw ? new Date(pubDateRaw) : null;
    const observedAt =
      parsedDate && !Number.isNaN(parsedDate.getTime())
        ? parsedDate.toISOString().slice(0, 10)
        : new Date().toISOString().slice(0, 10);
    items.push({ title, link, observedAt, sourceName: sourceName || 'News RSS' });
  }
  return items;
}

function classifyPolicyCue(title) {
  const t = title.toLowerCase();
  if (/hike|increase|rise|surge|costly|jump|strike|disruption|flood|blockade|penalty|fine|higher/.test(t)) {
    return { score: 1, label: 'upward cost/disruption cue' };
  }
  if (/cut|drop|fall|slash|relief|discount|lower|exempt|ease|waive/.test(t)) {
    return { score: -1, label: 'easing/relief cue' };
  }
  return { score: 0, label: 'neutral policy/market update' };
}

function inferSignalType(title) {
  const t = title.toLowerCase();
  if (/toll|fastag|nhai|highway|expressway/.test(t)) return 'toll_policy';
  return 'policy_news';
}

/**
 * Fetches live Indian road freight, NHAI toll, FASTag & diesel headlines via public Google News RSS.
 * Tagged strictly as tier='proxy', cadence='event', value = deterministic cue score (-1/0/+1).
 */
export async function fetchGoogleNewsIndiaFreightRss(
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

  const items = parseRssItems(res.body, 20);
  if (items.length === 0) {
    return {
      status: 'error',
      error_reason: 'No parseable RSS items returned by Google News India feed',
      raw_payload: res.body?.slice(0, 5000) || null,
      raw_ext: 'json',
      signals: [],
    };
  }

  const signals = items.map((item) => {
    const hash = crypto.createHash('sha1').update(`${item.link}|${item.title}`).digest('hex').slice(0, 10);
    const cue = classifyPolicyCue(item.title);
    const signalType = inferSignalType(item.title);
    return {
      id: `gnews_${hash}`,
      corridor_or_scope: 'All-India',
      origin: 'All-India',
      destination: 'All-India',
      signal_type: signalType,
      value: cue.score,
      unit: 'index',
      observed_at: item.observedAt,
      cadence: 'event',
      tier: 'proxy',
      confidence_note: `[Headline · ${item.sourceName}] ${item.title} (${cue.label}; deterministic keyword score -1/0/+1, NOT a numeric rate).`,
      source_id: sourceConfig.id,
      source_url: item.link,
      fetched_at: fetchedAt.toISOString(),
    };
  });

  return {
    status: 'ok',
    error_reason: null,
    raw_payload: { fetched_at: fetchedAt.toISOString(), count: items.length, items },
    raw_ext: 'json',
    signals,
  };
}
