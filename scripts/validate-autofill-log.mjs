import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { importTs } from './lib/ts-module-loader.mjs';

// 자동 입력 뒤 사람이 고친 칸 수(PSST 지표)를 셀 수 있는지 실제 helper로 확인한다.
const { recordAutoFill, humanEditedFields } = await importTs('src/domain/autoFillLog.ts');
const base = { id: 'p1', address: '', landAreaSqm: 0, mainUse: '', zoning: '', managerPhone: '010', salePrice: 0 };
let p = recordAutoFill(base, { address: '서울 종로구 난계로 233', landAreaSqm: 120.5, mainUse: '근린생활시설', zoning: '일반상업지역', managerPhone: 'x', name: '' }, '2026-12-22T00:00:00Z');
assert.equal(p.address, '서울 종로구 난계로 233');
assert.deepEqual(Object.keys(p.autoFillLog.values).sort(), ['address', 'landAreaSqm', 'mainUse', 'zoning'], '연락처·빈 값은 기록하지 않음');
assert.equal(p.managerPhone, 'x', '패치 자체는 그대로 적용');
assert.deepEqual(humanEditedFields(p), { autoFilled: 4, humanEdited: [] });
p = { ...p, mainUse: '업무시설', zoning: '' }; // 사람이 고치고 지움
assert.deepEqual(humanEditedFields(p).humanEdited.sort(), ['mainUse', 'zoning']);
p = recordAutoFill(p, { mainUse: '업무시설' }, '2026-12-22T01:00:00Z'); // 다시 조회해 같은 값이 오면 기계 값으로 갱신
assert.equal(p.autoFillLog.firstAt, '2026-12-22T00:00:00Z');
assert.equal(p.autoFillLog.lastAt, '2026-12-22T01:00:00Z');
assert.deepEqual(humanEditedFields(p).humanEdited, ['zoning']);
assert.equal(recordAutoFill(base, {}, 'now').autoFillLog, undefined, '빈 패치는 기록 없음');
assert.equal(humanEditedFields(base).autoFilled, 0, '기록 없는 옛 매물은 0');
const form = readFileSync('src/pages/PropertyForm.tsx', 'utf8');
assert.equal((form.match(/recordAutoFill\(previous/g) || []).length, 2, '폼의 두 자동 입력 경로 모두 기록');
assert.ok(!/autoFillLog/.test(readFileSync('src/components/professionalReport/DaonOnePageMaster.tsx', 'utf8')), '보고서에는 표시하지 않음');
console.log('PASS validate-autofill-log 11/11');
