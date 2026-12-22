// 물건 상세 '확인할 것'에 보고서 필수 빈칸(예: 핵심 투자포인트)이 인쇄 전에 미리 보이는지 확인한다.
// 2026-12-22 G1-b 리허설: 필수 빈칸은 인쇄 직전 팝업에서만 보였다. 시험 자료만 사용, 로컬 QA 서버 전용.
import { chromium } from 'playwright';

const BASE_URL = process.env.REPORT_QA_BASE_URL || 'http://127.0.0.1:4174';
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(`${BASE_URL}/property/new`, { waitUntil: 'domcontentloaded' });
  await page.getByLabel('물건명 *', { exact: true }).waitFor({ state: 'visible', timeout: 30_000 });
  await page.getByLabel('물건명 *', { exact: true }).fill('QA 필수 빈칸 물건');
  await page.getByLabel('주소 *', { exact: true }).fill('서울 종로구 QA로 1');
  await page.getByRole('button', { name: /저장/ }).first().click();
  await page.waitForURL(/\/property\/(?!new$)[^/]+$/, { timeout: 20_000 });
  const checks = page.locator('.property-hub-checks');
  await checks.waitFor({ timeout: 20_000 });
  const text = await checks.innerText();
  if (!/보고서 필수 빈칸 \d+개/.test(text)) throw new Error(`'보고서 필수 빈칸' 줄 없음: ${text.replace(/\n/g, ' / ')}`);
  for (const label of ['핵심 투자포인트', '희망매매가']) if (!text.includes(label)) throw new Error(`필수 빈칸 목록에 '${label}' 없음: ${text.replace(/\n/g, ' / ')}`);
  if (text.includes('주소 ·') || /· 주소( |$)/.test(text)) throw new Error('입력한 주소가 빈칸으로 표시됨');
  await checks.getByRole('button', { name: /보고서 필수 빈칸/ }).click();
  await page.waitForURL(/\/edit$/, { timeout: 10_000 });
  console.log('Rendered property hub report-blank check QA: PASS');
} finally {
  await browser.close();
}
