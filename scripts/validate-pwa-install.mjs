// 휴대폰 홈 화면 설치(PWA) 계약 (2026-11-30, 루치오 "앱스토어에 올릴 수준이 될까?" → 1단계: 비용 0 홈 화면 설치).
// No service worker on purpose: an offline cache could serve stale report snapshots and bypass the freshness gate.
import { existsSync, readFileSync } from 'node:fs';

let checks = 0;
const expect = (ok, message) => { checks += 1; if (!ok) throw new Error(message); };
const html = readFileSync('index.html', 'utf8');
const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'));

expect(html.includes('<link rel="manifest" href="/manifest.webmanifest"/>'), 'index.html에 manifest 링크가 필요합니다.');
expect(html.includes('rel="apple-touch-icon" href="/icons/apple-touch-icon.png"'), '아이폰 홈 화면 아이콘이 필요합니다.');
expect(!html.includes('Asset Brief'), '옛 이름 Asset Brief가 남아 있으면 안 됩니다.');
expect(html.includes('<title>DA:ON'), '탭 이름은 DA:ON으로 시작해야 합니다.');
expect(manifest.display === 'standalone' && manifest.start_url === '/' && manifest.scope === '/', 'standalone · start_url / · scope / 이어야 합니다.');
expect(manifest.short_name && manifest.short_name.length <= 12, 'short_name은 12자 이하(홈 화면 글자 잘림 방지).');
expect(manifest.theme_color === '#032f56', 'theme_color는 DA:ON 브랜드 deep navy(#032f56).');
for (const [size, purpose] of [['192x192', 'any'], ['512x512', 'any'], ['512x512', 'maskable']]) {
  const icon = manifest.icons.find((entry) => entry.sizes === size && entry.purpose === purpose);
  expect(Boolean(icon), `아이콘 ${size} ${purpose}가 필요합니다.`);
  expect(existsSync(`public${icon.src}`), `아이콘 파일이 없습니다: public${icon.src}`);
}
expect(existsSync('public/icons/apple-touch-icon.png'), 'apple-touch-icon.png 파일이 필요합니다.');
expect(!/serviceWorker\.register/.test(readFileSync('src/main.tsx', 'utf8')), '서비스 워커 등록 금지(오래된 보고서 캐시 방지).');

console.log(`PWA install validation: PASS (${checks} checks)`);
