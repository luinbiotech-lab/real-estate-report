import { existsSync, readFileSync } from 'node:fs';

const files = {
  gate: 'src/components/ProductionAuthGate.tsx',
  app: 'src/App.tsx',
  docker: 'Dockerfile',
  render: 'render.yaml',
  env: '.env.example',
};

for (const file of Object.values(files)) if (!existsSync(file)) throw new Error(`Production auth gate 필수 파일 누락: ${file}`);
const text = Object.fromEntries(Object.entries(files).map(([key, file]) => [key, readFileSync(file, 'utf8')]));

for (const marker of [
  "import { REMOTE_OPERATIONAL_MODE } from '../services/operationalDataMode';",
  "REMOTE_OPERATIONAL_MODE || import.meta.env.VITE_REQUIRE_REMOTE_AUTH === 'true'",
  'remoteAuthGateway.getSession()',
  'remoteAuthGateway.signIn(email, password)',
  // 2026-11-18 login redesign: plain Korean, no developer terms on the first screen.
  '운영자 로그인',
  '등록된 중개사·운영자 계정으로 들어갑니다.',
  '비밀번호는 저장하지 않습니다.',
]) if (!text.gate.includes(marker)) throw new Error(`Production Auth Gate 계약 누락: ${marker}`);

for (const marker of [
  "import ProductionAuthGate from './components/ProductionAuthGate';",
  '<ProductionAuthGate>',
  '<AppContent />',
  '</ProductionAuthGate>',
  'function AppContent()',
]) if (!text.app.includes(marker)) throw new Error(`App Production Auth Gate 연결 누락: ${marker}`);

if (text.app.includes("import { bangbae81511DataSeedService }") || text.app.includes("import { streetViewProvenanceService }")) {
  throw new Error('App은 방배동 seed/provenance 서비스를 정적으로 import하면 안 됩니다.');
}
if (!text.app.includes("await import('./services/localBootstrapService')")) {
  throw new Error('Local/Cutover seed는 Auth 이후 dynamic import로만 로드해야 합니다.');
}

for (const marker of [
  'ARG VITE_REQUIRE_REMOTE_AUTH=true',
  'VITE_REQUIRE_REMOTE_AUTH=$VITE_REQUIRE_REMOTE_AUTH',
]) if (!text.docker.includes(marker)) throw new Error(`Docker Production Auth Gate 누락: ${marker}`);

if (!text.render.includes('key: VITE_REQUIRE_REMOTE_AUTH') || !text.render.includes('value: "true"')) {
  throw new Error('Render production service는 VITE_REQUIRE_REMOTE_AUTH=true여야 합니다.');
}
if (!text.env.includes('VITE_REQUIRE_REMOTE_AUTH=false')) {
  throw new Error('Local env example은 명시적으로 Production Auth Gate default false를 문서화해야 합니다.');
}

// Login errors: raw server text must never reach the screen (2026-12-16: "REMOTE AUTH 요청 실패 (400): Invalid login credentials").
{
  const src = text.gate;
  const start = src.indexOf('export function loginErrorMessage');
  const end = src.indexOf('\n}\n', start);
  if (start < 0 || end < 0) throw new Error('loginErrorMessage 없음');
  const body = src.slice(start, end + 2).replace('export function loginErrorMessage(reason: unknown): string', 'function loginErrorMessage(reason)');
  const fn = new Function(`${body}; return loginErrorMessage;`)();
  const cases = [
    [new Error('REMOTE AUTH 요청 실패 (400): Invalid login credentials [invalid_credentials]'), '맞지 않습니다'],
    [new Error('REMOTE AUTH 요청 실패 (400): Email not confirmed'), '초대 메일'],
    [new Error('REMOTE AUTH 요청 실패 (429): rate limit'), '1분 뒤'],
    [new TypeError('Failed to fetch'), '인터넷 연결'],
    [new Error('REMOTE AUTH 요청 실패 (500)'), '로그인하지 못했습니다'],
    ['x', '로그인하지 못했습니다'],
    [new Error('비활성화된 REMOTE AUTH 사용자입니다.'), '관리자에게 문의'],
    [new Error('REMOTE AUTH profile을 찾을 수 없습니다.'), '관리자에게 문의'],
    [new Error('REMOTE AUTH user id가 없습니다.'), '관리자에게 문의'],
    [new Error('REMOTE AUTH token 응답이 올바르지 않습니다.'), '로그인하지 못했습니다'],
    [new Error('REMOTE AUTH 요청 실패 (400): User is banned [user_banned]'), '관리자에게 문의'],
    [new Error('The Internet connection appears to be offline.'), '인터넷 연결'],
    [new Error('이메일과 비밀번호를 입력하세요.'), '이메일과 비밀번호를 입력하세요.'],
  ];
  for (const [input, expected] of cases) {
    const out = fn(input);
    if (!out.includes(expected)) throw new Error(`로그인 오류 안내 불일치: ${String(input)} → ${out}`);
    if (/REMOTE AUTH|Invalid|\(\d{3}\)|[a-z]{6,}/.test(out)) throw new Error(`로그인 오류에 서버 원문 노출: ${out}`);
  }
  if (!src.includes('setError(loginErrorMessage(reason))')) throw new Error('로그인 실패가 loginErrorMessage를 거치지 않음');
}

console.log('Production UI remote-auth gate: PASS');
