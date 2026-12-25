// Guard for GET /api/public-values (api/public-values.mjs). Part of `npm run validate:discovery`.
// Fails on any kakao / place_id / URL / secret-shaped key or value in the output, on keys outside the whitelist,
// on a non-exact source, on unverified / estimated / sample values, on a wrong 만원 → 원 conversion, on an
// unchecked reason code, on an empty 'OK' (NO_VERIFIED_VALUES), on a non-neutral 404, on auth answered before the rate limit, on an unauthenticated flood exhausting the authenticated bucket, and if the endpoint does any work while its flag, shared secret or rate limit is missing.
// Inputs below are SAMPLE values built for this check (not provider responses). Live E2E: NOT_TESTED.
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import * as api from '../api/public-values.mjs';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const source = read('api/public-values.mjs');
let passed = 0;
const check = (ok, label) => { assert.ok(ok, label); passed += 1; };

// Independent leak scan (not the endpoint's own function).
const KAKAO = /kakao/i, PLACE_ID = /place[_-]?id/i, URLISH = /https?:|:\/\/|www\.|\.(com|net|kr|co|io)\b/i;
function leaks(value, path = '$') {
  const out = [];
  if (typeof value === 'string') { if (KAKAO.test(value) || PLACE_ID.test(value) || URLISH.test(value) || /CANARY/.test(value)) out.push(`${path}=${value}`); }
  else if (Array.isArray(value)) value.forEach((v, i) => out.push(...leaks(v, `${path}[${i}]`)));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { if (KAKAO.test(k) || PLACE_ID.test(k)) out.push(`${path}.${k}(key)`); out.push(...leaks(v, `${path}.${k}`)); }
  return out;
}
check(leaks({ a: { KakaoX: 1 } }).length === 1 && leaks({ b: ['https://x.kr'] }).length === 1 && leaks({ c: { place_id: 1 } }).length === 1 && leaks({ d: 'kakaomap://x' }).length === 1, 'guard scanner itself catches kakao key, URL value, place_id key, kakao value');

const V = { verificationStatus: 'verified' };
const BLD = '국토교통부 건축HUB 건축물대장정보', VW = '국토교통부 VWorld NED 토지정보', NRG = '국토교통부 상업업무용 부동산 매매 실거래가', LT = '국토교통부 토지 매매 실거래가';
const trade = (extra = {}) => ({ ...V, source: LT, asOf: '2026-12-01', matchLevel: 'same_dong_candidate', dealDate: '2026-09-01', dealAmountSourceUnit: '만원', sourceDealAmountTenThousandWon: 5, ...extra });
const SAMPLE = {
  recordClass: 'operational',
  propertyId: 'CANARY_PROPERTY_ID', ownerName: 'CANARY_OWNER', address: 'CANARY 서울 서초구 방배동 815-11',
  kakaoPoiEvidence: [{ place_id: '123', place_url: 'https://place.map.kakao.com/123', name: 'CANARY_SHOP' }],
  sources: { address: 'Kakao Local Address API' },
  buildingRegister: {
    ...V, source: BLD, asOf: '2026-12-01',
    mainUse: '제2종근린생활시설', structure: '철근콘크리트구조', groundFloors: 5, ugrndFlrCnt: '1', basementFloors: 9,
    totalFloorAreaSqm: 812.4, buildingAreaSqm: 0, completionDate: '1998-04-02',
    buildingName: 'CANARY_BUILDING', lotAddress: 'CANARY_LOT', roadAddress: 'CANARY_ROAD', rawPk: 'CANARY_PK', kakaoPlaceId: '999',
  },
  land: { ...V, source: VW, asOf: '2026-01-01', landCategory: '대', landAreaSqm: 330.1, primaryUseZone: '제2종일반주거지역', pnu: 'CANARY_PNU', raw: { x: 'CANARY_RAW' } },
  officialLandPrice: { ...V, source: VW, asOf: '2026-01-01', officialLandPricePerSqm: 9_870_000, standardYear: '2026', estimatedOfficialLandValue: 1 },
  trades: [
    trade({ source: NRG, dealDate: '2026-10-03', dealAmount: 123456 * 10000, sourceDealAmountTenThousandWon: 123456, currency: 'KRW', buildingUse: '근린생활', buildingAreaSqm: 500, landAreaSqm: 200, jibun: 'CANARY_JIBUN', buildingName: 'CANARY_TRADE_BLDG', raw: { dealAmount: '123,456' } }),
    trade({ matchLevel: 'regional_candidate', dealAmount: 100, sourceDealAmountTenThousandWon: 100 }),
    trade({ matchLevel: 'confirmed_same_building' }),
    trade({ matchLevel: 'exact_lot' }),
    trade({ matchLevel: 'masked_address_candidate' }),
    trade({ comparableExclusion: 'share_deal' }),
    trade({ source: 'Kakao Local Category Search' }),
    trade({ asOf: undefined }),
    trade({ verificationStatus: 'unverified' }),
  ],
};
const before = JSON.stringify(SAMPLE);
const out = api.buildPublicValues(SAMPLE);
check(JSON.stringify(SAMPLE) === before, 'buildPublicValues does not mutate its input');

