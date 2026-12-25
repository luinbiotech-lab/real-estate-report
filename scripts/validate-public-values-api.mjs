// Guard for GET /api/public-values (api/public-values.mjs). Part of `npm run validate:discovery`.
// Fails on any kakao / place_id / URL / secret-shaped key or value in the output, on keys outside the whitelist,
// on a wrong 만원 → 원 conversion, and if the endpoint does any work while its server flag is off.
// The input below is a SAMPLE built for this check (not a real provider response). Live E2E: NOT_TESTED.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import * as api from '../api/public-values.mjs';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const source = read('api/public-values.mjs');
let passed = 0;
const check = (ok, label) => { assert.ok(ok, label); passed += 1; };

// Independent leak scan (not the endpoint's own function), so a bug in the endpoint guard cannot hide itself.
const KAKAO = /kakao/i, PLACE_ID = /place[_-]?id/i, URLISH = /https?:|:\/\/|www\.|\.(com|net|kr|co|io)\b/i;
function leaks(value, path = '$') {
  const out = [];
  if (typeof value === 'string') { if (KAKAO.test(value) || PLACE_ID.test(value) || URLISH.test(value) || /CANARY/.test(value)) out.push(`${path}=${value}`); }
  else if (Array.isArray(value)) value.forEach((v, i) => out.push(...leaks(v, `${path}[${i}]`)));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { if (KAKAO.test(k) || PLACE_ID.test(k)) out.push(`${path}.${k}(key)`); out.push(...leaks(v, `${path}.${k}`)); }
  return out;
}
check(leaks({ a: { KakaoX: 1 } }).length === 1 && leaks({ b: ['https://x.kr'] }).length === 1 && leaks({ c: { place_id: 1 } }).length === 1 && leaks({ d: 'kakaomap://x' }).length === 1, 'guard scanner itself catches kakao key, URL value, place_id key, kakao value');

const SAMPLE = {
  recordClass: 'sample',
  propertyId: 'CANARY_PROPERTY_ID', ownerName: 'CANARY_OWNER', address: 'CANARY 서울 서초구 방배동 815-11',
  kakaoPoiEvidence: [{ place_id: '123', place_url: 'https://place.map.kakao.com/123', name: 'CANARY_SHOP' }],
  sources: { address: 'Kakao Local Address API' },
  buildingRegister: {
    source: '국토교통부 건축HUB 건축물대장정보', asOf: '2026-12-01',
    mainUse: '제2종근린생활시설', structure: '철근콘크리트구조', groundFloors: 5, basementFloors: 1,
    totalFloorAreaSqm: 812.4, buildingAreaSqm: 0, completionDate: '1998-04-02',
    buildingName: 'CANARY_BUILDING', lotAddress: 'CANARY_LOT', roadAddress: 'CANARY_ROAD', rawPk: 'CANARY_PK', kakaoPlaceId: '999',
  },
  land: { source: '국토교통부 VWorld NED 토지정보', asOf: '2026-01-01', landCategory: '대', landAreaSqm: 330.1, primaryUseZone: '제2종일반주거지역', pnu: 'CANARY_PNU', raw: { x: 'CANARY_RAW' } },
  officialLandPrice: { source: '국토교통부 VWorld NED 토지정보', asOf: '2026-01-01', officialLandPricePerSqm: 9_870_000, standardYear: '2026', estimatedOfficialLandValue: 1 },
  trades: [
    { source: '국토교통부 상업업무용 부동산 매매 실거래가', asOf: '2026-12-01', type: 'commercial', matchLevel: 'same_dong_candidate', dealDate: '2026-10-03', dealAmount: 123456 * 10000, sourceDealAmountTenThousandWon: 123456, dealAmountSourceUnit: '만원', currency: 'KRW', buildingUse: '근린생활', buildingAreaSqm: 500, landAreaSqm: 200, jibun: 'CANARY_JIBUN', buildingName: 'CANARY_TRADE_BLDG', raw: { dealAmount: '123,456' } },
    { source: '국토교통부 토지 매매 실거래가', asOf: '2026-12-01', type: 'land', matchLevel: 'regional_candidate', dealDate: '2026-09-01', dealAmount: 100, sourceDealAmountTenThousandWon: 100, dealAmountSourceUnit: '만원' },
    { source: '국토교통부 토지 매매 실거래가', asOf: '2026-12-01', matchLevel: 'confirmed_same_building', dealDate: '2026-09-01', sourceDealAmountTenThousandWon: 5, dealAmountSourceUnit: '만원' },
    { source: '국토교통부 토지 매매 실거래가', asOf: '2026-12-01', matchLevel: 'exact_lot', dealDate: '2026-08-01', sourceDealAmountTenThousandWon: 5, dealAmountSourceUnit: '만원', comparableExclusion: 'share_deal' },
    { source: 'Kakao Local Category Search', asOf: '2026-12-01', matchLevel: 'exact_lot', dealDate: '2026-08-01', sourceDealAmountTenThousandWon: 5, dealAmountSourceUnit: '만원' },
    { source: '국토교통부 토지 매매 실거래가', matchLevel: 'exact_lot', dealDate: '2026-08-01', sourceDealAmountTenThousandWon: 5, dealAmountSourceUnit: '만원' },
  ],
};
const before = JSON.stringify(SAMPLE);
const out = api.buildPublicValues(SAMPLE);
check(JSON.stringify(SAMPLE) === before, 'buildPublicValues does not mutate its input');

