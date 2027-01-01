import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { importTs } from './lib/ts-module-loader.mjs';

// 저장된 공공 건축물대장 층별개요 → 보고서 층별 면적표. 합계가 연면적과 맞고 같은 필지일 때만, 사람이 연결한 층이 없을 때만 쓴다.
const { registerFloorRows, registerFloorLabel, publicRegisterFloors, registerFloorSpaces } = await importTs('src/domain/propertyDiscovery/registerFloors.ts');
const { officialReportFields } = await importTs('src/domain/propertyDataRoom/officialReportFields.ts');
let passed = 0;
const check = (fn, label) => { fn(); passed += 1; console.log(`PASS ${label}`); };
const f = (floorType, floor, areaSqm, mainUse = '사무소') => ({ floorType, floor, areaSqm, mainUse });
const floors = [f('지하', '지하1층', 100.1, '창고'), f('지상', '1층', 200, '소매점'), f('지상', '1층', 99.9), f('지상', '2층', 300), f('옥탑', '옥탑', 40, '')];
const rows = (total, list = floors) => registerFloorRows(total, list).map((r) => [r.floor, r.officialUse, r.areaSqm]);
check(() => assert.deepEqual(rows(700), [['B1', '창고', 100.1], ['1F', '소매점 + 사무소', 299.9], ['2F', '사무소', 300]]), '같은 층은 합치고, 연면적에 들지 않는 옥탑은 뺀다');
check(() => assert.deepEqual(rows(740).at(-1), ['옥탑', '용도 미기재', 40]), '옥탑까지 더해야 맞으면 쓰고, 빈 용도는 미기재로 적는다');
check(() => assert.deepEqual([rows(900), rows(0), rows(undefined), rows(700, [])], [[], [], [], []]), '합계가 1% 넘게 다르거나 연면적·층이 없으면 쓰지 않는다');
check(() => assert.deepEqual(rows(200, [f('지하', '1층', 100), f('지상', '1층', 100)]).map((r) => r[0]), ['B1', '1F']), '지하 1층과 지상 1층을 합치지 않는다');
check(() => assert.deepEqual([f('지하', '지1층'), f('', '지층'), f('지하', ''), f('지하', '지하2층'), f('', '지상4층'), f('지상', '03층'), f('옥탑', '1층'), f('지상', '중2층')].map(registerFloorLabel), ['B1', 'B1', 'B1', 'B2', '4F', '3F', '옥탑', '중2층']), '층 이름');

const lot = { query: '서울 종로구 난계로 233', officialAddress: '서울 종로구 난계로 233', roadAddress: '서울 종로구 난계로 233', lotAddress: '서울 종로구 숭인동 1433' };
const property = { id: 'p', address: '서울 종로구 난계로 233' };
const source = (metadata = {}, rest = {}) => ({ id: 'building-register:p', propertyId: 'p', resourceType: 'building_register_title', sourceType: 'public_api', verificationStatus: 'confirmed', collectedAt: 't', createdAt: 't', metadata: { building: { totalFloorAreaSqm: 700 }, floors, lookupAddress: lot, ...metadata }, ...rest });
const bundle = (rest = {}) => ({ dataSources: [source()], verifications: [], verificationCandidates: [], spaces: [], ...rest });
const kinds = (p, b) => officialReportFields(p, b).floors;
check(() => { assert.equal(publicRegisterFloors(property, bundle()).rows.length, 3); assert.equal(kinds(property, bundle()), 'building'); }, '저장된 조회 기록에서 층별 면적표를 읽고 출처는 건축물대장');
check(() => { const moved = { ...property, address: '서울 강남구 역삼동 1' }; assert.equal(publicRegisterFloors(moved, bundle()), null); assert.equal(kinds(moved, bundle()), undefined); }, '주소를 바꾸면 옛 건물의 층과 출처가 나오지 않는다');
check(() => { const b = bundle({ spaces: [{ id: 's', propertyId: 'p', floor: '1F', name: '카페', areaSqm: 50 }] }); assert.equal(publicRegisterFloors(property, b), null); assert.equal(kinds(property, b), undefined); }, '사람이 연결한 층이 있으면 그것만 쓴다');
check(() => assert.equal(publicRegisterFloors(property, bundle({ spaces: [{ id: 's', propertyId: 'p', name: '회의실' }] })).rows.length, 3), '층이 없는 공간 기록은 막지 않는다');
check(() => assert.equal(publicRegisterFloors(property, bundle({ dataSources: [source({ buildingTitles: [{}, {}] })] })), null), '한 필지에 건물이 둘 이상이면 쓰지 않는다');
check(() => assert.equal(publicRegisterFloors(property, bundle({ dataSources: [source({}, { verificationStatus: 'unverified' })] })), null), '확인되지 않은 기록은 쓰지 않는다');
check(() => assert.equal(publicRegisterFloors(property, bundle({ dataSources: [source({}, { propertyId: 'q' })] })), null), '다른 매물의 기록은 쓰지 않는다');
check(() => assert.equal(publicRegisterFloors(property, bundle({ dataSources: [source({ lookupAddress: undefined }), { ...source(), id: 'a', resourceType: 'address_resolution', metadata: lot }] })), null), '지번이 적히지 않은 옛 기록은 쓰지 않는다(다시 조회하면 나온다)');
check(() => assert.deepEqual(registerFloorSpaces(property, bundle()).map((s) => [s.floor, s.verificationStatus]), [['B1', 'imported'], ['1F', 'imported'], ['2F', 'imported']]), '보고서가 말하는 층을 자료실에서도 모두 볼 수 있다');
check(() => { assert.match(readFileSync('src/pages/PropertyDataRoomPage.tsx', 'utf8'), /<PropertySpaceOverviewPanel [^>]*registerFloors=\{registerFloorSpaces\(property, bundle\)\}/); assert.match(readFileSync('src/pages/PropertyHubPage.tsx', 'utf8'), /!publicRegisterFloors\(property, bundle\) && \{ label: '층별 데이터 미연결'/); }, '자료실 층별 표와 매물 화면 안내에 연결');
const builder = readFileSync('src/services/reportEngine/reportDataBuilder.ts', 'utf8');
check(() => assert.match(builder, /publicRegisterFloors\(property, bundle\)[\s\S]*const floorSpaces = registerFloors \? registerFloors\.rows[\s\S]*verificationStatus: 'imported' as const, sourceIds: \[registerFloors\.sourceId\][\s\S]*: connectedFloors;[\s\S]*floors: floorSpaces,/), "보고서 자료에 연결, 상태는 '가져온 값'");
console.log(`PASS validate-register-floors ${passed}/${passed}`);
