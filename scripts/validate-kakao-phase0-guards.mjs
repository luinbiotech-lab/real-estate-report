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

// ---------------------------------------------------------------- 1. B9 label
const { staticMapProvenance } = await importTs('src/services/maps/staticMapProvenance.ts');
const proxy = read('api/_lib/providerProxy.mjs');
const staticMapFn = proxy.slice(proxy.indexOf('export async function staticMap('), proxy.indexOf('export async function poiSearch('));
const kakaoService = read('src/services/maps/kakaoMapService.ts');
const mapService = read('src/services/maps/mapService.ts');
const importJob = read('src/services/importAutomation/importJobService.ts');
const mapPanel = read('src/components/MapAutomationPanel.tsx');

await check('B9: 운영 프록시 staticMap에 Kakao 분기 없음(provider=kakao → NAVER Static)', () => {
  assert.ok(staticMapFn.length > 0, 'staticMap 함수를 찾지 못함');
  assert.doesNotMatch(staticMapFn, /kakao/i, 'staticMap에 Kakao 분기가 생겼다면 staticMapProvenance 표를 다시 확인할 것');
  assert.match(staticMapFn, /fetch\(`\$\{NAVER_STATIC\}/);
});
await check('B9: Kakao fallback 라벨은 실제 제공자 NAVER', () => {
  const kakao = staticMapProvenance('kakao');
  assert.equal(kakao.imageProvider, 'naver');
  assert.match(kakao.label, /^NAVER Static Map/);
  assert.equal(staticMapProvenance('naver').label, 'NAVER Static Map');
  assert.equal(staticMapProvenance('vworld').imageProvider, 'vworld');
  assert.throws(() => staticMapProvenance('google'));
});
await check('B9: 요청·이미지는 그대로(provider=kakao 요청, blob → data URL)', () => {
  assert.match(kakaoService, /proxyFetch\('\/api\/maps\/static', \{ provider: 'kakao', latitude: String\(latitude\), longitude: String\(longitude\) \}\);\n  return blobToDataUrl\(await response\.blob\(\)\);/);
  assert.match(mapService, /const staticMapProviders: MapProvider\[\] = \[vworldMapProvider, naverMapProvider, kakaoMapProvider\];/);
  assert.match(mapService, /createStaticMap: \(coordinates: Coordinates\): Promise<string> => createStaticMapWithProvenance\(coordinates\)\.then\(\(result\) => result\.dataUrl\)/);
});
await check('B9: 저장 경로가 실제 제공자 라벨을 기록', () => {
  assert.match(mapService, /provenance: staticMapProvenance\(provider\.id\)/);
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

// Every line that mentions Kakao or calls a discovery/map write helper, per file. kind: write = 설계 쓰기 경로,
// write+ = 설계에 없던 쓰기 경로(phase0 노트), source = 공급자·프록시, read = 표시·타입·문서 문자열·가드.
const SINK = /kakao|mapService\.(geocode|createStaticMap\w*|searchNearby|keywordSearch)\b|\b(discoveryPatchFrom|discoveryFillEmpty|fillEmpty|patchFrom|refreshExisting|mergePoiIntoBriefing)\b/i;
const INVENTORY = {
  'api/_lib/providerProxy.mjs': [12, 'source'],
  'api/property-discovery.mjs': [25, 'source'],
  'api/status.mjs': [2, 'read'],
  'server/env.mjs': [1, 'read'],
  'server/proxy.mjs': [17, 'source'],
  'src/components/BrandMapEditor.tsx': [1, 'read'],
  'src/components/BrandMapRenderer.tsx': [5, 'read'],
  'src/components/ExteriorVerificationPanel.tsx': [5, 'write+'], // 로드뷰 확인 → Property.streetViewVerification
  'src/components/MapAutomationPanel.tsx': [9, 'write'],
  'src/components/PortfolioMapPanel.tsx': [10, 'read'],
  'src/components/PropertyPublicDiscoveryPanel.tsx': [11, 'write'],
  'src/components/propertyScreen/LocationPanel.tsx': [13, 'read'],
  'src/domain/addressResolutionShadow/shadowStore.ts': [4, 'read'],
  'src/domain/platform/publicListingSnapshot.ts': [1, 'read'],
  'src/domain/propertyDetail/locationSummary.ts': [6, 'read'],
  'src/domain/propertyDiscovery/discoveryPatch.ts': [3, 'write'],
  'src/pages/ExcelImport.tsx': [2, 'read'],
  'src/pages/PropertyDiscoveryPage.tsx': [8, 'write'],
  'src/pages/PropertyForm.tsx': [2, 'write'],
  'src/pages/SettingsPage.tsx': [2, 'read'],
  'src/services/importAutomation/importJobService.ts': [10, 'write'],
  'src/services/importAutomation/types.ts': [4, 'read'],
  'src/services/locationIntelligence/types.ts': [1, 'read'],
  'src/services/maps/kakaoMapService.ts': [23, 'source'],
  'src/services/maps/kakaoPoiProvider.ts': [6, 'source'],
  'src/services/maps/mapService.ts': [12, 'source'],
  'src/services/maps/poiService.ts': [2, 'write'],
  'src/services/maps/proxyClient.ts': [7, 'read'],
  'src/services/maps/staticMapProvenance.ts': [5, 'read'],
  'src/services/maps/types.ts': [3, 'read'],
  'src/services/maps/vworldMapProvider.ts': [1, 'read'],
  'src/services/propertyQuickCreateService.ts': [1, 'write+'], // patchFrom → 새 Property (설계 목록에 없음)
  'src/services/publicPropertyDiscoveryService.ts': [22, 'write'],
  'src/services/remoteMigrationHandoffService.ts': [2, 'read'],
  'src/services/reportEngine/reportSnapshotService.ts': [1, 'write'],
  'src/services/streetView/sdkLoader.ts': [2, 'read'],
  'src/services/streetView/streetViewService.ts': [18, 'source'],
  'src/services/streetView/types.ts': [2, 'read'],
  'src/services/streetViewProvenanceService.ts': [1, 'write+'], // Kakao Roadview 출처 기록
  'src/types.ts': [2, 'read'],
  'src/vite-env.d.ts': [1, 'read'],
};
await check(`Kakao 경로 인벤토리 ${Object.keys(INVENTORY).length}개 파일과 일치(새 경로는 실패)`, () => {
  const actual = Object.fromEntries(CODE_FILES.map((file) => [file, read(file).split('\n').filter((line) => SINK.test(line)).length]).filter(([, count]) => count > 0));
  const unlisted = Object.keys(actual).filter((file) => !INVENTORY[file]);
  assert.deepEqual(unlisted, [], '새 Kakao/쓰기 경로 파일: 분류 후 INVENTORY와 설계 노트에 추가');
  const changed = Object.entries(INVENTORY).filter(([file, [count]]) => actual[file] !== count).map(([file, [count]]) => `${file}: 기록 ${count}, 실제 ${actual[file] ?? 0}`);
  assert.deepEqual(changed, [], '매칭 줄 수가 바뀜: 새 쓰기 경로인지 확인 후 숫자 갱신');
});

console.log(`PASS validate-kakao-phase0-guards ${passed}/${passed}`);
