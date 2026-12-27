// DA:ON report site on Cloudflare Workers (2026-12-27, Vercel Pro 해지 대체, 루치오 "해지할거야 대체방안마련해").
// Static files: dist/ as Worker static assets (SPA fallback = vercel.json rewrites to /index.html; headers = public/_headers).
// /api/* and /healthz: the unchanged Vercel handlers in api/, run through worker/nodeAdapter.mjs. Secrets arrive as
// process.env (nodejs_compat); nothing here logs or returns a secret.
import healthz from '../api/healthz.mjs';
import status from '../api/status.mjs';
import propertyDiscovery from '../api/property-discovery.mjs';
import roneStats from '../api/rone-stats.mjs';
import geocode from '../api/maps/geocode.mjs';
import staticMap from '../api/maps/static.mjs';
import poiSearch from '../api/poi/search.mjs';
import { MAX_REPORT_PDF_BODY_BYTES } from '../api/_lib/reportPdf.mjs';
import { runNodeHandler } from './nodeAdapter.mjs';
import { createReportPdfHandler } from './reportPdfWorker.mjs';

const ROUTES = {
  '/healthz': healthz,
  '/api/healthz': healthz,
  '/api/status': status,
  '/api/property-discovery': propertyDiscovery,
  '/api/rone-stats': roneStats,
  '/api/maps/geocode': geocode,
  '/api/maps/static': staticMap,
  '/api/poi/search': poiSearch,
};

/** Same four headers vercel.json puts on every response. */
export const SITE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(self)',
};

function withSiteHeaders(response) {
  const out = new Response(response.body, response);
  for (const [key, value] of Object.entries(SITE_HEADERS)) if (!out.headers.has(key)) out.headers.set(key, value);
  return out;
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/report-pdf') {
      return withSiteHeaders(await runNodeHandler(createReportPdfHandler(env), request, { maxBodyBytes: MAX_REPORT_PDF_BODY_BYTES }));
    }
    const handler = ROUTES[pathname];
    if (handler) return withSiteHeaders(await runNodeHandler(handler, request));
    if (pathname.startsWith('/api/')) {
      return withSiteHeaders(new Response(JSON.stringify({ code: 'NOT_FOUND', message: '없는 API입니다.' }), { status: 404, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } }));
    }
    return withSiteHeaders(await env.ASSETS.fetch(request));
  },
};
