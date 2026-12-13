// A4 100% readability comparison of the detail MASTER at body scale 1.00 / 0.98 / 0.96 (루인 review 2026-12-06,
// luin-intelligence-os #86 7457137785: "0.98과 1.00을 같은 문구로 각각 A4 100% 출력해 비교").
//
// Same stored data for every scale: the app builds the fixed-engine payload once, then the fixed engine prints it three
// times with the detail body forced to each scale (same CSS zoom the auto-fit uses). Output:
//   <OUT>/scale-<s>.pdf            whole report at that scale (print at 100%, "실제 크기")
//   <OUT>/compare-p<n>.pdf         page n at 1.00 / 0.98 / 0.96, one per A4 sheet
//   <OUT>/p<n>-<s>.png             page n at 200 dpi per scale
// Photos in the QA fixture are flat placeholders, not real photos; a real-media run needs the real Snapshot (NOT_TESTED).
//
// Usage: npx vite build && (vite dev server on 4174) && node scripts/qa-report-scale-compare.mjs
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { RENDER_CHROMIUM_ARGS, renderReportPdf } from '../api/_lib/reportPdf.mjs';
import { routeQaImages, seedReportFixture, waitForSeed } from './lib/report-qa-fixtures.mjs';

const BASE_URL = process.env.REPORT_QA_BASE_URL || 'http://127.0.0.1:4174';
const OUT = process.env.REPORT_QA_OUT || 'artifacts/agent-qa/scale-compare';
const DIST = process.env.REPORT_DIST_DIR || 'dist';
const SCALES = ['1', '0.98', '0.96'];
const PAGES = (process.env.REPORT_COMPARE_PAGES || '4,5,7').split(',').map(Number);
const NOTE = '2026.09.02 등기 열람분상 과거 가처분 및 근저당권 설정은 말소 기록이 확인됩니다. 계약 체결 전 최신 등기사항전부증명서로 재확인하고 허가구역도 봅니다.';

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true, args: RENDER_CHROMIUM_ARGS });
const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
await routeQaImages(context);
let payload = null;
await context.route('**/api/report-pdf', async (route) => {
  payload = JSON.parse(route.request().postData() || 'null');
  return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ code: 'CAPTURED', message: 'payload captured' }) });
});
const page = await context.newPage();
try {
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await waitForSeed(page);
  const id = 'qa-scale-compare';
  await seedReportFixture(page, { id, name: '[테스트] 배율 비교', fx: { key: 'scale', short: false, broker: true, sparse: false, managerName: '', noPhotos: false }, overrides: { risks: NOTE } });
  await page.goto(`${BASE_URL}/document/report/${id}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.daon-professional-report-master', { timeout: 45_000 });
  await page.getByRole('button', { name: 'PDF 저장', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  if (await dialog.isVisible({ timeout: 1500 }).catch(() => false)) await page.getByTestId('report-blank-fields-continue').click();
  for (let i = 0; i < 60 && !payload; i += 1) await page.waitForTimeout(500);
  if (!payload) throw new Error('payload not captured');

  const files = {};
  for (const scale of SCALES) {
    const mutateCss = `.daon-detail-page > .dd-body > * { zoom: ${scale} !important; }`;
    const { pdf } = await renderReportPdf({ browser, distDir: DIST, payload, mutateCss });
    files[scale] = path.join(OUT, `scale-${scale}.pdf`);
    await writeFile(files[scale], pdf);
    console.log(`scale ${scale}: ${files[scale]}`);
  }
  for (const n of PAGES) {
    const singles = SCALES.map((s) => { const f = path.join(OUT, `p${n}-${s}.pdf`); execFileSync('pdfseparate', ['-f', String(n), '-l', String(n), files[s], f]); return f; });
    const merged = path.join(OUT, `compare-p${n}.pdf`);
    execFileSync('pdfunite', [...singles, merged]);
    // 200 dpi crops of the same band (middle 45% of the page) for a phone screen.
    const pngs = SCALES.map((s, i) => { const base = path.join(OUT, `p${n}-${s}`); execFileSync('pdftoppm', ['-r', '200', '-png', '-singlefile', singles[i], base]); return `${base}.png`; });
    console.log(`page ${n}: ${merged} (${pngs.length} scales)`);
  }
} finally {
  await browser.close();
}
