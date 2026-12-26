// Guard for the DA:ON report-draft agent P1 (설계 v0.2 §10 P1: S5 template drafts, S7 warnings, S8 rehearsal checks).
// Each P1 rule is checked on the real report #1 replay and then MUTATED to prove the check fires. Replay only: global
// fetch is replaced by a thrower. No network, no DB, no model, no render (the S8 render itself is run by the agent CLI;
// here its pure check functions and its wiring are tested). Temporary run folders go to the OS temp dir and are removed.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LABELS, buildPackage, canonicalJson, classifyResponse, sanitizeRaw, sha256 } from './lib/report-draft/core.mjs';
import { checkPackage } from './lib/report-draft/check.mjs';
import { DRAFT_CELL_IDS, applyDrafts, checkDrafts, checkSentence, lengthWarnings, loadTemplates } from './lib/report-draft/drafts.mjs';
import { forbiddenHits, forbiddenTerms, loadForbiddenConfig, purposeOf } from './lib/report-draft/forbidden.mjs';
import { rehearsalFixture } from './lib/report-draft/fixtures.mjs';
import { conflicts, predict7p, propertyWarnings } from './lib/report-draft/warnings.mjs';
import { forbiddenScan, layoutChecks, negativeControlVerdict, networkChecks, placeholderLines, planMatches, sequentialPageNumbers } from './lib/report-draft/render-checks.mjs';
import { REGISTRY_PATH, REPO_ROOT, runAgent, tailLine, verdictOf } from './lib/report-draft/run.mjs';
import { importTs } from './lib/ts-module-loader.mjs';

const FIXTURE = path.join(REPO_ROOT, 'tests/fixtures/report-agent/discovery-report1-replay.json');
const QUERY = '서울특별시 종로구 난계로 233';
let fetchCalls = 0;
globalThis.fetch = async () => { fetchCalls += 1; throw new Error('network blocked in replay guard'); };
const TMP = mkdtempSync(path.join(os.tmpdir(), 'daon-report-agent-p1-'));
let n = 0;
const outDir = () => path.join(TMP, `run-${(n += 1)}`);
const results = [];
async function check(name, fn) {
  try { await fn(); results.push({ name, status: 'PASS' }); console.log(`PASS ${name}`); } catch (error) { results.push({ name, status: 'FAIL' }); console.log(`FAIL ${name}\n     ${error?.message || error}`); }
}
const clone = (v) => JSON.parse(JSON.stringify(v));
const registry = JSON.parse(readFileSync(REGISTRY_PATH, 'utf8'));
const registrySha256 = sha256(readFileSync(REGISTRY_PATH, 'utf8'));
const fixtureRaw = JSON.parse(readFileSync(FIXTURE, 'utf8'));
const pkgArgs = (raw, extra = {}) => { const r = sanitizeRaw(raw); return { registry, raw: r, input: QUERY, mode: 'replay', rawSha256: sha256(canonicalJson(r)), registrySha256, responseKind: classifyResponse(r).kind, drafts: true, ...extra }; };
const build = (raw, extra) => buildPackage(pkgArgs(raw, extra));
const cell = (pkg, id) => pkg.cells.find((c) => c.id === id);
const byId = (pkg) => Object.fromEntries(pkg.cells.map((c) => [c.id, c]));
const base = sanitizeRaw(fixtureRaw);
const pkg = build(fixtureRaw);
const forbiddenDraft = forbiddenTerms('draft', { reportPurpose: 'analysis', verifiedComparables: false });
const activity = loadForbiddenConfig().activity;
const kept = (p, id) => cell(p, id).sentences.filter((s) => s.status === 'kept');
// The package's providers/classification are passed, so derived slots are re-derived (exact value), as checkDrafts does.
const sentenceCheck = (s, cells = byId(pkg), raw = base, held = false, p = pkg) => checkSentence(s, { cells, raw, forbidden: forbiddenDraft, activity, held, providers: p.providers, classification: p.classification });
const app = {
  blank: await importTs(path.join(REPO_ROOT, 'src/domain/professionalReport/reportBlankFields.ts')),
  price: await importTs(path.join(REPO_ROOT, 'src/domain/professionalReport/priceLayerView.ts')),
  fill: await importTs(path.join(REPO_ROOT, 'src/domain/professionalReport/reportLayoutFill.ts')),
  purpose: await importTs(path.join(REPO_ROOT, 'src/domain/professionalReport/reportPurpose.ts')),
  display: await importTs(path.join(REPO_ROOT, 'src/domain/professionalReport/reportDisplayRules.ts')),
  access: await importTs(path.join(REPO_ROOT, 'src/domain/professionalReport/reportAccessPolicy.ts')),
};

// Expected P1 drafts for report #1. Compared with the hand-written v0.3 drafts (report1-fill-sheet-v0.3.md §2) in
// V03_DIFFERENCES below: every cell where the template output differs from v0.3 has a written reason.
const EXPECTED_DRAFTS = {
  C1: '일반상업지역 대지 430.67평 업무시설 빌딩',
  C2: '토지: 일반상업지역 · 대지 1,423.7㎡(430.67평) · 지목 대\n건물: 지상 6층·지하 2층 · 연면적 4,588.7㎡(1,388.08평)\n도로: 토지특성상 도로접면 광대세각',
  C3: '공부상 1~6층 사무소(2층 일부 소매점, 6층 일부 학원)',
  C4: '일반상업지역, 토지특성상 도로접면 광대세각.',
  C5: '도로접면 광대세각',
  C6: '사옥: 공부상 1~6층 사무소(2층 일부 소매점, 6층 일부 학원) 용도 기준으로 직접 사용 검토\n임대형 업무: 층별 사무소 용도 기준 임대 운영 검토',
  C7: '사옥·임대형 업무 검토',
  C8: '증축·신축은 대공방어협조구역(위탁고도:54-236m)·건축선·지구단위계획구역 조건을 사전 검토한 뒤 판단',
  C9: '신축·증축 별도 검토',
  C11: '공공자료 기준 일반상업지역 대지 430.67평, 연면적 1,388.08평의 1982년 사용승인 업무시설입니다.\n가격·임대·명도·건물 상태는 대표 자료와 현장 확인을 거쳐 정합니다.',
};

