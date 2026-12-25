// P1 juso adapter guards (카카오 대체 설계 v0.4 §5·§6, 2026-12-24). Code-only: no juso key, no network, no DB.
// Fixtures under tests/fixtures/juso are SAMPLE (synthetic values, field names ASSUMPTION).
//  1. Flags default off (server env JUSO_SHADOW_ENABLED, client JUSO_SHADOW_ENABLED, shadow store); fails if any defaults on.
//  2. No JUSO_CONFM_KEY → NOT_CONNECTED "데이터 미연결" and no request.
//  3. juso error code / HTTP 5xx / timeout handling, NaN never kept, 산 지번, multiple results, no road name.
//  4. Shadow plan: no Property patch, no overwrite, human input preserved, no Kakao value in any written item.
//  5. Discovery handler: flag off → response unchanged and juso never called; flag on → addressShadow from juso only.
//  6. contextFor / freshness / markReady unchanged; report and Data Room modules do not reference the shadow.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { importTs } from './lib/ts-module-loader.mjs';

let passed = 0;
const check = async (label, fn) => { await fn(); passed += 1; console.log(`PASS ${label}`); };
const read = (path) => readFileSync(path, 'utf8');
const fixture = (name) => JSON.parse(read(`tests/fixtures/juso/${name}`));
const codeOnly = (path) => ts.transpileModule(read(path), { compilerOptions: { removeComments: true, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const walk = (dir) => readdirSync(dir).flatMap((name) => { const path = join(dir, name); return statSync(path).isDirectory() ? walk(path) : /\.(ts|tsx|mjs|js)$/.test(name) ? [path] : []; });

const juso = await import('../api/_lib/jusoAddress.mjs');
const shadowStore = await importTs('src/domain/addressResolutionShadow/shadowStore.ts');
const jusoShadow = await importTs('src/domain/addressResolutionShadow/jusoShadow.ts');
const KEY_ENV = { JUSO_CONFM_KEY: 'test-key-not-real' };
const fetchReturning = (body, status = 200) => { const calls = []; const impl = async (url, init) => { calls.push({ url, init }); return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }); }; return { calls, impl }; };
const search = (body, env = KEY_ENV) => { const f = fetchReturning(body); return juso.searchJusoAddress('샘플시 샘플구 샘플로 1', { env, fetchImpl: f.impl, now: () => '2026-12-24T00:00:00Z' }).then((result) => ({ result, calls: f.calls })); };

// ---------------------------------------------------------------- 1. flags
await check('플래그 기본 꺼짐: 서버 env·클라이언트 상수·shadow 저장소', () => {
  assert.equal(juso.jusoShadowEnabled({}), false);
  assert.equal(juso.jusoShadowEnabled({ JUSO_SHADOW_ENABLED: 'true' }), false, '정확히 "1"만 켬');
  assert.equal(juso.jusoShadowEnabled({ JUSO_SHADOW_ENABLED: '1' }), true);
  assert.equal(jusoShadow.JUSO_SHADOW_ENABLED, false, '클라이언트 플래그가 기본 켜짐');
  assert.equal(shadowStore.ADDRESS_RESOLUTION_SHADOW_ENABLED, false, 'shadow 저장소가 기본 켜짐');
  assert.doesNotMatch(codeOnly('src/domain/addressResolutionShadow/jusoShadow.ts'), /import\.meta\.env|process\.env/);
  for (const file of ['.env.example', 'vercel.json', 'scripts/production.mjs', 'server/env.mjs', 'server/proxy.mjs', 'Dockerfile', '.github/workflows/validate.yml']) {
    if (existsSync(file)) assert.doesNotMatch(read(file), /JUSO_SHADOW_ENABLED\s*[=:]\s*['"]?1/, `${file}에서 플래그를 켬`);
  }
});

// ---------------------------------------------------------------- 2. key
await check('키 없음 → NOT_CONNECTED "데이터 미연결", 요청 0회', async () => {
  const { result, calls } = await search(fixture('sample-single.json'), {});
  assert.equal(result.state, 'NOT_CONNECTED');
  assert.equal(result.label, '데이터 미연결');
  assert.equal(calls.length, 0);
  assert.equal((await search(fixture('sample-single.json'), { JUSO_CONFM_KEY: '   ' })).calls.length, 0, '공백 키도 미연결');
});
await check('요청 형태(방배동 815-11은 요청 형태만, SAMPLE), 키는 결과에 없음', async () => {
  const shape = fixture('request-bangbae-815-11.json');
  assert.match(shape._label, /^SAMPLE/);
  assert.deepEqual(juso.jusoRequestParams('서울특별시 서초구 방배동 815-11', '<JUSO_CONFM_KEY>'), shape.params);
  assert.equal(juso.JUSO_ADDR_LINK_URL, shape.url);
  assert.equal(Object.keys(shape).sort().join(','), '_label,params,url', '방배동 fixture에 응답 값 없음');
  const { result, calls } = await search(fixture('sample-single.json'));
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.startsWith(`${juso.JUSO_ADDR_LINK_URL}?`));
  assert.ok(calls[0].init.signal, '타임아웃 신호');
  assert.doesNotMatch(JSON.stringify(result), /test-key-not-real/);
});
await check('빌드 비밀값 검사에 JUSO_CONFM_KEY 포함', () => {
  assert.match(read('scripts/scan-build-secrets.mjs'), /process\.env\.JUSO_CONFM_KEY,/);
  assert.doesNotMatch(codeOnly('src/domain/addressResolutionShadow/jusoShadow.ts'), /JUSO_CONFM_KEY/, '브라우저 코드에 키 이름 없음');
});
await check('모든 fixture는 SAMPLE 표기', () => {
  for (const name of readdirSync('tests/fixtures/juso')) assert.match(fixture(name)._label, /^SAMPLE/, name);
});

// ---------------------------------------------------------------- 3. response handling
await check('juso 오류 코드 → ERROR, 재시도 없음', async () => {
  const { result, calls } = await search(fixture('sample-error-key.json'));
  assert.equal(result.state, 'ERROR'); assert.equal(result.errorCode, 'E0001'); assert.equal(calls.length, 1);
  assert.deepEqual(result.candidates, []);
});
await check('HTTP 5xx → 2회 재시도 후 ERROR, 4xx는 재시도 없음', async () => {
  const f = fetchReturning({}, 503);
  const result = await juso.searchJusoAddress('q', { env: KEY_ENV, fetchImpl: f.impl });
  assert.equal(result.state, 'ERROR'); assert.equal(result.errorCode, 'HTTP_503'); assert.equal(f.calls.length, 3);
  const g = fetchReturning({}, 400);
  assert.equal((await juso.searchJusoAddress('q', { env: KEY_ENV, fetchImpl: g.impl })).errorCode, 'HTTP_400'); assert.equal(g.calls.length, 1);
});
await check('타임아웃 → 2회 재시도 후 TIMEOUT, 값 없음', async () => {
  let calls = 0;
  const hang = (_url, { signal }) => { calls += 1; return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))); };
  const keepAlive = setInterval(() => {}, 10); // AbortSignal.timeout timers are unref'd
  const result = await juso.searchJusoAddress('q', { env: KEY_ENV, fetchImpl: hang, timeoutMs: 20 }).finally(() => clearInterval(keepAlive));
  assert.equal(result.state, 'TIMEOUT'); assert.equal(calls, 3); assert.deepEqual(result.candidates, []);
  const deaf = () => { calls += 1; return new Promise(() => {}); }; // ignores the abort signal entirely
  calls = 0;
  const started = Date.now();
  const capped = await juso.searchJusoAddress('q', { env: KEY_ENV, fetchImpl: deaf, totalTimeoutMs: 150 });
  assert.equal(capped.state, 'TIMEOUT'); assert.equal(capped.errorCode, 'TOTAL_TIMEOUT');
  assert.ok(Date.now() - started < 1000, `전체 상한(재시도 포함) 초과: ${Date.now() - started}ms`);
  assert.equal(juso.TOTAL_TIMEOUT_MS, 3000);
  const net = await juso.searchJusoAddress('q', { env: KEY_ENV, fetchImpl: async () => { throw new TypeError('fetch failed'); } });
  assert.equal(net.state, 'ERROR'); assert.equal(net.errorCode, 'NETWORK');
});
await check('NaN·필드 누락 행이 있으면 CONTRACT_MISMATCH(NO_RESULT 아님), 값 없음', async () => {
  const { result } = await search(fixture('sample-nan.json'));
  assert.equal(result.state, 'CONTRACT_MISMATCH'); assert.equal(result.dropped, 2); assert.deepEqual(result.candidates, []);
  const partial = fixture('sample-multiple.json'); delete partial.results.juso[1].admCd;
  const mixed = (await search(partial)).result;
  assert.equal(mixed.state, 'CONTRACT_MISMATCH', '1건만 남아도 단건 일치로 보이면 안 됨'); assert.equal(mixed.dropped, 1); assert.deepEqual(mixed.candidates, []);
  assert.deepEqual(jusoShadow.planJusoShadow('P', mixed, null, () => 'x').values, []);
  assert.equal(juso.normalizeJusoRow({ admCd: '9999999999', mtYn: '0', lnbrMnnm: '1.5', lnbrSlno: '0' }), null);
  assert.equal(juso.normalizeJusoRow({ admCd: '9999999999', mtYn: 'Y', lnbrMnnm: '1', lnbrSlno: '0' }), null);
});
await check('결과 없음 → NO_RESULT', async () => {
  assert.equal((await search(fixture('sample-no-result.json'))).result.state, 'NO_RESULT');
});
await check('산 지번·다건·도로명 없음 정규화', async () => {
  const mountain = (await search(fixture('sample-mountain-lot.json'))).result.candidates[0];
  assert.equal(mountain.mountain, true); assert.equal(mountain.mainNo, 7); assert.equal(mountain.subNo, 0);
  assert.equal((await search(fixture('sample-multiple.json'))).result.candidates.length, 2);
  const noRoad = (await search(fixture('sample-no-road-name.json'))).result.candidates[0];
  assert.equal(noRoad.roadAddress, ''); assert.equal(noRoad.legalDongCode, '9999999997');
});