// 1) No kakao / place_id / URL / canary anywhere, by both the independent scanner and the endpoint guard.
const found = leaks(out);
check(found.length === 0 && api.publicValuesLeaks(out).length === 0, `no kakao key/value, place_id, URL or private canary in output ${found.join(' ')}`);
check(!/CANARY/.test(JSON.stringify(out)), 'no private Property field (id, owner, address, lot, building name, raw) in output');

// 2) Exact whitelist.
const TOP = ['status', 'recordClass', 'buildingRegister', 'land', 'officialLandPrice', 'transactionCandidates'];
const SEC = {
  buildingRegister: ['source', 'asOf', 'mainUse', 'structure', 'groundFloors', 'undergroundFloors', 'totalFloorAreaSqm', 'buildingAreaSqm', 'approvalDate'],
  land: ['source', 'asOf', 'landCategory', 'landAreaSqm', 'useZone'],
  officialLandPrice: ['source', 'asOf', 'pricePerSqmKrw', 'baseYear'],
};
const TRADE = ['source', 'asOf', 'matchLevel', 'dealDate', 'dealAmount', 'sourceDealAmountTenThousandWon', 'dealAmountSourceUnit', 'currency', 'buildingUse', 'buildingAreaSqm', 'landAreaSqm'];
const extra = [
  ...Object.keys(out).filter((k) => !TOP.includes(k)),
  ...Object.entries(SEC).flatMap(([g, ks]) => Object.keys(out[g] ?? {}).filter((k) => !ks.includes(k)).map((k) => `${g}.${k}`)),
  ...out.transactionCandidates.flatMap((t) => Object.keys(t).filter((k) => !TRADE.includes(k))),
];
check(extra.length === 0, `only whitelisted keys ${extra.join(',')}`);

// 3) Every section carries a public source and a YYYY-MM-DD 기준일; a kakao-sourced or undated section is dropped whole.
const groups = [out.buildingRegister, out.land, out.officialLandPrice, ...out.transactionCandidates];
check(groups.every((g) => g && /국토교통부/.test(g.source) && /^\d{4}-\d{2}-\d{2}$/.test(g.asOf)), 'every section has a public source and asOf');
check(out.buildingRegister.undergroundFloors === 1 && out.buildingRegister.approvalDate === '1998-04-02' && out.buildingRegister.buildingAreaSqm === undefined && out.land.useZone === '제2종일반주거지역' && out.officialLandPrice.pricePerSqmKrw === 9_870_000 && out.officialLandPrice.baseYear === 2026,
  'RER names mapped to contract names (basementFloors→undergroundFloors, completionDate→approvalDate, primaryUseZone→useZone, officialLandPricePerSqm→pricePerSqmKrw, standardYear→baseYear); register 0 = 미기재 is dropped');