// v0.3 (hand-written, report1-fill-sheet-v0.3.md §2, quoted as written) → P1 (template). Same = no entry. Each
// difference is intended; the reason says why.
const V03_DIFFERENCES = {
  C1: { v03: '일반상업지역 대지 430평 업무용 빌딩', reason: '숫자는 원값 그대로(430.67평, 버림 없음), 용도는 대장 주용도 원문(업무시설)' },
  C2: { v03: '토지 · 건물 · 교통(신설동역(2호선)까지 직선 약 295m) · 도로 4줄', reason: 'v0.3 규칙(3번째 줄은 A17 확정 뒤에만)대로 A17·A18 사람 확인 전이라 교통 줄을 쓰지 않음 — 나머지 3줄은 v0.3과 같음' },
  C4: { v03: '신설동역(2호선)까지 직선 약 295m(보행거리 아님). / 일반상업지역, 토지특성상 도로접면 광대세각.', reason: 'v0.3 규칙(1번째 줄은 A17 확정 뒤에만)대로 2번째 줄만 씀 — 그 줄은 v0.3과 같음' },
  C6: { v03: '사옥: 공부상 1~5층 사무소 용도 기준으로 직접 사용 검토 / 임대형 업무: 층별 사무소 용도 기준 임대 운영 검토', reason: '1~5층은 층별개요 원문에 없는 범위 — 대장 지상층 용도 원문(1~6층 사무소, 2층 일부 소매점, 6층 일부 학원, C3과 같은 값)으로 씀. 2번째 줄은 v0.3과 같음' },
  C8: { v03: '증축·신축은 지구단위계획·건축선·대공방어협조구역 고도 조건을 사전 검토한 뒤 판단', reason: '계획 이름·순서는 VWorld 토지이용계획 원문(대공방어협조구역(위탁고도:54-236m)·건축선·지구단위계획구역)을 그대로 씀. 줄이거나 풀어 쓰지 않음' },
  C11: { v03: '… 업무시설입니다. 가격·임대·명도·건물 상태는 대표 확인과 현장 확인 뒤 확정합니다.', reason: "'확정'은 초안 금지어 — 2번째 문장을 '대표 자료와 현장 확인을 거쳐 정합니다'로 씀. 1번째 문장은 v0.3과 같음" },
  C12: { v03: '보류 4줄(계약일 2026-07~10, 동 단위 후보 3건, 취소 기록 설명, 3건 모두 … 시세 근거로 쓰지 않습니다)', reason: "보류는 같음(값 null). 계약일은 원문 날짜 그대로, '시세'는 금지어라 주의 줄을 바꾸고, 본건 대지와의 크기 비교는 템플릿 근거가 없어 쓰지 않음" },
};

