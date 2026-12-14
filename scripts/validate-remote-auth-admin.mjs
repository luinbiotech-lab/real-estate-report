import { existsSync, readFileSync } from 'node:fs';

const files = {
  migration: 'supabase/migrations/20260916_auth_profiles_rls.sql',
  edge: 'supabase/functions/remote-auth-admin/index.ts',
  readme: 'supabase/functions/remote-auth-admin/README.md',
  provider: 'src/services/authProviderService.ts',
};

for (const file of Object.values(files)) {
  if (!existsSync(file)) throw new Error(`REMOTE AUTH admin 필수 파일 누락: ${file}`);
}

const text = Object.fromEntries(Object.entries(files).map(([key, file]) => [key, readFileSync(file, 'utf8')]));

for (const marker of [
  "default 'viewer'",
  'daon_handle_new_user()',
  'daon_is_owner()',
  'No anonymous policies are created',
  'Do NOT expose service_role credentials to the browser',
]) {
  if (!text.migration.includes(marker)) throw new Error(`Auth migration 보안 규칙 누락: ${marker}`);
}

for (const marker of [
  "Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')",
  "Deno.env.get('DAON_OWNER_BOOTSTRAP_KEY')",
  "Deno.env.get('AUTH_ADMIN_ALLOWED_ORIGINS')",
  'DAON_OWNER_BOOTSTRAP_KEY.length < 32',
  'timingSafeEqualText',
  'await authenticatedUser(req)',
  "profile.role !== 'owner'",
  "case 'bootstrap_owner'",
  "case 'invite_user'",
  "case 'update_role'",
  "case 'set_active'",
  "case 'list_profiles'",
  "throw new Error('bootstrap_already_completed')",
  "throw new Error('last_active_owner_protected')",
  'inviteUserByEmail',
  "'cache-control': 'no-store'",
  'AUTH_ADMIN_ALLOWED_ORIGINS.includes(origin)',
]) {
  if (!text.edge.includes(marker)) throw new Error(`Remote Auth admin 보안 규칙 누락: ${marker}`);
}

if (text.edge.includes("'Access-Control-Allow-Origin': '*'")) {
  throw new Error('REMOTE AUTH admin Edge는 wildcard CORS를 사용하면 안 됩니다.');
}
if (/SUPABASE_SERVICE_ROLE_KEY\s*[:=].*VITE_/i.test(text.edge)) {
  throw new Error('service_role을 browser-safe 환경변수로 취급하면 안 됩니다.');
}

const bootstrapBlock = text.edge.match(/async function bootstrapOwner\([\s\S]*?\n\}\n\nasync function inviteUser/)?.[0] ?? '';
if (!bootstrapBlock) throw new Error('bootstrapOwner handler를 찾을 수 없습니다.');
for (const marker of ['authenticatedUser(req)', 'timingSafeEqualText', 'activeOwnerCount() > 0']) {
  if (!bootstrapBlock.includes(marker)) throw new Error(`Owner bootstrap 안전장치 누락: ${marker}`);
}

const ownerContinuityBlock = text.edge.match(/async function ensureOwnerContinuity\([\s\S]*?\n\}/)?.[0] ?? '';
if (!ownerContinuityBlock.includes("target.role === 'owner'")) throw new Error('마지막 active OWNER 보호 로직이 필요합니다.');
if (!ownerContinuityBlock.includes('activeOwnerCount(target.office_id) <= 1')) throw new Error('마지막 active OWNER count 검증이 필요합니다.');

for (const marker of [
  'DEPLOYED / PRODUCTION CONNECTED',
  'supabase functions deploy remote-auth-admin',
  'Do **not** use `--no-verify-jwt`',
  'minimum 32 characters',
  'zero active OWNER profiles',
  'last active OWNER cannot be demoted',
  'last active OWNER cannot be deactivated',
  'rotate or remove `DAON_OWNER_BOOTSTRAP_KEY`',
  'no wildcard origin',
]) {
  if (!text.readme.includes(marker)) throw new Error(`REMOTE AUTH admin 배포 계약 누락: ${marker}`);
}

if (!text.provider.includes("label: 'REMOTE AUTH'")) throw new Error('Auth provider REMOTE AUTH 경계가 유지되어야 합니다.');
if (!text.provider.includes("status: 'ready'")) throw new Error('Production REMOTE AUTH provider는 ready 상태여야 합니다.');

console.log('REMOTE AUTH administration boundary: PASS');

// 2026-12-14 office isolation: owners manage only their own office's accounts.
if (!text.edge.includes("office_id: inviter.office_id")) throw new Error('초대한 계정은 초대한 사람의 사무소로 들어가야 합니다.');
if (!text.edge.includes(".eq('office_id', owner.office_id)")) throw new Error('계정 목록은 같은 사무소만 보여야 합니다.');
if ((text.edge.match(/requireSameOffice\(owner, target\)/g) ?? []).length < 2) throw new Error('권한·활성 변경은 같은 사무소 계정에만 허용해야 합니다.');
if (!text.edge.includes("throw new Error('owner_office_missing')")) throw new Error('사무소 없는 OWNER는 관리 기능을 쓸 수 없어야 합니다.');
if (!text.edge.includes("case 'create_office'") || !text.edge.includes("throw new Error('platform_owner_required')")) throw new Error('새 사무소 만들기는 플랫폼 사무소 OWNER만 해야 합니다.');
if (!text.edge.includes("throw new Error('email_already_in_office')")) throw new Error('이미 사무소가 있는 계정은 새 사무소로 옮기면 안 됩니다.');
if (text.edge.indexOf("email_already_in_office')") > text.edge.indexOf('inviteUserByEmail(email, {\n    data: displayName ? { display_name: displayName } : undefined,\n  });\n  if (inviteError')) throw new Error('메일 발송 전에 기존 계정을 확인해야 합니다.');
console.log('remote-auth-admin office isolation checks: PASS');

// 2026-12-14 (#115 review follow-up): every error code create_office can throw has a Korean message on the screen.
{
  const start = text.edge.indexOf('async function createOffice(');
  const body = text.edge.slice(start, text.edge.indexOf('\nasync function ', start + 10));
  const page = readFileSync('src/pages/AccessManagementPage.tsx', 'utf8');
  const codes = [...new Set([...body.matchAll(/new Error\('([a-z_]+)'\)/g)].map((m) => m[1]))];
  const missing = codes.filter((code) => !page.includes(`/${code}/.test(message)`));
  if (!codes.length || missing.length) throw new Error(`새 사무소 만들기 오류 코드에 화면 문구가 없습니다: ${missing.join(', ')}`);
  console.log(`create_office error messages: PASS (${codes.length} codes)`);
}

// 2026-12-14: 확인된 계정 재초대는 already_registered로 구분하고, 화면은 '로그인 링크 다시 보내기'(비밀번호 설정 메일)로 안내한다.
{
  const fn = readFileSync('supabase/functions/remote-auth-admin/index.ts', 'utf8');
  const page = readFileSync('src/pages/AccessManagementPage.tsx', 'utf8');
  if (!/throw new Error\('already_registered'\)/.test(fn)) throw new Error('inviteUser must map email_exists to already_registered');
  if (!/already_registered/.test(page) || !/requestPasswordReset\(profile\.email/.test(page)) throw new Error('access page must explain already_registered and offer a login-link resend');
  console.log('re-invite of a finished signup: PASS');
}

