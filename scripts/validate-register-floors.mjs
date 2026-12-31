import assert from 'node:assert/strict';
import { importTs } from './lib/ts-module-loader.mjs';

// 공공 건축물대장 층별개요 → 보고서 층별 면적표. 합계가 연면적과 맞을 때만 쓰고, 사람이 연결한 자료가 늘 우선이다.
const { registerFloorRows, registerFloorLabel, planPublicFloorSpaces, PUBLIC_FLOOR_PREFIX } = await importTs('src/domain/propertyDiscovery/registerFloors.ts');
let passed = 0;
const check = (fn, label) => { fn(); passed += 1; console.log(`PASS ${label}`); };
const f = (floorType, floor, areaSqm, mainUse = '사무소') => ({ floorType, floor, areaSqm, mainUse });
const base = {
  building: { totalFloorAreaSqm: 700, rawPk: 11 }, buildingCandidates: [{}],
  floors: [f('지하', '지하1층', 100.1, '창고'), f('지상', '1층', 200, '소매점'), f('지상', '1층', 99.9), f('지상', '2층', 300), f('옥탑', '옥탑', 40, '기타')],
};
const rows = registerFloorRows(base);
check(() => assert.deepEqual(rows.map((r) => [r.floor, r.officialUse, r.areaSqm]), [['B1', '창고', 100.1], ['1F', '소매점 + 사무소', 299.9], ['2F', '사무소', 300]]), '같은 층은 합치고, 연면적에 들지 않는 옥탑은 뺀다');
check(() => assert.equal(registerFloorRows({ ...base, building: { totalFloorAreaSqm: 740, rawPk: 11 } }).length, 4), '옥탑까지 더해야 연면적과 맞으면 옥탑도 쓴다');
check(() => assert.equal(registerFloorRows({ ...base, building: { totalFloorAreaSqm: 900, rawPk: 11 } }).length, 0), '합계가 연면적과 1% 넘게 다르면 쓰지 않는다');
check(() => assert.equal(registerFloorRows({ ...base, building: { totalFloorAreaSqm: 0, rawPk: 11 } }).length, 0), '연면적이 없으면 쓰지 않는다');
check(() => assert.equal(registerFloorRows({ ...base, buildingCandidates: [{}, {}] }).length, 0), '한 필지에 건물이 둘 이상이면 쓰지 않는다');
check(() => assert.deepEqual(['지층', '지하', '지하2층', '3층', '지상4층', '옥탑1층'].map(registerFloorLabel), ['B1', 'B1', 'B2', '3F', '4F', '옥탑1층']), '층 이름');
const now = '2026-12-31T00:00:00Z';
const first = planPublicFloorSpaces('p', base, [], now);
const stored = first.save.map((s) => s.space);
check(() => assert.ok(stored.length === 3 && stored.every((s) => s.id.startsWith(PUBLIC_FLOOR_PREFIX) && s.verificationStatus === 'imported')), "사람 확인 전이라 상태는 '가져온 값'");
const again = planPublicFloorSpaces('p', base, stored, '2027-01-01T00:00:00Z');
check(() => assert.ok(again.remove.length === 0 && again.save.every((s) => s.space.createdAt === now) && again.save.length === 3), '다시 조회해도 층이 늘지 않는다');
const typed = { ...stored[0], id: 'official-floor:p:doc:1f' };
check(() => { const r = planPublicFloorSpaces('p', base, [...stored, typed], now); assert.equal(r.save.length, 0); assert.equal(r.remove.length, 3); }, '사람이 연결한 층이 있으면 공공 층은 빠진다');
check(() => assert.equal(planPublicFloorSpaces('p', { ...base, floors: [] }, stored, now).remove.length, 0), '같은 건물의 층별 조회가 비면 앞의 값을 지킨다');
check(() => assert.equal(planPublicFloorSpaces('p', { ...base, building: { ...base.building, rawPk: 22 }, floors: [] }, stored, now).remove.length, 3), '다른 건물로 바뀌면 옛 층을 지운다');
check(() => assert.deepEqual(planPublicFloorSpaces('p', { ...base, building: null }, stored, now), { save: [], remove: [] }), '대장 조회가 없으면 아무것도 바꾸지 않는다');
console.log(`PASS validate-register-floors ${passed}/${passed}`);
