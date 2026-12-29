// Representative report #1 rehearsal (BYC 숭인동 빌딩, 서울 종로구 난계로 233) — 2026-12-25, rerun before 12/31 issue.
//
// SAMPLE/REHEARSAL ONLY: renders a JSON fixture locally and checks the result. Nothing here is an issued report.
//   - Local only: a vite dev server this script starts (127.0.0.1, --strictPort), a throwaway headless Chromium profile
//     whose IndexedDB holds the fixture, and the SAME fixed PDF engine the server uses (api/_lib/reportPdf.mjs +
//     dist/render.html, network blocked). No /api backend, no production DB, no login, no external request.
//   - The "PDF 저장" button of the real 1P / 7P screens is pressed; /api/report-pdf is answered in-process (same approach
//     as scripts/visual-report-regression.mjs).
//   - Outputs (PDFs, page PNGs, run-log.json, extracted text) go to the output directory, which must be outside git.
//
// Usage:
//   node scripts/rehearsal-report1.mjs [outDir] [--fixture tests/fixtures/report1-byc.json] [--port 4197] [--build]
//                                      [--expect-7p 8]
//   --discovery F  F = saved /api/property-discovery response. The app's own service fills the empty fields and stores the
//                  Data Room source records (same path as the '조회하고 자동 입력' button), so sources print as in production.
//                  Kakao station fields are not filled (not public data, storage under review).
//   --build       run `npx vite build` first (also done automatically when dist/render.html is missing)
//   --expect-7p N make the 7P page count a PASS/FAIL check (default: recorded only, v0.3 rehearsal had 8 pages)
// Exit code 1 when any check FAILs. WARN / RECORD lines are printed for people to read and do not change the exit code.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { RENDER_CHROMIUM_ARGS, renderReportPdf, validateReportPdfPayload } from '../api/_lib/reportPdf.mjs';
import { waitForSeed } from './lib/report-qa-fixtures.mjs';

// ---- arguments ----
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const option = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback; };
const positional = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && ['--fixture', '--port', '--expect-7p', '--discovery'].includes(argv[i - 1])));
const OUT = path.resolve(positional[0] || process.env.REHEARSAL_OUT || path.join(os.tmpdir(), 'daon-rehearsal-report1'));
const FIXTURE = path.resolve(option('--fixture', 'tests/fixtures/report1-byc.json'));
const DISCOVERY = option('--discovery', '');
const PORT = Number(option('--port', '4197'));
const EXPECT_7P = option('--expect-7p', '') ? Number(option('--expect-7p', '')) : null;
const RECORDED_7P = 8; // v0.3 rehearsal (with draft sentences C1–C11): cover + 6 detail pages + closing
const DIST = 'dist';
const BASE_URL = `http://127.0.0.1:${PORT}`;
const FORBIDDEN = [
  { term: '전속', why: 'reportPurpose=analysis, 위임 확인 전' },
  { term: '확인된', why: '확정(verified) 비교거래 없음' },
  { term: 'EXCLUSIVE SALE', why: 'reportPurpose=analysis' },
  { term: '계산 불가', why: '값 없는 칸은 숨김이어야 함' },
];

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
if (OUT === repoRoot || OUT.startsWith(`${repoRoot}${path.sep}`)) {
  console.error(`출력 폴더가 저장소 안입니다(${OUT}). 산출물은 커밋하지 않으므로 저장소 밖 폴더를 주세요.`);
  process.exit(2);
}

// ---- reporting ----
const results = [];
function record(step, status, detail = '') {
  results.push({ step, status, detail });
  console.log(`${status.padEnd(6)} ${step}${detail ? ` — ${detail}` : ''}`);
}
function check(step, ok, detail) { record(step, ok ? 'PASS' : 'FAIL', detail); }

