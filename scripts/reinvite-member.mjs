// 운영 초대 재발송(루치오 요청 2026-12-14, 3차 22:04 KST 유효시간 연장 후): 만료된 초대 링크를 대신할 새 메일을 보낸다.
// 운영자 로그인 → /access 사용자 목록에서 이름으로 대상 1명 찾기 → 같은 역할로 invite_user 재호출.
// 이미 비밀번호를 정한(확인된) 계정이라 초대가 거부되면 비밀번호 설정(재설정) 메일로 대신 보낸다.
// 이메일 전체·토큰은 출력하지 않는다. 결과는 REINVITE_JSON 한 줄.
import { chromium } from 'playwright';

const base = new URL(process.env.DAON_PRODUCTION_BASE_URL || 'https://real-estate-report-lime.vercel.app');
const email = process.env.DAON_PRODUCTION_OWNER_EMAIL?.trim() || '';
const password = process.env.DAON_PRODUCTION_OWNER_PASSWORD || '';
const targetName = process.env.REINVITE_TARGET_NAME?.trim() || '';
if (!email || !password || !targetName) throw new Error('Secret 또는 대상 이름 없음');
const mask = (e) => String(e || '').replace(/(^.).*(@.*$)/, '$1***$2');
const out = { target: targetName, at: new Date().toISOString() };

const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ locale: 'ko-KR' });
  const page = await ctx.newPage();
  let adminReq = null; let listBody = null;
  page.on('request', (r) => { if (r.url().includes('/functions/v1/remote-auth-admin') && r.method() === 'POST') adminReq = { url: r.url(), headers: r.headers() }; });
  page.on('response', async (r) => {
    if (!r.url().includes('/functions/v1/remote-auth-admin') || r.request().method() !== 'POST') return;
    try { const b = JSON.parse(r.request().postData() || '{}'); if (b.action === 'list_profiles') listBody = await r.json(); } catch { /* ignore */ }
  });
  await page.goto(new URL('/', base).href, { waitUntil: 'domcontentloaded' });
  await page.getByLabel('이메일').fill(email);
  await page.getByLabel('비밀번호').fill(password);
  await page.getByRole('button', { name: '로그인', exact: true }).click();
  await page.waitForFunction(() => !document.body?.innerText.includes('운영자 로그인'), undefined, { timeout: 30000 });
  await page.goto(new URL('/access', base).href, { waitUntil: 'domcontentloaded' });
  for (let i = 0; i < 60 && !listBody; i += 1) await page.waitForTimeout(500);
  if (!adminReq || !listBody) throw new Error('사용자 목록을 읽지 못함');
  const profiles = Array.isArray(listBody.profiles) ? listBody.profiles : [];
  // 이름이 이메일로 저장된 계정이 있어, 이름이 안 맞으면 초대 생성 시각(분 단위)으로 찾는다.
  const createdKey = process.env.REINVITE_TARGET_CREATED?.trim() || '';
  let matches = profiles.filter((p) => String(p.display_name || '').includes(targetName));
  if (!matches.length && createdKey) matches = profiles.filter((p) => String(p.created_at || '').startsWith(createdKey));
  out.matches = matches.length;
  out.list = profiles.map((p) => ({ email: mask(p.email), name: String(p.display_name || '').replace(/^(.).*$/u, '$1…'), role: p.role, active: p.is_active, createdAt: String(p.created_at || '').slice(0, 16) }));
  if (matches.length !== 1) throw new Error(`대상 ${matches.length}명(1명이어야 함)`);
  const t = matches[0];
  Object.assign(out, { email: mask(t.email), role: t.role, active: t.is_active, createdAt: t.created_at });

  const headers = { ...adminReq.headers }; delete headers['content-length'];
  const call = (body) => page.request.post(adminReq.url, { headers, data: body });
  const res = await call({ action: 'invite_user', email: t.email, role: t.role, displayName: t.display_name });
  out.invite = { status: res.status(), error: res.ok() ? null : (await res.json().catch(() => ({}))).error ?? null };
  if (res.ok()) { out.sent = 'invite'; }
  else {
    // 확인된 계정은 초대가 거부된다 → 같은 주소로 비밀번호 설정 메일(공개 recover, 로그인 화면의 '비밀번호 찾기'와 같은 경로).
    const supa = new URL(adminReq.url).origin;
    const rec = await page.request.post(`${supa}/auth/v1/recover?redirect_to=${encodeURIComponent(base.origin + '/')}`, {
      headers: { apikey: headers.apikey, 'content-type': 'application/json' }, data: { email: t.email },
    });
    out.recover = { status: rec.status(), error: rec.ok() ? null : (await rec.text()).slice(0, 160) };
    out.sent = rec.ok() ? 'recover' : 'none';
  }
  out.sentAt = new Date().toISOString();
} catch (e) { out.error = String(e?.message || e).slice(0, 200); }
finally { await browser.close(); }
console.log(`REINVITE_JSON ${JSON.stringify(out)}`);
if (!out.sent || out.sent === 'none') process.exitCode = 1;
