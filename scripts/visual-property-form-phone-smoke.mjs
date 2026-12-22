// 휴대폰 물건 수정 화면: '저장하기'가 하단 메뉴에 가려지지 않고 실제로 눌리는지, 층별 임대차 입력이 저장돼 보고서 2쪽 표로 나오는지 확인한다.
// 2026-12-19: 고정 저장 버튼이 하단 메뉴 밑에 깔려 휴대폰에서 저장을 누를 수 없었다(운영에서도 같았음). 시험 자료만 사용, 로컬 QA 서버 전용.
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { SEED_ID, waitForSeed } from './lib/report-qa-fixtures.mjs';

const BASE_URL = process.env.REPORT_QA_BASE_URL || 'http://127.0.0.1:4174';
const ARTIFACT_DIR = 'artifacts/agent-qa';
await mkdir(ARTIFACT_DIR, { recursive: true });
const browser = await chromium.launch({ headless: true });
try {
  for (const [device, viewport] of [['phone', { width: 390, height: 844 }], ['small-phone', { width: 320, height: 640 }], ['tablet', { width: 768, height: 1024 }]]) {
    const page = await browser.newPage({ viewport });
    await page.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
    await waitForSeed(page);
    await page.goto(`${BASE_URL}/property/${SEED_ID}/edit`, { waitUntil: 'domcontentloaded' });
    const editor = page.locator('.lease-rows-editor');
    await editor.waitFor({ timeout: 30_000 });
    await page.locator('.bottom-tabs').waitFor({ timeout: 30_000 });

    // 2026-12-22: at 701-900px the button was lifted onto the page title. The title must be readable at the top.
    const titleHit = await page.evaluate(() => {
      const h = document.querySelector('.page-header h1'); if (!h) return { ok: false, why: '제목 없음' };
      const r = h.getBoundingClientRect(); const top = document.elementFromPoint(r.left + Math.min(r.width, 60) / 2, r.top + r.height / 2);
      return { ok: h.contains(top), why: `제목 ${Math.round(r.top)}~${Math.round(r.bottom)} 위에 ${top && top.tagName}.${top && top.className}` };
    });
    if (!titleHit.ok) throw new Error(`${device}: 페이지 제목이 가려짐 ${titleHit.why}`);

    // The point actually tapped must belong to the save button, at the top, middle and bottom of the page scroll.
    for (const ratio of [0, 0.5, 1]) {
      await page.evaluate((r) => window.scrollTo(0, (document.documentElement.scrollHeight - window.innerHeight) * r), ratio);
      const hit = await page.evaluate(() => {
        const button = [...document.querySelectorAll('button')].find((b) => b.classList.contains('form-save-button'));
        const tabs = document.querySelector('.bottom-tabs');
        if (!button || !tabs) return { ok: false, why: '저장 버튼 또는 하단 메뉴 없음' };
        const r = button.getBoundingClientRect(); const t = tabs.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { ok: button.contains(top) && r.bottom <= t.top && r.top >= 0, why: `버튼 ${Math.round(r.top)}~${Math.round(r.bottom)}, 하단 메뉴 ${Math.round(t.top)}~` };
      });
      if (!hit.ok) throw new Error(`${device}: 저장하기 버튼이 가려짐 (스크롤 ${ratio}) ${hit.why}`);
    }

    await editor.scrollIntoViewIfNeeded();
    await editor.getByRole('button', { name: '층 추가' }).click();
    const row = editor.locator('.lease-row-fields').last();
    await row.getByLabel('층', { exact: true }).fill('1층');
    await row.getByLabel('용도·임차').fill('시험 임차');
    await row.getByLabel('보증금(만원)').fill('5000');
    await row.getByLabel('월세(만원)').fill('350');
    await row.getByLabel('비고').click();
    if (!(await editor.locator('.lease-rows-summary').innerText()).includes('월세 350만')) throw new Error(`${device}: 임대차 합계가 입력과 다름`);
    if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) throw new Error(`${device}: 가로 넘침`);
    await page.screenshot({ path: `${ARTIFACT_DIR}/property-form-${device}.png` });
    await page.getByRole('button', { name: '저장하기' }).click(); // a real tap: fails if anything covers the button
    await page.waitForURL((url) => !url.pathname.endsWith('/edit'), { timeout: 30_000 });

    await page.goto(`${BASE_URL}/document/report/${SEED_ID}`, { waitUntil: 'domcontentloaded' });
    await page.getByText('층별 임대차 현황').first().waitFor({ timeout: 60_000 });
    const lease = (await page.locator('[class*="dd-lease"]').allInnerTexts()).join(' ');
    for (const expected of ['시험 임차', '5,000만', '350만']) if (!lease.includes(expected)) throw new Error(`${device}: 보고서 임대차 표에 '${expected}' 없음`);
    await page.close();
  }
  console.log('Rendered phone property form save + lease roll QA: PASS');
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
