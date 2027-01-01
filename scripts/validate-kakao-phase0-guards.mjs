// Kakao replacement, phase 0 guards (카카오 대체 설계 v0.4, 2026-12-24). Code-only: no juso key, no DB, no production data.
//  1. B9 label: the Kakao static-map fallback stores a label that names the real image provider (NAVER); the request and
//     image are unchanged.
//  2. VWorld geocoder results are never persisted (no code path calls the geocoder; the shadow store refuses them; the
//     shadow store has no IndexedDB/Supabase/storage access).
//  3. The shadow store does not change valuePolicy.contextFor, snapshot freshness, markReady or the 1P/7P inputs.
//  4. Inventory of every Kakao write path named in the design + every file that mentions Kakao or calls a discovery/map
//     write helper. A new file or a new matching line fails until it is classified here.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { importTs } from './lib/ts-module-loader.mjs';

let passed = 0;
const check = async (label, fn) => { await fn(); passed += 1; console.log(`PASS ${label}`); };
const read = (path) => readFileSync(path, 'utf8');
const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : /\.(ts|tsx|mjs|js)$/.test(name) ? [path] : [];
});
const CODE_FILES = ['src', 'api', 'server'].flatMap(walk).sort();

// ---------------------------------------------------------------- 1. B9 label (header contract)
// Both proxies are run for real with a stubbed upstream fetch (no network, fake keys): every static-map image response
// must carry x-map-image-provider = the provider whose upstream was called, and pass the upstream bytes through unchanged.
const { staticMapProvenance, imageProviderFromHeader, MAP_IMAGE_PROVIDER_HEADER } = await importTs('src/services/maps/staticMapProvenance.ts');
const mapService = read('src/services/maps/mapService.ts');
const importJob = read('src/services/importAutomation/importJobService.ts');
const mapPanel = read('src/components/MapAutomationPanel.tsx');
const kakaoService = read('src/services/maps/kakaoMapService.ts');

const UPSTREAM_BYTES = { naver: Buffer.from('NAVER-PNG-BYTES'), kakao: Buffer.from('KAKAO-PNG-BYTES'), vworld: Buffer.from('VWORLD-PNG-BYTES') };
const upstreamOf = (url) => /ntruss\.com\/map-static/.test(url) ? 'naver' : /dapi\.kakao\.com\/v2\/maps\/staticmap/.test(url) ? 'kakao' : /api\.vworld\.kr\/req\/image/.test(url) ? 'vworld' : null;
const realFetch = globalThis.fetch;
let upstreamCalls = [];
globalThis.fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input);
  if (/^http:\/\/127\.0\.0\.1:/.test(url)) return realFetch(input, init);
  const provider = upstreamOf(url);
  if (!provider) throw new Error(`테스트 중 예상하지 못한 외부 요청: ${url}`);
  upstreamCalls.push(provider);
  return new Response(UPSTREAM_BYTES[provider], { status: 200, headers: { 'content-type': 'image/png' } });
};
Object.assign(process.env, { NAVER_MAP_CLIENT_ID: 'test-id', NAVER_MAP_CLIENT_SECRET: 'test-secret', KAKAO_REST_API_KEY: 'test-kakao', VWORLD_API_KEY: 'test-vworld' });

const { staticMap } = await import('../api/_lib/providerProxy.mjs');
const vercelStatic = async (provider) => {
  upstreamCalls = [];
  const headers = {}; const chunks = [];
  const response = { statusCode: 0, setHeader: (key, value) => { headers[key.toLowerCase()] = value; }, end: (body) => chunks.push(Buffer.from(body ?? '')) };
  await staticMap(new URLSearchParams({ provider, latitude: '37.48', longitude: '126.99' }), response, 'http://localhost:5174');
  return { status: response.statusCode, header: headers[MAP_IMAGE_PROVIDER_HEADER], expose: headers['access-control-expose-headers'], body: Buffer.concat(chunks), upstream: upstreamCalls };
};

