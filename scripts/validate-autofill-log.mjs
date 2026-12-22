import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { importTs } from './lib/ts-module-loader.mjs';

// 자동 입력 뒤 사람이 고친 칸 수(PSST 지표)를 셀 수 있는지 실제 helper로 확인한다.
const { recordAutoFill, humanEditedFields, AUTO_FILL_LOGGED_KEYS } = await importTs('src/domain/autoFillLog.ts');
let passed = 0;
const check = (fn, label) => { fn(); passed += 1; console.log(`PASS ${label}`); };
const base = { id: 'p1', name: '', address: '', landAreaSqm: 0, landAreaPyeong: 0, mainUse: '', zoning: '', managerPhone: '010', completionDate: '' };
const fill = { address: '서울 종로구 난계로 233', landAreaSqm: 120.5, landAreaPyeong: 36.45, mainUse: '근린생활시설', zoning: '일반상업지역', managerPhone: 'x', latitude: 37.5, parkingOfficial: 3, completionDate: '1995-03-02', name: '' };
let p = recordAutoFill(base, fill, '2026-12-22T00:00:00Z');
check(() => assert.equal(p.address, fill.address), '패치는 그대로 적용');
check(() => assert.deepEqual(Object.keys(p.autoFillLog.values).sort(), ['address', 'completionDate', 'landAreaSqm', 'mainUse', 'zoning']), '연락처·좌표·공부상 주차·평 짝·빈 값은 기록 안 함');
check(() => assert.deepEqual(humanEditedFields(p), { autoFilled: 5, humanEdited: [] }), '고치기 전 0칸');
check(() => assert.deepEqual(humanEditedFields({ ...p, completionDate: '19950302' }).humanEdited, []), '날짜 서식만 다르면 수정 아님');
const typed = { ...base, name: '사람이 쓴 물건명' };
check(() => assert.equal(recordAutoFill(typed, { name: '사람이 쓴 물건명', address: 'A' }, 'now').autoFillLog.values.name, undefined), "'적용'이 다시 보낸 사람 물건명은 기계 값 아님");
p = { ...p, mainUse: '업무시설', zoning: '', landAreaSqm: 121, landAreaPyeong: 36.6 };
check(() => assert.deepEqual(humanEditedFields(p).humanEdited.sort(), ['landAreaSqm', 'mainUse', 'zoning']), '면적 1번 수정은 1칸(평 짝 제외), 지운 칸도 수정');
p = recordAutoFill(p, { mainUse: '업무시설' }, '2026-12-22T01:00:00Z');
check(() => assert.deepEqual(humanEditedFields(p).humanEdited.sort(), ['landAreaSqm', 'mainUse', 'zoning']), "사람이 고친 값을 '적용'이 다시 보내도 수정 기록 유지");
p = recordAutoFill(p, { zoning: '준주거지역' }, '2026-12-22T02:00:00Z');
check(() => assert.equal(p.autoFillLog.firstAt, '2026-12-22T00:00:00Z'), '처음 시각 유지');
check(() => assert.deepEqual(humanEditedFields(p).humanEdited.sort(), ['landAreaSqm', 'mainUse']), '새 공공자료 값으로 덮인 칸은 기계 값');
let n = recordAutoFill({ ...base, name: '' }, { name: '건물A' }, 't1');
n = { ...n, name: '사람이름' };
n = recordAutoFill(n, { name: '사람이름', address: 'B' }, 't2');
check(() => assert.deepEqual(humanEditedFields(n).humanEdited, ['name']), "자동 물건명 → 사람 수정 → '적용' 재전송: 수정 유지");
check(() => assert.equal(recordAutoFill(base, {}, 'now').autoFillLog, undefined), '빈 패치는 기록 없음');
check(() => assert.equal(humanEditedFields(base).autoFilled, 0), '기록 없는 옛 매물은 0');
const form = readFileSync('src/pages/PropertyForm.tsx', 'utf8');
const formKeys = new Set([...form.slice(0, form.indexOf('const analysisFields')).matchAll(/key: '([a-zA-Z]+)'/g)].map((m) => m[1]));
check(() => assert.deepEqual(AUTO_FILL_LOGGED_KEYS.filter((k) => !formKeys.has(k)), []), '기록 대상은 모두 폼에서 고칠 수 있는 칸');
check(() => assert.match(form, /onApply=\{\(patch\) => setProperty\(\(previous\) => recordAutoFill\(previous, patch,/), '조회 패널 경로 기록');
check(() => assert.match(form, /setProperty\(\(previous\) => recordAutoFill\(previous, state\.discoveryPatch/), '탐색 페이지에서 넘어온 경로 기록');
for (const f of ['src/components/professionalReport/DaonOnePageMaster.tsx', 'src/components/professionalReport/DaonDetail7PageMaster.tsx', 'src/domain/platform/publicListingSnapshot.ts', 'src/services/reportEngine/reportDataBuilder.ts'])
  check(() => assert.ok(!/autoFillLog/.test(readFileSync(f, 'utf8'))), `보고서·공개 게시에 미노출: ${f.split('/').pop()}`);
console.log(`PASS validate-autofill-log ${passed}/${passed}`);