// 1) No kakao / place_id / URL / canary anywhere.
const found = leaks(out);
check(found.length === 0 && api.publicValuesLeaks(out).length === 0 && !/CANARY/.test(JSON.stringify(out)), `no kakao, place_id, URL or private canary in output ${found.join(' ')}`);

// 2) Exact whitelist.
const TOP = ['status', 'recordClass', 'buildingRegister', 'land', 'officialLandPrice', 'transactionCandidates'];
const SEC = {
  buildingRegister: ['source', 'asOf', 'mainUse', 'structure', 'groundFloors', 'undergroundFloors', 'undergroundFloorsNote', 'totalFloorAreaSqm', 'buildingAreaSqm', 'approvalDate'],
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
check(out.buildingRegister && out.land && out.officialLandPrice && out.recordClass === 'operational', 'verified operational sections survive');
check(out.buildingRegister.undergroundFloors === 1 && out.buildingRegister.undergroundFloorsNote === undefined && out.buildingRegister.approvalDate === '1998-04-02' && out.buildingRegister.buildingAreaSqm === undefined && out.land.useZone === '제2종일반주거지역' && out.officialLandPrice.pricePerSqmKrw === 9_870_000 && out.officialLandPrice.baseYear === 2026,
  'RER names mapped to contract names; raw ugrndFlrCnt preferred over normalized basementFloors; register 0 area dropped');

// 3) Exact source IDs only, real dates, verified facts only.
const bld = (extraFields) => api.buildPublicValues({ recordClass: 'operational', buildingRegister: { ...V, source: BLD, asOf: '2026-12-01', mainUse: '업무시설', ...extraFields } }).buildingRegister;
const nearMisses = [`${BLD} AI 추정`, `${BLD} `, ` ${BLD}`, '국토교통부', '국토교통부 건축HUB', 'AI 추정 국토교통부 건축HUB 건축물대장정보', VW, 'Kakao Local Address API', '건축물대장'];
check(bld({}) !== undefined && nearMisses.every((s) => bld({ source: s }) === undefined), `only exact allowed source IDs pass (${nearMisses.length} near misses dropped)`);
check(api.buildPublicValues({ recordClass: 'operational', land: { ...V, source: BLD, asOf: '2026-01-01', landCategory: '대' } }).land === undefined, 'a source allowed for one section does not pass for another');
const badDates = ['2026-02-31', '2026-02-29', '2026-13-01', '2026-00-10', '2026-04-31', '1899-12-31', '2026-1-01', '20261201', ''];
check(bld({ asOf: '2024-02-29' }) !== undefined && badDates.every((d) => bld({ asOf: d }) === undefined) && badDates.every((d) => api.realDate(d) === undefined) && bld({ approvalDate: '2026-02-31' })?.approvalDate === undefined, `calendar-checked dates: ${badDates.join(',')} rejected, 2024-02-29 accepted`);
const nonFacts = [{ verificationStatus: 'unverified' }, { verificationStatus: undefined }, { verificationStatus: 'pending' }, { estimated: true }, { aiInference: true }, { calculated: true }, { valueBasis: 'estimated' }, { basis: 'ai_inference' }, { valueBasis: 'needs_on_site_verification' }];
check(nonFacts.every((f) => bld(f) === undefined), `unverified / estimated / calculated / AI-inferred sections dropped (${nonFacts.length})`);

// 4) recordClass: only operational is public; sample / qa_fixture / unknown / missing → null (no values).
check(['sample', 'qa_fixture', 'unknown', undefined, '', 'OPERATIONAL'].every((rc) => api.buildPublicValues({ ...SAMPLE, recordClass: rc }) === null) && api.buildPublicValues(null) === null && api.buildPublicValues([]) === null, 'non-operational / unknown recordClass → no public values');

// 5) Trades: candidates only, default levels same_dong + regional, KRW = 만원 × 10000, mismatched amount dropped, cap 20.
const [t1, t2] = out.transactionCandidates;
check(out.transactionCandidates.length === 2 && out.transactionCandidates.every((t) => api.PUBLIC_TRADE_LEVELS.includes(t.matchLevel)), `only same_dong / regional verified candidates survive (exact_lot, masked, unknown level, excluded, kakao source, no asOf, unverified dropped): ${out.transactionCandidates.length}`);
check(JSON.stringify(api.PUBLIC_TRADE_LEVELS) === JSON.stringify(['same_dong_candidate', 'regional_candidate']), 'exact_lot and masked_address_candidate are off by default');
check(t1.matchLevel === 'same_dong_candidate' && t1.dealAmount === 1_234_560_000 && t1.sourceDealAmountTenThousandWon === 123456 && t1.dealAmountSourceUnit === '만원' && t1.currency === 'KRW', 'dealAmount KRW = 만원 × 10000, source value and unit kept');
check(t2.matchLevel === 'regional_candidate' && t2.dealAmount === undefined && t2.sourceDealAmountTenThousandWon === undefined && t2.dealDate === '2026-09-01', 'normalized dealAmount that disagrees with 만원 × 10000 → amount dropped');
const one = (f) => api.buildPublicValues({ recordClass: 'operational', trades: [trade(f)] }).transactionCandidates[0];
check(one({ sourceDealAmountTenThousandWon: 1 })?.dealAmount === 10000 && one({ sourceDealAmountTenThousandWon: 1, dealAmount: 10000, currency: 'KRW' })?.dealAmount === 10000, 'boundary 1만원 = 10,000원');
const maxManwon = Math.floor(Number.MAX_SAFE_INTEGER / 10000);
check([0, -5, 1.5, NaN, Infinity, maxManwon + 1, 1e15].every((v) => api.manwonToKrw(v) === undefined && one({ sourceDealAmountTenThousandWon: v })?.dealAmount === undefined) && api.manwonToKrw(maxManwon) === maxManwon * 10000, 'bad 만원 values never become an amount (no 0원)');
check(one({ sourceDealAmountTenThousandWon: 100, currency: 'USD' })?.dealAmount === undefined && one({ sourceDealAmountTenThousandWon: 100, dealAmountSourceUnit: '원' })?.dealAmount === undefined, 'non-KRW currency or non-만원 unit → amount dropped');
const many = api.buildPublicValues({ recordClass: 'operational', trades: Array.from({ length: 25 }, (_, i) => trade({ dealDate: `2026-01-${String(i + 1).padStart(2, '0')}` })) });
check(api.MAX_TRADE_CANDIDATES === 20 && many.transactionCandidates.length === 20 && many.transactionCandidates[19].dealDate === '2026-01-20', `trade candidates capped at 20 (${many.transactionCandidates.length})`);

// 6) Basement floors: a stated 0 shows as 0 with '0 또는 미기재'.
check(bld({ ugrndFlrCnt: '0' })?.undergroundFloors === 0 && bld({ ugrndFlrCnt: '0' })?.undergroundFloorsNote === '0 또는 미기재' && bld({ basementFloors: 0 })?.undergroundFloorsNote === '0 또는 미기재' && bld({ ugrndFlrCnt: '2' })?.undergroundFloorsNote === undefined && bld({ ugrndFlrCnt: '' })?.undergroundFloors === undefined && bld({ ugrndFlrCnt: -1 })?.undergroundFloors === undefined,
  "basement 0 kept as 0 and labelled '0 또는 미기재'; blank / negative dropped");

// 7) Kakao / URL / secret variants inside whitelisted values never pass; the output guard throws on leaks.
const variants = ['KAKAO', 'KaKao맵', 'https://place.map.kakao.com/1', 'kakaomap://place?id=1', 'place_id=1', 'www.example.com', 'placeId 99', 'serviceKey=abc', 'Bearer abc', 'eyJhbGciOiJIUzI1NiJ9.x'];
check(variants.every((v) => { const x = bld({ mainUse: v, structure: '조적조' }); return x && x.mainUse === undefined && leaks(x).length === 0; }), `kakao/URL/secret variants in a whitelisted value are dropped (${variants.length})`);
assert.throws(() => api.assertPublicValuesClean({ status: 'OK', kakao: 1 })); assert.throws(() => api.assertPublicValuesClean({ a: 'https://x.kr' })); passed += 1;

// 8) HTTP: fail closed.
const res = () => { const r = { statusCode: 0, headers: {}, body: '' }; r.setHeader = (k, v) => { r.headers[k.toLowerCase()] = v; }; r.end = (b) => { r.body = b; }; return r; };
const trap = new Proxy({}, { get() { throw new Error('request touched while disabled'); } });
let resolveCalls = 0; const spy = async () => { resolveCalls += 1; return SAMPLE; };
let limitCalls = 0; const allow = async () => { limitCalls += 1; return true; };
const realFetch = globalThis.fetch; let netCalls = 0; globalThis.fetch = async () => { netCalls += 1; return new Response('{}'); };
const SECRET = randomBytes(24).toString('hex'); // generated per run, never stored
const run = async (opts, request) => { const r = res(); await api.createPublicValuesHandler(opts)(request, r); return { http: r.statusCode, headers: r.headers, ...JSON.parse(r.body) }; };

for (const env of [{}, { PUBLIC_VALUES_API_ENABLED: '1' }, { PUBLIC_VALUES_API_ENABLED: 'TRUE' }, { PUBLIC_VALUES_API_ENABLED: 'false' }, { REPORT_API_PUBLIC_VALUES_KEY: SECRET }]) {
  const b = await run({ env, resolve: spy, preAuthRateLimit: allow, authRateLimit: allow }, trap);
  check(b.http === 404 && b.status === 'NOT_CONNECTED' && b.message === '데이터 미연결' && b.reason === 'disabled', `flag off (${Object.keys(env).join(',') || 'empty'}) → 404 NOT_CONNECTED, request untouched`);
}
const guardCases = [
  [{ PUBLIC_VALUES_API_ENABLED: 'true' }, allow, allow],
  [{ PUBLIC_VALUES_API_ENABLED: 'true', REPORT_API_PUBLIC_VALUES_KEY: 'short' }, allow, allow],
  [{ PUBLIC_VALUES_API_ENABLED: 'true', REPORT_API_PUBLIC_VALUES_KEY: SECRET }, undefined, undefined],
  [{ PUBLIC_VALUES_API_ENABLED: 'true', REPORT_API_PUBLIC_VALUES_KEY: SECRET }, allow, undefined],
  [{ PUBLIC_VALUES_API_ENABLED: 'true', REPORT_API_PUBLIC_VALUES_KEY: SECRET }, undefined, allow],
  [{ PUBLIC_VALUES_API_ENABLED: 'true', REPORT_API_PUBLIC_VALUES_KEY: SECRET }, 'yes', allow],
  [{ PUBLIC_VALUES_API_ENABLED: 'true', REPORT_API_PUBLIC_VALUES_KEY: SECRET }, allow, 'yes'],
];
for (const [env, preAuthRateLimit, authRateLimit] of guardCases) {
  const b = await run({ env, resolve: spy, preAuthRateLimit, authRateLimit }, trap);
  check(b.http === 503 && b.reason === 'guard_missing', 'flag on without shared secret (≥32) or without BOTH rate limiters → 503 guard_missing, request untouched');
}
check(resolveCalls === 0 && limitCalls === 0 && netCalls === 0, 'disabled / guard missing → resolver, limiter and network never called');
const defaultHandler = res(); await api.default(trap, defaultHandler);
check(defaultHandler.statusCode === 404 || defaultHandler.statusCode === 503, 'default export has no rate limiter and stays closed');
const defaultOn = res(); await api.createPublicValuesHandler({ env: { PUBLIC_VALUES_API_ENABLED: 'true', REPORT_API_PUBLIC_VALUES_KEY: SECRET }, resolve: spy })(trap, defaultOn);
check(defaultOn.statusCode === 503 && JSON.parse(defaultOn.body).reason === 'guard_missing' && resolveCalls === 0, 'flag + key set but limiters absent (default options) → 503 guard_missing');
const legacyOnly = res(); await api.createPublicValuesHandler({ env: { PUBLIC_VALUES_API_ENABLED: 'true', REPORT_API_PUBLIC_VALUES_KEY: SECRET }, resolve: spy, rateLimit: allow })(trap, legacyOnly);
check(legacyOnly.statusCode === 503 && JSON.parse(legacyOnly.body).reason === 'guard_missing' && limitCalls === 0, 'old single rateLimit option alone does not enable the endpoint (guard_missing)');

const on = { PUBLIC_VALUES_API_ENABLED: 'true', REPORT_API_PUBLIC_VALUES_KEY: SECRET };
const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const req = (q = `?ref=${ID}`, { method = 'GET', key = SECRET, ip = '203.0.113.9' } = {}) => ({ method, url: `/api/public-values${q}`, headers: { ...(key === null ? {} : { 'x-public-values-key': key }), ...(ip ? { 'x-forwarded-for': ip } : {}) } });
const H = (extraOpts = {}) => ({ env: on, resolve: spy, preAuthRateLimit: allow, authRateLimit: allow, ...extraOpts });

const post = await run(H(), req(undefined, { method: 'POST' }));
const authKeys = [null, '', 'wrong', SECRET.slice(0, -1), `${SECRET}x`, SECRET.toUpperCase()];
const auth = await Promise.all(authKeys.map((key) => run(H(), req(undefined, { key }))));
check(post.http === 405 && auth.every((b) => b.http === 401 && b.reason === 'unauthorized') && resolveCalls === 0 && limitCalls === 1 + authKeys.length, 'non-GET 405; missing / wrong shared key → 401, resolver not called; each of these requests was counted by the limiter');
// Pre-auth limiter answers BEFORE 401 / 405: unauthenticated guessing is limited, and an over-limit guesser never reaches 401.
const order = [];
const ordered = (verdict, tag) => async (id) => { order.push([tag, id]); return verdict; };
const guessBlocked = await Promise.all([null, 'wrong', SECRET.slice(0, -1)].map((key) => run(H({ preAuthRateLimit: ordered(false, 'pre'), authRateLimit: ordered(true, 'auth') }), req(undefined, { key }))));
const guessAllowed = await run(H({ preAuthRateLimit: ordered(true, 'pre'), authRateLimit: ordered(true, 'auth') }), req(undefined, { key: 'wrong' }));
const postBlocked = await run(H({ preAuthRateLimit: ordered(false, 'pre'), authRateLimit: ordered(true, 'auth') }), req(undefined, { method: 'POST', key: null }));
check(guessBlocked.every((b) => b.http === 429 && b.reason === 'rate_limited') && guessAllowed.http === 401 && postBlocked.http === 429 && order.length === 5 && order.every(([t]) => t === 'pre') && resolveCalls === 0, 'key guessing still limited: over pre-auth limit no-key / wrong-key / near-miss key and keyless POST → 429; under limit wrong key → 401; only the pre-auth limiter ran');
// Unauthenticated flood from the SAME shared egress IP (Cloudflare Worker) exhausts the pre-auth bucket, not the authenticated one.
const buckets = new Map();
const bucketLimiter = (max, tag) => async (id) => { const k = `${tag}:${id}`; const n = (buckets.get(k) ?? 0) + 1; buckets.set(k, n); return n <= max; };
const shared = { preAuthRateLimit: bucketLimiter(5, 'pre'), authRateLimit: bucketLimiter(1000, 'auth'), resolve: async () => SAMPLE };
const CF_IP = '104.28.0.1';
const flood = [];
for (let i = 0; i < 50; i += 1) flood.push(await run(H(shared), req(undefined, { key: i % 2 ? null : `guess-${i}`, ip: CF_IP })));
const authedAfterFlood = await run(H(shared), req(undefined, { ip: CF_IP }));
const preIds = [...buckets.keys()].filter((k) => k.startsWith('pre:')), authIds = [...buckets.keys()].filter((k) => k.startsWith('auth:'));
check(flood.slice(0, 5).every((b) => b.http === 401) && flood.slice(5).every((b) => b.http === 429) && authedAfterFlood.http === 200 && authedAfterFlood.status === 'OK',
  'unauthenticated flood from the shared CF egress IP → its own 429s, then an authenticated call from that same IP → 200 (not 429)');
check(preIds.length === 1 && authIds.length === 1 && !authIds[0].includes(SECRET) && !preIds[0].includes(CF_IP) && authIds[0] !== preIds[0].replace('pre:', 'auth:') && buckets.get(authIds[0]) === 1,
  'authenticated bucket is keyed on the caller (hashed, not the raw key, not the IP); flood never touched it');
const authLimited = await run(H({ preAuthRateLimit: ordered(true, 'pre'), authRateLimit: async () => false }), req());
const authLimitedPost = await run(H({ preAuthRateLimit: ordered(true, 'pre'), authRateLimit: async () => false }), req(undefined, { method: 'POST' }));
check(authLimited.http === 429 && authLimitedPost.http === 429 && resolveCalls === 0, 'authenticated caller over its own limit → 429 (also before the method check), resolver not called');
const handlerSrc = source.slice(source.indexOf('export function createPublicValuesHandler'));
const iLimit = handlerSrc.indexOf('underLimit(preAuthRateLimit'), iAuthLimit = handlerSrc.indexOf('underLimit(authRateLimit'), i429 = handlerSrc.indexOf("notConnected('rate_limited')"), i401 = handlerSrc.indexOf("notConnected('unauthorized')"), iMethod = handlerSrc.indexOf("request.method !== 'GET'"), iResolve = handlerSrc.indexOf('await resolve(');
check(iLimit > 0 && iAuthLimit > 0 && i429 > iLimit && i429 > iAuthLimit && i401 > i429 && iMethod > i429 && iResolve > i401, 'static: in the handler, both limiters → 429 come before the method check, 401 and the resolver');
const limited = await run(H({ authRateLimit: async () => false }), req());
const limitThrows = await run(H({ authRateLimit: async () => { throw new Error('x'); } }), req());
const preThrows = await run(H({ preAuthRateLimit: async () => { throw new Error('x'); } }), req(undefined, { key: 'wrong' }));
const noIpUnauth = await run(H(), req(undefined, { ip: '', key: 'wrong' }));
const truthy = await run(H({ authRateLimit: async () => 1 }), req());
const truthyPre = await run(H({ preAuthRateLimit: async () => 1 }), req(undefined, { key: null }));
check([limited, limitThrows, preThrows, noIpUnauth, truthy, truthyPre].every((b) => b.http === 429 && b.reason === 'rate_limited') && resolveCalls === 0, 'limiter false / error / non-true, or unauthenticated with no client IP → 429, resolver not called');
const noIpAuth = await run(H({ resolve: async () => SAMPLE }), req(undefined, { ip: '' }));
check(noIpAuth.http === 200, 'authenticated call without a client IP header is not blocked by the per-IP limiter');
const bads = await Promise.all(['', '?ref=', '?ref=abc', '?ref=../x', `?ref=${ID}x`, '?query=서울 서초구 방배동 815-11', '?ref=PROPERTY-0001'].map((q) => run(H(), req(q))));
check(bads.every((b) => b.http === 404 && b.reason === 'not_found') && resolveCalls === 0, 'missing / non-UUID ref or an address query → 404 not_found, resolver not called');
const bodyOf = ({ http, headers, ...b }) => JSON.stringify(b);

const stub = await run(H({ resolve: api.resolvePublishedPublicValues }), req());
check(stub.http === 503 && stub.status === 'NOT_CONNECTED' && stub.reason === 'resolver_not_connected' && stub.headers['cache-control'] === 'no-store', 'default resolver is a stub: 503 NOT_CONNECTED, never 200');
const unknown = await run(H({ resolve: async () => null }), req());
const thrown = await run(H({ resolve: async () => { throw new Error('db down'); } }), req());
const sample = await run(H({ resolve: async () => ({ ...SAMPLE, recordClass: 'sample' }) }), req());
check(unknown.http === 404 && unknown.reason === 'not_found' && thrown.http === 503 && thrown.reason === 'upstream_error' && sample.http === 404 && sample.reason === 'not_found' && !('buildingRegister' in sample), 'unknown / unpublished id and sample listing → same 404 with no values; resolver error → 503');
// Neutral, identical 404: unknown / unpublished / withdrawn (resolver → null), sample / qa_fixture listing, bad ref — one body.
const notFoundCases = [unknown, sample, ...bads,
  await run(H({ resolve: async () => undefined }), req()),
  await run(H({ resolve: async () => ({ ...SAMPLE, recordClass: 'qa_fixture' }) }), req())];
const NF = JSON.stringify({ status: 'NOT_CONNECTED', message: '공개 값 없음', reason: 'not_found' });
check(api.NOT_FOUND_MESSAGE === '공개 값 없음' && notFoundCases.every((b) => b.http === 404 && bodyOf(b) === NF) && notFoundCases.every((b) => !b.message.includes('미연결')), `not_found → one neutral body '공개 값 없음' (not '데이터 미연결') for ${notFoundCases.length} cases`);
const disabledBody = await run({ env: {}, resolve: spy, preAuthRateLimit: allow, authRateLimit: allow }, trap);
check(disabledBody.message === '데이터 미연결' && disabledBody.reason === 'disabled', "flag off still says '데이터 미연결' (only not_found is neutral)");
const odd = ['https://evil.example/kakao', 'secret-token-xyz', 'guard_missing', 'disabled', 42, undefined];
const oddOut = await Promise.all(odd.map((reason) => run(H({ resolve: async () => ({ status: 'NOT_CONNECTED', reason }) }), req())));
check(oddOut.every((b) => b.http === 503 && b.reason === 'not_connected') && odd.every((r) => api.notConnected(r).reason === 'not_connected' || api.REASON_CODES.includes(r)) && api.notConnected('https://x.kr').reason === 'not_connected', 'resolver reason not on the resolver allow-list → not_connected (never echoed)');

const leakyBuild = await run(H({ build: () => ({ status: 'OK', recordClass: 'operational', transactionCandidates: [], kakaoPlaceId: '1' }) }), req());
check(leakyBuild.http === 500 && leakyBuild.reason === 'guard_blocked' && !JSON.stringify(leakyBuild).includes('kakaoPlaceId'), 'output guard runs on every 200 body: a leaking body → 500 guard_blocked');
// Published operational listing with zero verified sections → NO_VERIFIED_VALUES (never an empty 'OK').
const unverifiedOnly = { recordClass: 'operational',
  buildingRegister: { ...SAMPLE.buildingRegister, verificationStatus: 'unverified' }, land: { ...SAMPLE.land, estimated: true },
  officialLandPrice: { ...SAMPLE.officialLandPrice, source: 'AI 추정' }, trades: [trade({ matchLevel: 'exact_lot' }), trade({ verificationStatus: 'pending' })] };
const nv = [api.buildPublicValues(unverifiedOnly), api.buildPublicValues({ recordClass: 'operational' }), api.buildPublicValues({ recordClass: 'operational', trades: [] })];
check(nv.every((b) => b && b.status === 'NO_VERIFIED_VALUES' && b.recordClass === 'operational' && b.transactionCandidates.length === 0 && !('buildingRegister' in b) && !('land' in b) && !('officialLandPrice' in b) && leaks(b).length === 0), 'operational listing with zero verified sections → status NO_VERIFIED_VALUES, no value sections');
const nvHttp = await run(H({ resolve: async () => unverifiedOnly }), req());
check(nvHttp.http === 200 && nvHttp.status === 'NO_VERIFIED_VALUES' && nvHttp.message === '검증된 공개 값 없음' && !/CANARY/.test(JSON.stringify(nvHttp)), 'HTTP: zero verified sections → 200 NO_VERIFIED_VALUES (distinct from OK and from 404)');
const oneTradeOnly = api.buildPublicValues({ recordClass: 'operational', trades: [trade()] });
check(oneTradeOnly.status === 'OK' && oneTradeOnly.transactionCandidates.length === 1, 'a single verified trade candidate is enough for OK');
const callsBefore = resolveCalls;
const ok = await run(H(), req(`?ref=${ID.toUpperCase()}`));
check(ok.http === 200 && ok.status === 'OK' && leaks(ok).length === 0 && resolveCalls === callsBefore + 1 && limitCalls >= 1, 'all guards satisfied + mock resolver → 200 with sanitized body only');
globalThis.fetch = realFetch;
check(netCalls === 0, 'endpoint never calls the network itself');

// 9) Static: no provider code, no Kakao call, no secret value, no logging; resolver spec note present.
const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const imports = [...code.matchAll(/^\s*import\s.*from\s+'([^']+)'/gm)].map((m) => m[1]);
check(imports.join() === 'node:crypto' && !/property-discovery|providerProxy|dapi\.|KAKAO_(REST|JS|API|ADMIN)|process\.env\.KAKAO|DATA_GO_KR|VWORLD_API_KEY|SUPABASE|SERVICE_ROLE|console\.|fetch\(/.test(code), 'endpoint imports only node:crypto, calls no provider, reads no provider secret, does not log');
check(!/process\.env\s*(\.|\[)/.test(code) && /env\?\.\[PUBLIC_VALUES_FLAG\] === 'true'/.test(code), 'env read only through the flag / secret constants; exact string true enables');
check(!/PUBLIC_VALUES_(API_ENABLED|SHARED_SECRET|KEY)/.test(read('vercel.json')) && !/VITE_PUBLIC_VALUES|VITE_REPORT_API/.test(source), 'flag / secret not set in vercel.json and not a browser (VITE_) variable');
// Env name matches the consumer (daon-platform worker/reportPublic.ts: env.REPORT_API_PUBLIC_VALUES_KEY, header x-public-values-key).
const repoText = ['api/public-values.mjs', 'scripts/validate-public-values-api.mjs', 'scripts/scan-build-secrets.mjs'].map(read).join('\n');
const OLD_ENV = ['PUBLIC_VALUES', 'SHARED', 'SECRET'].join('_');
check(api.PUBLIC_VALUES_SECRET_ENV === 'REPORT_API_PUBLIC_VALUES_KEY' && api.PUBLIC_VALUES_KEY_HEADER === 'x-public-values-key' && !repoText.includes(OLD_ENV), 'shared key env is REPORT_API_PUBLIC_VALUES_KEY (old name gone), header x-public-values-key');
check(/process\.env\.REPORT_API_PUBLIC_VALUES_KEY/.test(read('scripts/scan-build-secrets.mjs')), 'REPORT_API_PUBLIC_VALUES_KEY is a build secret-scan sentinel');
check(/NOT_TESTED[^]*x-real-ip[^]*x-forwarded-for[^]*\n\s*\*\/\s*\nconst clientId/.test(source), 'clientId(): x-real-ip / x-forwarded-for trust marked NOT_TESTED on Vercel');
check(/status = 'published'/.test(source) && /단일 조회/.test(source) && /같은 시간/.test(source), "resolver spec note: one query filtered on status='published', same timing for unknown and unpublished ids");

console.log(`public-values API guard: ${passed} checks passed`);
