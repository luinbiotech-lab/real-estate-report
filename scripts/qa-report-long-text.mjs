// Long-text output check for the detail MASTER (루인 review 2026-12-05, luin-intelligence-os #86 7427905191).
//
// A long stored risk note was cut inside the page-4 "리스크의 투명성" card (about 23px) with or without photos, and the
// card title and the sentence end were missing from the PDF. This script runs the real app and the real fixed engine
// for: the stored snapshot (reopened after it was saved), a 7-line note and an 11-line note, each with and without photos.
// For every case it proves, from the PDF text (poppler pdftotext), that the card title and the whole note, including its
// last words, are printed, and that no text is cut on any page (same check as the engine guard). It then proves the
// guard: a note too long to fit is refused for both "PDF 저장" and browser print with the page and card to fix, and the
// server engine refuses to print a page whose text is cut (LAYOUT_OVERFLOW) even if the browser check was skipped.
//
// Usage: npx vite build && (vite dev server on 4174) && node scripts/qa-report-long-text.mjs
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';
import { RENDER_CHROMIUM_ARGS, renderReportPdf, validateReportPdfPayload } from '../api/_lib/reportPdf.mjs';
import { LONG, routeQaImages, seedReportFixture, waitForSeed } from './lib/report-qa-fixtures.mjs';

const BASE_URL = process.env.REPORT_QA_BASE_URL || 'http://127.0.0.1:4174';
const OUT = process.env.REPORT_QA_OUT || 'artifacts/agent-qa/long-text';
const DIST = process.env.REPORT_DIST_DIR || 'dist';

const NOTE_7 = '2026.09.02 등기 열람분상 과거 가처분 및 근저당권 설정은 말소 기록이 확인됩니다. 계약 체결 전 최신 등기사항전부증명서로 재확인하고 허가구역도 봅니다.';
const NOTE_11 = '2026.09.02 등기 열람분상 과거 가처분 및 근저당권 설정은 말소 기록이 확인됩니다. 계약 체결 전 최신 등기사항전부증명서로 재확인하고, 토지거래허가구역 해당 여부와 위반건축물 표시 여부도 함께 확인합니다. 신축·용도변경은 별도 인허가 검토가 필요합니다.';
const NOTE_TOO_LONG = `${NOTE_11} 임차인 명도 범위와 보증금 반환 일정은 계약서 특약으로 정리하고, 인접 필지 경계와 도로 지분은 측량 성과도로 다시 확인합니다. 공사 중 소음·분진 민원 가능성도 검토합니다. 일조권 사선 제한과 주차장 설치 기준이 신축 규모에 미치는 영향도 설계 단계에서 다시 산정해야 하며, 금융 조건 변동에 따른 총사업비 증가 가능성도 함께 봅니다.`;

// 루인 review 2026-12-05 (#86 7437654274): a long ID with no spaces in the first risk sentence.
const LONG_TOKEN = `${'A1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6Q7R8'.repeat(8)}UNIQUE_END`;
const NOTE_TOKEN = `등기 식별번호 ${LONG_TOKEN} 확인 필요.`;
const MID_TOKEN = `${'A1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6Q7R8'.repeat(3)}MID_END`; // fits once it wraps

const CASES = [
  { key: 'stored-photo', title: '저장된 Snapshot 다시 열기 · 사진 있음', note: null, noPhotos: false, reopen: true },
  { key: 'stored-nophoto', title: '저장된 Snapshot 다시 열기 · 사진 없음', note: null, noPhotos: true, reopen: true },
  { key: 'note7-photo', title: '7줄 리스크 문구 · 사진 있음', note: NOTE_7, noPhotos: false },
  { key: 'note7-nophoto', title: '7줄 리스크 문구 · 사진 없음', note: NOTE_7, noPhotos: true },
  { key: 'note11-photo', title: '11줄 리스크 문구 · 사진 있음', note: NOTE_11, noPhotos: false },
  { key: 'note11-nophoto', title: '11줄 리스크 문구 · 사진 없음', note: NOTE_11, noPhotos: true },
];