// 4) Trades: candidates only, 4 match levels, KRW = 만원 × 10000, mismatched amount dropped.
const [t1, t2] = out.transactionCandidates;
check(out.transactionCandidates.length === 2, `only 2 trade candidates survive (unknown level, excluded deal, kakao source, missing asOf dropped): ${out.transactionCandidates.length}`);
check(t1.matchLevel === 'same_dong_candidate' && t1.dealAmount === 1_234_560_000 && t1.sourceDealAmountTenThousandWon === 123456 && t1.dealAmountSourceUnit === '만원' && t1.currency === 'KRW', 'dealAmount KRW = 만원 × 10000, source value and unit kept');
check(t2.matchLevel === 'regional_candidate' && t2.dealAmount === undefined && t2.sourceDealAmountTenThousandWon === undefined && t2.dealDate === '2026-09-01', 'normalized dealAmount that disagrees with 만원 × 10000 → amount dropped, not guessed');
const one = (extraFields) => api.buildPublicValues({ trades: [{ source: '국토교통부 토지 매매 실거래가', asOf: '2026-12-01', matchLevel: 'exact_lot', dealDate: '2026-01-01', dealAmountSourceUnit: '만원', ...extraFields }] }).transactionCandidates[0];
check(one({ sourceDealAmountTenThousandWon: 1 })?.dealAmount === 10000 && one({ sourceDealAmountTenThousandWon: 1, dealAmount: 10000, currency: 'KRW' })?.dealAmount === 10000, 'boundary 1만원 = 10,000원');
const maxManwon = Math.floor(Number.MAX_SAFE_INTEGER / 10000);
const bad = [0, -5, 1.5, NaN, Infinity, maxManwon + 1, 1e15];
check(bad.every((v) => api.manwonToKrw(v) === undefined && one({ sourceDealAmountTenThousandWon: v })?.dealAmount === undefined) && api.manwonToKrw(maxManwon) === maxManwon * 10000, 'bad 만원 values never become an amount (no 0원), max safe value passes');
check(one({ sourceDealAmountTenThousandWon: 100, currency: 'USD' })?.dealAmount === undefined && one({ sourceDealAmountTenThousandWon: 100, dealAmountSourceUnit: '원' })?.dealAmount === undefined, 'non-KRW currency or non-만원 unit → amount dropped');

// 5) Kakao / URL / secret variants placed inside whitelisted keys never pass.
const variants = ['KAKAO', 'KaKao맵', 'https://place.map.kakao.com/1', 'kakaomap://place?id=1', 'place_id=1', 'www.example.com', 'placeId 99', 'serviceKey=abc', 'Bearer abc', 'eyJhbGciOiJIUzI1NiJ9.x'];
const vs = variants.map((v) => api.buildPublicValues({ buildingRegister: { source: '국토교통부 건축HUB 건축물대장정보', asOf: '2026-12-01', mainUse: v, structure: '조적조' } }));
check(vs.every((x) => x.buildingRegister && x.buildingRegister.mainUse === undefined && leaks(x).length === 0), `kakao/URL/secret variants in a whitelisted value are dropped (${variants.length})`);
check(api.buildPublicValues({ buildingRegister: { source: 'Kakao Local Address API', asOf: '2026-12-01', mainUse: '업무시설' } }).buildingRegister === undefined, 'kakao as source → whole section dropped');
assert.throws(() => api.assertPublicValuesClean({ status: 'OK', kakao: 1 })); assert.throws(() => api.assertPublicValuesClean({ a: 'https://x.kr' })); passed += 1;