// ===== S5 drafts =====
await check('S5 replay: C1–C9·C11 drafts = expected text, label 초안 + draftKind template, humanVerified false; C12 held (value null, heldDraft set)', () => {
  for (const [id, text] of Object.entries(EXPECTED_DRAFTS)) {
    const c = cell(pkg, id);
    assert.equal(c.value, text, id); assert.equal(c.label, LABELS.draft, id); assert.equal(c.draftKind, 'template', id);
    assert.equal(c.humanVerified, false, id); assert.equal(c.origin, 'draft', id); assert.equal(c.connection, 'OK', id);
  }
  const c12 = cell(pkg, 'C12');
  assert.equal(c12.value, null); assert.equal(c12.connection, 'DRAFT_HELD'); assert.match(c12.heldDraft, /공개 실거래 후보/); assert.match(c12.heldDraft, /36\.5억/);
  assert.deepEqual(checkDrafts(pkg, base), []);
  assert.deepEqual(checkPackage(pkg, base, registry, pkgArgs(fixtureRaw)), []);
  const counts = Object.values(pkg.drafts.cells).reduce((a, c) => ({ kept: a.kept + c.kept, rejected: a.rejected + c.rejected, skipped: a.skipped + c.skipped }), { kept: 0, rejected: 0, skipped: 0 });
  assert.deepEqual(counts, { kept: 18, rejected: 0, skipped: 2 });
});
await check('S5 v0.3 comparison: every draft cell either equals v0.3 or has a written reason; C12 held', () => {
  for (const id of DRAFT_CELL_IDS) {
    const d = V03_DIFFERENCES[id];
    if (d) { assert.ok(d.v03 && d.reason.length > 10, id); }
  }
  for (const id of Object.keys(V03_DIFFERENCES)) assert.ok(DRAFT_CELL_IDS.includes(id), id);
  assert.ok(V03_DIFFERENCES.C6.reason.includes('1~6층') && !EXPECTED_DRAFTS.C6.includes('1~5층'));
  assert.equal(cell(pkg, 'C12').value, null);
});
await check('S5 condition: transport lines (A17·A18 Kakao) are not written until a person confirms; confirmed flag alone still cannot lift a 초안 cell into a slot', () => {
  for (const id of ['C2', 'C4']) {
    const t = cell(pkg, id).sentences.find((s) => /transport/.test(s.lineId));
    assert.equal(t.status, 'skipped'); assert.match(t.reasons[0], /A17·A18 사람 확인 전/);
    assert.ok(!/신설동|295/.test(cell(pkg, id).value));
  }
  // mutation: mark A17/A18 humanVerified in a copy → still not written (A17 label stays 초안, not a fact slot)
  const p = build(fixtureRaw, { drafts: false });
  for (const c of p.cells) if (['A17', 'A18'].includes(c.id)) c.humanVerified = true;
  applyDrafts(p.cells, { cells: byId(p), raw: base, providers: p.providers, classification: p.classification, registry, reportPurpose: 'analysis', verifiedComparables: false });
  const t = cell(p, 'C2').sentences.find((s) => s.lineId === 'C2.transport');
  assert.equal(t.status, 'skipped'); assert.match(t.reasons.join(' '), /공식 사실·계산값/);
});
await check('S5 ① number match: a changed number in a kept sentence is caught (checkSentence + checkDrafts); a template literal with a digit is refused', () => {
  const s = clone(kept(pkg, 'C2')[0]);
  assert.deepEqual(sentenceCheck(s), []);
  s.text = s.text.replace('1,423.7', '1,432.7');
  assert.ok(sentenceCheck(s).some((r) => r.startsWith('number_mismatch')));
  const p = clone(pkg); const c = cell(p, 'C11'); const k = c.sentences.find((x) => x.status === 'kept');
  k.text = k.text.replace('1982', '1992'); c.value = c.sentences.filter((x) => x.status === 'kept').map((x) => x.text).join('\n');
  assert.ok(checkDrafts(p, base).some((f) => /K5 C11/.test(f) && /number_mismatch/.test(f)));
  const lit = clone(kept(pkg, 'C1')[0]); lit.template = `${lit.template} 2동`; lit.text = `${lit.text} 2동`;
  assert.ok(sentenceCheck(lit).some((r) => r.startsWith('literal_number')));
  // derived slot: a number not in the cited raw rows
  const c3 = clone(kept(pkg, 'C3')[0]); c3.text = c3.text.replace('1~6층', '1~7층');
  assert.ok(sentenceCheck(c3).some((r) => r.startsWith('number_mismatch')));
});
await check('S5 ①-2 proper nouns / use terms: a swapped zoning, use or plan name is caught; evidence that no longer matches raw is caught', () => {
  const c1 = clone(kept(pkg, 'C1')[0]); c1.text = c1.text.replace('일반상업지역', '준주거지역');
  assert.ok(sentenceCheck(c1).some((r) => r.startsWith('proper_noun_mismatch')));
  const c3 = clone(kept(pkg, 'C3')[0]); c3.text = c3.text.replace('학원', '병원');
  assert.ok(sentenceCheck(c3).some((r) => r.startsWith('proper_noun_mismatch')));
  const c8 = clone(kept(pkg, 'C8')[0]); c8.text = c8.text.replace('건축선', '고도지구');
  assert.ok(sentenceCheck(c8).some((r) => r.startsWith('proper_noun_mismatch')));
  const m = clone(base); m.floors.find((f) => f.mainUse === '학원').mainUse = '독서실';
  assert.ok(sentenceCheck(clone(kept(pkg, 'C3')[0]), byId(pkg), m).some((r) => r.startsWith('evidence_mismatch')));
  const shape = clone(kept(pkg, 'C5')[0]); shape.text = `넓은 ${shape.text}`;
  assert.ok(sentenceCheck(shape).some((r) => r.startsWith('template_mismatch')));
});
await check('S5 ② forbidden terms: injected term is caught; raw value carrying one makes the generator drop the sentence and blank the cell (⑥)', () => {
  const s = clone(kept(pkg, 'C11')[1]); s.template = `${s.template} 프리미엄 기대`; s.text = `${s.text} 프리미엄 기대`;
  assert.ok(sentenceCheck(s).some((r) => r === "forbidden: '프리미엄'"));
  const m = clone(fixtureRaw); m.landProfile.roadSide = '광대세각 확정';
  const p = build(m);
  for (const id of ['C5']) { const c = cell(p, id); assert.equal(c.value, null, id); assert.equal(c.connection, 'DRAFT_REJECTED', id); assert.ok(c.sentences.some((x) => x.status === 'rejected' && x.reasons.some((r) => /확정/.test(r)))); }
  assert.ok(!/확정/.test(cell(p, 'C2').value || '')); assert.ok(!/확정/.test(cell(p, 'C4').value || ''));
  assert.deepEqual(checkDrafts(p, sanitizeRaw(m)), []);
});
await check('S5 ② forbidden list is derived: analysis/unset → 매입·ACQUISITION·확인된 forbidden; exclusive_sale drops purchase terms; verified comparables drop 확인된', () => {
  const t = (o) => forbiddenTerms('draft', o).map((x) => x.term);
  for (const purpose of ['analysis', undefined, '', 'weird']) { const l = t({ reportPurpose: purpose }); assert.ok(l.includes('매입') && l.includes('ACQUISITION') && l.includes('확인된') && l.includes('전속'), String(purpose)); }
  const ex = t({ reportPurpose: 'exclusive_sale' }); assert.ok(!ex.includes('매입') && !ex.includes('ACQUISITION')); assert.ok(ex.includes('전속'), 'drafts never claim a mandate');
  assert.ok(!t({ reportPurpose: 'analysis', verifiedComparables: true }).includes('확인된'));
  // purposeOf = app reportPurposeOf on every input
  for (const v of ['analysis', 'exclusive_sale', '', undefined, null, 'x']) assert.equal(purposeOf(v), app.purpose.reportPurposeOf(v));
  assert.deepEqual(forbiddenHits('매입 검토', forbiddenTerms('draft', { reportPurpose: 'analysis' })), ['매입']);
});
await check('S5 ③ activity evidence only as 흔적: an activity sentence without 흔적, or asserting 영업 중/점유, is refused', () => {
  const mk = (text) => ({ lineId: 'x', template: text, text, slots: [] });
  assert.ok(sentenceCheck(mk('전기 사용 관측 2개월')).some((r) => r.startsWith('activity')));
  assert.ok(sentenceCheck(mk('전기 사용 흔적, 영업 중')).some((r) => /영업 중/.test(r)));
  assert.deepEqual(sentenceCheck(mk('전기 사용 흔적')).filter((r) => r.startsWith('activity')), []);
  const viaSlot = { lineId: 'y', template: '{$x} 흔적 없음 표시', text: '관측 흔적 없음 표시', slots: [{ slot: '$x', evidence: [{ path: 'usageEvidence.monthly', raw: base.usageEvidence?.monthly }] }] };
  viaSlot.template = '관측 {$x}'; viaSlot.text = '관측 영업 중'; viaSlot.slots[0].slot = '$x';
  assert.ok(sentenceCheck(viaSlot).some((r) => r.startsWith('activity')), 'activity source path triggers the rule');
  // mutation: an occupancy assertion with NO activity source or mention is still refused (assertTerms always checked)
  for (const t of ['1층 만실', '임차인 영업 중', '전 층 점 유']) assert.ok(sentenceCheck(mk(t)).some((r) => r.startsWith('activity: 점유')) || sentenceCheck(mk(t)).some((r) => r.startsWith('forbidden')), t);
  assert.ok(sentenceCheck(mk('1층 만실')).some((r) => r.startsWith('activity: 점유')), 'assertTerms without activity');
  // mutation: an activity source path with no mention term in the text still needs 흔적
  const pathOnly = { lineId: 'z', template: '관측 {$x}', text: '관측 2', slots: [{ slot: '$x', evidence: [{ path: 'usageEvidence.monthly', raw: 2 }] }] };
  assert.ok(sentenceCheck(pathOnly).some((r) => r.startsWith('activity')), 'source path alone');
});
await check('S5 exact derived value (review 1): a value that is in the evidence pool but is not the derived value is refused (1~5층, swapped C12 amounts, forged empty slots)', () => {
  const c3 = clone(kept(pkg, 'C3')[0]);
  c3.text = c3.text.replace('1~6층', '1~5층');
  assert.ok(sentenceCheck(c3).length > 0, '1~5층');
  const rows = clone(cell(pkg, 'C12').sentences.find((x) => x.lineId === 'C12.rows'));
  rows.text = rows.text.replace('36.5억', 'TMP').replace('21.6억', '36.5억').replace('TMP', '21.6억');
  assert.ok(sentenceCheck(rows, byId(pkg), base, true).some((r) => /slot|number|evidence/.test(r)), 'swapped amounts');
  // forged sentence: template text = sentence, slots [] — checkDrafts compares with the registered template
  const p = clone(pkg); const s = cell(p, 'C6').sentences.find((x) => x.lineId === 'C6.hq');
  s.text = '사옥: 공부상 1~5층 사무소 용도 기준으로 직접 사용 검토'; s.template = s.text; s.slots = [];
  cell(p, 'C6').value = cell(p, 'C6').sentences.filter((x) => x.status === 'kept').map((x) => x.text).join('\n');
  assert.ok(checkDrafts(p, base).some((f) => /등록된 템플릿/.test(f)), 'forged template');
  // forged templateId
  const q = clone(pkg); cell(q, 'C1').sentences[0].templateId = 'other';
  assert.ok(checkDrafts(q, base).some((f) => /C1 .*등록된 템플릿/.test(f)));
  // a requiresHumanConfirmed line left in → K5
  const tpl = loadTemplates(); const tline = tpl.cells.C2.lines.find((l) => l.id === 'C2.transport');
  const t = clone(pkg); const tl = cell(t, 'C2').sentences.find((x) => x.lineId === 'C2.transport');
  Object.assign(tl, { status: 'kept', variant: 0, template: tline.variants[0].text, templateId: tpl.cells.C2.templateId, templateVersion: tpl.version, text: '교통: x', slots: [] });
  assert.ok(checkDrafts(t, base).some((f) => /C2 C2\.transport: 사람 확인 전/.test(f)), 'unconfirmed transport line forced to kept');
});
await check('S5 ⑤ NOT_CONNECTED source: VWorld down → no sentence cites A13–A16 / A4 VWorld cells; cells that need them blank; a sentence citing a non-OK cell is refused', () => {
  const m = clone(fixtureRaw); m.providerStatus.vworldLandProfile = { ok: false, error: 'HTTP 500' };
  const p = build(m);
  for (const c of p.cells.filter((x) => x.sentences)) for (const s of c.sentences.filter((x) => x.status === 'kept')) {
    for (const u of s.uses) assert.equal(cell(p, u).connection, 'OK', `${c.id} uses ${u}`);
  }
  assert.equal(cell(p, 'C5').value, null); assert.equal(cell(p, 'C1').value, null);
  assert.deepEqual(checkDrafts(p, sanitizeRaw(m)), []);
  const s = clone(kept(pkg, 'C1')[0]);
  assert.ok(sentenceCheck(s, byId(p), sanitizeRaw(m)).some((r) => r.startsWith('source_not_fact')));
});
await check('S5 ④ length over the limit → warning only, never cut (registry limit mutated)', () => {
  const reg = clone(registry); reg.fields.find((f) => f.id === 'C3').lengthLimit = { perLine: 10, where: 'mutation' };
  const p = buildPackage({ ...pkgArgs(fixtureRaw), registry: reg });
  assert.equal(cell(p, 'C3').value, EXPECTED_DRAFTS.C3, 'not truncated');
  assert.ok(cell(p, 'C3').lengthWarnings.length === 1 && /> 10자/.test(cell(p, 'C3').lengthWarnings[0]));
  assert.deepEqual(cell(pkg, 'C3').lengthWarnings, []);
  assert.deepEqual(lengthWarnings('가'.repeat(30), { total: 24, where: '1P 칩' }), ['합계 30자 > 24자(1P 칩)']);
});
await check('S5 R8 property type: non-office type → C1 falls back without 빌딩, office-only C6 not written, C7 (needs C6) not written', () => {
  const m = clone(fixtureRaw); m.propertyType = { ...m.propertyType, type: 'residential_house' };
  const p = build(m);
  assert.equal(cell(p, 'C1').value, '일반상업지역 대지 430.67평 업무시설');
  assert.equal(cell(p, 'C6').value, null); assert.equal(cell(p, 'C7').value, null);
  assert.ok(cell(p, 'C7').sentences[0].reasons.some((r) => /C6 없음/.test(r)));
});
await check('S5 ⑥/K5 checker: draftKind removed, label raised to 공식 사실, value not equal to kept lines, C12 given a value → each FAILs', () => {
  const a = clone(pkg); delete cell(a, 'C3').draftKind;
  assert.ok(checkDrafts(a, base).some((f) => /C3/.test(f))); assert.ok(checkPackage(a, base, registry).some((f) => /C3/.test(f)));
  const b = clone(pkg); cell(b, 'C2').label = LABELS.fact;
  assert.ok(checkPackage(b, base, registry).some((f) => /C2/.test(f)));
  const c = clone(pkg); cell(c, 'C6').value = `${cell(c, 'C6').value}\n수요 풍부`;
  assert.ok(checkDrafts(c, base).some((f) => /K5 C6/.test(f)));
  assert.ok(checkPackage(c, base, registry, pkgArgs(fixtureRaw)).some((f) => /K4 cell C6/.test(f)), 'rebuild from raw catches an edited draft');
  const d = clone(pkg); cell(d, 'C12').value = cell(d, 'C12').heldDraft;
  assert.ok(checkDrafts(d, base).some((f) => /보류 칸에 값/.test(f)));
  const e = clone(pkg); cell(e, 'C4').sentences.find((s) => s.status === 'skipped').reasons = [];
  assert.ok(checkDrafts(e, base).some((f) => /이유 없음/.test(f)));
});
await check('S5 C12 held draft: candidate rows only, never in the drafts fixture; count is the API summary (not a number the agent counted)', () => {
  const c12 = cell(pkg, 'C12');
  assert.ok(!/시세|확인된|확정/.test(c12.heldDraft));
  const rows = c12.sentences.find((s) => s.lineId === 'C12.rows');
  assert.equal(rows.status, 'kept'); assert.ok(rows.slots.find((s) => s.slot === '$comparableCount').evidence[0].path === 'market.summary.comparableCount');
  const m = clone(fixtureRaw); m.market.summary.comparableCount = 4;
  assert.equal(cell(build(m), 'C12').sentences.find((s) => s.lineId === 'C12.rows').status, 'skipped');
  const fx = rehearsalFixture(pkg, { variant: 'drafts' });
  assert.equal(fx.property.nearbyTransactions, ''); assert.ok(!fx._meta.drafts.includes('C12'));
  // review 3: 토지 only for land rows; blank use / area 0 never written; total only when it is the shown set
  const rowsText = rows.text;
  assert.ok(!/0㎡/.test(rowsText)); assert.equal((rowsText.match(/토지/g) || []).length, 1);
  const m2 = clone(fixtureRaw); m2.market.commercial[1].buildingUse = ''; m2.market.commercial[1].landAreaSqm = 0;
  const r2 = cell(build(m2), 'C12').sentences.find((s) => s.lineId === 'C12.rows');
  assert.ok(r2.status !== 'kept' || (!/토지 36\.5억/.test(r2.text) && !/대지 0㎡/.test(r2.text)), r2.text);
  const m3 = clone(fixtureRaw); m3.market.summary.totalCandidates = 40;
  assert.equal(cell(build(m3), 'C12').sentences.find((s) => s.lineId === 'C12.summary').status, 'skipped');
  assert.equal(cell(pkg, 'C12').sentences.find((s) => s.lineId === 'C12.summary').status, 'kept');
});

