// Guard: read-only invited-user login check (remote-auth-admin action 'login_status').
// Runs the real loginStatus.ts (transpiled in memory) against mocks; no network, no secrets.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const MODULE = 'supabase/functions/remote-auth-admin/loginStatus.ts';
const EDGE = 'supabase/functions/remote-auth-admin/index.ts';
const source = readFileSync(MODULE, 'utf8');
const edge = readFileSync(EDGE, 'utf8');

const dir = mkdtempSync(join(tmpdir(), 'login-status-'));
const file = join(dir, 'loginStatus.mjs');
writeFileSync(file, ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText);
const mod = await import(pathToFileURL(file).href);
rmSync(dir, { recursive: true, force: true });
const { handleLoginStatus, maskEmail, resetLoginStatusRateLimit, LOGIN_STATUS_RATE_LIMIT } = mod;

let count = 0;
const fail = (message) => { throw new Error(`admin login status guard: ${message}`); };
const check = (cond, message) => { if (!cond) fail(message); count += 1; };

const FAKE_SERVICE_ROLE = 'sb_secret_FAKE_service_role_value_do_not_leak_0123456789';
const OWNER = { user_id: 'u-owner', role: 'owner', is_active: true, office_id: 'office-platform' };
const AUTH_USERS = [
  { id: 'u-broker', email: 'Kim.Broker@gmail.com', invited_at: '2026-12-14T01:00:00Z', email_confirmed_at: '2026-12-15T02:00:00Z', last_sign_in_at: '2026-12-20T03:00:00Z', phone: '01012345678', app_metadata: { provider: 'email' }, access_token: 'tok' },
  { id: 'u-pending', email: 'p@daon.example', invited_at: '2026-12-22T01:00:00Z', confirmed_at: null, last_sign_in_at: null },
  { id: 'u-self', email: 'owner@luin.example', invited_at: null, last_sign_in_at: '2026-12-24T00:00:00Z' },
];

const logs = [];
const original = { log: console.log, error: console.error, warn: console.warn, info: console.info };
const capture = () => { for (const k of Object.keys(original)) console[k] = (...a) => logs.push(a.map(String).join(' ')); };
const release = () => Object.assign(console, original);

function deps(overrides = {}) {
  const calls = { authenticate: 0, profileFor: 0, isPlatformOffice: 0, listAuthUsers: 0 };
  const base = {
    flag: '1',
    authenticate: async () => { calls.authenticate += 1; return { id: 'u-owner' }; },
    profileFor: async () => { calls.profileFor += 1; return OWNER; },
    isPlatformOffice: async () => { calls.isPlatformOffice += 1; return true; },
    listAuthUsers: async () => { calls.listAuthUsers += 1; return AUTH_USERS; },
  };
  return { d: { ...base, ...overrides }, calls };
}

async function run(overrides) {
  resetLoginStatusRateLimit();
  const { d, calls } = deps(overrides);
  capture();
  try { return { ...(await handleLoginStatus(d)), calls }; } finally { release(); }
}

// 1. Flag off → 404, nothing looked up.
for (const flag of [undefined, '', '0', 'true', '1 ', 'yes']) {
  const r = await run({ flag });
  check(r.status === 404 && r.body.error === 'not_found', `flag ${JSON.stringify(flag)} must be 404`);
  check(r.calls.authenticate + r.calls.listAuthUsers === 0, `flag ${JSON.stringify(flag)} must not authenticate or read users`);
}

// 2. No / invalid JWT → 401, no user list read.
for (const authenticate of [async () => null, async () => ({}), async () => ({ id: '' })]) {
  const r = await run({ authenticate });
  check(r.status === 401 && r.calls.listAuthUsers === 0, 'missing/invalid JWT must be 401 without reading users');
}

// 3. Non-owner → 403.
const nonOwners = [
  ['no profile', null],
  ['viewer', { ...OWNER, role: 'viewer' }],
  ['admin', { ...OWNER, role: 'admin' }],
  ['inactive owner', { ...OWNER, is_active: false }],
  ['owner without office', { ...OWNER, office_id: null }],
  ['other user profile', { ...OWNER, user_id: 'someone-else' }],
  ['truthy string active', { ...OWNER, is_active: 'true' }],
];
for (const [label, profile] of nonOwners) {
  const r = await run({ profileFor: async () => profile });
  check(r.status === 403 && r.calls.listAuthUsers === 0, `${label} must be 403 without reading users`);
}
{
  const r = await run({ isPlatformOffice: async () => false });
  check(r.status === 403 && r.body.error === 'platform_owner_required' && r.calls.listAuthUsers === 0, 'owner of a non-platform office (e.g. the pilot broker) must be 403');
}