const squash = (text) => String(text).replace(/\s+/g, '');
const results = [];
function record(fixture, step, status, detail = '') {
  results.push({ fixture, step, status, detail });
  console.log(`${fixture} · ${step}: ${status}${detail ? ` — ${detail}` : ''}`);
  if (status === 'FAIL') console.log(`::error title=Long text ${fixture} ${step}::${String(detail).replace(/\n/g, ' ').slice(0, 400)}`);
}
async function check(fixture, step, fn) {
  try { record(fixture, step, 'PASS', (await fn()) || ''); } catch (error) { record(fixture, step, 'FAIL', error instanceof Error ? error.message.slice(0, 600) : String(error)); }
}
function assert(condition, message) { if (!condition) throw new Error(message); }
const pageText = (file, n, raw = false) => execFileSync('pdftotext', ['-enc', 'UTF-8', ...(raw ? ['-raw'] : []), '-f', String(n), '-l', String(n), file, '-'], { encoding: 'utf8' });
const pageCount = (file) => Number(/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [file], { encoding: 'utf8' }))?.[1]);

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({ headless: true, args: RENDER_CHROMIUM_ARGS });
const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, locale: 'ko-KR', timezoneId: 'Asia/Seoul', acceptDownloads: true });
await routeQaImages(context);
let current = '';
const rendered = new Map();
const payloads = new Map();
await context.route('**/api/report-pdf', async (route) => {
  const key = current;
  const payload = JSON.parse(route.request().postData() || 'null');
  const invalid = validateReportPdfPayload(payload);
  if (invalid) { rendered.set(key, { error: invalid }); return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: 'INVALID_REQUEST', message: invalid }) }); }
  payloads.set(key, payload);
  try {
    const result = await renderReportPdf({ browser, distDir: DIST, payload, inspect: (p) => p.evaluate(() => window.__DAON_LAYOUT_CHECK__?.() ?? null) });
    rendered.set(key, result);
    return route.fulfill({ status: 200, contentType: 'application/pdf', headers: { 'x-report-pages': String(result.layout.pages), 'x-report-broken-images': String(result.layout.brokenImages) }, body: result.pdf });
  } catch (error) {
    rendered.set(key, { error: error.message, code: error.code });
    const code = error.code === 'LAYOUT_OVERFLOW' ? 'LAYOUT_OVERFLOW' : 'PDF_ENGINE_FAILED';
    return route.fulfill({ status: code === 'LAYOUT_OVERFLOW' ? 422 : 500, contentType: 'application/json', body: JSON.stringify({ code, message: String(error.message).slice(0, 600) }) });
  }
});
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', (error) => pageErrors.push(error.message.slice(0, 200)));