// ---- build + vite (only the process this script started is stopped) ----
function run(cmd, args) { execFileSync(cmd, args, { stdio: 'inherit' }); }
if (flag('--build') || !existsSync(path.join(DIST, 'render.html'))) {
  console.log('npx vite build …');
  run('npx', ['vite', 'build']);
}
const viteBin = path.join('node_modules', '.bin', 'vite');
const vite = spawn(viteBin, ['--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
let viteLog = '';
vite.stdout.on('data', (d) => { viteLog += d; });
vite.stderr.on('data', (d) => { viteLog += d; });
function stopVite() {
  if (vite.exitCode !== null || vite.killed) return;
  try { process.kill(-vite.pid, 'SIGTERM'); } catch { try { vite.kill('SIGTERM'); } catch { /* already gone */ } }
}
process.on('exit', stopVite);
async function waitForVite() {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (vite.exitCode !== null) throw new Error(`vite가 종료됨(포트 ${PORT} 사용 중일 수 있음): ${viteLog.slice(-400)}`);
    try { const res = await fetch(`${BASE_URL}/`); if (res.ok) return; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`vite가 60초 안에 뜨지 않음: ${viteLog.slice(-400)}`);
}

// ---- helpers ----
function pdfPages(file) { return Number(/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [file], { encoding: 'utf8' }))?.[1]); }
function pdfText(file) { return execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }); }
function pngs(file, prefix) {
  try { execFileSync('pdftoppm', ['-r', '80', '-png', file, path.join(OUT, prefix)]); return true; } catch { return false; }
}
const squash = (s) => String(s || '').replace(/\s+/g, '');
// Text and page numbers as the render page laid them out (inspect hook of the fixed engine, before printing).
async function inspectRender(page) {
  return page.evaluate(() => [...document.querySelectorAll('.d1-sheet, .daon-frame-page, .daon-detail-page')].map((el) => ({
    kind: el.classList.contains('d1-sheet') ? '1p' : el.classList.contains('daon-detail-page') ? 'detail' : (el.getAttribute('data-master-page') || 'frame'),
    pageNumber: el.querySelector('.dd-head[data-page-number]')?.getAttribute('data-page-number') || '',
    title: (el.querySelector('.dd-head-copy h1, h1')?.textContent || '').trim().slice(0, 60),
    text: el.innerText,
    // In-page numbered badges ("01 도로·접근 조건"), header number excluded: lists should start at 01 (PR #140 fixes 02).
    badges: [...el.querySelectorAll('*')].filter((e) => !e.children.length && !e.closest('.dd-head') && /^0\d$/.test((e.textContent || '').trim())).map((e) => e.textContent.trim()),
  })));
}

const fixture = JSON.parse(await readFile(FIXTURE, 'utf8'));
const status = fixture?._meta?.status || '';
if (!/SAMPLE\/REHEARSAL|DRAFT — not issued/.test(status)) { console.error(`fixture에 SAMPLE/REHEARSAL 또는 DRAFT 표시가 없습니다: ${FIXTURE}`); process.exit(2); }
await mkdir(OUT, { recursive: true });
console.log(`DA:ON 대표 1호 보고서 리허설 — ${status}\nfixture: ${path.relative(repoRoot, FIXTURE)} · out: ${OUT} · port ${PORT}`);
const commit = (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return ''; } })();
const log = { at: new Date().toISOString(), status, commit, fixture: path.relative(repoRoot, FIXTURE), baseUrl: BASE_URL, externalRequests: [], pageErrors: [], consoleErrors: [], gate: {}, render: {} };

