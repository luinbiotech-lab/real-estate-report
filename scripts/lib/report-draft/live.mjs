// DA:ON report-draft agent — the ONLY network path: one GET to the production /api/property-discovery.
// Off unless the CLI is given --live. No headers beyond Accept, no cookies, no keys (the keys stay on the Vercel server).
export const PRODUCTION_BASE = 'https://real-estate-report-lime.vercel.app';
export const ALLOWED_HOSTS = Object.freeze(['real-estate-report-lime.vercel.app']);
export const DISCOVERY_PATH = '/api/property-discovery';

export function buildLiveUrl(query, base = PRODUCTION_BASE) {
  const url = new URL(base);
  if (url.protocol !== 'https:' || !ALLOWED_HOSTS.includes(url.hostname) || url.port || url.username || url.password) {
    throw new Error(`허용 호스트가 아님: ${url.origin} (허용: ${ALLOWED_HOSTS.join(', ')})`);
  }
  if (!String(query || '').trim()) throw new Error('주소가 비어 있음');
  const out = new URL(DISCOVERY_PATH, `https://${url.hostname}`);
  out.searchParams.set('query', String(query).trim());
  return out;
}

/** GET once (timeout 60s); retry once only on 5xx or network error. Returns {raw, receivedAt, httpStatus, attempts}. */
export async function fetchDiscoveryLive(query, { base = PRODUCTION_BASE, fetchImpl = globalThis.fetch, timeoutMs = 60_000 } = {}) {
  const url = buildLiveUrl(query, base);
  let lastError;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, { method: 'GET', headers: { Accept: 'application/json' }, redirect: 'error', signal: controller.signal });
      if (response.status >= 500 && attempt === 1) { lastError = new Error(`HTTP ${response.status}`); continue; }
      if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { httpStatus: response.status, noRetry: true });
      const raw = await response.json();
      return { raw, receivedAt: new Date().toISOString(), httpStatus: response.status, attempts: attempt };
    } catch (error) {
      if (error?.noRetry) throw error;
      lastError = error;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}
