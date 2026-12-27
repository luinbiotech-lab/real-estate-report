// Fixed-engine report PDF contract (2026-11-16, owner: the report keeps one format on every device).
// Static + unit checks; the rendered proof is scripts/visual-report-regression.mjs (CI e2e job).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { reportPdfFileName, validateReportPdfPayload } from '../api/_lib/reportPdf.mjs';

const read = (file) => readFileSync(file, 'utf8');
const pass = (message) => console.log(`PASS ${message}`);

// 1. Payload boundary: only inline PNG/JPEG/WebP images, known kinds, required identity.
const png = 'data:image/png;base64,iVBORw0KGgo=';
assert.equal(validateReportPdfPayload({ version: 1, kind: 'proposal', property: { id: 'p1', name: 'x' }, images: { '/a.png': png } }), '');
assert.equal(validateReportPdfPayload({ version: 1, kind: 'detail', snapshot: { id: 's1', propertyId: 'p1', snapshotData: {} }, images: {} }), '');
assert.ok(validateReportPdfPayload({ version: 1, kind: 'proposal', property: { id: 'p1' }, images: { a: 'https://evil.example/x.png' } }), 'external image URL must be rejected');
assert.ok(validateReportPdfPayload({ version: 1, kind: 'proposal', property: { id: 'p1' }, images: { a: 'data:image/svg+xml;base64,PHN2Zz4=' } }), 'SVG data URL must be rejected');
assert.ok(validateReportPdfPayload({ version: 2, kind: 'proposal', property: { id: 'p1' } }), 'unknown version must be rejected');
assert.ok(validateReportPdfPayload({ version: 1, kind: 'briefing', property: { id: 'p1' } }), 'unknown kind must be rejected');
assert.ok(validateReportPdfPayload({ version: 1, kind: 'detail', snapshot: { id: 's1' } }), 'detail without snapshotData must be rejected');
assert.ok(validateReportPdfPayload({ version: 1, kind: 'proposal', property: { id: 'p' }, images: Object.fromEntries(Array.from({ length: 41 }, (_, i) => [String(i), png])) }), 'more than 40 images must be rejected');
assert.match(reportPdfFileName({ kind: 'proposal', property: { id: 'daon-bangbae-815-11' } }), /^DAON_1P_MASTER_daon-bangbae-815-11\.pdf$/);
assert.match(reportPdfFileName({ kind: 'detail', snapshot: { reportVersion: 3, propertyId: '방배 815/11"' } }), /^[A-Za-z0-9._-]+\.pdf$/, 'download name must be header-safe ASCII');
pass('payload boundary: inline PNG/JPEG/WebP only, kinds, identity, image count, safe file name');

// 2. Renderer is hermetic: private origin, everything else blocked, files only from dist.
const renderer = read('api/_lib/reportPdf.mjs');
for (const marker of ["route.abort('blockedbyclient')", "RENDER_ORIGIN = 'http://daon-render.local'", 'preferCSSPageSize: true', 'printBackground: true', "if (!file.startsWith(`${root}${path.sep}`))"]) assert.ok(renderer.includes(marker), `renderer missing: ${marker}`);
pass('renderer: private origin, network blocked, dist-only files, CSS page size');

// 3. Deployment wiring: render.html is built, the function ships dist/ and pinned engine versions.
assert.ok(read('vite.config.ts').includes("render: 'render.html'"), 'vite must build render.html');
const vercel = JSON.parse(read('vercel.json'));
assert.equal(vercel.functions?.['api/report-pdf.mjs']?.includeFiles, 'dist/**', 'report-pdf function must include dist/**');
assert.ok(!vercel.rewrites.some((row) => String(row.source).startsWith('/api/report-pdf')), 'no rewrite may shadow /api/report-pdf');
const pkg = JSON.parse(read('package.json'));
assert.match(pkg.dependencies['playwright-core'] || '', /^\d+\.\d+\.\d+$/, 'playwright-core must be pinned exactly');
assert.match(pkg.dependencies['@sparticuz/chromium'] || '', /^\d+\.\d+\.\d+$/, '@sparticuz/chromium must be pinned exactly');
pass('deployment: render.html built, dist bundled into the function, engine versions pinned');

