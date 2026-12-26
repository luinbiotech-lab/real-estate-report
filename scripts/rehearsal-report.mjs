// DA:ON report rehearsal (generalized from scripts/rehearsal-report1.mjs, 설계 v0.2 §3.8 S8).
//
// SAMPLE/REHEARSAL ONLY: renders JSON fixtures locally and checks the result. Nothing here is an issued report.
//   - Local only: a vite dev server this script starts (127.0.0.1, --strictPort), a throwaway headless Chromium profile
//     whose IndexedDB holds the fixture, and the SAME fixed PDF engine the server uses (api/_lib/reportPdf.mjs +
//     dist/render.html, network blocked). No /api backend, no production DB, no login, no external request.
//   - The "PDF 저장" button of the real 1P / 7P screens is pressed; /api/report-pdf is answered in-process.
//   - MASTER is only read: no CSS injected, no baseline updated.
// Forbidden terms are NOT hard-coded: they come from each fixture's reportPurpose and whether verified comparables
// exist (scripts/lib/report-draft/forbidden.mjs, same conditions as the merged #143/#144 MASTER copy rules).
//
// Usage:
//   node scripts/rehearsal-report.mjs --out <dir> --fixture <a.json> [--fixture <b.json> …] [--port 4352] [--build]
//        [--negative-control] [--expect-7p-total N]
//   --negative-control  render an exclusive_sale copy of the first non-exclusive fixture and check that the first
//                       fixture's forbidden list FAILs on it (proves the checker can fail). PASS = the check fired.
//   _meta.expect7p.detailPageCount in a fixture (S7 prediction) makes the 7P detail page count a PASS/FAIL check.
// Exit 1 when any check FAILs. WARN / RECORD lines are for people to read.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { RENDER_CHROMIUM_ARGS, renderReportPdf, validateReportPdfPayload } from '../api/_lib/reportPdf.mjs';
import { waitForSeed } from './lib/report-qa-fixtures.mjs';
import { comparablesVerified, forbiddenTerms, purposeOf } from './lib/report-draft/forbidden.mjs';
import { forbiddenScan, placeholderLines, planMatches } from './lib/report-draft/render-checks.mjs';

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const option = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback; };
const many = (name) => argv.flatMap((a, i) => (a === name && argv[i + 1] ? [argv[i + 1]] : []));
const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const OUT = path.resolve(option('--out', ''));
const FIXTURES = many('--fixture').map((f) => path.resolve(f));
const PORT = Number(option('--port', '4352'));
const EXPECT_TOTAL = option('--expect-7p-total', '') ? Number(option('--expect-7p-total', '')) : null;
const DIST = 'dist';
const BASE_URL = `http://127.0.0.1:${PORT}`;
if (!option('--out', '') || !FIXTURES.length) { console.error('사용법: node scripts/rehearsal-report.mjs --out <저장소 밖 폴더> --fixture <json> [--fixture …] [--negative-control]'); process.exit(2); }
if (OUT === repoRoot || OUT.startsWith(`${repoRoot}${path.sep}`)) { console.error(`출력 폴더가 저장소 안입니다(${OUT}). 저장소 밖 폴더를 주세요.`); process.exit(2); }

const results = [];
function record(step, status, detail = '', fixture = '') {
  results.push({ fixture, step, status, detail });
  console.log(`${status.padEnd(6)} ${fixture ? `[${fixture}] ` : ''}${step}${detail ? ` — ${detail}` : ''}`);
}
const check = (fixture, step, ok, detail) => record(step, ok ? 'PASS' : 'FAIL', detail, fixture);

