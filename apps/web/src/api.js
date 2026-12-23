const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

const DEFAULT_TIMEOUT_MS = 45000; // Tolerates Render free-tier cold start (~20–40s)
const REFRESH_TIMEOUT_MS = 65000;

async function fetchWithTimeout(url, options = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (err) {
    if (err?.name === 'AbortError') {
      const timeoutErr = new Error(
        'Backend timed out (if hosted on Render free tier, it may be waking up from sleep — please retry in a few seconds).'
      );
      timeoutErr.isColdStart = true;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function getJson(path, { retryOnce = true } = {}) {
  const url = `${API_BASE}${path}`;
  try {
    const res = await fetchWithTimeout(url);
    // Retry once on transient cold-start gateway errors (502/503/504)
    if (retryOnce && (res.status === 502 || res.status === 503 || res.status === 504)) {
      await new Promise((r) => setTimeout(r, 2500));
      return getJson(path, { retryOnce: false });
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${body || res.statusText}`);
    }
    return res.json();
  } catch (err) {
    if (retryOnce && err?.name === 'TypeError') {
      await new Promise((r) => setTimeout(r, 2500));
      return getJson(path, { retryOnce: false });
    }
    throw err;
  }
}

export function fetchOverview(corridor = 'all') {
  const qs = corridor && corridor !== 'all' ? `?corridor=${encodeURIComponent(corridor)}` : '';
  return getJson(`/api/overview${qs}`);
}

export function fetchCorridors() {
  return getJson('/api/corridors');
}

export function fetchSignals(params = {}) {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '' && v !== 'all') {
      qs.set(k, String(v));
    }
  });
  const str = qs.toString();
  return getJson(`/api/signals${str ? `?${str}` : ''}`);
}

export function fetchSourcesStatus() {
  return getJson('/api/sources/status');
}

export function fetchConflicts() {
  return getJson('/api/conflicts');
}

export async function triggerRefresh() {
  const res = await fetchWithTimeout(`${API_BASE}/api/refresh`, { method: 'POST' }, REFRESH_TIMEOUT_MS);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || `Refresh failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export function getExportCsvUrl(params = {}) {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '' && v !== 'all') {
      qs.set(k, String(v));
    }
  });
  const str = qs.toString();
  return `${API_BASE}/api/export/signals.csv${str ? `?${str}` : ''}`;
}

export async function askAssistant(question, corridor = 'all') {
  const res = await fetchWithTimeout(
    `${API_BASE}/api/assistant/query`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question, corridor }),
    },
    DEFAULT_TIMEOUT_MS
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || `Assistant query failed (${res.status})`);
  }
  return data;
}

export function fetchAssistantHistory() {
  return getJson('/api/assistant/history');
}