// 4. Owner → masked fields only, invited users only.
{
  const r = await run({});
  check(r.status === 200 && Array.isArray(r.body.users), 'platform owner must get 200 with users[]');
  check(Object.keys(r.body).join() === 'users', 'response body must hold only users');
  check(r.body.users.length === 2, 'only invited users are listed');
  for (const row of r.body.users) {
    check(Object.keys(row).sort().join() === 'confirmedAt,emailMasked,invitedAt,lastSignInAt', `row has only the 4 allowed fields: ${Object.keys(row)}`);
  }
  const [pending, broker] = r.body.users;
  check(pending.emailMasked === 'p***@daon.example' && pending.lastSignInAt === null && pending.confirmedAt === null, 'not-yet-logged-in invitee shows null lastSignInAt');
  check(broker.emailMasked === 'k***@gmail.com' && broker.lastSignInAt === '2026-12-20T03:00:00.000Z' && broker.confirmedAt === '2026-12-15T02:00:00.000Z', 'broker row is masked with timestamps');
  const text = JSON.stringify(r.body);
  for (const leak of ['Kim.Broker', 'kim.broker@', 'owner@luin', 'u-broker', '01012345678', 'tok', 'provider']) {
    check(!text.includes(leak), `response must not contain ${leak}`);
  }
}
check(maskEmail('k@gmail.com') === 'k***@gmail.com' && maskEmail('nope') === '***' && maskEmail('@x.com') === '***' && maskEmail(null) === '***' && maskEmail('a@') === '***', 'maskEmail edge cases');

// 5. Service role never in response or log, even when a dependency error carries it.
{
  logs.length = 0;
  const r = await run({ listAuthUsers: async () => { throw new Error(`fetch failed apikey=${FAKE_SERVICE_ROLE}`); } });
  check(r.status === 503 && r.body.error === 'login_status_unavailable', 'dependency failure must be 503 fail closed');
  check(!JSON.stringify(r.body).includes(FAKE_SERVICE_ROLE) && !logs.join('\n').includes(FAKE_SERVICE_ROLE), 'service role must not reach response or log');
  check(logs.length === 0, 'handler must not log');
}
check(!/console\.(log|error|warn|info)/.test(source), 'loginStatus.ts must not log');
check(!/SERVICE_ROLE|service_role|Deno\.env/.test(source), 'loginStatus.ts must not touch env or service role');

// 6. Any error → 503 fail closed (never 200, never partial).
for (const [label, o] of [
  ['authenticate throws', { authenticate: async () => { throw new Error('x'); } }],
  ['profile throws', { profileFor: async () => { throw new Error('x'); } }],
  ['office throws', { isPlatformOffice: async () => { throw new Error('x'); } }],
  ['users not array', { listAuthUsers: async () => ({ users: AUTH_USERS }) }],
]) {
  const r = await run(o);
  check(r.status === 503 && !('users' in r.body), `${label} must be 503 without data`);
}
{
  const r = await run({ isPlatformOffice: async () => 'yes' });
  check(r.status === 403, 'non-boolean platform answer must be 403');
}

// 7. Rate limit per caller.
{
  resetLoginStatusRateLimit();
  const { d } = deps({ now: () => 1_000 });
  const statuses = [];
  for (let i = 0; i < LOGIN_STATUS_RATE_LIMIT.max + 1; i += 1) statuses.push((await handleLoginStatus(d)).status);
  check(statuses.slice(0, -1).every((s) => s === 200) && statuses.at(-1) === 429, `rate limit: ${statuses}`);
  resetLoginStatusRateLimit();
}

// 8. Edge wiring: flag read from env, exact action, JWT verified server-side, no Vercel copy of the service role.
check(edge.includes("import { handleLoginStatus } from './loginStatus.ts';"), 'edge imports loginStatus.ts');
check(edge.includes("flag: Deno.env.get('ADMIN_LOGIN_STATUS_ENABLED')"), 'edge reads ADMIN_LOGIN_STATUS_ENABLED');
check(edge.includes("case 'login_status': return await loginStatus(req, origin);"), 'edge routes login_status');
{
  const block = edge.slice(edge.indexOf('async function loginStatus('), edge.indexOf('\nDeno.serve('));
  check(block.includes('userClient.auth.getUser()') && block.includes('SUPABASE_ANON_KEY'), 'JWT checked with Auth getUser using the caller token, not decoded locally');
  check(!/console\./.test(block), 'edge login_status block must not log');
  check(block.includes(".select('user_id,role,is_active,office_id')"), 'profile lookup selects only role fields');
}
for (const f of ['api/admin-login-status.mjs']) {
  let exists = true; try { readFileSync(f); } catch { exists = false; }
  check(!exists, `${f} must not exist (Vercel has no service role; do not add one)`);
}

console.log(`admin login status guard: PASS (${count} checks)`);
