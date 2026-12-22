// 중개사 시범 전 운영 실측(읽기 전용). 로그인 → 물건 목록 → 자료실 → 수정 화면(저장 안 함) → 1P·7P → PDF 저장 → 지도·사진 칸 → 권한 화면.
// 운영 DB에 쓰지 않는다: 저장·삭제·초대·생성 버튼은 누르지 않는다. 결과는 PILOT_JSON 한 줄 + 캡처(artifact).
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const base = new URL(process.env.DAON_PRODUCTION_BASE_URL || 'https://real-estate-report-lime.vercel.app');
const email = process.env.DAON_PRODUCTION_OWNER_EMAIL?.trim() || '';
const password = process.env.DAON_PRODUCTION_OWNER_PASSWORD || '';
const PROPERTY = process.env.PILOT_PROPERTY_ID || 'sample-bangbae-815-11';
const OUT = 'pilot-out'; mkdirSync(OUT, { recursive: true });
if (!email || !password) throw new Error('운영 계정 Secret 없음');

const results = []; const consoleErrors = []; const pdfResponses = [];
const mask = (e) => String(e || '').replace(/(^.).*(@.*$)/, '$1***$2');
async function step(id, label, fn) {
  const t0 = Date.now();
  try {
    const evidence = await fn();
    // G1 리허설: 화면에 보이는 오류 문구도 FAIL(녹화에 그대로 찍힘).
    const seen = currentPage ? (await currentPage.locator('body').innerText().catch(() => '')).match(/(오류가 발생|실패했습니다|불러오지 못했|찾을 수 없습니다|undefined|NaN|\[object Object\])/) : null;
    if (seen) throw new Error(`화면 오류 문구: ${seen[0]} · ${evidence}`);
    results.push({ id, label, verdict: 'PASS', ms: Date.now() - t0, evidence });
  }
  catch (e) { results.push({ id, label, verdict: 'FAIL', ms: Date.now() - t0, evidence: String(e?.message || e).slice(0, 300) }); }
}
let currentPage = null;
const text = (page) => page.locator('body').innerText();