const PROXY_PORT = 20000 + Math.floor(Math.random() * 20000);
process.env.MAP_PROXY_PORT = String(PROXY_PORT);
process.env.MAP_PROXY_HOST = '127.0.0.1';
process.env.MAP_PROXY_ALLOWED_ORIGINS = 'http://localhost:5174';
await import('../server/proxy.mjs');
const containerStatic = async (provider) => {
  upstreamCalls = [];
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await realFetch(`http://127.0.0.1:${PROXY_PORT}/api/maps/static?${new URLSearchParams({ provider, latitude: '37.48', longitude: '126.99' })}`, { headers: { origin: 'http://localhost:5174' } });
      return { status: response.status, header: response.headers.get(MAP_IMAGE_PROVIDER_HEADER), expose: response.headers.get('access-control-expose-headers'), body: Buffer.from(await response.arrayBuffer()), upstream: upstreamCalls };
    } catch (error) { if (attempt > 20) throw error; await new Promise((resolve) => setTimeout(resolve, 100)); }
  }
};

for (const [name, run] of [['Vercel api/_lib/providerProxy.mjs', vercelStatic], ['컨테이너 server/proxy.mjs', containerStatic]]) {
  await check(`B9 헤더 계약: ${name} — 헤더 = 실제 호출한 upstream, 바이트 그대로`, async () => {
    for (const provider of ['kakao', 'naver', 'vworld']) {
      const result = await run(provider);
      assert.equal(result.status, 200, `${provider} 요청 상태`);
      assert.equal(result.upstream.length, 1, `${provider}: upstream 1회`);
      assert.equal(result.header, result.upstream[0], `${provider} 요청: 헤더가 실제 upstream(${result.upstream[0]})과 다름`);
      assert.match(String(result.expose), new RegExp(MAP_IMAGE_PROVIDER_HEADER), '교차 origin에서도 헤더를 읽을 수 있어야 함');
      assert.ok(result.body.equals(UPSTREAM_BYTES[result.upstream[0]]), `${provider}: 이미지 바이트가 upstream과 다름`);
    }
  });
}
// Run the real vworldMapProvider against each proxy. Network = the proxies above; DOM/canvas = recording fakes, so a
// stamp (VWorld attribution drawn) is observable. A non-VWorld image must be rejected before anything is drawn.
const typesModule = await importTs('src/services/maps/types.ts');
const provenanceModule = await importTs('src/services/maps/staticMapProvenance.ts');
const loadVworldProvider = (proxyFetch) => {
  const drawn = [];
  const fakeCanvas = () => ({ width: 0, height: 0, getContext: () => new Proxy({ measureText: () => ({ width: 10 }), getImageData: () => ({ data: new Uint8ClampedArray(128 * 72 * 4).fill(255) }) }, {
    get: (target, key) => key in target ? target[key] : (...args) => drawn.push([String(key), ...args.filter((arg) => typeof arg === 'string')]),
    set: () => true,
  }), toDataURL: () => 'data:image/png;base64,U1RBTVBFRA==' });
  class FakeImage { set src(_) { this.naturalWidth = 800; this.naturalHeight = 450; queueMicrotask(() => this.onload?.()); } }
  const compiled = ts.transpileModule(read('src/services/maps/vworldMapProvider.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} };
  const imports = {
    './types': typesModule,
    './staticMapProvenance': provenanceModule,
    './proxyClient': { proxyFetch, getProxyStatus: () => ({ vworldConfigured: true }) },
  };
  runInNewContext(`(function(require, module, exports) { ${compiled}\n})`, {
    Image: FakeImage, URL: { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} },
    document: { createElement: () => fakeCanvas() }, queueMicrotask, Promise, Math, Error,
  })((name) => { if (!Object.hasOwn(imports, name)) throw new Error(`Unexpected runtime import: ${name}`); return imports[name]; }, module, module.exports);
  return { provider: module.exports, drawn };
};
const proxyFetchVia = (run) => async (_path, params) => {
  const result = await run(params.provider);
  return new Response(result.body, { status: result.status, headers: { 'content-type': 'image/png', ...(result.header ? { [MAP_IMAGE_PROVIDER_HEADER]: result.header } : {}) } });
};
const containerVworldFetch = async (path, params) => {
  upstreamCalls = [];
  const response = await realFetch(`http://127.0.0.1:${PROXY_PORT}${path}?${new URLSearchParams(params)}`, { headers: { origin: 'http://localhost:5174' } });
  return response;
};
await check('B9: 컨테이너 provider=vworld(NAVER 이미지)는 VWorld 출처를 찍지 않고 거부(저장 0)', async () => {
  const probe = await containerStatic('vworld');
  assert.equal(probe.header, 'naver', '컨테이너 프록시에 VWorld 분기가 생겼다면 이 검사와 노트를 갱신할 것');
  const { provider, drawn } = loadVworldProvider(containerVworldFetch);
  const coords = { latitude: 37.48, longitude: 126.99 };
  await assert.rejects(provider.vworldMapProvider.createStaticMap(coords), /VWorld 지도가 아닌 이미지\(naver\)/);
  await assert.rejects(provider.createVworldAerialImage(coords), /VWorld 지도가 아닌 이미지/);
  await assert.rejects(provider.createReportLocationMap(coords), /VWorld 지도가 아닌 이미지/);
  assert.deepEqual(drawn, [], '거부 전에 아무것도 그리지 않음');
  const noHeader = loadVworldProvider(async () => new Response(Buffer.from('x'), { status: 200, headers: { 'content-type': 'image/png' } }));
  await assert.rejects(noHeader.provider.vworldMapProvider.createStaticMap(coords), /unknown/);
  assert.deepEqual(noHeader.drawn, []);
});
await check('B9: 실제 VWorld 이미지(Vercel 프록시)는 지금처럼 VWorld 출처를 찍음', async () => {
  const { provider, drawn } = loadVworldProvider(proxyFetchVia(vercelStatic));
  const image = await provider.vworldMapProvider.createStaticMap({ latitude: 37.48, longitude: 126.99 });
  assert.equal(image.imageProvider, 'vworld');
  assert.ok(drawn.some(([op, text]) => op === 'fillText' && /브이월드/.test(text ?? '')), 'VWorld 출처 문구');
});
await check('B9: 라벨은 헤더로만 결정, 헤더 없음·이상값은 unknown', () => {
  assert.equal(imageProviderFromHeader(null), 'unknown');
  assert.equal(imageProviderFromHeader(''), 'unknown');
  assert.equal(imageProviderFromHeader('google'), 'unknown');
  assert.equal(imageProviderFromHeader(' NAVER '), 'naver');
  assert.match(staticMapProvenance('kakao', 'naver').label, /^NAVER Static Map \(kakao 요청\)$/);
  assert.match(staticMapProvenance('kakao', 'kakao').label, /^Kakao/);
  assert.equal(staticMapProvenance('naver', 'naver').label, 'NAVER Static Map');
  assert.equal(staticMapProvenance('kakao', 'unknown').imageProvider, 'unknown');
  assert.match(staticMapProvenance('kakao', 'unknown').label, /unknown/);
});
await check('B9: 클라이언트 3개 제공자가 헤더로 이미지 제공자를 기록', () => {
  for (const file of ['src/services/maps/kakaoMapService.ts', 'src/services/maps/naverMapProvider.ts']) {
    assert.match(read(file), /imageProvider: imageProviderFromResponse\(response\)/, file);
  }
  // VWorld: every proxy call checks the header before drawing (3 call sites; runtime-tested above).
  assert.equal((read('src/services/maps/vworldMapProvider.ts').match(/assertVworldImage\(response\)/g) || []).length, 3);
  assert.match(mapService, /provenance: staticMapProvenance\(provider\.id, image\.imageProvider\)/);
  assert.match(importJob, /row\.generatedMapImageSource = map\.provenance\.label/);
  assert.doesNotMatch(importJob, /mapService\.createStaticMap\(/, '라벨 없는 정적 지도 저장 경로');
  assert.match(mapPanel, /change\('mapImage', map\.dataUrl\); setStatus\(`지도 생성 완료 · \$\{map\.provenance\.label\}`\)/);
  assert.match(kakaoService, /provider: 'Kakao' \}\)\);/, 'Kakao 주소 후보가 NAVER로 기록되지 않게 provider 표기');
});

