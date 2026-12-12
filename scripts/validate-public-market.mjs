// Public market /p regression (2026-12-11, 루치오 "종합 플랫폼"). Bundles the real module with esbuild and checks that
// only published operational listings reach the public list, filters/sorts behave, and the page/route stay public-only.
import { readdirSync, readFileSync } from 'node:fs';
import { build } from 'esbuild';

const out = await build({ entryPoints: ['src/domain/platform/publicMarket.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { publicMarketPool, filterMarket, marketUses, marketPerPyeongManwon, DEFAULT_MARKET_FILTERS } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
const load = async (entry) => { const built = await build({ entryPoints: [entry], bundle: true, write: false, format: 'esm', platform: 'node' }); return import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].text).toString('base64')}`); };
const failures = [];
const check = (ok, label) => { if (ok) console.log(`PASS ${label}`); else { console.error(`FAIL ${label}`); failures.push(label); } };

const grade = (letter) => ({ grade: letter, label: letter, hint: '', criteria: [] });
const row = (publicId, { g, price = 0, land = 0, use = '근린생활시설', place = '서울 서초구 방배동', recordClass = 'operational', at = '2026-12-01T00:00:00Z' } = {}) => ({
  publicId, publishedAt: at,
  snapshot: { place, title: `${place} ${use}`, mainUse: use, tradeType: '매매', priceText: '', salePrice: price, landAreaPyeong: land, recordClass, photo: '', photoNote: '', facts: [], pending: [], grade: g ? grade(g) : undefined },
});
const EOK = 100_000_000;
const rows = [
  row('a', { g: 'B', price: 41.5 * EOK, land: 50.85, at: '2026-12-02T00:00:00Z' }),
  row('b', { g: 'A', price: 90 * EOK, land: 120, use: '업무시설', place: '서울 강남구 역삼동', at: '2026-11-20T00:00:00Z' }),
  row('c', { g: 'D', price: 0, land: 30, use: '업무시설', place: '서울 마포구 서교동', at: '2026-12-05T00:00:00Z' }),
  row('d', { price: 20 * EOK, land: 40, at: '2026-12-03T00:00:00Z' }), // grade missing
  row('s', { g: 'A', price: 50 * EOK, land: 60, recordClass: 'sample' }),
  row('t', { g: 'A', price: 50 * EOK, land: 60, recordClass: 'test' }),
  row('', { g: 'A' }),
];
const pool = publicMarketPool(rows);
const ids = (list) => list.map((x) => x.publicId).join('');
check(ids(pool) === 'abcd', `샘플·테스트·공개번호 없는 행은 공개 목록에서 제외: ${ids(pool)}`);
const f = (over) => ids(filterMarket(pool, { ...DEFAULT_MARKET_FILTERS, ...over }));
check(f({}) === 'bacd', `기본 정렬=등급 높은 순(등급 없음 맨 뒤): ${f({})}`);
check(f({ sort: 'recent' }) === 'cdab', `최근 게시 순: ${f({ sort: 'recent' })}`);
check(f({ sort: 'priceAsc' }) === 'dabc', `가격 낮은 순(가격 없음 맨 뒤): ${f({ sort: 'priceAsc' })}`);
check(f({ sort: 'priceDesc' }) === 'badc', `가격 높은 순(가격 없음 맨 뒤): ${f({ sort: 'priceDesc' })}`);
check(f({ grade: 'A' }) === 'b' && f({ grade: 'B' }) === 'ba' && f({ grade: 'C' }) === 'ba', `등급 필터(A만 / B 이상 / C 이상), 등급 없음은 제외: ${f({ grade: 'B' })}`);
check(f({ q: '강남' }) === 'b' && f({ q: '업무' }) === 'bc' && f({ q: '  ' }) === 'bacd', `지역·용도 검색: 강남=${f({ q: '강남' })} 업무=${f({ q: '업무' })}`);
check(f({ use: '업무시설' }) === 'bc', `주용도 필터: ${f({ use: '업무시설' })}`);
check(f({ band: '30to50' }) === 'a' && f({ band: '50to100' }) === 'b' && !f({ band: 'lt30' }).includes('c'), `가격대 필터(가격 없음은 어떤 가격대에도 안 들어감): lt30=${f({ band: 'lt30' })}`);
check(JSON.stringify(marketUses(pool)) === JSON.stringify(['근린생활시설', '업무시설']), `주용도 목록: ${marketUses(pool).join(',')}`);
check(marketPerPyeongManwon(pool[0].snapshot) === 8161 && marketPerPyeongManwon(pool[2].snapshot) === 0, '평당가(만 원) 계산값, 가격 없으면 0');
check(ids(pool) === 'abcd' && pool.length === 4, '원본 배열 변경 없음');

const app = readFileSync('src/App.tsx', 'utf8');
check(/pathname === '\/p' \|\| pathname\.startsWith\('\/p\/'\)/.test(app) && ['<Route path="p" element={<MarketHome />} />', '<Route path="p/search" element={<MarketSearch />} />', '<Route path="p/sell" element={<MarketSell />} />'].every((route) => app.includes(route)), '/p·/p/search·/p/sell은 로그인 밖 공개 경로(별도 앱 src/market)');
const vercel = JSON.parse(readFileSync('vercel.json', 'utf8'));
check(vercel.rewrites.some((r) => r.source === '/p' && r.destination === '/index.html'), '/p 새로고침·직접 열기 rewrite');
const store = readFileSync('src/services/publicListingStore.ts', 'utf8');
check(/async listPublished\(\) \{\s*\/\/[^\n]*\n\s*const response = await fetchImpl\(`\$\{base\}\/public_listings\?status=eq\.published&select=\$\{BUYER_COLUMNS\}[^`]*`, \{ headers: anonHeaders \}\)/.test(store), '공개 목록은 anon 키·published·공개 열만 조회');
const marketFiles = readdirSync('src/market').filter((name) => /\.(ts|tsx)$/.test(name)).map((name) => readFileSync(`src/market/${name}`, 'utf8')).join('\n');
check(marketFiles.includes('publicMarketPool(') && !/propertyRepository|property_id|propertyId|supabaseClient|service_role/.test(marketFiles), '공개 매물 앱(src/market)은 내부 물건 저장소·내부 번호를 쓰지 않음');
const { demoAllowed, DEMO_LISTINGS } = await load('src/market/demo.ts');
check(!demoAllowed({ hostname: 'real-estate-report-lime.vercel.app', search: '?demo=1' }) && demoAllowed({ hostname: '127.0.0.1', search: '?demo=1' }) && !demoAllowed({ hostname: '127.0.0.1', search: '' }), '시안용 예시 매물은 운영 주소에서 절대 안 보임(?demo=1, 운영 밖에서만)');
check(DEMO_LISTINGS.every((row) => row.snapshot.recordClass === 'sample') && publicMarketPool(DEMO_LISTINGS).length === 0, '예시 매물은 모두 sample이라 실제 공개 목록 필터를 통과하지 못함');
const { guOf, project } = await load('src/market/geo.ts');
const seocho = guOf('서울 서초구 방배동');
check(seocho?.gu === '서초구' && guOf('경기 성남시 분당구') === null && project(seocho.lat, seocho.lng).x > 0 && project(seocho.lat, seocho.lng).y < 1, '지도 핀은 구 중심(대략 위치)만, 서울 밖은 핀 없음');
const { eokShort } = await load('src/market/format.ts');
check(eokShort(4_150_000_000) === '41.5억' && eokShort(12_000_000_000) === '120억' && eokShort(0) === '', `억 단위 짧은 가격: ${eokShort(4_150_000_000)}, ${eokShort(12_000_000_000)}`);

if (failures.length) { console.error(`Public market validation: FAIL (${failures.length})`); process.exit(1); }
console.log('Public market validation: PASS');
