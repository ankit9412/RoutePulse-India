const USER_AGENT =
  'RoutePulseIndia/1.0 (Freight Tiger Internship Assignment; public data aggregator; respectful rate limits)';

export async function safeFetch(url, { timeoutMs = null, headers = {}, accept = 'application/json' } = {}) {
  const effectiveTimeout = timeoutMs || Number(process.env.HTTP_TIMEOUT_MS || 8000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), effectiveTimeout);

  try {
    const res = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: accept,
        ...headers,
      },
    });
    const text = await res.text();
    if (!res.ok) {
      const blocked = res.status === 401 || res.status === 403 || res.status === 429;
      return {
        ok: false,
        status: blocked ? 'blocked' : 'error',
        httpStatus: res.status,
        errorReason: `HTTP ${res.status} ${res.statusText || ''}`.trim(),
        body: text,
      };
    }
    return {
      ok: true,
      status: 'ok',
      httpStatus: res.status,
      body: text,
    };
  } catch (err) {
    const isAbort = err?.name === 'AbortError';
    return {
      ok: false,
      status: 'error',
      httpStatus: null,
      errorReason: isAbort
        ? `Request timed out after ${effectiveTimeout}ms`
        : err?.message || 'Network fetch failed',
      body: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function isoDateOffsetDays(days) {
  const d = new Date(Date.now() + days * 86400000);
  return d.toISOString().slice(0, 10);
}
