// 초대·재설정 메일 링크 화면 실렌더 검사 (2026-12-11). Supabase 요청은 전부 가짜 응답으로 막아 운영 DB에 닿지 않는다.
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const BASE_URL = process.env.REPORT_REMOTE_QA_BASE_URL || 'http://127.0.0.1:4177';
const ARTIFACT_DIR = process.env.AUTH_LINK_QA_DIR || 'artifacts/agent-qa';
await mkdir(ARTIFACT_DIR, { recursive: true });

const browser = await chromium.launch({ headless: true });
const results = [];
const pass = (name) => { results.push(name); console.log(`PASS ${name}`); };

async function mockedPage(viewport, calls) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route(/supabase\.co\//, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    calls.push(`${req.method()} ${url.pathname}`);
    if (url.pathname === '/auth/v1/user' && req.method() === 'GET') return route.fulfill({ json: { id: 'qa-user' } });
    if (url.pathname === '/auth/v1/user' && req.method() === 'PUT') {
      const body = JSON.parse(req.postData() || '{}');
      calls.push(`password-length:${String(body.password || '').length}`);
      return route.fulfill({ json: { id: 'qa-user' } });
    }
    if (url.pathname === '/auth/v1/recover') return route.fulfill({ json: {} });
    if (url.pathname === '/rest/v1/profiles') return route.fulfill({ json: [{ user_id: 'qa-user', email: 'qa@example.test', display_name: 'QA', role: 'editor', is_active: true, created_at: '2026-12-11T00:00:00Z', updated_at: '2026-12-11T00:00:00Z' }] });
    return route.fulfill({ json: [] });
  });
  return { context, page, errors };
}

try {
  for (const [label, viewport] of [['pc', { width: 1360, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
    // 1) 초대 링크 → 비밀번호 만들기 → 저장 → 업무 화면
    const calls = [];
    const { context, page, errors } = await mockedPage(viewport, calls);
    await page.goto(`${BASE_URL}/#access_token=qa-access&expires_in=3600&refresh_token=qa-refresh&token_type=bearer&type=invite`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: '비밀번호 만들기' }).waitFor({ state: 'visible', timeout: 30_000 });
    if (page.url().includes('access_token')) throw new Error('토큰이 주소창에 남음');
    await page.screenshot({ path: `${ARTIFACT_DIR}/auth-invite-set-password-${label}.png`, fullPage: true });
    await page.getByLabel('새 비밀번호', { exact: true }).fill('short');
    await page.getByLabel('새 비밀번호 확인').fill('short');
    await page.getByRole('button', { name: '비밀번호 저장하고 시작하기' }).click();
    await page.getByText('비밀번호는 8자 이상으로 정해 주세요.').waitFor({ state: 'visible' });
    if (calls.some((c) => c === 'PUT /auth/v1/user')) throw new Error('짧은 비밀번호가 서버로 감');
    await page.getByLabel('새 비밀번호', { exact: true }).fill('qa-pass-1234');
    await page.getByLabel('새 비밀번호 확인').fill('qa-pass-1234');
    await page.getByRole('button', { name: '비밀번호 저장하고 시작하기' }).click();
    await page.getByRole('heading', { name: '비밀번호 만들기' }).waitFor({ state: 'detached', timeout: 30_000 });
    if (!calls.includes('PUT /auth/v1/user') || !calls.includes('password-length:12')) throw new Error(`비밀번호 저장 요청 없음: ${calls.join(', ')}`);
    if (await page.getByRole('heading', { name: '운영자 로그인' }).count()) throw new Error('저장 후에도 로그인 화면');
    const stored = await page.evaluate(() => JSON.stringify(Object.keys(sessionStorage)));
    if (errors.length) throw new Error(`page errors: ${errors.join(' | ')}`);
    pass(`${label} 초대 링크 → 비밀번호 만들기 → 저장 후 업무 화면 (sessionStorage keys ${stored})`);
    await context.close();

    // 2) 만료된 링크 → 한국어 안내 + 로그인 화면
    const calls2 = [];
    const p2 = await mockedPage(viewport, calls2);
    await p2.page.goto(`${BASE_URL}/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired`, { waitUntil: 'networkidle' });
    await p2.page.getByText('메일 링크가 만료됐습니다').waitFor({ state: 'visible', timeout: 30_000 });
    await p2.page.getByRole('heading', { name: '운영자 로그인' }).waitFor({ state: 'visible' });
    await p2.page.screenshot({ path: `${ARTIFACT_DIR}/auth-link-expired-${label}.png`, fullPage: true });
    pass(`${label} 만료 링크 → 안내 + 로그인 화면`);

    // 3) 비밀번호 찾기 → 재설정 메일 요청
    await p2.page.getByRole('button', { name: '비밀번호를 잊으셨나요?' }).click();
    await p2.page.getByRole('heading', { name: '비밀번호 찾기' }).waitFor({ state: 'visible' });
    await p2.page.getByLabel('이메일').fill('qa@example.test');
    await p2.page.getByRole('button', { name: '링크 보내기' }).click();
    await p2.page.waitForFunction(() => document.body.innerText.includes('메일'), null, { timeout: 10_000 });
    if (!calls2.some((c) => c === 'POST /auth/v1/recover')) throw new Error(`재설정 요청 없음: ${calls2.join(', ')}`);
    await p2.page.screenshot({ path: `${ARTIFACT_DIR}/auth-forgot-sent-${label}.png`, fullPage: true });
    if (p2.errors.length) throw new Error(`page errors: ${p2.errors.join(' | ')}`);
    pass(`${label} 비밀번호 찾기 → 재설정 메일 요청`);
    await p2.context.close();
  }
  console.log(`Rendered auth email link QA: PASS ${results.length}/${results.length}`);
} finally {
  await browser.close();
}
