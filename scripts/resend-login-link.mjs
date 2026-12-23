// 1회성: 김은미 대표 계정에 '로그인 링크 다시 보내기'(비밀번호 설정 메일)를 운영 권한 화면에서 누른다.
// 2026-12-22 루치오 지시("접속 안 했으면 다시 메일 보내, 승인 필요 없이"). 대상: k로 시작하는 gmail 계정 정확히 1개일 때만.
// 주소는 화면에서만 읽고 로그에는 가린 형태만 남긴다.
// 재발송 기록: 2026-12-22 17:28 KST 2차(14:48 이후 접속 없음).
// 재발송 기록: 2026-12-23 10:05 KST 3차(12/22 17:28 이후 접속 없음, 마지막 로그인 12/16).
import { chromium } from 'playwright';

const base = new URL(process.env.DAON_PRODUCTION_BASE_URL || 'https://real-estate-report-lime.vercel.app');
const email = process.env.DAON_PRODUCTION_OWNER_EMAIL?.trim() || '';
const password = process.env.DAON_PRODUCTION_OWNER_PASSWORD || '';
if (!email || !password) throw new Error('운영 계정 Secret 없음');
const mask = (e) => String(e || '').replace(/(^.).*(@.*$)/, '$1***$2');
const TARGET = /^k[\w.+-]*@gmail\.com$/i;

const browser = await chromium.launch();
let out = { ok: false };
try {
  const page = await (await browser.newContext({ locale: 'ko-KR', viewport: { width: 1440, height: 900 } })).newPage();
  await page.goto(base.href, { waitUntil: 'domcontentloaded' });
  await page.getByLabel('이메일').fill(email);
  await page.getByLabel('비밀번호').fill(password);
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await page.waitForFunction(() => !document.body?.innerText.includes('운영자 로그인'), undefined, { timeout: 30000 });
  await page.goto(new URL('/access', base).href, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  const refresh = page.getByRole('button', { name: /목록 새로고침/ });
  if (await refresh.count()) await refresh.first().click().catch(() => {});
  await page.waitForFunction((src) => new RegExp(src, 'i').test(document.body.innerText), 'k[\\w.+-]*@gmail\\.com', { timeout: 20000 }).catch(() => {});
  const emails = [...new Set(((await page.locator('body').innerText()).match(/[\w.+-]+@[\w.-]+\.\w+/g) || []))];
  const targets = emails.filter((e) => TARGET.test(e));
  if (targets.length !== 1) throw new Error(`대상 계정이 1개가 아님: ${targets.map(mask).join(', ') || '없음'} / 전체 ${emails.map(mask).join(', ')}`);
  const target = targets[0];
  const row = page.locator('div', { hasText: target }).filter({ has: page.getByRole('button', { name: '로그인 링크 다시 보내기' }) }).last();
  page.once('dialog', (d) => d.accept());
  await row.getByRole('button', { name: '로그인 링크 다시 보내기' }).click();
  await page.waitForFunction(() => /비밀번호 설정 메일을 보냈습니다|메일을 보내지 못했습니다/.test(document.body.innerText), undefined, { timeout: 30000 });
  const body = await page.locator('body').innerText();
  const sent = /비밀번호 설정 메일을 보냈습니다/.test(body);
  out = { ok: sent, target: mask(target), sentAt: new Date().toISOString(), message: sent ? '발송 완료 문구 확인' : '발송 실패 문구' };
} catch (e) { out = { ok: false, error: String(e?.message || e).slice(0, 300) }; }
finally { await browser.close(); }
console.log('RESEND_JSON ' + JSON.stringify(out));
process.exit(out.ok ? 0 : 1);