let browser;
try {
  await waitForVite();
  browser = await chromium.launch({ headless: true, args: RENDER_CHROMIUM_ARGS });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  const rendered = new Map();
  let current = '';
  await context.route('**/api/report-pdf', async (route) => {
    const key = current;
    try {
      const payload = JSON.parse(route.request().postData() || 'null');
      const invalid = validateReportPdfPayload(payload);
      if (invalid) { rendered.set(key, { error: invalid }); return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: 'INVALID_REQUEST', message: invalid }) }); }
      const result = await renderReportPdf({ browser, distDir: DIST, payload, inspect: inspectRender });
      rendered.set(key, result);
      return route.fulfill({ status: 200, contentType: 'application/pdf', headers: { 'x-report-pages': String(result.layout.pages), 'x-report-broken-images': String(result.layout.brokenImages), 'content-disposition': 'attachment; filename="report.pdf"' }, body: result.pdf });
    } catch (error) {
      rendered.set(key, { error: `${error?.code || ''} ${error instanceof Error ? error.message : String(error)} ${error?.issues ? JSON.stringify(error.issues).slice(0, 600) : ''}`.trim() });
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'PDF_ENGINE_FAILED', message: String(error).slice(0, 200) }) });
    }
  });
  const page = await context.newPage();
  page.on('request', (r) => { const u = new URL(r.url()); if (!['127.0.0.1', 'localhost'].includes(u.hostname) && u.protocol.startsWith('http')) log.externalRequests.push(r.url()); });
  page.on('pageerror', (e) => log.pageErrors.push(e.message.slice(0, 300)));
  page.on('console', (m) => { if (m.type() === 'error') log.consoleErrors.push(m.text().slice(0, 300)); });

  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await waitForSeed(page);
  const now = new Date().toISOString();
  const property = { ...fixture.property, createdAt: now, updatedAt: now };
  await page.evaluate(async (p) => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('real-estate-report'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    try { await new Promise((res, rej) => { const tx = db.transaction('properties', 'readwrite'); tx.objectStore('properties').put(p); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); }); } finally { db.close(); }
  }, property);

  if (DISCOVERY) {
    const discovery = JSON.parse(await readFile(path.resolve(DISCOVERY), 'utf8'));
    const applied = await page.evaluate(async ({ p, d }) => {
      const { publicPropertyDiscoveryService: service } = await import('/src/services/publicPropertyDiscoveryService.ts');
      const { patch, filled } = service.fillEmpty(p, d);
      delete patch.nearbyStation; delete patch.stationDistance;
      const next = { ...p, ...patch };
      await service.persist(p.id, d, p);
      const db = await new Promise((res, rej) => { const r = indexedDB.open('real-estate-report'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      try { await new Promise((res, rej) => { const tx = db.transaction('properties', 'readwrite'); tx.objectStore('properties').put(next); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); }); } finally { db.close(); }
      return { patch, filled, property: next };
    }, { p: property, d: discovery });
    log.discovery = { collectedAt: discovery.collectedAt, filled: applied.filled, patch: applied.patch };
    await writeFile(path.join(OUT, 'property-used.json'), JSON.stringify(applied.property, null, 1));
    record('공공자료 자동 입력(기록)', 'RECORD', `${applied.filled.length}칸, 조회 ${discovery.collectedAt}`);
  }

  async function savePdf(kind, url, readySelector) {
    current = kind;
    // A cold vite dep cache answers the first lazy route with 504 "Outdated Optimize Dep"; reload once after it settles.
    for (let attempt = 1; ; attempt += 1) {
      await page.goto(`${BASE_URL}${url}`, { waitUntil: 'networkidle' });
      try { await page.waitForSelector(readySelector, { timeout: attempt === 1 ? 20_000 : 60_000 }); break; } catch (error) {
        if (attempt >= 3) { await page.screenshot({ path: path.join(OUT, `report1-${kind}-load-failed.png`) }).catch(() => {}); throw error; }
        log.reloads = (log.reloads || 0) + 1;
      }
    }
    await page.waitForTimeout(1000);
    await page.screenshot({ path: path.join(OUT, `report1-${kind}-screen.png`), fullPage: false });
    await page.getByRole('button', { name: 'PDF 저장', exact: true }).first().click();
    const dialog = page.getByRole('dialog');
    const gate = { dialog: false, priceWarning: '', required: '' };
    // isVisible() does not wait, so wait explicitly for a dialog that opens a moment later.
    if (await dialog.first().waitFor({ state: 'visible', timeout: 3000 }).then(() => true, () => false)) {
      gate.dialog = true;
      // Both lines are optional: with owner values filled in they are absent, and the 30 s default wait made a run take minutes.
      gate.priceWarning = (await page.getByTestId('report-asking-price-misread').innerText({ timeout: 500 }).catch(() => '')).trim();
      gate.required = (await page.getByTestId('report-required-fields').innerText({ timeout: 500 }).catch(() => '')).trim();
      await page.screenshot({ path: path.join(OUT, `report1-${kind}-gate-dialog.png`) });
      await page.getByTestId('report-blank-fields-continue').click();
    }
    log.gate[kind] = gate;
    const statusEl = page.getByTestId('fixed-pdf-status');
    await statusEl.filter({ hasText: /PDF를 저장했습니다|만들지 못|오류|연결하지|차단/ }).waitFor({ timeout: 90_000 });
    const screenStatus = await statusEl.innerText();
    const result = rendered.get(kind);
    if (!result || result.error) throw new Error(`${kind} 렌더 실패: ${result?.error || '요청 없음'} / 화면: ${screenStatus}`);
    const file = path.join(OUT, `report1-${kind}.pdf`);
    await writeFile(file, result.pdf);
    const text = pdfText(file);
    await writeFile(path.join(OUT, `report1-${kind}.txt`), text);
    pngs(file, `report1-${kind}`);
    log.render[kind] = { screenStatus, layout: result.layout, pages: result.inspection.map(({ kind: k, pageNumber, title }) => ({ kind: k, pageNumber, title })) };
    return { file, text, pages: pdfPages(file), dom: result.inspection, layout: result.layout };
  }

  const one = await savePdf('1P', `/document/proposal/${property.id}`, '.d1-sheet');
  const seven = await savePdf('7P', `/document/report/${property.id}`, '.daon-professional-report-master');

  // ---- checks ----
  check('1P 쪽수 == 1', one.pages === 1, `${one.pages}쪽`);
  if (EXPECT_7P) check(`7P 쪽수 == ${EXPECT_7P}`, seven.pages === EXPECT_7P, `${seven.pages}쪽`);
  else record('7P 쪽수(기록)', 'RECORD', `${seven.pages}쪽 (v0.3 리허설은 초안 문장 포함 ${RECORDED_7P}쪽${seven.pages === RECORDED_7P ? ', 같음' : ', 다름'})`);
  check('PDF 쪽 상자 A4 · 깨진 사진 0', [one, seven].every((r) => r.layout.pageBoxes.every((b) => Math.abs(b.width - 794) <= 1 && Math.abs(b.height - 1123) <= 1) && r.layout.brokenImages === 0), `1P ${one.layout.pages}상자 · 7P ${seven.layout.pages}상자`);
  for (const { term, why } of FORBIDDEN) {
    const hits = [];
    for (const [kind, r] of [['1P', one], ['7P', seven]]) {
      if (squash(r.text).includes(squash(term))) hits.push(`${kind} PDF`);
      r.dom.forEach((p, i) => { const t = squash(p.text); const at = t.indexOf(squash(term)); if (at >= 0) hits.push(`${kind} ${i + 1}쪽「${t.slice(Math.max(0, at - 12), at + term.length + 12)}」`); });
    }
    check(`'${term}' 없음 (${why})`, hits.length === 0, hits.length ? hits.join(' · ') : '0곳');
  }
  const numbers = seven.dom.filter((p) => p.kind === 'detail').map((p) => p.pageNumber);
  const sequential = numbers.length > 0 && numbers.every((n, i) => Number(n) === i + 1);
  check('7P 상세 쪽 번호 01부터 연속', sequential, `${numbers.join(',') || '없음'} · 쪽 구성: ${seven.dom.map((p) => (p.kind === 'detail' ? p.pageNumber : p.kind)).join(' / ')}`);
  const badgeIssues = seven.dom.map((p, i) => ({ i, p })).filter(({ p }) => p.kind === 'detail' && p.badges.length && p.badges[0] !== '01').map(({ i, p }) => `${i + 1}쪽(${p.pageNumber}) 목록 번호 ${p.badges.join(',')}`);
  record('7P 쪽 안 목록 번호 01부터(경고만)', badgeIssues.length ? 'WARN' : 'PASS', badgeIssues.length ? `${badgeIssues.join(' · ')} — PR #140에서 고침, 기준 브랜치 미병합이면 남음` : '모두 01부터');
  check('외부 네트워크 요청 0', log.externalRequests.length === 0, `${log.externalRequests.length}건${log.externalRequests.length ? `: ${log.externalRequests.slice(0, 3).join(' ')}` : ''}`);
  check('페이지 오류(pageerror) 0', log.pageErrors.length === 0, log.pageErrors.slice(0, 3).join(' | ') || '0건');
  record('발행 전 경고(기록)', 'RECORD', `1P 대화상자 ${log.gate['1P']?.dialog ? '나옴' : '없음'}${log.gate['1P']?.priceWarning ? ` · 희망가 경고: ${log.gate['1P'].priceWarning.slice(0, 60)}` : ''} / 7P 대화상자 ${log.gate['7P']?.dialog ? '나옴' : '없음'}`);
  if (log.consoleErrors.length) record('콘솔 오류(기록)', 'RECORD', `${log.consoleErrors.length}건 (로컬에 /api 백엔드 없음): ${log.consoleErrors[0].slice(0, 120)}`);
  log.pageCounts = { onePage: one.pages, sevenPage: seven.pages };
} catch (error) {
  record('실행', 'FAIL', error instanceof Error ? error.message.slice(0, 800) : String(error));
} finally {
  if (browser) await browser.close().catch(() => {});
  stopVite();
}

const failed = results.filter((r) => r.status === 'FAIL').length;
const passed = results.filter((r) => r.status === 'PASS').length;
const warned = results.filter((r) => r.status === 'WARN').length;
log.results = results;
await writeFile(path.join(OUT, 'report1-run-log.json'), JSON.stringify(log, null, 2));
console.log(`\n대표 1호 리허설: PASS ${passed} / FAIL ${failed} / WARN ${warned} (${status}) · 산출물 ${OUT}`);
process.exit(failed ? 1 : 0);
