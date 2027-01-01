// A public lookup may explain only values it returned and the Property still holds, is never saved as person-confirmed,
// and never takes over a value that is waiting for a person's decision (2027-01-01). Runs the real service on an in-memory store.
import assert from 'node:assert/strict';
import { importTs } from './lib/ts-module-loader.mjs';

const store = { sources: new Map(), candidates: [] };
globalThis.__lookupStore = store;
const { publicPropertyDiscoveryService: service } = await importTs('src/services/publicPropertyDiscoveryService.ts', {
  'src/repositories/propertyDataRoomRepository.ts': `const s = globalThis.__lookupStore;
export const propertyDataRoomRepository = {
  getDataSources: async (id) => [...s.sources.values()].filter((row) => row.propertyId === id).map((row) => structuredClone(row)),
  saveDataSource: async (row) => { s.sources.set(row.id, structuredClone(row)); return row; },
  getVerificationCandidates: async () => s.candidates,
  saveVerificationCandidate: async (row) => { s.candidates.push(row); return row; },
};`,
});
const { reportValue, numericReportValue } = await importTs('src/domain/professionalReport/valuePolicy.ts');
const { officialReportFields } = await importTs('src/domain/propertyDataRoom/officialReportFields.ts');

const T1 = '2026-12-01T00:00:00.000Z'; const T2 = '2027-01-01T00:00:00.000Z'; const T3 = '2027-01-02T00:00:00.000Z';
const address = { query: 'q', officialAddress: '서울 종로구 숭인동 1', roadAddress: '서울 종로구 난계로 1', lotAddress: '서울 종로구 숭인동 1', latitude: 37.5, longitude: 127, region1: '서울', region2: '종로구', region3: '숭인동', bCode: '', sigunguCd: '', bjdongCd: '', mountainYn: '', bun: '', ji: '' };
const building = { buildingName: '', lotAddress: '', roadAddress: '', totalFloorAreaSqm: 266, totalFloorAreaPyeong: 80.47, buildingCoverageRate: 0, structure: '철근콘크리트구조', mainUse: '업무시설', groundFloors: 5, basementFloors: 0, completionDate: '', rawPk: 'pk', unrecordedFields: ['landAreaSqm', 'buildingCoverageRate'] };
const landProfile = { pnu: 'pnu', standardYear: 2026, officialLandPricePerSqm: 9_000_000, landAreaSqm: 100, landCategory: '대' };
const lookup = (collectedAt, change = {}, land = {}) => ({ query: 'q', address, building: { ...building, ...change }, landProfile: { ...landProfile, ...land }, floors: [], landUseZones: [], collectedAt });
const rows = () => [...store.sources.values()];
const row = (id) => store.sources.get(`${id}:P`);
const fields = (id) => row(id).metadata.explicitFields;
const of = (fieldKey) => ({ fieldKey, verifications: [], sources: rows() });
const reset = () => { store.sources.clear(); store.candidates.length = 0; };
let passed = 0;
const check = async (name, run) => { try { await run(); passed += 1; } catch (error) { console.error(`FAIL ${name}`); throw error; } };

const first = lookup(T1);
const property = { id: 'P', ...service.patchFrom(first), basementFloors: 0 };