function run(cmd, args) { execFileSync(cmd, args, { stdio: 'inherit' }); }
if (flag('--build') || !existsSync(path.join(DIST, 'render.html'))) { console.log('npx vite build …'); run('npx', ['vite', 'build']); }
const vite = spawn(path.join('node_modules', '.bin', 'vite'), ['--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
let viteLog = '';
vite.stdout.on('data', (d) => { viteLog += d; });
vite.stderr.on('data', (d) => { viteLog += d; });
function stopVite() {
  if (vite.exitCode !== null || vite.killed) return;
  try { process.kill(-vite.pid, 'SIGTERM'); } catch { try { vite.kill('SIGTERM'); } catch { /* gone */ } }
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

function pdfPages(file) { return Number(/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [file], { encoding: 'utf8' }))?.[1]); }
function pdfText(file) { return execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }); }
function pngs(file, dir, prefix) { try { execFileSync('pdftoppm', ['-r', '80', '-png', file, path.join(dir, prefix)]); return true; } catch { return false; } }
async function inspectRender(page) {
  return page.evaluate(() => [...document.querySelectorAll('.d1-sheet, .daon-frame-page, .daon-detail-page')].map((el) => ({
    kind: el.classList.contains('d1-sheet') ? '1p' : el.classList.contains('daon-detail-page') ? 'detail' : (el.getAttribute('data-master-page') || 'frame'),
    pageNumber: el.querySelector('.dd-head[data-page-number]')?.getAttribute('data-page-number') || '',
    title: (el.querySelector('.dd-head-copy h1, h1')?.textContent || '').trim().slice(0, 60),
    text: el.innerText,
    badges: [...el.querySelectorAll('*')].filter((e) => !e.children.length && !e.closest('.dd-head') && /^0\d$/.test((e.textContent || '').trim())).map((e) => e.textContent.trim()),
  })));
}

const loaded = [];
for (const file of FIXTURES) {
  const fx = JSON.parse(await readFile(file, 'utf8'));
  if (!/SAMPLE\/REHEARSAL/.test(fx?._meta?.status || '')) { console.error(`fixture에 SAMPLE/REHEARSAL 표시가 없습니다: ${file}`); process.exit(2); }
  loaded.push({ file, name: fx._meta.variant || path.basename(file, '.json'), fx });
}
if (flag('--negative-control')) {
  const baseFx = loaded.find((l) => purposeOf(l.fx.property.reportPurpose) !== 'exclusive_sale');
  if (!baseFx) { console.error('음성 대조: exclusive_sale이 아닌 fixture가 없습니다'); process.exit(2); }
  const neg = JSON.parse(JSON.stringify(baseFx.fx));
  neg.property.reportPurpose = 'exclusive_sale';
  neg.property.id = `${neg.property.id}-neg-exclusive`;
  neg._meta = { ...neg._meta, status: `${baseFx.fx._meta.status} (음성 대조: reportPurpose=exclusive_sale)`, variant: `negative-of-${baseFx.name}`, negativeOf: baseFx.name };
  delete neg._meta.expect7p;
  loaded.push({ file: '(memory)', name: neg._meta.variant, fx: neg, negativeOf: baseFx });
}
await mkdir(OUT, { recursive: true });
const commit = (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return ''; } })();
const log = { at: new Date().toISOString(), commit, baseUrl: BASE_URL, fixtures: [], externalRequests: [], pageErrors: [], consoleErrors: [] };
console.log(`DA:ON 보고서 리허설 — fixture ${loaded.length}개 · out ${OUT} · port ${PORT} · commit ${commit.slice(0, 7)}`);