// ===== fixtures =====
await check('fixtures: SAMPLE/REHEARSAL, recordClass qa_fixture, [리허설] name; drafts fixture = facts + kept template drafts only (no Kakao, owner, field, price, contact values)', () => {
  const f = rehearsalFixture(pkg, { variant: 'facts' }); const d = rehearsalFixture(pkg, { variant: 'drafts' });
  for (const x of [f, d]) {
    assert.match(x._meta.status, /^SAMPLE\/REHEARSAL/); assert.equal(x.property.recordClass, 'qa_fixture'); assert.match(x.property.name, /\[리허설\]$/);
    assert.equal(x.property.reportPurpose, 'analysis');
    for (const k of ['salePrice', 'deposit', 'monthlyRent', 'brokerAchievablePrice']) assert.equal(x.property[k], 0, k);
    for (const k of ['nearbyStation', 'stationDistance', 'occupancyStatus', 'managerName', 'managerPhone', 'mainImage', 'tradeType', 'shortOccupancyLabel']) assert.equal(x.property[k], '', k);
    assert.ok(!('latitude' in x.property) && !('longitude' in x.property));
  }
  for (const id of ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C11']) assert.equal(f.property[cell(pkg, id).keys[0]], '', `facts fixture has no draft ${id}`);
  assert.deepEqual(d._meta.drafts, ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C11']);
  assert.equal(d.property.features, EXPECTED_DRAFTS.C3);
  // mutation: a rejected draft never reaches the fixture
  const m = clone(fixtureRaw); m.landProfile.roadSide = '광대세각 확정';
  assert.equal(rehearsalFixture(build(m), { variant: 'drafts' }).property.shortRoadLabel, '');
  // mutation (review 17): no building name → name falls back to address + [리허설], never an unmarked name
  const nb = clone(fixtureRaw); if (nb.building) nb.building.buildingName = ''; if (nb.address) nb.address.buildingName = '';
  const np = build(nb); for (const c of np.cells) if (/name/i.test(c.keys?.[0] || '') && c.id.startsWith('A')) c.value = null;
  const nf = rehearsalFixture(np, { variant: 'facts' });
  assert.match(nf.property.name, /\[리허설\]$/);
});

// ===== S7 warnings =====
const fx = { facts: rehearsalFixture(pkg, { variant: 'facts' }), drafts: rehearsalFixture(pkg, { variant: 'drafts' }) };
await check('S7 app rules: required blanks, 1P asking-price warning = app constant, 7P plan facts 1,2,7 / drafts 1,2,3,5,6,7 (app detailPagePlan)', () => {
  const wf = propertyWarnings(fx.facts.property, app); const wd = propertyWarnings(fx.drafts.property, app);
  assert.deepEqual(wf.requiredBlank.map((x) => x.key), ['salePrice', 'investmentPoints']);
  assert.deepEqual(wd.requiredBlank.map((x) => x.key), ['salePrice']);
  assert.equal(wd.onePagePriceWarning, app.blank.ONE_PAGE_MISSING_ASKING_PRICE_WARNING);
  assert.deepEqual(wf.plan7p.detailPages, [1, 2, 7]); assert.deepEqual(wd.plan7p.detailPages, [1, 2, 3, 5, 6, 7]);
  assert.deepEqual(wd.onePageLength, []); assert.deepEqual(wd.placeholderOnlyFields, []);
});
await check('S7 mutations: asking price entered → no price warning, no salePrice blank; 월세 → lease warning; chip > 24자 → length warning; placeholder-only value flagged, longer app copy not', () => {
  const p1 = { ...fx.drafts.property, salePrice: 30_000_000_000 };
  const w1 = propertyWarnings(p1, app);
  assert.equal(w1.onePagePriceWarning, ''); assert.ok(!w1.requiredBlank.some((x) => x.key === 'salePrice'));
  assert.ok(w1.plan7p.detailPages.includes(4) === false, 'landUnitPrice alone + opinion: page 4 still needs comparables');
  const w2 = propertyWarnings({ ...fx.drafts.property, tradeType: '월세', deposit: 100_000_000, monthlyRent: 5_000_000 }, app);
  assert.equal(w2.onePagePriceWarning, app.blank.ONE_PAGE_LEASE_PRICE_WARNING);
  const w3 = propertyWarnings({ ...fx.drafts.property, shortRoadLabel: '가'.repeat(25) }, app);
  assert.equal(w3.onePageLength.length, 1);
  const w4 = propertyWarnings({ ...fx.drafts.property, developmentPlan: '확인 필요', recommendedUse: '공부상 주택 업무 사용 시 용도변경 확인 필요' }, app);
  assert.deepEqual(w4.placeholderOnlyFields, ['developmentPlan']);
  // review 14: the warning for each trade type the owner may pick (amounts still blank)
  const bt = propertyWarnings(fx.drafts.property, app).onePagePriceWarningByTradeType;
  assert.deepEqual(Object.keys(bt), ['매매', '전세', '월세']);
  assert.equal(bt.매매, app.blank.ONE_PAGE_MISSING_ASKING_PRICE_WARNING); assert.equal(bt.월세, app.blank.ONE_PAGE_LEASE_PRICE_WARNING);
  // review 13: 방배 815-11 → no building photo page even with a photo
  const bb = { ...fx.drafts.property, address: '서울특별시 서초구 방배동 815-11', mainImage: 'data:image/png;base64,AAAA' };
  assert.equal(app.access.internalPhotoAllowed(bb), false); assert.equal(predict7p(bb, app).inputs.hasBuildingPhoto, false);
});
await check('S7 7P prediction tracks the app rule: removing locationAnalysis drops page 3, adding a map keeps it; nearbyTransactions adds page 4 (predict7p == app detailPagePlan)', () => {
  const noLoc = predict7p({ ...fx.drafts.property, locationAnalysis: '' }, app);
  assert.ok(!noLoc.detailPages.includes(3));
  assert.ok(predict7p({ ...fx.drafts.property, locationAnalysis: '', mapImage: 'data:image/png;base64,AAAA' }, app).detailPages.includes(3));
  assert.ok(predict7p({ ...fx.drafts.property, nearbyTransactions: '후보 3건' }, app).detailPages.includes(4));
  const e = { detailPageCount: 6, detailPages: [1, 2, 3, 5, 6, 7] };
  assert.equal(planMatches(e, [1, 2, 3, 5, 6, 7]).status, 'PASS');
  assert.equal(planMatches(e, [1, 2, 3, 5, 6]).status, 'FAIL', 'count');
  assert.equal(planMatches(e, [1, 2, 3, 4, 6, 7]).status, 'FAIL', 'same count, other page ids (review 15)');
  assert.equal(planMatches(e, [1, 3, 2, 5, 6, 7]).status, 'FAIL', 'order');
  assert.equal(planMatches(undefined, [1, 2]).status, 'RECORD');
  assert.equal(planMatches(undefined, [1, 2], { required: true }).status, 'FAIL', 'agent runs require a prediction');
});
await check('S7 conflicts: report #1 → land_parcel, floor_sum (옥탑 95.17㎡), register_unrecorded; mutations → purpose_without_mandate, exact_lot, bangbae, address, land_area, draft_length', () => {
  const kinds = conflicts(pkg, base).map((c) => c.kind);
  assert.deepEqual(kinds, ['land_parcel', 'floor_sum', 'register_unrecorded']);
  assert.match(conflicts(pkg, base).find((c) => c.kind === 'floor_sum').detail, /95\.17㎡/);
  const p = clone(pkg); cell(p, 'B6').value = 'exclusive_sale';
  assert.ok(conflicts(p, base).some((c) => c.kind === 'purpose_without_mandate'));
  const q = clone(pkg); q.classification.exactLotRows = ['market.commercial[0]'];
  assert.ok(conflicts(q, base).some((c) => c.kind === 'exact_lot_candidate'));
  assert.ok(conflicts(pkg, base, { bangbae: true }).some((c) => c.kind === 'bangbae_interior'));
  const r = clone(pkg); r.address = { ...(r.address || {}), registerCheck: 'NOT_CONNECTED' };
  assert.ok(conflicts(r, base).some((c) => c.kind === 'address'));
  assert.ok(!conflicts(pkg, base).some((c) => c.kind === 'address'), 'report #1 지번·도로명 agree');
  const lot = clone(base); lot.building.lotAddress = '서울특별시 종로구 숭인동 1434번지';
  assert.ok(conflicts(pkg, lot).some((c) => c.kind === 'address' && /지번/.test(c.detail)), 'lot mismatch (review 14)');
  const road = clone(base); road.building.roadAddress = '서울특별시 종로구 난계로 235 (숭인동)';
  assert.ok(conflicts(pkg, road).some((c) => c.kind === 'address' && /도로명/.test(c.detail)), 'road mismatch');
  const m = clone(fixtureRaw); m.building.landAreaSqm = 1500; m.building.unrecordedFields = m.building.unrecordedFields.filter((k) => k !== 'landAreaSqm');
  const lp = build(m); assert.ok(conflicts(lp, sanitizeRaw(m)).some((c) => c.kind === 'land_area'));
  const reg = clone(registry); reg.fields.find((f) => f.id === 'C3').lengthLimit = { perLine: 10, where: 'm' };
  assert.ok(conflicts(buildPackage({ ...pkgArgs(fixtureRaw), registry: reg }), base).some((c) => c.kind === 'draft_length'));
});

// ===== S8 rehearsal checks =====
await check('S8 forbidden list from conditions: analysis/unset → 전속·EXCLUSIVE SALE·매입·ACQUISITION·확인된·프리미엄·검증됨·검증된·계산 불가·…; exclusive_sale → only 계산 불가·…·확인된·프리미엄·검증됨·검증된; verified → no 확인된·프리미엄; verification records → no 검증됨·검증된', () => {
  const t = (o) => forbiddenTerms('render', o).map((x) => x.term).sort();
  const analysis = t({ reportPurpose: 'analysis' });
  assert.deepEqual(analysis, ['ACQUISITION', 'EXCLUSIVE SALE', '…', '검증된', '검증됨', '계산 불가', '매입', '전속', '프리미엄', '확인된'].sort());
  assert.deepEqual(t({ reportPurpose: undefined }), analysis);
  assert.deepEqual(t({ reportPurpose: 'exclusive_sale' }), ['…', '검증된', '검증됨', '계산 불가', '프리미엄', '확인된'].sort());
  const v = t({ reportPurpose: 'analysis', verifiedComparables: true }); assert.ok(!v.includes('확인된') && !v.includes('프리미엄'));
  const r = t({ reportPurpose: 'analysis', verificationRecords: true }); assert.ok(!r.includes('검증됨') && !r.includes('검증된'));
  // the conditions match the app's MASTER copy: analysis/unset copy has none of the purchase/exclusive terms, exclusive has them
  for (const purpose of ['analysis', 'unset']) {
    const copy = JSON.stringify([app.purpose.reportWording(purpose), app.purpose.reportFrameCopy(purpose)]);
    assert.deepEqual(forbiddenScan([['copy', { text: copy, dom: [] }]], forbiddenTerms('render', { reportPurpose: purpose })), [], purpose);
  }
  const ex = JSON.stringify([app.purpose.reportWording('exclusive_sale'), app.purpose.reportFrameCopy('exclusive_sale')]);
  assert.ok(forbiddenScan([['copy', { text: ex, dom: [] }]], forbiddenTerms('render', { reportPurpose: 'analysis' })).length >= 4, 'negative control on the app copy itself');
  assert.equal(app.display.comparableSourceLine(false).includes('확인된'), false); assert.equal(app.display.comparableSourceLine(true).includes('확인된'), true);
});
await check('S8 render text checks (mutation): forbiddenScan finds a term in PDF text and DOM page (whitespace-insensitive); placeholder-only line flagged, scenarioEvidence copy allowed', () => {
  const list = forbiddenTerms('render', { reportPurpose: 'analysis' });
  const clean = [['1P', { text: '분석 보고서 BYC', dom: [{ text: '분석 보고서' }] }]];
  assert.deepEqual(forbiddenScan(clean, list), []);
  const dirty = [['7P', { text: '전 속 매각', dom: [{ text: 'x' }, { text: '매입 검토 포인트' }] }]];
  const hits = forbiddenScan(dirty, list);
  assert.ok(hits.some((h) => h.term === '전속' && h.where === '7P PDF')); assert.ok(hits.some((h) => h.term === '매입' && /2쪽/.test(h.where)));
  assert.ok(hits.every((h) => h.kind === '7P' && ['PDF', 'DOM'].includes(h.source)));
  const PH = app.blank.REPORT_PLACEHOLDER_PATTERN;
  assert.deepEqual(placeholderLines([['7P', { dom: [{ text: '공부상 주택 120㎡(3F) 업무 사용 시 용도변경 확인 필요\n용도지역 미확인 · 업종별 허용 여부 확인 필요' }] }]], PH), []);
  assert.equal(placeholderLines([['7P', { dom: [{ text: '개발 계획\n확인 필요' }] }]], PH).length, 1);
});
await check('S8 render decisions (mutation, review 8): 1P page count, A4 boxes, broken image, page-number gaps, negative-control coverage, external requests each flip the verdict', () => {
  const box = { width: 794, height: 1123 };
  const r = (pages, boxes, broken = 0) => ({ pages, layout: { pageBoxes: Array(boxes).fill(box), brokenImages: broken } });
  let l = layoutChecks(r(1, 1), r(8, 8)); assert.ok(l.onePage.ok && l.a4.ok);
  assert.equal(layoutChecks(r(2, 2), r(8, 8)).onePage.ok, false, '1P spills to 2 pages');
  l = layoutChecks(r(1, 1), { pages: 8, layout: { pageBoxes: [box, { width: 794, height: 1200 }], brokenImages: 0 } }); assert.equal(l.a4.ok, false, 'non-A4 box');
  assert.equal(layoutChecks(r(1, 1), r(8, 8, 1)).a4.ok, false, 'broken image');
  assert.equal(layoutChecks(r(1, 0), r(8, 8)).a4.ok, false, 'no boxes');
  assert.ok(sequentialPageNumbers(['01', '02', '03']));
  assert.equal(sequentialPageNumbers(['01', '03']), false); assert.equal(sequentialPageNumbers(['01', '1']), false); assert.equal(sequentialPageNumbers([]), false);
  const terms = forbiddenTerms('render', { reportPurpose: 'analysis' }).filter((x) => x.rule.startsWith('reportPurpose='));
  assert.ok(terms.length >= 4);
  const all = terms.flatMap(({ term }) => ['1P', '7P'].flatMap((kind) => ['PDF', 'DOM'].map((source) => ({ term, kind, source }))));
  assert.equal(negativeControlVerdict(all, terms).ok, true);
  const missTerm = negativeControlVerdict(all.filter((h) => h.term !== terms[0].term), terms);
  assert.equal(missTerm.ok, false); assert.deepEqual(missTerm.missingTerms, [terms[0].term]);
  const noDom7 = negativeControlVerdict(all.filter((h) => !(h.kind === '7P' && h.source === 'DOM')), terms);
  assert.equal(noDom7.ok, false); assert.deepEqual(noDom7.missingCoverage, ['7P DOM']);
  assert.equal(negativeControlVerdict([], []).ok, false, 'empty term list never passes');
  assert.equal(networkChecks({ externalRequests: [], blockedApi: ['/api/x'] }).external.ok, true);
  assert.equal(networkChecks({ externalRequests: ['https://dapi.kakao.com/'], blockedApi: [] }).external.ok, false);
});
await check('S8 wiring (static): rehearsal-report.mjs has no hard-coded forbidden list, takes it from forbidden.mjs, has negative control + S7 page check, reads MASTER only (no CSS, no baselines), local hosts only', () => {
  const src = readFileSync(path.join(REPO_ROOT, 'scripts/rehearsal-report.mjs'), 'utf8');
  assert.ok(!/const FORBIDDEN\s*=/.test(src)); assert.match(src, /forbiddenTerms\('render', \{ reportPurpose: property\.reportPurpose/);
  assert.match(src, /--negative-control/); assert.match(src, /planMatches\(fx\._meta\?\.expect7p, details\.map\(\(p\) => p\.detailPage\), \{ required: flag\('--require-prediction'\) \}\)/);
  assert.match(src, /negativeControlVerdict\(forbiddenScan\(both, purposeTerms\), purposeTerms\)/); assert.match(src, /layoutChecks\(one, seven\)/);
  assert.match(src, /sequentialPageNumbers\(numbers\)/); assert.match(src, /placeholderLines\(both, REPORT_PLACEHOLDER_PATTERN\)/);
  assert.match(src, /importTs\(.*reportBlankFields\.ts/); assert.match(src, /const VERIFIED_COMPARABLES = false;/);
  assert.match(src, /'\*\*\/\*'/, 'catch-all route aborts non-local and /api requests'); assert.match(src, /blockedApi/);
  assert.ok(!/addStyleTag|UPDATE_BASELINES|baseline/i.test(src.replace(/no baseline updated/i, '')));
  assert.match(src, /--host', '127\.0\.0\.1'/); assert.match(src, /networkChecks\(log\)/);
  const wrapper = readFileSync(path.join(REPO_ROOT, 'scripts/rehearsal-report1.mjs'), 'utf8');
  assert.match(wrapper, /scripts\/rehearsal-report\.mjs/); assert.ok(!/전속/.test(wrapper.split('\n').filter((l) => !l.startsWith('//')).join('\n')));
});

// ===== run level =====
let main;
await check('replay run (render off): WARNINGS_READY, verdict PASS, transitions DRAFTED→SHEET_READY, files drafts.json·경고.md·warnings.json·2 fixtures with expect7p, 0 network, tail line unchanged', async () => {
  main = await runAgent({ query: QUERY, replay: FIXTURE, out: outDir(), commit: 'guard1111111' });
  assert.equal(main.state, 'WARNINGS_READY'); assert.equal(main.verdict, 'PASS'); assert.deepEqual(main.failures, []);
  const states = main.log.transitions.map((t) => t.state);
  for (const s of ['DRAFTED', 'SHEET_READY', 'WARNINGS_READY']) assert.ok(states.includes(s), s);
  for (const f of ['drafts.json', '경고.md', 'warnings.json', 'SAMPLE-fixture-facts.json', 'SAMPLE-fixture-with-drafts.json', '입력표.md']) assert.ok(readdirSync(main.dir).includes(f), f);
  const d = JSON.parse(readFileSync(path.join(main.dir, 'SAMPLE-fixture-with-drafts.json'), 'utf8'));
  assert.deepEqual(d._meta.expect7p.detailPages, [1, 2, 3, 5, 6, 7]);
  assert.equal(main.log.render.status, 'NOT_RUN'); assert.equal(fetchCalls, 0);
  assert.equal(main.tailLine, 'REPORT-AGENT [다온] DAON mode=replay verdict=PASS code=guard11');
  assert.equal(tailLine({ mode: 'replay', verdict: 'FAIL', commit: 'abcdef0123' }), 'REPORT-AGENT [다온] DAON mode=replay verdict=FAIL code=abcdef0');
  const sheet = readFileSync(path.join(main.dir, '입력표.md'), 'utf8');
  assert.match(sheet, /## 6\. 초안 문장 검사/); assert.match(sheet, /보류: 입력하지 않음/);
  assert.ok(!sheet.includes('사실(초안)'));
});
await check('verdict: RENDER_CHECKED/WARNINGS_READY → PASS; RENDER_FAILED → FAIL; K5 failure → FAIL', () => {
  assert.equal(verdictOf({ state: 'RENDER_CHECKED' }), 'PASS'); assert.equal(verdictOf({ state: 'WARNINGS_READY' }), 'PASS');
  assert.equal(verdictOf({ state: 'RENDER_FAILED' }), 'FAIL'); assert.equal(verdictOf({ state: 'RENDER_CHECKED', checkerFailures: ['K5 C3: x'] }), 'FAIL');
});
await check('determinism (K9): two replays give the same package, drafts, warnings and fixtures', async () => {
  const again = await runAgent({ query: QUERY, replay: FIXTURE, out: outDir(), commit: 'guard1111111' });
  for (const f of ['package.json', 'drafts.json', 'warnings.json', '경고.md', 'SAMPLE-fixture-facts.json', 'SAMPLE-fixture-with-drafts.json', '입력표.md']) assert.equal(again.log.outputs[f], main.log.outputs[f], f);
});
await check('static: P1 modules have no model / DB / verify / publish path and no network; templates have no digits in fixed words; drafts never labelled 사실', () => {
  const dir = path.join(REPO_ROOT, 'scripts/lib/report-draft');
  const forbidden = /markReady|decideVerificationCandidate|createVerificationCandidate|persist\(|@supabase|createClient\(|indexedDB|localBackupService|publish\w*\(|anthropic|openai|workers\.ai|env\.AI|AI\.run|generativelanguage|ollama|\bfetch\b|https?:\/\//i;
  for (const f of ['drafts.mjs', 'forbidden.mjs', 'fixtures.mjs', 'warnings.mjs', 'render-checks.mjs']) {
    const text = readFileSync(path.join(dir, f), 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*)/.test(l)).join('\n');
    const hit = text.match(forbidden); assert.ok(!hit, `${f}: ${hit?.[0]}`);
  }
  const tpl = loadTemplates();
  for (const [id, spec] of Object.entries(tpl.cells)) for (const line of spec.lines) for (const v of line.variants) {
    const literal = v.text.replace(/\{[^}]+\}/g, '');
    assert.ok(!/\d/.test(literal), `${id} ${line.id}: digit in fixed words`);
    assert.ok(!forbiddenHits(literal, forbiddenTerms('draft', { reportPurpose: 'analysis' })).length, `${id} ${line.id}: forbidden term in fixed words`);
  }
  assert.deepEqual(Object.keys(tpl.cells), DRAFT_CELL_IDS);
  assert.ok(pkg.cells.filter((c) => DRAFT_CELL_IDS.includes(c.id)).every((c) => c.label === LABELS.draft && c.humanVerified === false));
});

rmSync(TMP, { recursive: true, force: true });
const failed = results.filter((r) => r.status === 'FAIL');
console.log(`\nreport-draft agent P1 guard: ${results.length - failed.length}/${results.length} PASS${failed.length ? `, ${failed.length} FAIL` : ''}`);
if (failed.length) process.exit(1);