async function clickOutput(name) {
  await page.getByRole('button', { name, exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  if (await dialog.isVisible({ timeout: 1500 }).catch(() => false)) await page.getByTestId('report-blank-fields-continue').click();
}
async function savePdf(key) {
  current = key;
  await clickOutput('PDF 저장');
  const status = page.getByTestId('fixed-pdf-status');
  await status.filter({ hasText: /PDF를 저장했습니다|만들지 못|오류|연결하지|저장을 멈췄습니다/ }).waitFor({ timeout: 60_000 });
  return { text: await status.innerText(), result: rendered.get(key) };
}
async function openDetail(id) {
  await page.goto(`${BASE_URL}/document/report/${id}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.daon-professional-report-master', { timeout: 45_000 });
  await page.evaluate(() => document.fonts.ready);
}
/** Lines the note takes in the page-4 card at full size (scale removed for the measurement, then the page is re-fitted). */
async function noteLines() {
  return page.evaluate(() => {
    const card = [...document.querySelectorAll('.daon-detail-page-4 .dd-gold-card')].find((c) => c.textContent.includes('리스크의 투명성'));
    const p = card?.querySelector('p');
    if (!p) return 0;
    const zoomed = [...document.querySelectorAll('[style*="zoom"]')].map((el) => [el, el.style.zoom]);
    zoomed.forEach(([el]) => el.style.removeProperty('zoom'));
    const lines = Math.round(p.getBoundingClientRect().height / parseFloat(getComputedStyle(p).lineHeight));
    zoomed.forEach(([el, z]) => el.style.setProperty('zoom', z));
    return lines;
  });
}

try {
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await waitForSeed(page);
  for (const fx of CASES) {
    const id = `qa-longtext-${fx.key}`;
    await seedReportFixture(page, { id, name: `[테스트] 긴 문구 ${fx.key}`, fx: { key: `lt-${fx.key}`, short: false, broker: true, sparse: false, managerName: '', noPhotos: fx.noPhotos }, overrides: fx.note ? { risks: fx.note } : {} });
    console.log(`\n== ${fx.key}: ${fx.title}`);
    let saved;
    let lines = 0;
    await check(fx.key, '상세 PDF 저장(고정 엔진)', async () => {
      await openDetail(id);
      if (fx.reopen) await openDetail(id); // second open reads the snapshot saved by the first
      lines = await noteLines();
      saved = await savePdf(fx.key);
      assert(saved.result && !saved.result.error, `저장 실패: ${saved.result?.error || saved.text}`);
      assert(/PDF를 저장했습니다/.test(saved.text), saved.text);
      const scaled = await page.evaluate(() => [...document.querySelectorAll('[data-fit-scale]')].map((el) => `${el.className.match(/daon-detail-page-\d+/)?.[0] || el.className.split(' ')[0]}×${el.getAttribute('data-fit-scale')}`));
      return `문구 ${lines}줄(원래 크기) · ${saved.result.layout.pages}쪽 · 화면 맞춤: ${scaled.join(', ') || '없음'}`;
    });
    if (!saved?.result?.pdf) continue;
    const file = path.join(OUT, `long-${fx.key}.pdf`);
    await writeFile(file, saved.result.pdf);
    const note = fx.note || LONG.risks; // stored cases keep the fixture's own risk note
    await check(fx.key, "'리스크의 투명성' 제목과 문구 끝까지 인쇄", async () => {
      const pages = pageCount(file);
      const hit = [...Array(pages).keys()].map((i) => i + 1).find((n) => squash(pageText(file, n)).includes('리스크의투명성'));
      assert(hit, 'PDF 어디에도 카드 제목 없음');
      const text = squash(pageText(file, hit, true));
      const first = String(note).split('\n')[0];
      const sentences = first.split(/(?<=[.다])\s+/).map(squash).filter(Boolean);
      const lost = sentences.filter((s) => !text.includes(s));
      assert(!lost.length, `${hit}쪽에 없는 문장: ${lost.join(' | ')}`);
      return `${hit}쪽: 제목 + ${sentences.length}문장 모두(끝 "${first.slice(-14)}")`;
    });
    // 루인 7448110418: price basis, comparable basis, metric note, acquisition case, checklist, card meta (pre-contract
    // conditions), scenario notes and page sources (map source) must print whole: every such text on screen is in the PDF.
    await check(fx.key, '필수 문장(가격 근거·비교 근거·지표 주석·매입 판단·계약 전 확인·시나리오 주석·출처) 전부 인쇄', async () => {
      const texts = await page.evaluate(async () => { const m = await import('/src/domain/professionalReport/reportLayoutFit.ts'); return [...document.querySelectorAll(m.REPORT_ESSENTIAL_SELECTOR)].filter((el) => !el.closest('.d1-sheet') && el.textContent.trim()).map((el) => ({ cls: (el.className || el.parentElement.className || el.tagName).toString().split(' ')[0], text: el.textContent.trim() })); });
      const all = squash([...Array(pageCount(file)).keys()].map((i) => pageText(file, i + 1, true)).join(''));
      const lost = texts.filter((t) => !all.includes(squash(t.text)));
      assert(texts.length >= 8, `필수 문장 ${texts.length}개만 찾음`);
      assert(!lost.length, `PDF에 없는 필수 문장 ${lost.length}개: ${lost.slice(0, 3).map((t) => `${t.cls} "${t.text.slice(0, 30)}"`).join(' | ')}`);
      const kinds = [...new Set(texts.map((t) => t.cls))];
      return `${texts.length}개(${kinds.join(', ')}) 모두 인쇄`;
    });
    await check(fx.key, '모든 쪽 잘린 글 0(고정 엔진, 인쇄 매체)', async () => {
      const inspection = saved.result.inspection;
      assert(inspection && Array.isArray(inspection.issues), '엔진 배치 검사 결과 없음');
      assert(!inspection.issues.length, JSON.stringify(inspection.issues).slice(0, 400));
      return `0건 · ${saved.result.layout.pages}쪽`;
    });
    await check(fx.key, '브라우저 인쇄 경로: 화면 배치 잘린 글 0', async () => {
      await page.emulateMedia({ media: 'print' });
      const issues = await page.evaluate(async () => { const m = await import('/src/domain/professionalReport/reportLayoutFit.ts'); return m.fitReportLayout(document); });
      await page.emulateMedia({ media: 'screen' });
      assert(!issues.length, JSON.stringify(issues).slice(0, 400));
      return '0건(인쇄 매체)';
    });
  }

  // Guard: a note that cannot fit even at the smallest scale is refused for PDF and for browser print.
  const id = 'qa-longtext-too-long';
  await seedReportFixture(page, { id, name: '[테스트] 긴 문구 too-long', fx: { key: 'lt-too-long', short: false, broker: true, sparse: false, managerName: '', noPhotos: false }, overrides: { risks: NOTE_TOO_LONG } });
  console.log('\n== guard: 넘치는 문구');
  await check('guard', 'PDF 저장 차단 + 고칠 곳 안내', async () => {
    await openDetail(id);
    const before = rendered.size;
    const { text } = await savePdf('too-long');
    assert(/저장을 멈췄습니다/.test(text) && /고칠 곳: \d+쪽/.test(text), text);
    assert(!/브라우저 인쇄/.test(text), '차단 안내에 브라우저 인쇄 대안이 나옴');
    assert(rendered.size === before, '차단됐는데 엔진에 요청이 감');
    return text.slice(0, 160);
  });
  await check('guard', '브라우저 인쇄도 차단', async () => {
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('.daon-professional-report-master', { timeout: 45_000 });
    await clickOutput('브라우저 인쇄');
    const status = page.getByTestId('fixed-pdf-status');
    await status.filter({ hasText: /저장을 멈췄습니다/ }).waitFor({ timeout: 10_000 });
    // react-to-print prints from an iframe it adds to the page; none may appear.
    const frames = await page.evaluate(() => document.querySelectorAll('iframe').length);
    assert(!frames, `인쇄용 iframe ${frames}개 생김`);
    return `인쇄 창 없음 · ${(await status.innerText()).slice(0, 80)}`;
  });


  // Long ID with no spaces (루인 7437654274 sample 1): it must wrap and print whole, or be blocked; never saved cut.
  const tokenId = 'qa-longtext-token';
  await seedReportFixture(page, { id: tokenId, name: '[테스트] 긴 식별자', fx: { key: 'lt-token', short: false, broker: true, sparse: false, managerName: '', noPhotos: false }, overrides: { risks: NOTE_TOKEN } });
  console.log('\n== token: 공백 없는 긴 식별자');
  await check('token', '긴 식별자: 통째로 인쇄되거나 저장 차단(잘린 채 저장 금지)', async () => {
    await openDetail(tokenId);
    const { text, result } = await savePdf('token');
    if (/저장을 멈췄습니다/.test(text)) return `차단 · ${text.slice(0, 90)}`;
    assert(result?.pdf, `저장 실패: ${result?.error || text}`);
    const file = path.join(OUT, 'long-token.pdf');
    await writeFile(file, result.pdf);
    const all = squash([...Array(pageCount(file)).keys()].map((i) => pageText(file, i + 1, true)).join(''));
    assert(all.includes(LONG_TOKEN), `PDF에 식별자 전체 없음(UNIQUE_END ${all.includes('UNIQUE_END') ? '있음' : '없음'})`);
    return `줄바꿈되어 ${LONG_TOKEN.length}자 전체 인쇄(UNIQUE_END 포함)`;
  });

  const midId = 'qa-longtext-midtoken';
  await seedReportFixture(page, { id: midId, name: '[테스트] 중간 식별자', fx: { key: 'lt-midtoken', short: false, broker: true, sparse: false, managerName: '', noPhotos: false }, overrides: { risks: `등기 식별번호 ${MID_TOKEN} 확인 필요.` } });
  await check('token', '중간 길이 식별자: 칸 안에서 줄바꿈되어 전체 인쇄', async () => {
    await openDetail(midId);
    const { text, result } = await savePdf('midtoken');
    assert(result?.pdf && /PDF를 저장했습니다/.test(text), `저장 안 됨: ${text}`);
    const file = path.join(OUT, 'long-midtoken.pdf');
    await writeFile(file, result.pdf);
    const all = squash([...Array(pageCount(file)).keys()].map((i) => pageText(file, i + 1, true)).join(''));
    assert(all.includes(MID_TOKEN), 'PDF에 식별자 전체 없음');
    assert(!(result.inspection?.issues || []).length, JSON.stringify(result.inspection?.issues));
    return `${MID_TOKEN.length}자 전체 인쇄 · 잘림 0`;
  });

  // Long 매입 판단(종합의견): blocked, and the message names the data-room field, not only the pushed-out checklist.
  const acqId = 'qa-longtext-acquisition';
  await seedReportFixture(page, { id: acqId, name: '[테스트] 긴 종합의견', fx: { key: 'lt-acq', short: false, broker: true, sparse: false, managerName: '', noPhotos: false }, overrides: { overallOpinion: Array(14).fill('확인된 토지·건물·입지·명도·권리 정보를 종합해 매입 판단 근거를 확정합니다.').join(' ') } });
  await check('acquisition', '긴 종합의견: 저장 차단 + 데이터룸 종합의견을 고칠 곳으로 안내', async () => {
    await openDetail(acqId);
    const { text } = await savePdf('acquisition');
    assert(/저장을 멈췄습니다/.test(text), `차단 안 됨: ${text.slice(0, 120)}`);
    assert(/데이터룸 '종합의견'/.test(text), `안내가 입력 칸을 가리키지 않음: ${text.slice(0, 200)}`);
    // 루인 7457137785: the pushed-out card and the cause field read apart; a field guessed from the page is only a candidate.
    assert(/원인 후보: 이 쪽에서 가장 긴 데이터룸 '종합의견'|데이터룸 '종합의견' 문구가 길어 '[^']*' 칸 글이 잘림|데이터룸 '종합의견' 문구가 길어 글이 잘림/.test(text), `원인과 잘린 칸 구분 안 됨: ${text.slice(0, 220)}`);
    return text.slice(0, 220);
  });

  // Detector unit cases on the real page (루인 sample 2 and designed "…").
  await check('detector', '작은 박스 속 <p><strong>HEAD</strong> 긴 본문</p>·가로 넘침·말줄임 판정', async () => {
    const out = await page.evaluate(async () => {
      const m = await import('/src/domain/professionalReport/reportLayoutFit.ts');
      const long = '가'.repeat(400);
      const make = (inner) => { const host = document.createElement('div'); host.innerHTML = `<div class="d1-sheet" style="position:relative;width:600px;height:400px;overflow:hidden">${inner}</div>`; document.body.appendChild(host); const n = m.findReportLayoutIssues(host).length; host.remove(); return n; };
      return {
        mixedChildren: make(`<div style="width:175px;height:30px;overflow:hidden"><p style="margin:0;font-size:12px"><strong>HEAD</strong> ${long}</p></div>`),
        horizontalNoWrap: make(`<div style="width:175px;overflow:hidden;white-space:nowrap">${'X'.repeat(120)}</div>`),
        designedEllipsis: make(`<div style="width:175px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">${'X'.repeat(120)}</div>`),
        designedClamp: make(`<p style="width:175px;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden">${long}</p>`),
        acquisitionClamp: make(`<div class="dd-acquisition"><p style="width:175px;margin:0;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden">${long}</p></div>`),
        checklistEllipsis: make(`<ol class="dd-checklist"><li style="width:120px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">잔금일 기준 명도 및 인도 범위 계약서 명문화</li></ol>`),
        priceEllipsis: make(`<div class="dd-price-card"><strong style="display:block;width:60px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis">41억 5,000만원 매도희망가</strong></div>`),
        fits: make(`<div style="width:175px;height:60px;overflow:hidden"><p style="margin:0;font-size:12px"><strong>HEAD</strong> 짧은 본문</p></div>`),
      };
    });
    assert(out.mixedChildren > 0, `자식 있는 글 잘림 감지 못함 ${JSON.stringify(out)}`);
    assert(out.horizontalNoWrap > 0, `가로 잘림 감지 못함 ${JSON.stringify(out)}`);
    assert(out.designedEllipsis === 0 && out.designedClamp === 0, `의도된 말줄임을 잘림으로 봄 ${JSON.stringify(out)}`);
    assert(out.acquisitionClamp > 0 && out.checklistEllipsis > 0, `필수 문장 말줄임을 통과시킴 ${JSON.stringify(out)}`);
    assert(out.priceEllipsis > 0, `가격 말줄임을 통과시킴 ${JSON.stringify(out)}`);
    assert(out.fits === 0, `들어맞는 글을 잘림으로 봄 ${JSON.stringify(out)}`);
    return JSON.stringify(out);
  });

  // The 1P's designed "…" (long text without short labels) must still save: blocked only for silent cuts.
  await check('detector', '1P 의도된 말줄임은 저장 허용', async () => {
    const id1 = 'qa-longtext-1p';
    await seedReportFixture(page, { id: id1, name: '[테스트] 1P 말줄임', fx: { key: 'lt-1p', short: false, broker: false, sparse: false, managerName: '' } });
    await page.goto(`${BASE_URL}/document/proposal/${id1}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('.d1-sheet', { timeout: 30_000 });
    const ellipsized = await page.evaluate(() => [...document.querySelectorAll('.d1-sheet *')].filter((e) => { const s = getComputedStyle(e); return (s.textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth + 1) || (s.webkitLineClamp && s.webkitLineClamp !== 'none' && e.scrollHeight > e.clientHeight + 1); }).length);
    const { text } = await savePdf('1p-ellipsis');
    assert(/PDF를 저장했습니다/.test(text), text);
    return `말줄임 ${ellipsized}곳 · 저장됨`;
  });

  // Engine guard alone (browser check skipped): squeeze the card on the server page and expect LAYOUT_OVERFLOW.
  await check('guard', '고정 엔진 단독 차단(LAYOUT_OVERFLOW)', async () => {
    const payload = payloads.get('note11-photo');
    assert(payload, '11줄 요청을 받지 못함');
    try {
      await renderReportPdf({ browser, distDir: DIST, payload, mutateCss: 'html:root .daon-detail-page-4 .dd-reason-three{height:22mm!important;flex:none!important}' });
    } catch (error) {
      assert(error.code === 'LAYOUT_OVERFLOW', `다른 오류: ${error.code} ${error.message}`);
      assert(/고칠 곳: 4쪽.*리스크의 투명성/.test(error.message), error.message);
      return error.message.slice(0, 160);
    }
    throw new Error('잘린 쪽을 그대로 인쇄함');
  });
  if (pageErrors.length) record('page', '페이지 오류', 'FAIL', pageErrors.join(' | '));
} catch (error) {
  record('setup', '실행', 'FAIL', error instanceof Error ? error.message.slice(0, 600) : String(error));
} finally {
  await browser.close();
}

const failed = results.filter((r) => r.status === 'FAIL').length;
await writeFile(path.join(OUT, 'long-text.json'), JSON.stringify({ results }, null, 2));
console.log(`\nLong-text output check: PASS ${results.length - failed} / FAIL ${failed}`);
process.exit(failed ? 1 : 0);