// 4. Report pages: same fonts/guards in app and render page; "PDF 저장" uses the fixed engine.
for (const file of ['src/pages/DocumentPreview.tsx', 'src/pages/ProfessionalReportSnapshotPage.tsx', 'src/render/main.tsx']) {
  const source = read(file);
  for (const css of ['report-font-lock/index.css', 'report-layout-guard.css']) assert.ok(source.includes(css), `${file} must import ${css}`);
}
for (const file of ['src/pages/DocumentPreview.tsx', 'src/pages/ProfessionalReportSnapshotPage.tsx']) {
  const source = read(file);
  assert.ok(source.includes('useFixedReportPdf') && source.includes("'PDF 저장'"), `${file}: PDF 저장 must use the fixed engine`);
  assert.ok(source.includes('브라우저 인쇄'), `${file}: browser print must be labelled as the fallback`);
}
const lock = read('src/assets/fonts/report-font-lock/index.css');
for (const family of ['Pretendard', 'Noto Sans KR', 'Montserrat', 'Georgia', 'Times New Roman', 'NanumMyeongjo']) assert.ok(lock.includes(`font-family:'${family}'`), `font lock missing ${family}`);
pass('report pages: font lock + layout guard on app and render page, PDF 저장 = fixed engine, browser print labelled fallback');
// 2026-11-16: every renderer (Vercel, local API, CI regression) uses the same Chromium text flags as @sparticuz/chromium.
const lib = read('api/_lib/reportPdf.mjs');
assert.ok(/RENDER_CHROMIUM_ARGS = \[[^\]]*'--font-render-hinting=none'/.test(lib), 'renderer must fix font hinting (--font-render-hinting=none)');
assert.ok(read('api/report-pdf.mjs').match(/RENDER_CHROMIUM_ARGS/g)?.length >= 3, 'API must pass RENDER_CHROMIUM_ARGS to both the serverless and the local browser');
assert.ok(read('scripts/visual-report-regression.mjs').includes('args: RENDER_CHROMIUM_ARGS'), 'visual regression must launch Chromium with the server renderer flags');
pass('renderer flags: --font-render-hinting=none on Vercel, local API and visual regression');
// 2026-12-11 (G1, production: 4 of 8 calls 504 after 60 s, alternating with fresh instances): a browser kept across
// serverless invocations hangs after the instance is frozen. Serverless = one browser per request, closed before the
// answer; a deadline under the 60 s limit answers in Korean instead of a bare 504.
const api = read('api/report-pdf.mjs');
assert.ok(/if \(SERVERLESS\) \{[\s\S]*?browser = await launchBrowser\(\);[\s\S]*?return \{ browser, release: \(\) => browser\.close\(\)/.test(api), 'serverless must launch a browser per request and close it');
assert.ok(!/sharedBrowser\(\)/.test(api), 'serverless must not reuse a module-level browser across invocations');
assert.ok(/await lease\?\.release\(\);\s*lease = undefined;\s*response\.statusCode = 200;/.test(api), 'browser must be closed before the PDF response is sent');
const deadline = Number(/REPORT_PDF_DEADLINE_MS = ([\d_]+)/.exec(api)?.[1].replace(/_/g, ''));
const maxDuration = vercel.functions?.['api/report-pdf.mjs']?.maxDuration;
assert.ok(deadline > 0 && maxDuration && deadline <= (maxDuration - 10) * 1000, `PDF deadline ${deadline} ms must end at least 10 s before maxDuration ${maxDuration} s`);
assert.ok(api.includes("'PDF_DEADLINE'") && api.includes('PDF 저장을 한 번 더 눌러 주세요'), 'deadline answer must be a Korean message');
pass('report-pdf: per-request browser on serverless, closed before answering, deadline under the function limit');
// 2026-12-27 (G1, measured: three 2.1 MB form photos the 1P does not draw made "PDF 저장" fail with "사진이 많거나 커서"):
// data: photos in property/snapshot travel once under a short key (drawn) or as one shared 1×1 blank (not drawn).
{
  const { transform } = await import('esbuild');
  const { code } = await transform(read('src/services/reportPdfService.ts'), { loader: 'ts', format: 'esm' });
  const mod = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
  assert.equal(mod.needsInlineCopy('data:image/jpeg;base64,AAAA'), true, 'drawn data: photos must be re-encoded like other photos');
  assert.equal(mod.needsInlineCopy('/assets/logo.png'), false, 'bundle assets are served to the renderer');
  const big = `data:image/jpeg;base64,${'A'.repeat(1000)}`;
  const other = `data:image/png;base64,${'B'.repeat(1000)}`;
  const base = { kind: 'proposal', property: { id: 'p', mainImage: big, additionalImages: [other, other], name: 'data:text 아님' } };
  const { value, unused } = mod.replaceInlineImages(base, (url) => (url === big ? 'pdf-inline:0' : undefined));
  assert.deepEqual(value.property, { id: 'p', mainImage: 'pdf-inline:0', additionalImages: [mod.UNUSED_INLINE_IMAGE_KEY, mod.UNUSED_INLINE_IMAGE_KEY], name: 'data:text 아님' });
  assert.equal(unused, 2);
  assert.equal(base.property.mainImage, big, 'the shown report data must not be mutated');
  const source = read('src/services/reportPdfService.ts');
  assert.ok(source.includes('[UNUSED_INLINE_IMAGE_KEY]: BLANK_PNG') && source.includes('replaceInlineImages(base'), 'buildReportPdfRequest must send keys, not full-size data: photos');
  pass('inline photos: drawn data: photos sent once shrunk under a key, undrawn ones replaced by one blank, arrays keep their length');
}