let browser;
try {
  await waitForVite();
  browser = await chromium.launch({ headless: true, args: RENDER_CHROMIUM_ARGS });
  for (const item of loaded) {
    const { name, fx } = item;
    const dir = path.join(OUT, name);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'SAMPLE-fixture.json'), `${JSON.stringify(fx, null, 2)}\n`);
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
    page.on('pageerror', (e) => log.pageErrors.push(`${name}: ${e.message.slice(0, 300)}`));
    page.on('console', (m) => { if (m.type() === 'error') log.consoleErrors.push(`${name}: ${m.text().slice(0, 300)}`); });
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await waitForSeed(page);
    const now = new Date().toISOString();
    const property = { ...fx.property, createdAt: now, updatedAt: now };
    await page.evaluate(async (p) => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open('real-estate-report'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      try { await new Promise((res, rej) => { const tx = db.transaction('properties', 'readwrite'); tx.objectStore('properties').put(p); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); }); } finally { db.close(); }
    }, property);
    const fxLog = { name, file: item.file === '(memory)' ? item.file : path.basename(item.file), status: fx._meta.status, reportPurpose: purposeOf(property.reportPurpose), gate: {}, render: {} };
    log.fixtures.push(fxLog);

    async function savePdf(kind, url, readySelector) {
      current = kind;
      for (let attempt = 1; ; attempt += 1) {
        await page.goto(`${BASE_URL}${url}`, { waitUntil: 'networkidle' });
        try { await page.waitForSelector(readySelector, { timeout: attempt === 1 ? 20_000 : 60_000 }); break; } catch (error) {
          if (attempt >= 3) { await page.screenshot({ path: path.join(dir, `SAMPLE-${kind}-load-failed.png`) }).catch(() => {}); throw error; }
          log.reloads = (log.reloads || 0) + 1;
        }
      }
      await page.waitForTimeout(1000);
      await page.getByRole('button', { name: 'PDF 저장', exact: true }).first().click();
      const dialog = page.getByRole('dialog');
      const gate = { dialog: false, priceWarning: '', required: '' };
      if (await dialog.isVisible({ timeout: 2000 }).catch(() => false)) {
        gate.dialog = true;
        gate.priceWarning = (await page.getByTestId('report-asking-price-misread').innerText().catch(() => '')).trim();
        gate.required = (await page.getByTestId('report-required-fields').innerText().catch(() => '')).trim();
        await page.getByTestId('report-blank-fields-continue').click();
      }
      fxLog.gate[kind] = gate;
      const statusEl = page.getByTestId('fixed-pdf-status');
      await statusEl.filter({ hasText: /PDF를 저장했습니다|만들지 못|오류|연결하지|차단/ }).waitFor({ timeout: 90_000 });
      const screenStatus = await statusEl.innerText();
      const result = rendered.get(kind);
      if (!result || result.error) throw new Error(`${name} ${kind} 렌더 실패: ${result?.error || '요청 없음'} / 화면: ${screenStatus}`);
      const file = path.join(dir, `SAMPLE-${kind}.pdf`);
      await writeFile(file, result.pdf);
      const text = pdfText(file);
      await writeFile(path.join(dir, `SAMPLE-${kind}.txt`), text);
      pngs(file, dir, `SAMPLE-${kind}`);
      fxLog.render[kind] = { screenStatus, layout: result.layout, pages: result.inspection.map(({ kind: k, pageNumber, title }) => ({ kind: k, pageNumber, title })) };
      return { file, text, pages: pdfPages(file), dom: result.inspection, layout: result.layout };
    }

    const one = await savePdf('1P', `/document/proposal/${property.id}`, '.d1-sheet');
    const seven = await savePdf('7P', `/document/report/${property.id}`, '.daon-professional-report-master');
    await context.close();
    const both = [['1P', one], ['7P', seven]];
    fxLog.pageCounts = { onePage: one.pages, sevenPage: seven.pages, detailPages: seven.dom.filter((p) => p.kind === 'detail').length };

    if (item.negativeOf) {
      // ⑦ negative control: the BASE fixture's list must find terms in the exclusive_sale render (else the checker is broken).
      const baseList = forbiddenTerms('render', { reportPurpose: item.negativeOf.fx.property.reportPurpose, verifiedComparables: comparablesVerified(item.negativeOf.fx.comparables) });
      const purposeTerms = baseList.filter((t) => t.rule.startsWith('reportPurpose='));
      const hits = forbiddenScan(both, purposeTerms);
      const terms = [...new Set(hits.map((h) => h.term))];
      check(name, `음성 대조: ${item.negativeOf.name}의 금지어 검사가 exclusive_sale 렌더에서 FAIL을 냄`, hits.length > 0, hits.length ? `걸린 낱말 ${terms.join('·')} (${hits.length}곳) — 검사기 정상` : '0곳 — 검사기가 고장났거나 MASTER 문구 조건이 바뀜');
      const ownList = forbiddenTerms('render', { reportPurpose: 'exclusive_sale', verifiedComparables: false });
      check(name, '음성 대조: exclusive_sale 자체 목록에는 전속·매입이 없음(조건에서 끌어냄)', !ownList.some((t) => ['전속', '매입'].includes(t.term)), ownList.map((t) => t.term).join(', '));
      continue;
    }

    // ---- checks ----
    check(name, '1P 쪽수 == 1', one.pages === 1, `${one.pages}쪽`);
    check(name, 'PDF 쪽 상자 A4 · 깨진 사진 0', both.every(([, r]) => r.layout.pageBoxes.every((b) => Math.abs(b.width - 794) <= 1 && Math.abs(b.height - 1123) <= 1) && r.layout.brokenImages === 0), `1P ${one.layout.pages}상자 · 7P ${seven.layout.pages}상자`);
    const list = forbiddenTerms('render', { reportPurpose: property.reportPurpose, verifiedComparables: comparablesVerified(fx.comparables) });
    fxLog.forbidden = list;
    for (const t of list) {
      const hits = forbiddenScan(both, [t]);
      check(name, `'${t.term}' 없음 (${t.rule}: ${t.why})`, hits.length === 0, hits.length ? hits.map((h) => h.where).join(' · ') : '0곳');
    }
    const ph = placeholderLines(both);
    check(name, '자리표시뿐인 줄 0 (scenarioEvidence 허용 문구 제외)', ph.length === 0, ph.slice(0, 3).join(' | ') || '0줄');
    const details = seven.dom.filter((p) => p.kind === 'detail');
    const numbers = details.map((p) => p.pageNumber);
    check(name, '7P 상세 쪽 번호 01부터 연속', numbers.length > 0 && numbers.every((n, i) => Number(n) === i + 1), `${numbers.join(',') || '없음'} · 쪽 구성: ${seven.dom.map((p) => (p.kind === 'detail' ? `${p.pageNumber} ${p.title}` : p.kind)).join(' / ')}`);
    const plan = planMatches(fx._meta?.expect7p, details.length);
    record('7P 상세 쪽수 == S7 예측(detailPagePlan)', plan.status, plan.detail, name);
    if (EXPECT_TOTAL) check(name, `7P 전체 쪽수 == ${EXPECT_TOTAL}`, seven.pages === EXPECT_TOTAL, `${seven.pages}쪽`);
    else record('7P 전체 쪽수(기록)', 'RECORD', `${seven.pages}쪽 (상세 ${details.length} + 표지·마무리 ${seven.pages - details.length})`, name);
    const badgeIssues = details.filter((p) => p.badges.length && p.badges[0] !== '01').map((p) => `${p.pageNumber} 목록 번호 ${p.badges.join(',')}`);
    record('7P 쪽 안 목록 번호 01부터(경고만)', badgeIssues.length ? 'WARN' : 'PASS', badgeIssues.join(' · ') || '모두 01부터', name);
    record('발행 전 경고(기록)', 'RECORD', `1P 대화상자 ${fxLog.gate['1P']?.dialog ? '나옴' : '없음'}${fxLog.gate['1P']?.priceWarning ? ` · 희망가 경고: ${fxLog.gate['1P'].priceWarning.slice(0, 60)}` : ''} / 7P 대화상자 ${fxLog.gate['7P']?.dialog ? '나옴' : '없음'}`, name);
  }
  check('', '외부 네트워크 요청 0', log.externalRequests.length === 0, `${log.externalRequests.length}건${log.externalRequests.length ? `: ${log.externalRequests.slice(0, 3).join(' ')}` : ''}`);
  check('', '페이지 오류(pageerror) 0', log.pageErrors.length === 0, log.pageErrors.slice(0, 3).join(' | ') || '0건');
  if (log.consoleErrors.length) record('콘솔 오류(기록)', 'RECORD', `${log.consoleErrors.length}건 (로컬에 /api 백엔드 없음): ${log.consoleErrors[0].slice(0, 120)}`);
  log.humanReview = { note: "렌더된 보고서에서 사람이 본 문제(1호 v04 방식)는 자동으로 채우지 않음", items: [] };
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
log.summary = { pass: passed, fail: failed, warn: warned };
await writeFile(path.join(OUT, 'run-log.json'), `${JSON.stringify(log, null, 2)}\n`);
console.log(`\n보고서 리허설: PASS ${passed} / FAIL ${failed} / WARN ${warned} · 산출물 ${OUT}`);
process.exit(failed ? 1 : 0);
