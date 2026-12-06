// Property list sort regression (2026-12-07 daily D5). Bundles the real sort module with esbuild and checks order,
// stability, and that unset price/land values always go last (never shown as the cheapest or largest).
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const out = await build({ entryPoints: ['src/domain/propertyListSort.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { sortProperties, PROPERTY_SORTS, isPropertySortKey } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
const failures = [];
const check = (ok, label) => { if (ok) console.log(`PASS ${label}`); else { console.error(`FAIL ${label}`); failures.push(label); } };
const p = (id, salePrice, landAreaPyeong, updatedAt) => ({ id, salePrice, landAreaPyeong, updatedAt });
const items = [
  p('a', 4_150_000_000, 50.85, '2026-12-01T00:00:00Z'),
  p('b', 0, 30, '2026-12-05T00:00:00Z'), // price not entered
  p('c', 2_000_000_000, 0, '2026-11-01T00:00:00Z'), // land not entered
  p('d', 2_000_000_000, 40, 'not-a-date'),
  p('e', 9_000_000_000, 120, '2026-12-03T00:00:00Z'),
];
const ids = (key) => sortProperties(items, key).map((x) => x.id).join('');
check(ids('updated') === 'beacd', `최근 수정순: ${ids('updated')}`);
check(ids('priceAsc') === 'cdaeb', `매매가 낮은순, 미입력 맨 뒤, 같은 값은 원래 순서: ${ids('priceAsc')}`);
check(ids('priceDesc') === 'eacdb', `매매가 높은순, 미입력 맨 뒤: ${ids('priceDesc')}`);
check(ids('landDesc') === 'eadbc', `대지 넓은순, 미입력 맨 뒤: ${ids('landDesc')}`);
check(ids('pricePerPyeongAsc') === 'deabc', `평당가 낮은순, 계산 불가 맨 뒤: ${ids('pricePerPyeongAsc')}`);
check(sortProperties(items, 'priceAsc') !== items && items.map((x) => x.id).join('') === 'abcde', '원본 배열 변경 없음');
check(PROPERTY_SORTS.every((s) => isPropertySortKey(s.key)) && !isPropertySortKey('drop table'), '정렬 키 검증');
const page = readFileSync('src/pages/PropertyList.tsx', 'utf8');
check(page.includes('sortProperties(items.filter(') && page.includes('data-testid="property-sort"'), '목록 화면이 정렬을 사용');
if (failures.length) { console.error(`Property list sort: FAIL ${failures.length}`); process.exit(1); }
console.log('Property list sort: PASS');