await check('자동 조회 행은 사용자 확인(confirmed)으로 저장하지 않음', async () => {
  reset(); await service.persist('P', first, property);
  assert.ok(rows().length >= 3);
  for (const item of rows()) assert.ok(!['confirmed', 'verified'].includes(item.verificationStatus), `${item.id}: ${item.verificationStatus}`);
});
await check('대장이 주지 않은 칸은 대장 출처에 연결하지 않음', () => {
  for (const key of ['address', 'latitude', 'longitude', 'officialLandPricePerSqm', 'landCategory', 'landAreaSqm', 'buildingCoverageRate', 'completionDate', 'zoning', 'elevator']) assert.ok(!fields('building-register').includes(key), key);
  for (const key of ['totalFloorAreaSqm', 'totalFloorAreaPyeong', 'structure', 'mainUse', 'groundFloors', 'basementFloors']) assert.ok(fields('building-register').includes(key), key);
  assert.deepEqual([...fields('official-land-profile')].sort(), ['landAreaPyeong', 'landAreaSqm', 'landCategory', 'officialLandPricePerSqm', 'officialLandPriceYear'].sort());
  assert.deepEqual(fields('public-address'), ['address', 'latitude', 'longitude']);
  assert.deepEqual(reportValue(37.5, of('latitude')).sourceIds, ['public-address:P']);
});
await check('대장에 적힌 지하 0층은 0으로, 미기재 건폐율 0은 데이터 없음으로', () => {
  assert.equal(numericReportValue(0, of('basementFloors')).value, 0);
  assert.equal(numericReportValue(0, of('buildingCoverageRate')).value, null);
});
await check('자동 조회 값도 상세 보고서의 대장 출처 표시는 유지', () => {
  const official = officialReportFields(property, { dataSources: rows(), verifications: [], verificationCandidates: [], spaces: [] });
  assert.equal(official.totalFloorAreaSqm, 'building'); assert.equal(official.officialLandPricePerSqm, 'land_profile');
});
await check('같은 값을 다시 조회하면 새 조회 시점만 남음', async () => {
  const outcome = await service.refreshExisting(property, lookup(T2));
  assert.equal(outcome.candidateCount, 0); assert.equal(rows().filter((item) => item.resourceType === 'superseded_public_lookup').length, 0);
  assert.equal(row('building-register').collectedAt, T2);
});
await check('값이 달라지면 승인 전까지 쓰는 값은 이전 조회에 연결', async () => {
  reset(); await service.persist('P', first, property);
  const outcome = await service.refreshExisting(property, lookup(T2, { totalFloorAreaSqm: 300, totalFloorAreaPyeong: 90.75 }, { officialLandPricePerSqm: 9_500_000 }));
  assert.ok(outcome.candidates.some((item) => item.fieldKey === 'totalFloorAreaSqm' && item.candidateValue === 300));
  for (const [key, id] of [['totalFloorAreaSqm', 'building-register'], ['officialLandPricePerSqm', 'official-land-profile']]) {
    assert.ok(!fields(id).includes(key), key);
    const used = reportValue(property[key], of(key)).sourceIds.map((source) => store.sources.get(source));
    assert.equal(used.length, 1); assert.equal(used[0].collectedAt, T1); assert.equal(used[0].resourceType, 'superseded_public_lookup');
  }
  assert.equal(store.sources.get(`building-register:P:${T1}`).metadata.building.totalFloorAreaSqm, 266);
  assert.equal(row('building-register').metadata.building.totalFloorAreaSqm, 300);
  assert.deepEqual(reportValue(5, of('groundFloors')).sourceIds, ['building-register:P']);
});
await check('승인 전에 또 조회해도 처음 조회 기록이 남고 늘어나지 않음', async () => {
  const before = rows().length;
  await service.refreshExisting(property, lookup(T3, { totalFloorAreaSqm: 300, totalFloorAreaPyeong: 90.75 }, { officialLandPricePerSqm: 9_500_000 }));
  assert.equal(rows().length, before);
  assert.deepEqual(reportValue(266, of('totalFloorAreaSqm')).sourceIds, [`building-register:P:${T1}`]);
});
await check('승인된 값은 이전 조회에 연결되지 않음', () => {
  const approved = { id: 'a', propertyId: 'P', fieldKey: 'totalFloorAreaSqm', sourceType: 'public_api', sourceName: '', collectedAt: T3, verificationStatus: 'verified', metadata: { explicitFields: ['totalFloorAreaSqm'] }, createdAt: T3 };
  assert.deepEqual(reportValue(300, { ...of('totalFloorAreaSqm'), sources: [approved, ...rows()] }).sourceIds, ['a']);
});
await check('사람이 직접 적은 값은 조회 출처로 적지 않음', async () => {
  reset(); await service.persist('P', first, { ...property, structure: '벽돌구조', address: '다른 주소' });
  assert.ok(!fields('building-register').includes('structure'));
  assert.deepEqual(reportValue('벽돌구조', of('structure')).sourceIds, []);
  assert.deepEqual(reportValue('다른 주소', of('address')).sourceIds, []);
});
await check('예전 고정 목록 행은 목록이 아니라 기록된 값으로 판단', async () => {
  reset(); await service.persist('P', first, property);
  const old = row('building-register'); old.verificationStatus = 'confirmed'; old.metadata.explicitFields = ['address', 'latitude', 'officialLandPricePerSqm', 'totalFloorAreaSqm', 'zoning'];
  await service.refreshExisting({ ...property, zoning: '상업지역' }, lookup(T2, { totalFloorAreaSqm: 300, totalFloorAreaPyeong: 90.75 }));
  const kept = store.sources.get(`building-register:P:${T1}`);
  assert.deepEqual([...kept.metadata.explicitFields].sort(), ['totalFloorAreaPyeong', 'totalFloorAreaSqm']); assert.equal(kept.verificationStatus, 'imported');
});
const noted = (key, value) => reportValue(value, of(key)).sourceIds;
await check('다른 동 대장을 골라 적용한 물건도 그 동의 값으로 연결하고 이전 값을 남김', async () => {
  reset();
  const second = { ...building, rawPk: 'pk2', totalFloorAreaSqm: 500, totalFloorAreaPyeong: 151.25, groundFloors: 7, basementFloors: 0 };
  const lot = (at, area) => ({ ...lookup(at, { basementFloors: 1 }), buildingCandidates: [{ ...building, basementFloors: 1 }, { ...second, totalFloorAreaSqm: area }] });
  const picked = { ...property, ...service.patchFrom({ ...lot(T1, 500), building: second }), basementFloors: 0 };
  await service.persist('P', lot(T1, 500), picked);
  assert.deepEqual(noted('totalFloorAreaSqm', 500), ['building-register:P']);
  assert.equal(numericReportValue(0, of('basementFloors')).value, 0);
  await service.refreshExisting(picked, lot(T2, 510));
  assert.deepEqual(noted('totalFloorAreaSqm', 500), [`building-register:P:${T1}`]);
});
await check('인근역과 공시지가 총액도 값이 달라지면 이전 조회를 남김', async () => {
  reset();
  const at = (when, name, total) => ({ ...lookup(when, {}, { estimatedOfficialLandValue: total }), nearestStation: { name, distanceMeters: 100, basis: 'b' } });
  const held = { id: 'P', ...service.patchFrom(at(T1, 'A역', 1000)) };
  await service.persist('P', at(T1, 'A역', 1000), held);
  assert.deepEqual(noted('nearbyStation', 'A역'), ['nearest-station:P']);
  await service.refreshExisting(held, at(T2, 'B역', 2000));
  assert.deepEqual(noted('nearbyStation', 'A역'), [`nearest-station:P:${T1}`]);
  assert.deepEqual(noted('estimatedOfficialLandValue', 1000), [`official-land-value-calculation:P:${T1}`]);
  assert.equal(reportValue(1000, of('estimatedOfficialLandValue')).state, 'calculated');
});
await check('여러 번 바뀌어도 그 값을 기록한 조회만 출처', async () => {
  reset(); await service.persist('P', first, property);
  const b = (at, area) => lookup(at, { totalFloorAreaSqm: area, totalFloorAreaPyeong: area / 3.3058 });
  await service.refreshExisting(property, b(T2, 300));
  const edited = { ...property, totalFloorAreaSqm: 300, totalFloorAreaPyeong: 300 / 3.3058 };
  await service.refreshExisting(edited, b(T3, 300));
  await service.refreshExisting(edited, b('2027-01-03T00:00:00.000Z', 320));
  assert.deepEqual(noted('totalFloorAreaSqm', 300), [`building-register:P:${T3}`]);
});
await check('조회 뒤 사람이 고친 값은 조회 출처로 적지 않음', async () => {
  reset(); await service.persist('P', first, property);
  assert.deepEqual(noted('totalFloorAreaSqm', 999), []); assert.deepEqual(noted('totalFloorAreaSqm', 266), ['building-register:P']);
});
await check('총괄표제부 값은 쓰고 있는 표제부 값을 가져가지 않음', async () => {
  reset();
  const withRatio = lookup(T1, { buildingCoverageRate: 50, unrecordedFields: [] });
  const held = { id: 'P', ...service.patchFrom(withRatio) };
  await service.persist('P', withRatio, held);
  await service.refreshExisting(held, lookup(T2, { buildingCoverageRate: 60, unrecordedFields: [], fieldSources: { buildingCoverageRate: '총괄표제부' }, recapTitle: { rawPk: 'r', filledFields: ['buildingCoverageRate'], source: '', titleOnly: { buildingCoverageRate: 0, unrecordedFields: ['buildingCoverageRate'] } } }));
  assert.ok(row('building-register-recap')); assert.deepEqual(noted('buildingCoverageRate', 50), [`building-register:P:${T1}`]);
});
console.log(`PASS validate-lookup-provenance ${passed}/${passed}`);