// ---------------------------------------------------------------- 4. shadow plan
let seq = 0; const makeId = () => `id-${++seq}`;
const KAKAO_MARKER = 'KAKAO-ONLY-값-서울 카카오구 카카오로 99';
const human = Object.freeze({ id: 'P', address: KAKAO_MARKER, detailAddress: '사람이 입력한 상세', latitude: 37.1, longitude: 127.1 });
const planFor = async (name, current = human) => jusoShadow.planJusoShadow('P', (await search(fixture(name))).result, current, makeId);
const writtenText = (plan) => JSON.stringify(plan);

await check('단건: 주소·법정동만 shadow 값, 좌표 없음, 사람 입력 보존, 카카오 값 미포함', async () => {
  const before = JSON.stringify(human);
  const plan = await planFor('sample-single.json');
  assert.deepEqual(plan.values.map((v) => v.field).sort(), ['legalDongCode', 'lotAddress', 'roadAddress']);
  assert.ok(plan.values.every((v) => v.provider === 'juso-road-address' && v.state === 'actual'));
  assert.deepEqual(plan.reviews.map((r) => r.reason), ['value_mismatch']);
  assert.equal(plan.reviews[0].currentValue, '', '현재(카카오 유래) 값을 큐에 복사하지 않음');
  assert.equal(JSON.stringify(human), before, 'Property 불변');
  assert.ok(!('patch' in plan));
  assert.doesNotMatch(writtenText(plan), /KAKAO|카카오/i, '카카오 값이 쓰기 경로에 들어감');
});
await check('다건 → 값 없이 multiple_matches 큐 1건', async () => {
  const plan = await planFor('sample-multiple.json');
  assert.deepEqual(plan.values, []); assert.deepEqual(plan.reviews.map((r) => r.reason), ['multiple_matches']);
});
await check('도로명 없음 → no_road_address 큐, 관련지번 → related_lot 큐', async () => {
  assert.ok((await planFor('sample-no-road-name.json', null)).reviews.some((r) => r.reason === 'no_road_address'));
  assert.ok((await planFor('sample-related-lot.json', null)).reviews.some((r) => r.reason === 'related_lot'));
  assert.deepEqual((await planFor('sample-single.json', null)).reviews, [], '새 물건(현재값 없음)은 비교 큐 없음');
});
await check('실패·미연결 → 쓸 것 없음(카카오 폴백 없음)', async () => {
  for (const state of ['NOT_CONNECTED', 'ERROR', 'TIMEOUT', 'NO_RESULT']) {
    const plan = jusoShadow.planJusoShadow('P', { provider: 'juso-road-address', state, query: 'q', retrievedAt: 't', candidates: [] }, human, makeId);
    assert.deepEqual([plan.values, plan.reviews], [[], []], state);
  }
  assert.deepEqual(jusoShadow.planJusoShadow('P', null, human, makeId).values, []);
});
await check('쓰기: 플래그 꺼짐이면 0건, 켜도 덮어쓰기 없음(추가 전용)·NaN 거부', async () => {
  const store = shadowStore.createAddressResolutionShadowStore(true);
  const plan = await planFor('sample-single.json');
  assert.deepEqual(jusoShadow.writeJusoShadow(store, plan), [{ written: false, reason: 'disabled' }]);
  assert.deepEqual(store.values('P'), []);
  jusoShadow.writeJusoShadow(store, plan, true);
  const first = store.values('P');
  jusoShadow.writeJusoShadow(store, plan, true);
  assert.equal(store.values('P').length, first.length * 2, '이전 값 유지');
  assert.deepEqual(store.values('P').slice(0, first.length), first);
  assert.equal(store.recordValue({ ...plan.values[0], value: Number.NaN }).written, false);
  assert.doesNotMatch(JSON.stringify([store.values('P'), store.reviewQueue('P')]), /KAKAO|카카오/i);
  const disabledStore = shadowStore.createAddressResolutionShadowStore();
  assert.ok(jusoShadow.writeJusoShadow(disabledStore, plan, true).every((r) => r.written === false), '저장소 꺼짐');
});

