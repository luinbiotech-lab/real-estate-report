// Property list sort regression (2026-12-07 daily D5). Bundles the real sort module with esbuild and checks order,
// stability, and that unset price/land values always go last (never shown as the cheapest or largest).
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const out = await build({ entryPoints: ['src/domain/propertyListSort.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { sortProperties, PROPERTY_SORTS, isPropertySortKey, PRICE_BANDS, inPriceBand, isPriceBandKey, landPricePerPyeong, readListFilters, writeListFilters } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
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
// 가격대 필터 (2026-12-08 daily D5)
const band = (key) => items.filter((x) => inPriceBand(x, key)).map((x) => x.id).join('');
check(band('all') === 'abcde', `가격대 전체: ${band('all')}`);
check(band('10to30') === 'cd', `10억~30억(20억 2건): ${band('10to30')}`);
check(band('30to50') === 'a', `30억~50억(41.5억): ${band('30to50')}`);
check(band('50to100') === 'e', `50억~100억(90억): ${band('50to100')}`);
check(band('unset') === 'b' && !band('lt10').includes('b'), `가격 미입력은 '10억 미만'에 숨지 않음: unset=${band('unset')} lt10=${band('lt10')}`);
check(inPriceBand(p('x', 3_000_000_000), '30to50') && !inPriceBand(p('x', 3_000_000_000), '10to30') && inPriceBand(p('y', 10_000_000_000), 'gte100'), '경계값: 30억은 30억~50억, 100억은 100억 이상');
check(PRICE_BANDS.every((b) => isPriceBandKey(b.key)) && !isPriceBandKey('1 or 1=1'), '가격대 키 검증');
// 대지 평당가 (2026-12-09 daily D5): 계산값, 만원 반올림, 입력 없으면 표시 안 함
check(landPricePerPyeong(p('a', 4_150_000_000, 50.85)) === 81_610_000, `41.5억 ÷ 50.85평 = 8,161만: ${landPricePerPyeong(p('a', 4_150_000_000, 50.85))}`);
check(landPricePerPyeong(p('b', 0, 30)) === undefined && landPricePerPyeong(p('c', 2e9, 0)) === undefined && landPricePerPyeong(p('d', Number.NaN, 30)) === undefined, '가격·대지 미입력이면 평당가 없음(0·추정 표시 금지)');
// 목록 조건을 주소에 보관 (2026-12-10 daily D5)
{
  const f = readListFilters(new URLSearchParams('q=방배&type=매매&band=30to50&sort=priceAsc'));
  check(f.query === '방배' && f.type === '매매' && f.priceBand === '30to50' && f.sort === 'priceAsc', '주소의 조건을 읽음');
  const bad = readListFilters(new URLSearchParams('type=<script>&band=drop&sort=1 or 1&q=' + 'x'.repeat(500)));
  check(bad.type === '전체' && bad.priceBand === 'all' && bad.sort === 'updated' && bad.query.length === 100, '모르는 값·조작된 값은 기본값, 검색어는 100자까지');
  const w = writeListFilters(new URLSearchParams('view=table'), { query: ' ', type: '전체', priceBand: 'all', sort: 'updated' });
  check(w.toString() === 'view=table', `기본값은 주소에 남기지 않고 다른 값은 유지: ${w.toString()}`);
  const round = readListFilters(writeListFilters(new URLSearchParams(), f));
  check(JSON.stringify(round) === JSON.stringify(f), '쓰고 다시 읽으면 같은 조건');
}
const page = readFileSync('src/pages/PropertyList.tsx', 'utf8');
check(page.includes('sortProperties(items.filter(') && page.includes('data-testid="property-sort"') && page.includes('inPriceBand(property, priceBand)') && page.includes('data-testid="property-price-band"') && page.includes('landPricePerPyeong(property)'), '목록 화면이 정렬을 사용');
check(page.includes('readListFilters(searchParams)') && page.includes('setSearchParams(next, { replace: true })'), '목록 화면이 주소의 조건을 읽고(첫 화면) 바꿀 때 주소를 갱신(replace)');
check(page.includes('평당 {formatWon(per)}(계산)</span>') && page.includes('>대지 평당가(계산값)</th>'), "평당가는 화면 글자로 '계산' 표시(툴팁만으로는 휴대폰에서 안 보임)");
const css = readFileSync('src/mobile-shell.css', 'utf8');
check(!/\.panel>\.toolbar\{flex-wrap:wrap\}/.test(css) && css.includes('.property-list-toolbar{flex-wrap:wrap}') && page.includes('toolbar property-list-toolbar'), '툴바 줄바꿈은 물건 목록에만(탐색 필터 가로 스크롤 유지)');
if (failures.length) { console.error(`Property list sort: FAIL ${failures.length}`); process.exit(1); }
console.log('Property list sort: PASS');
