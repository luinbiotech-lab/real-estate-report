// 초대·비밀번호 재설정 메일 링크 처리 계약 (2026-12-11, 김은미 대표 초대 후 비밀번호를 만들 화면이 없던 문제)
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const source = readFileSync('src/services/authEmailLink.ts', 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const mod = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
const { parseAuthEmailLink, passwordProblem } = mod;

let n = 0;
function check(name, ok) { n += 1; if (!ok) throw new Error(`FAIL ${name}`); }

const invite = parseAuthEmailLink('#access_token=AAA&expires_in=3600&refresh_token=RRR&token_type=bearer&type=invite');
check('invite 링크 → 비밀번호 만들기', invite?.kind === 'set-password' && invite.linkType === 'invite' && invite.accessToken === 'AAA' && invite.refreshToken === 'RRR' && invite.expiresIn === 3600);
const recovery = parseAuthEmailLink('access_token=AAA&refresh_token=RRR&type=recovery');
check('recovery 링크 → 새 비밀번호', recovery?.kind === 'set-password' && recovery.linkType === 'recovery' && recovery.expiresIn === undefined);
check('토큰 없는 invite 무시', parseAuthEmailLink('#type=invite') === null);
check('다른 type 무시(magiclink 등)', parseAuthEmailLink('#access_token=A&refresh_token=R&type=signup') === null);
check('빈 hash 무시', parseAuthEmailLink('') === null && parseAuthEmailLink('#') === null);
const expired = parseAuthEmailLink('#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired');
check('만료 링크 → 한국어 안내', expired?.kind === 'error' && expired.code === 'otp_expired' && expired.message.includes('만료'));
const other = parseAuthEmailLink('#error=server_error');
check('기타 오류 → 재요청 안내', other?.kind === 'error' && !other.message.includes('만료'));

check('7자 거절', passwordProblem('1234567', '1234567') !== '');
check('8자 일치 통과', passwordProblem('12345678', '12345678') === '');
check('불일치 거절', passwordProblem('12345678', '12345679') !== '');
check('73자 거절', passwordProblem('a'.repeat(73), 'a'.repeat(73)) !== '');

// 화면 계약: 초대 링크를 열면 비밀번호 만들기 화면, 로그인 화면엔 비밀번호 찾기.
const gate = readFileSync('src/components/ProductionAuthGate.tsx', 'utf8');
for (const marker of ['parseAuthEmailLink(window.location.hash)', 'history.replaceState', '비밀번호 만들기', '비밀번호 저장하고 시작하기', '비밀번호를 잊으셨나요?', 'remoteAuthGateway.setPassword', 'remoteAuthGateway.requestPasswordReset']) {
  check(`gate 계약 ${marker}`, gate.includes(marker));
}
const gw = readFileSync('src/services/supabaseRemoteAuthGateway.ts', 'utf8');
for (const marker of ["'/auth/v1/user'", '/auth/v1/recover?redirect_to=']) check(`gateway 계약 ${marker}`, gw.includes(marker));
// 토큰을 주소창·로그에 남기지 않는다
check('토큰 console 출력 금지', !/console\.[a-z]+\([^)]*accessToken/.test(gate + gw));

console.log(`validate-auth-email-link PASS ${n}/${n}`);
