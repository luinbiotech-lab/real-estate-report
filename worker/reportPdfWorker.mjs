// POST /api/report-pdf on Cloudflare Workers (2026-12-27, Vercel Pro 해지 대체). Same contract as api/report-pdf.mjs
// (same payload check, same renderer, same headers and Korean errors); only the browser comes from Cloudflare Browser
// Run (env.BROWSER) and built files come from the Worker's static assets (env.ASSETS) instead of the file system.
// Workers Free limits (docs 2026-12): browser 10 min/day, 1 new browser per 20 s, 3 concurrent, 10 ms CPU per request.
import { Buffer } from 'node:buffer';
import { launch } from '@cloudflare/playwright';
import { allowedOrigin, fail, securityHeaders } from '../api/_lib/providerProxy.mjs';
import { MAX_REPORT_PDF_BODY_BYTES, renderReportPdf, reportPdfFileName, validateReportPdfPayload } from '../api/_lib/reportPdf.mjs';

export const REPORT_PDF_DEADLINE_MS = 45_000;

function withDeadline(promise, ms) {
  let timer;
  const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('deadline'), { code: 'PDF_DEADLINE' })), ms); });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

/** Handler in the same (request, response) shape as api/*.mjs, closed over the Worker env. */
export function createReportPdfHandler(env) {
  const readAsset = async (rel) => {
    // Bodies go to route.fulfill as a Buffer: a plain Uint8Array stalled the page load in local tests (2026-12-27).
    // Static assets serve /render.html as /render (html_handling "auto-trailing-slash" answers .html with a 307), and
    // unknown paths with index.html (SPA mode). Ask for the canonical path and accept HTML only for the render page.
    const isRender = rel === '/render.html';
    const res = await env.ASSETS.fetch(new Request(`https://assets.local${isRender ? '/render' : rel}`, { redirect: 'manual' }));
    if (res.status !== 200) return undefined;
    if (!isRender && (res.headers.get('content-type') || '').startsWith('text/html')) return undefined;
    return Buffer.from(await res.arrayBuffer());
  };
  return async function handler(request, response) {
    const origin = allowedOrigin(request);
    if (!origin) return fail(response, 403, 'ORIGIN_NOT_ALLOWED', '허용되지 않은 origin입니다.');
    if (request.method === 'OPTIONS') {
      response.statusCode = 204;
      for (const [key, value] of Object.entries({ ...securityHeaders(origin), 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type' })) response.setHeader(key, value);
      return response.end();
    }
    if (request.method !== 'POST') return fail(response, 405, 'METHOD_NOT_ALLOWED', 'POST 요청만 지원합니다.', origin);
    if (!env.BROWSER) return fail(response, 503, 'PDF_ENGINE_NOT_CONFIGURED', 'PDF 엔진이 연결되지 않았습니다.', origin);
    const raw = request.body;
    if (!raw || raw.length > MAX_REPORT_PDF_BODY_BYTES) return fail(response, 413, 'PAYLOAD_TOO_LARGE', '보고서 자료(사진 포함)가 너무 큽니다. 사진 수를 줄여 다시 시도해 주세요.', origin);
    let payload;
    try { payload = JSON.parse(raw.toString('utf8')); } catch { return fail(response, 400, 'INVALID_JSON', '보고서 자료를 읽지 못했습니다.', origin); }
    const invalid = validateReportPdfPayload(payload);
    if (invalid) return fail(response, 400, 'INVALID_REQUEST', invalid, origin);
    let browser;
    let expired = false;
    try {
      const { pdf, layout } = await withDeadline((async () => {
        const launched = await launch(env.BROWSER);
        // The deadline may pass while the browser is still starting: then nobody else will close it (Browser Run quota).
        if (expired) { await launched.close().catch(() => undefined); throw Object.assign(new Error('deadline'), { code: 'PDF_DEADLINE' }); }
        browser = launched;
        return renderReportPdf({ browser, payload, readAsset });
      })(), REPORT_PDF_DEADLINE_MS).catch((error) => { if (error?.code === 'PDF_DEADLINE') expired = true; throw error; });
      await browser?.close().catch(() => undefined);
      browser = undefined;
      response.statusCode = 200;
      for (const [key, value] of Object.entries({
        ...securityHeaders(origin),
        'content-type': 'application/pdf',
        'content-disposition': `attachment; filename="${reportPdfFileName(payload)}"`,
        'x-report-pages': String(layout.pages),
        'x-report-broken-images': String(layout.brokenImages),
        'access-control-expose-headers': 'x-report-pages, x-report-broken-images, content-disposition',
      })) response.setHeader(key, value);
      return response.end(pdf);
    } catch (error) {
      console.error('report-pdf failed', error?.code || '', String(error?.message || error).slice(0, 300));
      if (error?.code === 'PDF_DEADLINE') return fail(response, 503, 'PDF_DEADLINE', 'PDF 서버 응답이 늦어 중단했습니다. PDF 저장을 한 번 더 눌러 주세요.', origin);
      if (error?.code === 'LAYOUT_OVERFLOW') return fail(response, 422, 'LAYOUT_OVERFLOW', String(error.message).slice(0, 600), origin);
      if (/browser time limit exceeded|code: 429/i.test(String(error?.message || ''))) return fail(response, 503, 'PDF_DAILY_LIMIT', '오늘 PDF 생성 한도를 넘었습니다. 잠시 뒤 또는 내일 다시 시도해 주세요.', origin);
      const message = error?.code === 'RENDER_FAILED' ? `보고서를 그리지 못했습니다: ${String(error.message).slice(0, 200)}` : 'PDF 생성 서버 오류입니다. 잠시 후 다시 시도해 주세요.';
      return fail(response, error?.code === 'RENDER_FAILED' ? 422 : 500, error?.code === 'RENDER_FAILED' ? 'RENDER_FAILED' : 'PDF_ENGINE_FAILED', message, origin);
    } finally {
      await browser?.close().catch(() => undefined);
    }
  };
}