const browser = await chromium.launch();
try {
  for (const [dev, viewport] of [['pc', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
    const ctx = await browser.newContext({ viewport, acceptDownloads: true, locale: 'ko-KR', ...(dev === 'phone' ? { isMobile: true, hasTouch: true, deviceScaleFactor: 3, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' } : {}) });
    const page = await ctx.newPage(); currentPage = page;
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`${dev}: ${m.text().slice(0, 160)}`); });
    page.on('pageerror', (e) => consoleErrors.push(`${dev} pageerror: ${e.message.slice(0, 160)}`));
    page.on('response', (r) => { if (r.url().includes('/api/report-pdf')) pdfResponses.push(`${dev} ${r.status()}`); });
    // 지도 진단: 카카오 관련 응답·실패·콘솔(모든 종류)을 모아 2m 근거에 붙인다.
    const kakaoNet = [];
    page.on('response', (r) => { const u = r.url(); if (/kakao|daumcdn/.test(u)) kakaoNet.push(`${r.status()} ${new URL(u).host}${new URL(u).pathname.slice(0, 40)}`); });
    page.on('requestfailed', (r) => { const u = r.url(); if (/kakao|daumcdn/.test(u)) kakaoNet.push(`FAILED ${new URL(u).host}${new URL(u).pathname.slice(0, 40)} ${r.failure()?.errorText || ''}`); });
    page.on('pageerror', (e) => kakaoNet.push(`pageerror: ${String(e.message).slice(0, 120)}`));
    page.on('console', (m) => { if (m.type() === 'error' || /kakao|map|appkey|domain|CSP|Refused/i.test(m.text())) kakaoNet.push(`console.${m.type()}: ${m.text().slice(0, 120)}`); });
    const shot = (name) => page.screenshot({ path: `${OUT}/${dev}-${name}.png`, fullPage: false });
    const go = async (path) => { await page.goto(new URL(path, base).href, { waitUntil: 'domcontentloaded' }); await page.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {}); };

    await step(`${dev}-1`, '로그인', async () => {
      await go('/');
      await page.getByLabel('이메일').fill(email);
      await page.getByLabel('비밀번호').fill(password);
      await page.getByRole('button', { name: '로그인', exact: true }).click();
      await page.waitForFunction(() => !document.body?.innerText.includes('운영자 로그인'), undefined, { timeout: 30000 });
      if ((await text(page)).includes('로그인에 실패')) throw new Error('로그인 실패 문구');
      await shot('1-home'); return 'OK';
    });
    await step(`${dev}-2`, '물건 목록', async () => {
      await go('/properties'); await page.waitForSelector('[aria-label="물건 목록"] li, .empty', { timeout: 20000 });
      const n = await page.locator('[aria-label="물건 목록"] li').count();
      await shot('2-list'); if (!n) throw new Error('물건 0건'); return `${n}건`;
    });
    // 2026-12-14 루치오 "지도가 안 보이면 꽝": 목록 지도(카카오) 실제 표시 확인.
    await step(`${dev}-2m`, '목록 지도 표시', async () => {
      await page.waitForFunction(() => Boolean(window.kakao?.maps?.Map) || /지도 미표시|좌표가 저장된 물건이 없/.test(document.body.innerText), undefined, { timeout: 40000 }).catch(() => {});
      await page.waitForTimeout(2500);
      const kakao = await page.evaluate(() => Boolean(window.kakao?.maps?.Map));
      const foot = (await page.locator('.portfolio-map-foot').first().innerText().catch(() => '')).trim();
      const tiles = await page.locator('.portfolio-map-canvas img, .portfolio-map-canvas canvas').count();
      const sdkTag = await page.evaluate(() => { const s = document.getElementById('kakao-maps-sdk'); if (!s) return 'script 없음'; const e = performance.getEntriesByName(s.src)[0]; return `script(loaded=${s.dataset.loaded || 'no'} src=${s.src.replace(/appkey=[^&]+/, 'appkey=***').slice(0, 90)} perf=${e ? Math.round(e.duration) + 'ms/' + e.transferSize + 'B' : '없음'} csp=${document.querySelector('meta[http-equiv="Content-Security-Policy"]') ? 'meta' : '-'})`; });
      await shot('2m-map');
      if (!kakao || !tiles || /미표시/.test(foot)) throw new Error(`kakao.maps=${kakao} 타일=${tiles} ${foot} | ${sdkTag} | ${kakaoNet.slice(0, 12).join(' ; ') || '카카오 요청 0'}`);
      return `kakao.maps=true 타일=${tiles} ${foot}`;
    });
    await step(`${dev}-3`, '자료실(물건 상세)', async () => {
      await go(`/property/${PROPERTY}`); await page.waitForTimeout(2500);
      const t = await text(page); await shot('3-dataroom');
      if (/찾을 수 없|없는 물건/.test(t)) throw new Error('물건 없음'); return t.slice(0, 60).replace(/\s+/g, ' ');
    });
    // 2026-12-22 #132: '확인할 것'에 보고서 필수 빈칸 줄(있으면). 읽기만 한다.
    await step(`${dev}-3c`, '확인할 것(보고서 필수 빈칸)', async () => {
      const box = page.locator('.property-hub-checks');
      if (!(await box.count())) return '확인할 것 없음(빈칸 0)';
      const t = (await box.first().innerText()).replace(/\s+/g, ' ');
      if (/undefined|NaN/.test(t)) throw new Error(`표시 오류: ${t.slice(0, 120)}`);
      return t.slice(0, 120);
    });
    await step(`${dev}-4`, '지도 표시', async () => {
      const kakao = await page.evaluate(() => Boolean(window.kakao?.maps));
      const tiles = await page.locator('img[src*="daumcdn"], img[src*="map.kakao"], img[src*="pstatic"], canvas').count();
      return `kakao.maps=${kakao} 타일·캔버스=${tiles}`;
    });
    await step(`${dev}-5`, '수정 화면(저장 안 함)·사진 칸', async () => {
      await go(`/property/${PROPERTY}/edit`); await page.waitForTimeout(2500);
      const inputs = await page.locator('input, textarea').count();
      const files = await page.locator('input[type=file]').count();
      await shot('5-edit'); if (inputs < 5) throw new Error(`입력칸 ${inputs}개`); return `입력칸 ${inputs}, 파일칸 ${files}`;
    });
    // 12/22: #126 저장 버튼 가림 수정·#127 공공자료 자동 입력이 운영에서 실제로 되는지. 새 물건 화면만 쓰고 저장은 누르지 않음.
    await step(`${dev}-5s`, '저장하기 버튼 안 가림(새 물건 화면)', async () => {
      await go('/property/new'); await page.waitForTimeout(2500);
      const out = [];
      // 휴대폰은 저장 버튼이 화면 아래 고정이라 어느 스크롤에서도 눌려야 함. PC는 머리줄 버튼이라 맨 위에서만 확인.
      for (const ratio of dev === 'phone' ? [0, 0.5, 1] : [0]) {
        await page.evaluate((r) => window.scrollTo(0, (document.documentElement.scrollHeight - window.innerHeight) * r), ratio);
        const hit = await page.evaluate(() => {
          const b = [...document.querySelectorAll('button')].find((x) => x.classList.contains('form-save-button') || x.textContent?.trim() === '저장하기');
          if (!b) return { ok: false, why: '저장 버튼 없음' };
          const r = b.getBoundingClientRect(); const tabs = document.querySelector('.bottom-tabs'); const t = tabs?.getBoundingClientRect();
          const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return { ok: b.contains(top) && (!t || t.height === 0 || r.bottom <= t.top), why: `버튼 ${Math.round(r.top)}~${Math.round(r.bottom)} 메뉴 ${t ? Math.round(t.top) : '-'}` };
        });
        if (!hit.ok) throw new Error(`스크롤 ${ratio}: ${hit.why}`);
        out.push(hit.why);
      }
      return out.join(' | ');
    });
    await step(`${dev}-5a`, '공공자료 자동 입력(저장 안 함)', async () => {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.getByLabel('건물 조회 주소').fill('서울 종로구 난계로 233');
      await page.getByRole('button', { name: '조회하고 자동 입력' }).click();
      const note = page.getByTestId('discovery-autofill');
      await note.waitFor({ timeout: 40000 });
      const text = (await note.textContent()) || '';
      await shot('5a-autofill');
      if (!/연면적/.test(text)) throw new Error(`자동 입력 안내에 연면적 없음: ${text.slice(0, 120)}`);
      return text.replace(/\s+/g, ' ').slice(0, 160);
    });
    await step(`${dev}-6`, '사진 올리는 곳(자료실)', async () => {
      await go(`/property/${PROPERTY}`); await page.waitForTimeout(2000);
      const files = await page.locator('input[type=file]').count();
      return `파일 올리기 칸 ${files}개`;
    });
    for (const [kind, label] of [['proposal', '1P'], ['report', '7P']]) {
      await step(`${dev}-7${label}`, `${label} 보고서 화면`, async () => {
        await go(`/document/${kind}/${PROPERTY}`);
        await page.getByRole('button', { name: /PDF 저장|PDF 만드는 중/ }).first().waitFor({ timeout: 60000 });
        await page.waitForTimeout(1500); await shot(`7-${kind}`); return 'PDF 버튼 표시';
      });
      await step(`${dev}-8${label}`, `${label} PDF 저장`, async () => {
        const dl = page.waitForEvent('download', { timeout: 75000 });
        await page.getByRole('button', { name: 'PDF 저장' }).first().click();
        const dialog = page.getByRole('dialog');
        if (await dialog.isVisible({ timeout: 3000 }).catch(() => false)) { await shot(`8-${kind}-blank-dialog`); await dialog.getByRole('button', { name: /PDF 저장/ }).click(); }
        const d = await dl; const p = `${OUT}/${dev}-${kind}.pdf`; await d.saveAs(p);
        const size = (await import('node:fs')).statSync(p).size; if (size < 50000) throw new Error(`PDF ${size}B`); return `${Math.round(size / 1024)}KB`;
      });
    }
    if (dev === 'pc') await step('pc-9', '사용자 권한·초대 현황', async () => {
      await go('/access'); await page.waitForTimeout(3000);
      const t = await text(page); await page.screenshot({ path: `${OUT}/pc-9-access-masked.png`, mask: [page.locator('small, strong')] });
      const emails = [...new Set(t.match(/[\w.+-]+@[\w.-]+\.\w+/g) || [])].map(mask);
      const roles = ['대표 관리자', '관리', '편집', '조회'].map((r) => `${r}:${(t.match(new RegExp(r, 'g')) || []).length}`);
      return `계정 ${emails.length}개 (${emails.join(', ')}) · 사용중 ${(t.match(/사용 중/g) || []).length} · ${roles.join(' ')}`;
    });
    await ctx.close();
  }
} finally { await browser.close(); }

const pass = results.filter((r) => r.verdict === 'PASS').length;
const out = { checkedAt: new Date().toISOString(), base: base.origin, property: PROPERTY, pass, total: results.length, results, pdfResponses, consoleErrors: [...new Set(consoleErrors)].slice(0, 30) };
writeFileSync(`${OUT}/result.json`, JSON.stringify(out, null, 1));
console.log('PILOT_JSON ' + JSON.stringify(out));
process.exit(pass === results.length ? 0 : 1);