// ---------------------------------------------------------------- 4b. privacy (independent review 2026-12-25, fixes 6·7)
await check('키가 든 요청 URL: 로그·결과·오류에 남지 않음(console 0회, 네트워크 오류 메시지의 URL 버림)', async () => {
  const code = codeOnly('api/_lib/jusoAddress.mjs');
  assert.doesNotMatch(code, /console\.|process\.stdout|process\.stderr/, 'juso 어댑터에 로그 호출');
  const urlUses = code.match(/\burl\b/g) ?? [];
  assert.equal(urlUses.length, 2, `url 식별자는 정의 1회 + fetchImpl 1회만 (실제 ${urlUses.length})`);
  assert.match(code, /fetchImpl\(url,/);
  const logged = [];
  const saved = Object.fromEntries(['log', 'info', 'warn', 'error', 'debug'].map((k) => [k, console[k]]));
  for (const k of Object.keys(saved)) console[k] = (...args) => logged.push(args.map(String).join(' '));
  try {
    const leaky = async (url) => { throw new Error(`connect failed ${url}`); };
    const net = await juso.searchJusoAddress('샘플시 샘플구 샘플로 1', { env: KEY_ENV, fetchImpl: leaky, now: () => 't' });
    assert.equal(net.state, 'ERROR'); assert.equal(net.errorCode, 'NETWORK');
    const http = await juso.searchJusoAddress('샘플시 샘플구 샘플로 1', { env: KEY_ENV, fetchImpl: async () => new Response('x', { status: 500 }), now: () => 't' });
    const ok = (await search(fixture('sample-single.json'))).result;
    for (const result of [net, http, ok]) {
      const body = JSON.stringify(result);
      assert.doesNotMatch(body, /test-key-not-real|confmKey|addrLinkApi\.do\?/, '결과에 키·URL');
    }
  } finally { Object.assign(console, saved); }
  assert.deepEqual(logged, [], `juso 검색 중 로그 출력: ${logged.join(' | ')}`);
});
await check('사용자 원문 검색어를 shadow 저장 값(sourceRef 등)에 남기지 않음', async () => {
  const typed = '샘플시 샘플구 샘플로 1 홍길동 010-0000-0000';
  const f = fetchReturning(fixture('sample-single.json'));
  const result = await juso.searchJusoAddress(typed, { env: KEY_ENV, fetchImpl: f.impl, now: () => 't' });
  const plan = jusoShadow.planJusoShadow('P', result, human, makeId);
  assert.ok(plan.values.length > 0);
  const store = shadowStore.createAddressResolutionShadowStore(true);
  jusoShadow.writeJusoShadow(store, plan, true);
  const stored = JSON.stringify([plan, store.values('P'), store.reviewQueue('P')]);
  assert.ok(!stored.includes(typed) && !stored.includes('홍길동') && !stored.includes('010-0000-0000') && !stored.includes('keyword='), '원문 검색어가 저장됨');
  assert.ok(plan.values.every((v) => /^juso:addrLinkApi · 법정동코드 \d{10} · 지번 /.test(v.sourceRef)), plan.values[0].sourceRef);
  assert.doesNotMatch(codeOnly('src/domain/addressResolutionShadow/jusoShadow.ts'), /shadow\.query/, 'shadow.query를 저장 경로에서 사용');
});

// ---------------------------------------------------------------- 5. discovery handler
const { default: handler } = await import('../api/property-discovery.mjs');
const realFetch = globalThis.fetch;
const KAKAO_DOC = { documents: [{ x: '127.0', y: '37.0', address: { address_name: KAKAO_MARKER, b_code: '1111111111', region_1depth_name: '카카오시', main_address_no: '1', sub_address_no: '0', mountain_yn: 'N' }, road_address: { address_name: KAKAO_MARKER } }] };
const runHandler = async (env, { slowJuso = false } = {}) => {
  const saved = { ...process.env };
  for (const key of ['JUSO_SHADOW_ENABLED', 'JUSO_CONFM_KEY', 'DATA_GO_KR_SERVICE_KEY', 'VWORLD_API_KEY']) delete process.env[key];
  Object.assign(process.env, { KAKAO_REST_API_KEY: 'test-kakao' }, env);
  const calls = [];
  globalThis.fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    if (url.includes('business.juso.go.kr')) return slowJuso ? new Promise(() => {}) : new Response(JSON.stringify(fixture('sample-single.json')), { status: 200 });
    if (url.includes('/v2/local/search/address.json')) return new Response(JSON.stringify(KAKAO_DOC), { status: 200 });
    if (url.includes('/v2/local/search/category.json')) return new Response(JSON.stringify({ documents: [] }), { status: 200 });
    throw new Error(`예상하지 못한 요청: ${url}`);
  };
  const headers = {}; let body = ''; const startedAt = Date.now();
  const response = { statusCode: 0, setHeader: (k, v) => { headers[k] = v; }, end: (b) => { body = String(b ?? ''); } };
  try { await handler({ method: 'GET', url: '/api/property-discovery?query=샘플시%20샘플구%20샘플로%201', headers: {} }, response); }
  finally { globalThis.fetch = realFetch; process.env = saved; }
  return { status: response.statusCode, body: JSON.parse(body), juso: calls.filter((u) => u.includes('juso')).length, ms: Date.now() - startedAt };
};
await check('핸들러: 플래그 꺼짐 → 응답 동일·juso 요청 0회(키가 있어도)', async () => {
  const plain = await runHandler({});
  const withKey = await runHandler({ JUSO_CONFM_KEY: 'test-key-not-real' });
  assert.equal(plain.status, 200);
  assert.deepEqual(withKey.body, plain.body);
  assert.equal(withKey.juso, 0);
  assert.ok(!('addressShadow' in plain.body));
  assert.equal(plain.body.sources.address, 'Kakao Local Address API', '기존 주소 경로 그대로(교체는 shadow 승인 뒤)');
});
await check('핸들러: 플래그 켜짐·키 없음 → addressShadow NOT_CONNECTED, 나머지 응답 동일', async () => {
  const plain = await runHandler({});
  const on = await runHandler({ JUSO_SHADOW_ENABLED: '1' });
  assert.equal(on.juso, 0);
  assert.equal(on.body.addressShadow.state, 'NOT_CONNECTED');
  const { addressShadow, ...rest } = on.body; assert.deepEqual(rest, plain.body);
});
await check('핸들러: 플래그 켜짐·키 있음 → addressShadow는 juso 값만(카카오 값 없음)', async () => {
  const on = await runHandler({ JUSO_SHADOW_ENABLED: '1', JUSO_CONFM_KEY: 'test-key-not-real' });
  assert.equal(on.juso, 1);
  assert.equal(on.body.addressShadow.state, 'OK');
  assert.doesNotMatch(JSON.stringify(on.body.addressShadow), /KAKAO|카카오|1111111111|test-key-not-real/);
  assert.equal(on.body.address.lotAddress, KAKAO_MARKER, 'Property 쪽 address는 그대로(쓰기 없음)');
});
await check('핸들러: 응답 없는 juso도 discovery를 약 3초 넘게 늦추지 않음(TIMEOUT 첨부, 나머지 동일)', async () => {
  const plain = await runHandler({});
  const slow = await runHandler({ JUSO_SHADOW_ENABLED: '1', JUSO_CONFM_KEY: 'test-key-not-real' }, { slowJuso: true });
  assert.equal(slow.status, 200);
  assert.equal(slow.body.addressShadow.state, 'TIMEOUT');
  assert.ok(slow.ms < juso.TOTAL_TIMEOUT_MS + 700, `discovery 지연 ${slow.ms}ms`);
  const { addressShadow, ...rest } = slow.body; assert.deepEqual(rest, plain.body);
});
await check('새 쓰기 경로 코드에 Kakao 참조 없음', () => {
  for (const file of ['api/_lib/jusoAddress.mjs', 'src/domain/addressResolutionShadow/jusoShadow.ts']) {
    const code = file.endsWith('.ts') ? codeOnly(file) : read(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(code, /kakao/i, file);
  }
  assert.match(read('api/property-discovery.mjs'), /const withShadow=async\(body\)=>\{ const shadow=await shadowPromise; return shadow \? \{\.\.\.body,addressShadow:shadow\} : body; \};/);
  assert.match(read('api/property-discovery.mjs'), /const shadowPromise=resolveAddressShadow\(query\);/, 'addressShadow 입력은 사용자 검색어뿐');
});

// ---------------------------------------------------------------- 6. contextFor / freshness / markReady
const CODE_FILES = ['src', 'api', 'server'].flatMap(walk);
await check('보고서·스냅샷·Data Room·Property 쓰기 모듈이 shadow·juso를 참조하지 않음', () => {
  const allowed = new Set(['src/domain/addressResolutionShadow/shadowStore.ts', 'src/domain/addressResolutionShadow/jusoShadow.ts', 'api/_lib/jusoAddress.mjs', 'api/property-discovery.mjs']);
  const users = CODE_FILES.filter((file) => !allowed.has(file) && /addressResolutionShadow|jusoShadow|jusoAddress|addressShadow/.test(read(file)));
  assert.deepEqual(users, []);
  const shadowCode = codeOnly('src/domain/addressResolutionShadow/jusoShadow.ts');
  assert.doesNotMatch(shadowCode, /^import (?!type)/m);
  assert.doesNotMatch(read('src/domain/addressResolutionShadow/jusoShadow.ts'), /^import (?!type)/m, '런타임 import 없음');
  assert.doesNotMatch(shadowCode, /indexedDB|supabase|localStorage|fetch\(|Repository/i);
});
const { reportValue } = await importTs('src/domain/professionalReport/valuePolicy.ts');
await check('contextFor/reportValue 불변', async () => {
  const sources = [{ id: 'public-address:P', propertyId: 'P', fieldKey: 'address', verificationStatus: 'confirmed', metadata: { explicitFields: ['address', 'latitude', 'longitude'] } }];
  const verifications = [];
  const fields = ['address', 'latitude', 'nearbyStation', 'legalDongCode'];
  const before = fields.map((fieldKey) => reportValue('x', { fieldKey, sources, verifications }));
  const store = shadowStore.createAddressResolutionShadowStore(true);
  jusoShadow.writeJusoShadow(store, await planFor('sample-single.json'), true);
  assert.deepEqual(fields.map((fieldKey) => reportValue('x', { fieldKey, sources, verifications })), before);
  assert.equal(sources.length, 1); assert.equal(verifications.length, 0);
});
await check('스냅샷 freshness 불변', async () => {
  const compiled = ts.transpileModule(read('src/services/reportEngine/reportSnapshotFreshnessService.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} };
  const imports = {
    '../../repositories/propertyDataRoomRepository': { propertyDataRoomRepository: { getBundle: async () => ({ dataSources: [], verificationCandidates: [], reportSnapshots: [] }) } },
    '../../repositories/propertyRepository': { propertyRepository: { getById: async () => ({ id: 'P', updatedAt: '2026-10-01T00:00:00Z' }) } },
    '../../repositories/spatialMediaRepository': { spatialMediaRepository: { getBundle: async () => ({ spaces: [] }) } },
  };
  runInNewContext(`(function(require, module, exports) { ${compiled}\n})`, { Date })((name) => imports[name], module, module.exports);
  const evaluate = () => module.exports.reportSnapshotFreshnessService.evaluate({ id: 'S', propertyId: 'P', generatedAt: '2026-10-02T00:00:00Z' });
  const before = await evaluate();
  jusoShadow.writeJusoShadow(shadowStore.createAddressResolutionShadowStore(true), await planFor('sample-multiple.json'), true);
  assert.equal(before.isStale, false); assert.deepEqual(await evaluate(), before);
});
await check('markReady 차단 조건 그대로', () => {
  const service = read('src/services/reportEngine/reportSnapshotService.ts');
  assert.match(service, /const unresolvedCandidates = bundle\.verificationCandidates\.some\(\n\s+\(candidate\) => candidate\.decisionStatus === 'pending' \|\| candidate\.decisionStatus === 'held',/);
  assert.match(service, /const freshness = await reportSnapshotFreshnessService\.evaluate\(current\);/);
});

console.log(`PASS validate-juso-p1-guards ${passed}/${passed}`);