// ---------------------------------------------------------------- 2. VWorld geocoder never persisted
const VWORLD_GEOCODER = /req\/address|getcoord|getCoord|req\/search[^'"`]*type=address|geocoder\.vworld/i;
await check('VWorld 지오코더 호출 코드 없음(src·api·server)', () => {
  const hits = CODE_FILES.filter((file) => /vworld/i.test(read(file)) && VWORLD_GEOCODER.test(read(file)));
  assert.deepEqual(hits, [], 'VWorld 지오코딩을 추가하면 결과를 메모리에만 두는지 이 검사를 먼저 고칠 것');
  assert.match(read('src/services/maps/vworldMapProvider.ts'), /async geocode\(\): Promise<AddressCandidate\[\]> \{\n    throw new MapServiceError/);
  assert.doesNotMatch(mapService, /^const mapProviders: MapProvider\[\] = \[[^\]]*vworld/im, 'VWorld가 주소 검색 목록에 들어감');
});

// Code only (comments removed), so the module's own documentation does not trip the checks.
const shadowSource = ts.transpileModule(read('src/domain/addressResolutionShadow/shadowStore.ts'), { compilerOptions: { removeComments: true, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const shadow = await importTs('src/domain/addressResolutionShadow/shadowStore.ts');
const value = (patch = {}) => ({ propertyId: 'P', field: 'latitude', value: 37.48, provider: 'juso-coordinate', state: 'calculated', sourceRef: 'juso:addrCoord', retrievedAt: '2026-12-24T00:00:00Z', ...patch });
await check('shadow: 저장소 접근 없음(IndexedDB·Supabase·localStorage·repository import 금지)', () => {
  assert.doesNotMatch(read('src/domain/addressResolutionShadow/shadowStore.ts'), /^import (?!type)/m);
  assert.doesNotMatch(shadowSource, /indexedDB|openDB|from 'idb'|supabase|localStorage|sessionStorage|fetch\(/i);
});
await check('shadow: VWorld 지오코더·Kakao 값은 켜져 있어도 거부', () => {
  const store = shadow.createAddressResolutionShadowStore(true);
  for (const provider of ['vworld-geocoder', 'VWorld', 'kakao-local', 'Kakao Local Address API']) {
    assert.deepEqual(store.recordValue(value({ provider })), { written: false, reason: 'forbidden_provider' });
  }
  assert.deepEqual(store.values('P'), []);
});

// ---------------------------------------------------------------- 3. shadow isolation
await check('shadow: 기본 비활성(코드 상수 false), 쓰기 거부·보관 0건', () => {
  assert.equal(shadow.ADDRESS_RESOLUTION_SHADOW_ENABLED, false);
  assert.equal(shadow.addressResolutionShadowStore.enabled, false);
  assert.deepEqual(shadow.addressResolutionShadowStore.recordValue(value()), { written: false, reason: 'disabled' });
  assert.deepEqual(shadow.addressResolutionShadowStore.values('P'), []);
  assert.doesNotMatch(shadowSource, /import\.meta\.env|process\.env/, '환경변수로 켤 수 없음');
});
await check('shadow: NaN·빈 값은 저장 안 함, 큐는 pending만', () => {
  const store = shadow.createAddressResolutionShadowStore(true);
  assert.equal(store.recordValue(value({ value: Number.NaN })).written, false);
  assert.equal(store.recordValue(value({ value: ' ' })).written, false);
  assert.equal(store.recordValue(value()).written, true);
  const item = { id: 'q1', propertyId: 'P', field: 'latitude', currentValue: '37.4801', proposedValue: '37.4805', reason: 'coordinate_delta_over_30m', status: 'pending', createdAt: '2026-12-24T00:00:00Z' };
  assert.equal(store.enqueueReview(item).written, true);
  assert.equal(store.enqueueReview({ ...item, status: 'approved' }).written, false);
  assert.equal(store.reviewQueue('P').length, 1);
});

const SHADOW_FREE = [
  'src/domain/professionalReport/valuePolicy.ts', 'src/services/reportEngine/reportDataBuilder.ts',
  'src/services/reportEngine/reportSnapshotService.ts', 'src/services/reportEngine/reportSnapshotFreshnessService.ts',
  'src/services/propertyReadinessService.ts', 'src/repositories/propertyDataRoomRepository.ts', 'src/repositories/database.ts',
  'src/components/professionalReport/DaonOnePageMaster.tsx', 'src/components/professionalReport/DaonDetail7PageMaster.tsx',
  'src/domain/platform/publicListingSnapshot.ts', 'src/services/publicPropertyDiscoveryService.ts',
];
await check('shadow: 보고서·스냅샷·Data Room 모듈이 shadow를 참조하지 않음', () => {
  const users = CODE_FILES.filter((file) => file !== 'src/domain/addressResolutionShadow/shadowStore.ts' && /addressResolutionShadow/.test(read(file)));
  assert.deepEqual(users, [], 'phase 0에서는 아무도 shadow에 쓰지 않음');
  for (const file of SHADOW_FREE) assert.doesNotMatch(read(file), /addressResolutionShadow|address_resolution_shadow/, file);
});

const { reportValue } = await importTs('src/domain/professionalReport/valuePolicy.ts');
await check('shadow: contextFor/reportValue 결과 불변', () => {
  const sources = [{ id: 'public-address:P', propertyId: 'P', fieldKey: 'address', verificationStatus: 'confirmed', metadata: { explicitFields: ['address', 'latitude', 'longitude'] } }];
  const verifications = [];
  const snapshot = JSON.stringify({ sources, verifications });
  const before = ['address', 'latitude', 'nearbyStation'].map((fieldKey) => reportValue('x', { fieldKey, sources, verifications }));
  const store = shadow.createAddressResolutionShadowStore(true);
  store.recordValue(value());
  store.recordValue(value({ field: 'roadAddress', value: '서울특별시 서초구 방배로 1', provider: 'juso-road-address', state: 'actual' }));
  store.enqueueReview({ id: 'q', propertyId: 'P', field: 'latitude', currentValue: '1', proposedValue: '2', reason: 'value_mismatch', status: 'pending', createdAt: '2026-12-24T00:00:00Z' });
  const after = ['address', 'latitude', 'nearbyStation'].map((fieldKey) => reportValue('x', { fieldKey, sources, verifications }));
  assert.deepEqual(after, before);
  assert.equal(JSON.stringify({ sources, verifications }), snapshot, 'shadow 기록이 sources/verifications를 바꾸지 않음');
  assert.equal(before[0].verificationStatus, 'confirmed');
});

await check('shadow: 스냅샷 freshness 불변(shadow 기록이 스냅샷보다 늦어도 stale 아님)', async () => {
  const compiled = ts.transpileModule(read('src/services/reportEngine/reportSnapshotFreshnessService.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} };
  const imports = {
    '../../repositories/propertyDataRoomRepository': { propertyDataRoomRepository: { getBundle: async () => ({ dataSources: [], verificationCandidates: [], reportSnapshots: [] }) } },
    '../../repositories/propertyRepository': { propertyRepository: { getById: async () => ({ id: 'P', updatedAt: '2026-10-01T00:00:00Z' }) } },
    '../../repositories/spatialMediaRepository': { spatialMediaRepository: { getBundle: async () => ({ spaces: [] }) } },
  };
  runInNewContext(`(function(require, module, exports) { ${compiled}\n})`, { Date })((name) => {
    if (!Object.hasOwn(imports, name)) throw new Error(`Unexpected runtime import: ${name}`);
    return imports[name];
  }, module, module.exports);
  const evaluate = () => module.exports.reportSnapshotFreshnessService.evaluate({ id: 'S', propertyId: 'P', generatedAt: '2026-10-02T00:00:00Z' });
  const before = await evaluate();
  const store = shadow.createAddressResolutionShadowStore(true);
  store.recordValue(value({ retrievedAt: '2026-12-24T00:00:00Z' }));
  store.enqueueReview({ id: 'q', propertyId: 'P', field: 'latitude', currentValue: '1', proposedValue: '2', reason: 'value_mismatch', status: 'pending', createdAt: '2026-12-24T00:00:00Z' });
  const after = await evaluate();
  assert.equal(before.isStale, false);
  assert.deepEqual(after, before);
});

await check('markReady 차단 조건은 그대로(pending/held verificationCandidates만, shadow 큐 아님)', () => {
  const service = read('src/services/reportEngine/reportSnapshotService.ts');
  assert.match(service, /const unresolvedCandidates = bundle\.verificationCandidates\.some\(\n\s+\(candidate\) => candidate\.decisionStatus === 'pending' \|\| candidate\.decisionStatus === 'held',/);
  assert.match(service, /const freshness = await reportSnapshotFreshnessService\.evaluate\(current\);/);
});

// ---------------------------------------------------------------- 4. Kakao write-path inventory
// Design §1 write paths (V): each anchor must still exist. If one moves, update the anchor and the design notes.
const DESIGN_WRITE_PATHS = [
  ['api/property-discovery.mjs', /async function kakaoResolve\(query\)/, '근원 kakaoResolve'],
  ['src/domain/propertyDiscovery/discoveryPatch.ts', /address: address\.officialAddress \|\| address\.lotAddress,\n    latitude: address\.latitude,\n    longitude: address\.longitude,/, 'discoveryPatchFrom 주소·좌표'],
  ['src/domain/propertyDiscovery/discoveryPatch.ts', /patch\.nearbyStation = station\.name;\n    if \(station\.distanceMeters != null\) patch\.stationDistance/, 'discoveryPatchFrom 역·거리'],
  ['src/domain/propertyDiscovery/discoveryPatch.ts', /export function discoveryFillEmpty\(/, 'discoveryFillEmpty'],
  ['src/components/PropertyPublicDiscoveryPanel.tsx', /publicPropertyDiscoveryService\.fillEmpty\(propertyRef\.current, next\)/, 'Panel fillEmpty'],
  ['src/components/PropertyPublicDiscoveryPanel.tsx', /publicPropertyDiscoveryService\.patchFrom\(/, 'Panel patchFrom'],
  ['src/pages/PropertyForm.tsx', /recordAutoFill\(previous, state\.discoveryPatch \?\? publicPropertyDiscoveryService\.patchFrom\(/, 'PropertyForm 탐색 결과 적용'],
  ['src/pages/PropertyDiscoveryPage.tsx', /publicPropertyDiscoveryService\.refreshExisting\(existing, result\)/, 'refreshExisting 호출'],
  ['src/services/publicPropertyDiscoveryService.ts', /await propertyDataRoomRepository\.saveVerificationCandidate\(candidate\);/, 'refreshExisting 검증후보(주소·역 Kakao 출처)'],
  ['src/services/publicPropertyDiscoveryService.ts', /id: `public-address:\$\{propertyId\}`/, 'persist 주소 dataSource(confirmed)'],
  ['src/services/publicPropertyDiscoveryService.ts', /id: `nearest-station:\$\{propertyId\}`/, 'persist 역 dataSource'],
  ['src/services/publicPropertyDiscoveryService.ts', /id: `kakao-poi-activity:\$\{propertyId\}`/, 'persist Kakao POI 활동 증거'],
  ['src/services/maps/poiService.ts', /export function mergePoiIntoBriefing\(/, 'POI → briefingItems'],
  ['src/services/importAutomation/importJobService.ts', /row\.addressCandidates = candidates\.map\(addressCandidate\);/, 'IndexedDB importJobs 주소 후보'],
  ['src/services/importAutomation/importJobService.ts', /row\.poiCandidates = pois\.slice\(0, 20\)\.map\(poiCandidate\);/, 'IndexedDB importJobs POI 후보'],
  ['src/components/MapAutomationPanel.tsx', /change\('latitude', candidate\.latitude\); change\('longitude', candidate\.longitude\);/, 'MapAutomationPanel 좌표 적용'],
  ['src/components/MapAutomationPanel.tsx', /change\('nearbyStation', poi\.name\); change\('stationDistance'/, 'MapAutomationPanel 인근역 적용'],
  ['src/services/reportEngine/reportSnapshotService.ts', /mapService\.geocode\(address\)/, 'reportSnapshotService 자동 지도 중심 좌표(스냅샷 문구)'],
];
await check(`설계 §1 Kakao 쓰기 경로 ${DESIGN_WRITE_PATHS.length}곳 앵커 존재`, () => {
  for (const [file, anchor, label] of DESIGN_WRITE_PATHS) assert.match(read(file), anchor, `${label} (${file})`);
});

// Every match (not line) that mentions Kakao or calls a discovery/map write helper, per file. kind: write = 설계 쓰기 경로,
// write+ = 설계에 없던 쓰기 경로(phase0 노트), source = 공급자·프록시, read = 표시·타입·문서 문자열·가드.
const SINK = /kakao|mapService\.(geocode|createStaticMap\w*|searchNearby|keywordSearch)\b|\b(discoveryPatchFrom|discoveryFillEmpty|fillEmpty|patchFrom|refreshExisting|mergePoiIntoBriefing)\b/gi; // every match counts, so a second sink on an already-counted line is caught
const INVENTORY = {
  'api/_lib/providerProxy.mjs': [18, 'source'],
  'api/property-discovery.mjs': [36, 'source'],
  'api/status.mjs': [3, 'read'],
  'server/env.mjs': [2, 'read'],
  'server/proxy.mjs': [33, 'source'],
  'src/components/BrandMapEditor.tsx': [2, 'read'],
  'src/components/BrandMapRenderer.tsx': [8, 'read'],
  'src/components/ExteriorVerificationPanel.tsx': [6, 'write+'], // 로드뷰 확인 → Property.streetViewVerification
  'src/components/MapAutomationPanel.tsx': [11, 'write'],
  'src/components/PortfolioMapPanel.tsx': [13, 'read'],
  'src/components/PropertyPublicDiscoveryPanel.tsx': [12, 'write'],
  'src/components/propertyScreen/LocationPanel.tsx': [15, 'read'],
  'src/domain/addressResolutionShadow/shadowStore.ts': [4, 'read'],
  'src/domain/platform/publicListingSnapshot.ts': [1, 'read'],
  'src/domain/propertyDataRoom/officialReportFields.ts': [3, 'read'], // 저장된 공공자료 값과 현재 값을 비교만(쓰기 없음)
  'src/domain/propertyDetail/locationSummary.ts': [8, 'read'],
  'src/domain/propertyDiscovery/discoveryPatch.ts': [3, 'write'],
  'src/domain/propertyDiscovery/lookupProvenance.ts': [2, 'read'], // 조회가 준 칸만 골라 현재 값과 비교(쓰기 없음)
  'src/pages/ExcelImport.tsx': [4, 'read'],
  'src/pages/PropertyDiscoveryPage.tsx': [9, 'write'],
  'src/pages/PropertyForm.tsx': [2, 'write'],
  'src/pages/SettingsPage.tsx': [3, 'read'],
  'src/services/importAutomation/importJobService.ts': [16, 'write'],
  'src/services/importAutomation/types.ts': [4, 'read'],
  'src/services/locationIntelligence/types.ts': [1, 'read'],
  'src/services/maps/kakaoMapService.ts': [29, 'source'],
  'src/services/maps/kakaoPoiProvider.ts': [12, 'source'],
  'src/services/maps/mapService.ts': [18, 'source'],
  'src/services/maps/poiService.ts': [3, 'write'],
  'src/services/maps/proxyClient.ts': [10, 'read'],
  'src/services/maps/staticMapProvenance.ts': [5, 'read'],
  'src/services/maps/types.ts': [4, 'read'],
  'src/services/maps/vworldMapProvider.ts': [1, 'read'],
  'src/services/propertyQuickCreateService.ts': [1, 'write+'], // patchFrom → 새 Property (설계 목록에 없음)
  'src/services/publicPropertyDiscoveryService.ts': [27, 'write'],
  'src/services/remoteMigrationHandoffService.ts': [2, 'read'],
  'src/services/reportEngine/reportSnapshotService.ts': [1, 'write'],
  'src/services/streetView/sdkLoader.ts': [4, 'read'],
  'src/services/streetView/streetViewService.ts': [24, 'source'],
  'src/services/streetView/types.ts': [2, 'read'],
  'src/services/streetViewProvenanceService.ts': [2, 'write+'], // Kakao Roadview 출처 기록
  'src/types.ts': [2, 'read'],
  'src/vite-env.d.ts': [1, 'read'],
};
await check(`Kakao 경로 인벤토리 ${Object.keys(INVENTORY).length}개 파일과 일치(새 경로는 실패)`, () => {
  const actual = Object.fromEntries(CODE_FILES.map((file) => [file, (read(file).match(SINK) || []).length]).filter(([, count]) => count > 0));
  const unlisted = Object.keys(actual).filter((file) => !INVENTORY[file]);
  assert.deepEqual(unlisted, [], '새 Kakao/쓰기 경로 파일: 분류 후 INVENTORY와 설계 노트에 추가');
  const changed = Object.entries(INVENTORY).filter(([file, [count]]) => actual[file] !== count).map(([file, [count]]) => `${file}: 기록 ${count}, 실제 ${actual[file] ?? 0}`);
  assert.deepEqual(changed, [], '매칭 수가 바뀜: 새 쓰기 경로인지 확인 후 숫자 갱신');
});

console.log(`PASS validate-kakao-phase0-guards ${passed}/${passed}`);
process.exit(0); // the container proxy started above keeps listening