// 6) HTTP: flag off does no work at all.
const res = () => { const r = { statusCode: 0, headers: {}, body: '' }; r.setHeader = (k, v) => { r.headers[k.toLowerCase()] = v; }; r.end = (b) => { r.body = b; }; return r; };
const trap = new Proxy({}, { get() { throw new Error('request touched while disabled'); } });
let resolveCalls = 0; const spy = async () => { resolveCalls += 1; return SAMPLE; };
const realFetch = globalThis.fetch; let netCalls = 0; globalThis.fetch = async () => { netCalls += 1; return new Response('{}'); };
const offEnvs = [{}, { PUBLIC_VALUES_API_ENABLED: '1' }, { PUBLIC_VALUES_API_ENABLED: 'TRUE' }, { PUBLIC_VALUES_API_ENABLED: 'false' }];
for (const env of offEnvs) {
  const r = res(); await api.createPublicValuesHandler({ env, resolve: spy })(trap, r);
  const body = JSON.parse(r.body);
  check(r.statusCode === 404 && body.status === 'NOT_CONNECTED' && body.message === '데이터 미연결' && body.reason === 'disabled', `flag off (${JSON.stringify(env)}) → 404 NOT_CONNECTED`);
}
check(resolveCalls === 0 && netCalls === 0, 'flag off → request not read, resolver not called, no network');

// 7) HTTP with the flag on.
const on = { PUBLIC_VALUES_API_ENABLED: 'true' };
const call = async (url, { method = 'GET', resolve = spy } = {}) => { const r = res(); await api.createPublicValuesHandler({ env: on, resolve })({ method, url, headers: {} }, r); return { http: r.statusCode, headers: r.headers, ...JSON.parse(r.body) }; };
const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const post = await call(`/api/public-values?ref=${ID}`, { method: 'POST' });
const bads = await Promise.all(['', '?ref=', '?ref=abc', '?ref=../x', `?ref=${ID}x`, '?query=서울 서초구 방배동 815-11', '?ref=PROPERTY-0001'].map((q) => call(`/api/public-values${q}`)));
check(post.http === 405 && bads.every((b) => b.http === 404 && b.reason === 'not_found') && resolveCalls === 0, 'non-GET 405; missing/non-UUID ref or an address query → 404 not_found, resolver not called');
const stub = await call(`/api/public-values?ref=${ID}`, { resolve: api.resolvePublishedPublicValues });
check(stub.http === 503 && stub.status === 'NOT_CONNECTED' && stub.reason === 'resolver_not_connected' && stub.headers['cache-control'] === 'no-store', 'default resolver is a stub: 503 NOT_CONNECTED (DB not connected), never 200');
const unknown = await call(`/api/public-values?ref=${ID}`, { resolve: async () => null });
const thrown = await call(`/api/public-values?ref=${ID}`, { resolve: async () => { throw new Error('db down'); } });
check(unknown.http === 404 && unknown.reason === 'not_found' && thrown.http === 503 && thrown.reason === 'upstream_error', 'unknown / unpublished / withdrawn id → same 404 as a bad ref; resolver error → 503');
const ok = await call(`/api/public-values?ref=${ID.toUpperCase()}`);
check(ok.http === 200 && ok.status === 'OK' && leaks(ok).length === 0 && resolveCalls === 1, 'mock resolver → 200 with sanitized body only');
globalThis.fetch = realFetch;
check(netCalls === 0, 'endpoint never calls the network itself');

// 8) Static: no provider code, no Kakao call, no secret env, no logging; flag is the only env read.
const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
check(!/^\s*import\s/m.test(code) && !/property-discovery|providerProxy|dapi\.|KAKAO_(REST|JS|API|ADMIN)|process\.env\.KAKAO|DATA_GO_KR|VWORLD_API_KEY|SUPABASE|SERVICE_ROLE|console\.|fetch\(/.test(code), 'endpoint imports nothing, calls no provider, reads no secret, does not log');
check(!/process\.env\s*(\.|\[)/.test(code) && /env\?\.\[PUBLIC_VALUES_FLAG\]/.test(code) && /PUBLIC_VALUES_FLAG = 'PUBLIC_VALUES_API_ENABLED'/.test(code) && /=== 'true'/.test(code), 'only the server flag is read from env, and only the exact string true enables it');
check(!/PUBLIC_VALUES_API_ENABLED/.test(read('vercel.json')) && !/VITE_PUBLIC_VALUES/.test(source), 'flag not set in vercel.json and not a browser (VITE_) variable');

console.log(`public-values API guard: ${passed} checks passed`);
