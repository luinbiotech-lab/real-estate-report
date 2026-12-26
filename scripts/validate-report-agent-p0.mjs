// Guard for the DA:ON report-draft agent P0 (설계 v0.2 §10 P0). Each rule is checked on the real report #1 replay and
// then MUTATED to prove the check actually fires. Replay only: global fetch is replaced by a thrower for the whole run.
// No network, no DB, no model. Temporary run folders go to the OS temp dir and are removed at the end.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  LABELS, LABEL_LIST, addressGate, addressKeys, buildPackage, canonicalJson, classifyResponse, classifyTrades, providerConnections, sanitizeRaw, sha256,
} from './lib/report-draft/core.mjs';
import { checkK11, checkPackage, parseSheetStructure, scanSecrets } from './lib/report-draft/check.mjs';
import { renderFillSheet } from './lib/report-draft/sheet.mjs';
import { ALLOWED_HOSTS, buildLiveUrl, fetchDiscoveryLive } from './lib/report-draft/live.mjs';
import { K11_EXPECTED_PATH, REGISTRY_PATH, REPO_ROOT, UsageError, runAgent, tailLine, verdictOf } from './lib/report-draft/run.mjs';

const FIXTURE = path.join(REPO_ROOT, 'tests/fixtures/report-agent/discovery-report1-replay.json');
const V03_SHEET = process.env.REPORT1_FILL_SHEET_V03 || '/mnt/project-files/daon/report1-byc-1224/report1-fill-sheet-v0.3.md';
const QUERY = '서울특별시 종로구 난계로 233';

// ---- no network for the whole guard ----
let fetchCalls = 0;
globalThis.fetch = async () => { fetchCalls += 1; throw new Error('network blocked in replay guard'); };

const TMP = mkdtempSync(path.join(os.tmpdir(), 'daon-report-agent-p0-'));
let n = 0;
const outDir = () => path.join(TMP, `run-${(n += 1)}`);
const results = [];
async function check(name, fn) {
  try {
    const status = (await fn()) === 'SKIP' ? 'SKIP' : 'PASS';
    results.push({ name, status }); console.log(`${status} ${name}`);
  } catch (error) { results.push({ name, status: 'FAIL' }); console.log(`FAIL ${name}\n     ${error?.message || error}`); }
}
const clone = (v) => JSON.parse(JSON.stringify(v));
const registry = JSON.parse(readFileSync(REGISTRY_PATH, 'utf8'));
const registrySha256 = sha256(readFileSync(REGISTRY_PATH, 'utf8'));
const expected = JSON.parse(readFileSync(K11_EXPECTED_PATH, 'utf8'));
const fixtureRaw = JSON.parse(readFileSync(FIXTURE, 'utf8'));
const base = sanitizeRaw(fixtureRaw);
const pkgArgs = (raw, extra = {}) => {
  const r = sanitizeRaw(raw);
  return { registry, raw: r, input: QUERY, mode: 'replay', rawSha256: sha256(canonicalJson(r)), registrySha256, responseKind: classifyResponse(r).kind, ...extra };
};
const build = (raw, extra) => buildPackage(pkgArgs(raw, extra));
const cell = (pkg, id) => pkg.cells.find((c) => c.id === id);
const replayRun = async (raw, query = QUERY) => {
  const file = path.join(TMP, `raw-${(n += 1)}.json`);
  writeFileSync(file, JSON.stringify(raw));
  return runAgent({ query, replay: file, out: outDir(), commit: 'guard0000000' });
};

// ===== 1. fixture is sanitized SAMPLE/REPLAY =====
await check('fixture: _fixture.status=SAMPLE/REPLAY, Kakao POI items removed (count kept), no phone/placeUrl', () => {
  assert.equal(fixtureRaw._fixture?.status, 'SAMPLE/REPLAY');
  assert.equal(fixtureRaw.kakaoPoiEvidence.nearby.length, 0);
  assert.ok(fixtureRaw.kakaoPoiEvidence.nearbyCount > 0);
  const text = readFileSync(FIXTURE, 'utf8');
  assert.ok(!/"phone"|placeUrl/.test(text));
  assert.equal(fixtureRaw._fixture.sanitizedRawSha256, sha256(canonicalJson(base)));
  // mutation: an unsanitized copy with POI items is cleaned by sanitizeRaw
  const dirty = clone(fixtureRaw); dirty.kakaoPoiEvidence = { state: 'x', nearby: [{ placeName: 'p', phone: '02-000-0000' }], sameAddress: [] };
  const clean = sanitizeRaw(dirty);
  assert.equal(clean.kakaoPoiEvidence.nearby.length, 0); assert.equal(clean.kakaoPoiEvidence.nearbyCount, 1);
  assert.ok(!JSON.stringify(clean).includes('02-000-0000'));
  assert.deepEqual(sanitizeRaw(clean), clean, 'sanitizeRaw must be idempotent');
});

// ===== 2. report #1 replay end to end =====
let main;
await check('replay run: WARNINGS_READY (P1 final state without render), verdict PASS, checker PASS, K11 PASS 19/19 + 3 intended, 0 network', async () => {
  main = await runAgent({ query: QUERY, replay: FIXTURE, out: outDir(), commit: 'guard0000000' });
  assert.equal(main.state, 'WARNINGS_READY'); // P1: SHEET_READY → (S7) WARNINGS_READY; render is off in the guard
  assert.ok(main.log.transitions.some((t) => t.state === 'SHEET_READY'));
  assert.deepEqual(main.failures, []);
  assert.equal(main.k11.pass, true, main.k11.failures.join('; '));
  assert.equal(main.k11.compared, 19); assert.equal(main.k11.passed, 19);
  assert.equal(main.k11.intended.filter((d) => d.ok).length, 3);
  assert.equal(main.verdict, 'PASS');
  assert.equal(main.log.network.requests, 0);
  assert.equal(fetchCalls, 0, 'replay must not call fetch');
});
await check('replay of the ORIGINAL (unsanitized) discovery file gives the same raw hash and package', async () => {
  const orig = '/mnt/project-files/daon/report1-byc-1224/discovery-20261224.json';
  if (!existsSync(orig)) return 'SKIP';
  const r = await runAgent({ query: QUERY, replay: orig, out: outDir(), commit: 'guard0000000' });
  assert.equal(r.log.raw.sha256, main.log.raw.sha256);
  assert.equal(r.log.packageSha256, main.log.packageSha256);
  assert.ok(!readFileSync(path.join(r.dir, 'raw/discovery.json'), 'utf8').includes('placeUrl'), 'saved raw must not hold Kakao POI items');
});
await check('K9 determinism: two replays → identical package.json and 입력표.md hashes', async () => {
  const again = await runAgent({ query: QUERY, replay: FIXTURE, out: outDir(), commit: 'guard0000000' });
  assert.equal(again.log.packageSha256, main.log.packageSha256);
  assert.equal(again.log.outputs['입력표.md'], main.log.outputs['입력표.md']);
});
await check('outputs: required files exist, run-log ends with REPORT-AGENT tail line, raw/fixture/package carry SAMPLE markers', () => {
  for (const f of ['raw/discovery.json', 'package.json', 'classification.json', '입력표.md', 'SAMPLE-fixture-facts.json', 'state.json', 'run-log.json']) assert.ok(existsSync(path.join(main.dir, f)), f);
  assert.equal(main.tailLine, 'REPORT-AGENT [다온] DAON mode=replay verdict=PASS code=guard00');
  assert.match(main.tailLine, /^REPORT-AGENT \[다온\] DAON mode=(replay|live) verdict=(PASS|FAIL|BLOCKED) code=\S+$/);
  const log = JSON.parse(readFileSync(path.join(main.dir, 'run-log.json'), 'utf8'));
  assert.equal(log.tailLine, main.tailLine);
  assert.equal(JSON.parse(readFileSync(path.join(main.dir, 'package.json'), 'utf8'))._meta.status, 'SAMPLE/REPLAY');
  const fx = JSON.parse(readFileSync(path.join(main.dir, 'SAMPLE-fixture-facts.json'), 'utf8'));
  assert.match(fx._meta.status, /^SAMPLE\/REHEARSAL/); assert.equal(fx.property.recordClass, 'qa_fixture');
  assert.match(readFileSync(path.join(main.dir, '입력표.md'), 'utf8'), /SAMPLE\/REPLAY/);
  // tail-line verdict mapping (mutation of each input)
  assert.equal(verdictOf({ state: 'SHEET_READY' }), 'PASS');
  assert.equal(verdictOf({ state: 'NEEDS_HUMAN_CHOICE' }), 'BLOCKED');
  assert.equal(verdictOf({ state: 'SHEET_READY', checkerFailures: ['x'] }), 'FAIL');
  assert.equal(verdictOf({ state: 'SHEET_READY', secretStatus: 'FAIL' }), 'FAIL');
  assert.equal(verdictOf({ state: 'SHEET_READY', k11Status: 'FAIL' }), 'FAIL');
  assert.equal(tailLine({ mode: 'live', verdict: 'BLOCKED', commit: 'abcdef0123456' }), 'REPORT-AGENT [다온] DAON mode=live verdict=BLOCKED code=abcdef0');
});

// ===== 3. 53-cell structure vs report #1 fill sheet v0.3 =====
await check('structure: generated 입력표.md has the same 53 ids / sections / 칸 as v0.3; labels differ only at A18', () => {
  const gen = parseSheetStructure(readFileSync(path.join(main.dir, '입력표.md'), 'utf8'));
  const want = expected.report1SheetStructure;
  assert.equal(gen.length, 53);
  assert.deepEqual(gen.map(({ id, section, field }) => ({ id, section, field })), want.map(({ id, section, field }) => ({ id, section, field })));
  const labelDiff = gen.filter((r, i) => r.label !== want[i].label).map((r) => r.id);
  assert.deepEqual(labelDiff, ['A18']);
  const counts = Object.fromEntries(LABEL_LIST.map((l) => [l, gen.filter((r) => r.label === l).length]));
  assert.deepEqual(counts, expected.agentLabelCounts);
});

await check('structure: embedded v0.3 structure equals the v0.3 file itself (REPORT1_FILL_SHEET_V03)', () => {
  if (!existsSync(V03_SHEET)) return 'SKIP';
  assert.deepEqual(parseSheetStructure(readFileSync(V03_SHEET, 'utf8')), expected.report1SheetStructure);
  return undefined;
});

// ===== 4. K3 one label / K4 evidence / human cells / never confirmed (checker mutations) =====
const pkg0 = build(fixtureRaw);
const rawS = sanitizeRaw(fixtureRaw);
const failsWith = (mutate, re) => {
  const p = clone(pkg0); mutate(p);
  const f = checkPackage(p, rawS, registry);
  assert.ok(f.some((x) => re.test(x)), `expected failure ${re} — got ${JSON.stringify(f.slice(0, 3))}`);
};
await check('K3/K4 checker passes on the untouched replay package', () => assert.deepEqual(checkPackage(pkg0, rawS, registry, pkgArgs(fixtureRaw)), []));
await check('K3 mutation: missing label / unknown label / second label field → FAIL', () => {
  failsWith((p) => { delete cell(p, 'A1').label; }, /^K3 cell A1/);
  failsWith((p) => { cell(p, 'A1').label = '확정'; }, /^K3 cell A1/);
  failsWith((p) => { cell(p, 'A1').labels = [LABELS.fact, LABELS.calc]; }, /^K3 cell A1: 라벨 칸이 둘 이상/);
});
await check('K4 mutation: changed value / broken evidence path / tampered evidence raw → FAIL', () => {
  const p = clone(pkg0); cell(p, 'A4').value = 2000;
  assert.ok(checkPackage(p, rawS, registry, pkgArgs(fixtureRaw)).some((x) => /K4 cell A4: 원본에서 다시 만든 값과 다름/.test(x)));
  failsWith((p2) => { cell(p2, 'A10').evidence[0].path = 'landProfile.nope'; }, /K4 cell A10: 원본에 경로 없음/);
  failsWith((p2) => { cell(p2, 'A10').evidence[0].raw = 1; }, /K4 cell A10: 원본 값과 다름/);
  failsWith((p2) => { cell(p2, 'A1').evidence = []; }, /K4 cell A1: 근거/);
  failsWith((p2) => { cell(p2, 'A11').value += 1; }, /K4 cell A11: 계산 재현 실패/);
  failsWith((p2) => { cell(p2, 'A17').evidence = []; }, /K4 cell A17: 근거/);
});
await check('fabrication mutation: a value in a 대표 입력 / 현장 확인 cell → FAIL', () => {
  failsWith((p) => { cell(p, 'B1').value = 3_000_000_000; }, /cell B1: 대표 입력 필요 칸에 값이 있음/);
  failsWith((p) => { cell(p, 'D1').display = 'photo.jpg'; }, /cell D1: 현장 확인 필요 칸에 값이 있음/);
  failsWith((p) => { cell(p, 'C13').value = '임차 중'; }, /cell C13: 대표 입력 필요 칸에 값이 있음/);
});
await check('no promotion mutation: humanVerified:true / candidate confirmed / verified connection → FAIL', () => {
  failsWith((p) => { cell(p, 'A1').humanVerified = true; }, /humanVerified/);
  failsWith((p) => { p.classification.rows[0].confirmed = true; }, /후보가 확정으로 바뀜/);
  failsWith((p) => { cell(p, 'A1').connection = 'verified'; }, /connection 'verified'|verified\/confirmed/);
  failsWith((p) => { p.labelCounts[LABELS.fact] = []; }, /labelCounts/);
});

// ===== 5. S2 state-wise schema (§3.2 ①③) =====
await check('S2 not_found → NOT_FOUND stop (BLOCKED, exit path), no sheet', async () => {
  const r = await replayRun({ status: 'not_found', query: QUERY, publicDataConfigured: true });
  assert.equal(r.state, 'NOT_FOUND'); assert.equal(r.verdict, 'BLOCKED');
  assert.ok(!existsSync(path.join(r.dir, '입력표.md')));
});
await check('S2 contract: missing collectedAt / unknown status / non-object → CONTRACT_MISMATCH stop', async () => {
  const m1 = clone(fixtureRaw); delete m1.collectedAt;
  assert.equal((await replayRun(m1)).state, 'CONTRACT_MISMATCH');
  const m2 = clone(fixtureRaw); m2.status = 'weird';
  assert.equal((await replayRun(m2)).state, 'CONTRACT_MISMATCH');
  assert.equal(classifyResponse([]).kind, 'invalid');
  assert.equal(classifyResponse({ status: 'not_found', query: 'x' }).kind, 'invalid', 'not_found needs publicDataConfigured');
});
await check('S2 publicDataConfigured:false (no collectedAt allowed) → 건축HUB·실거래·에너지·업소 NOT_CONNECTED, cells blank', () => {
  const u = clone(fixtureRaw); u.publicDataConfigured = false; delete u.collectedAt;
  assert.equal(classifyResponse(sanitizeRaw(u)).kind, 'unconfigured');
  const p = build(u);
  for (const prov of ['buildingTitle', 'commercialTrades', 'landTrades', 'electricityUsage', 'gasUsage', 'operatingBusinesses']) assert.equal(p.providers[prov].connection, 'NOT_CONNECTED', prov);
  assert.equal(cell(p, 'A5').value, null); assert.equal(cell(p, 'A5').connection, 'NOT_CONNECTED');
  assert.equal(cell(p, 'A5p').value, null, 'calc of a NOT_CONNECTED input stays blank');
  assert.equal(cell(p, 'A4').value, 1423.7, 'VWorld still connected');
});
await check('S2 both core providers fail → BLOCKED_CORE (sheet still written)', async () => {
  const b = clone(fixtureRaw); b.providerStatus.buildingTitle.ok = false; b.providerStatus.vworldLandProfile.ok = false;
  const r = await replayRun(b);
  assert.equal(r.state, 'BLOCKED_CORE'); assert.equal(r.verdict, 'BLOCKED');
  assert.ok(existsSync(path.join(r.dir, '입력표.md')));
});

// ===== 6. S1 gate: stop on multiple / mismatched address candidates (§3.1) =====
await check('S1 replay address resolves by exact road key', () => {
  const g = addressGate(QUERY, base); assert.equal(g.status, 'ADDRESS_RESOLVED'); assert.equal(g.key, '서울 종로구 난계로 233'); assert.equal(g.registerCheck, 'MATCHED');
  assert.equal(addressGate('서울 종로구 숭인동 1433', base).status, 'ADDRESS_RESOLVED', 'lot key also works');
});
await check('S1 mutation: 2 buildingCandidates → NEEDS_HUMAN_CHOICE stop (no sheet)', async () => {
  const m = clone(fixtureRaw); m.buildingCandidates = [m.buildingCandidates[0], { ...m.buildingCandidates[0], dongName: '별동' }];
  const r = await replayRun(m);
  assert.equal(r.state, 'NEEDS_HUMAN_CHOICE'); assert.match(r.log.result.reason, /후보 2건/);
  assert.ok(!existsSync(path.join(r.dir, '입력표.md')));
});
await check('S1 mutation: input ≠ resolved, Kakao ≠ register, 산 지번, other 시군구 → NEEDS_HUMAN_CHOICE', () => {
  assert.equal(addressGate('서울특별시 종로구 난계로 235', base).status, 'NEEDS_HUMAN_CHOICE');
  const k = clone(base); k.address.roadAddress = '서울 종로구 난계로 231'; k.address.officialAddress = k.address.roadAddress;
  assert.equal(addressGate(QUERY, k).status, 'NEEDS_HUMAN_CHOICE');
  const r = clone(base); r.building.roadAddress = '서울특별시 종로구 난계로 231 (숭인동)';
  assert.equal(addressGate(QUERY, r).status, 'NEEDS_HUMAN_CHOICE');
  const m = clone(base); m.address.mountainYn = 'Y';
  assert.equal(addressGate(QUERY, m).status, 'NEEDS_HUMAN_CHOICE');
  assert.equal(addressGate('서울특별시 중구 난계로 233', base).status, 'NEEDS_HUMAN_CHOICE');
  assert.equal(addressGate('숭인동', base).status, 'NEEDS_HUMAN_CHOICE');
  const nb = clone(base); nb.building = null;
  assert.equal(addressGate(QUERY, nb).status, 'NEEDS_HUMAN_CHOICE');
});

// ===== 7. S3 candidate classification (§3.3, §4.2) =====
await check('S3 replay: 12 displayed rows, API matchLevel kept, 3 comparable candidates, all candidate:true/confirmed:false', () => {
  const c = pkg0.classification;
  assert.equal(c.displayedRows, 12); assert.equal(c.comparableCandidates.length, 3);
  assert.equal(c.byMatchLevel.exact_lot, 0);
  assert.ok(c.rows.every((r) => r.candidate === true && r.confirmed === false));
  const r = c.rows.find((x) => x.path === 'market.commercial[1]');
  assert.equal(r.cancelSiblings.length, 1, 'cancel record beside 36.5억');
  assert.equal(c.rows.find((x) => x.path === 'market.land[0]').cancelSiblings.length, 2);
  for (const row of c.rows) assert.equal(row.matchLevel, getRow(row.path).matchLevel);
});
function getRow(p) { const [, type, i] = p.match(/market\.(\w+)\[(\d+)\]/); return base.market[type][Number(i)]; }
await check('S3 mutation: 만원×10000 mismatch → row dropped as CONTRACT_MISMATCH; unknown matchLevel dropped', () => {
  const m = clone(base); m.market.commercial[1].dealAmount = 365000; m.market.land[0].matchLevel = 'same_building';
  const c = classifyTrades(m, providerConnections(m, 'normal'));
  assert.ok(c.dropped.some((d) => d.path === 'market.commercial[1]' && d.reason === 'CONTRACT_MISMATCH'));
  assert.ok(c.dropped.some((d) => d.path === 'market.land[0]' && d.reason === 'UNKNOWN_MATCH_LEVEL'));
  assert.equal(c.displayedRows, 10);
  const u = clone(base); u.market.commercial[0].dealAmountSourceUnit = '원';
  assert.ok(classifyTrades(u, providerConnections(u, 'normal')).dropped.some((d) => d.path === 'market.commercial[0]'));
});
await check('S3 mutation: exact_lot row stays a candidate; label never 공식 사실; sheet never says 같은 건물 매매/확정', async () => {
  const m = clone(fixtureRaw); m.market.land[0].matchLevel = 'exact_lot';
  const r = await replayRun(m);
  const c = r.pkg.classification;
  assert.deepEqual(c.exactLotRows, ['market.land[0]']);
  assert.ok(c.rows.every((x) => x.candidate && !x.confirmed));
  const c12 = cell(r.pkg, 'C12');
  assert.equal(c12.label, LABELS.draft); assert.equal(c12.value, null);
  const md = readFileSync(path.join(r.dir, '입력표.md'), 'utf8');
  assert.ok(!/같은 건물 매매|확정된 거래|확인된 비교거래/.test(md));
});
await check('S3/§4.2 mutation: trades ok:true with 0 rows → UNKNOWN_EMPTY ("0건 또는 조회 실패"), never "거래 없음"; ok:false → NOT_CONNECTED', async () => {
  const m = clone(fixtureRaw); m.market.commercial = []; m.market.land = []; m.market.summary = { totalCandidates: 0, comparableCount: 0, excluded: {}, exactLotCount: 0 };
  const r = await replayRun(m);
  assert.equal(r.pkg.providers.commercialTrades.connection, 'UNKNOWN_EMPTY');
  assert.equal(r.pkg.classification.connection, 'UNKNOWN_EMPTY');
  const md = readFileSync(path.join(r.dir, '입력표.md'), 'utf8');
  assert.match(md, /0건 또는 조회 실패/); assert.ok(!/거래 없음|0건입니다/.test(md));
  const k = clone(base); k.providerStatus.commercialTrades.ok = false; k.providerStatus.landTrades.ok = false;
  assert.equal(classifyTrades(k, providerConnections(k, 'normal')).connection, 'NOT_CONNECTED');
});
await check('§4.2 mutation: energy ok:true with no observed month → UNKNOWN_EMPTY; 업소 ok:true + provider_unavailable → NOT_CONNECTED', () => {
  const m = clone(base); m.usageEvidence.monthly = m.usageEvidence.monthly.map((x) => ({ useYm: x.useYm }));
  assert.equal(providerConnections(m, 'normal').electricityUsage.connection, 'UNKNOWN_EMPTY');
  assert.equal(providerConnections(base, 'normal').electricityUsage.connection, 'OK');
  const b = clone(base); b.operatingBusinessEvidence.state = 'provider_unavailable';
  assert.equal(providerConnections(b, 'normal').operatingBusinesses.connection, 'NOT_CONNECTED');
  const c13 = cell(build(m), 'C13');
  assert.ok(c13.notes.some((x) => /사용 없음 또는 조회 실패/.test(x))); assert.equal(c13.value, null);
  assert.ok(cell(pkg0, 'C13').notes.some((x) => /활동 흔적, 점유 확정 아님/.test(x)));
});

// ===== 8. S4 calculations (§3.4) =====
await check('S4 replay values: A4p 430.67, A5p 1388.08 (app ÷3.3058), A11 16,372,550,000 (A10×A4); app cross-check all same', () => {
  assert.equal(cell(pkg0, 'A4p').value, 430.67); assert.equal(cell(pkg0, 'A5p').value, 1388.08); assert.equal(cell(pkg0, 'A11').value, 16372550000);
  assert.ok(main.pkg.appCrossCheck.length >= 10 && main.pkg.appCrossCheck.every((x) => x.same));
});
await check('S4 mutation: blank / 0 input → result blank, never 0 (DAON-056); register 0 → NO_PUBLIC_RECORD', () => {
  const m = clone(fixtureRaw); m.building.totalFloorAreaSqm = 0; m.building.totalFloorAreaPyeong = 0;
  const p = build(m);
  assert.equal(cell(p, 'A5').connection, 'NO_PUBLIC_RECORD'); assert.equal(cell(p, 'A5').value, null);
  assert.equal(cell(p, 'A5p').value, null); assert.notEqual(cell(p, 'A5p').value, 0);
  const v = clone(fixtureRaw); v.landProfile.officialLandPricePerSqm = null;
  assert.equal(cell(build(v), 'A11').value, null);
  assert.equal(cell(pkg0, 'B7').value, null); assert.equal(cell(pkg0, 'B7').connection, 'AWAITING_INPUT');
  const g = clone(fixtureRaw); g.building.basementFloors = 0;
  assert.equal(cell(build(g), 'A8').display, '지상 6층', 'basement 0 is not printed as 지하 0층');
});
await check('S4 mutation: API value ≠ computed / app value ≠ cell → CONFLICT, label lowered to 초안(conflict)', () => {
  const m = clone(fixtureRaw); m.landProfile.estimatedOfficialLandValue = 16000000000;
  const a11 = cell(build(m), 'A11');
  assert.equal(a11.connection, 'CONFLICT'); assert.equal(a11.label, LABELS.draft); assert.equal(a11.draftKind, 'conflict');
  const p = build(fixtureRaw, { appPatch: { zoning: '준주거지역' } });
  assert.equal(cell(p, 'A15').connection, 'CONFLICT'); assert.equal(cell(p, 'A15').label, LABELS.draft);
  const t = clone(fixtureRaw); t.building.landAreaSqm = 1500; t.building.unrecordedFields = t.building.unrecordedFields.filter((k) => k !== 'landAreaSqm');
  assert.equal(cell(build(t), 'A4').connection, 'CONFLICT');
});
await check('S4 mutation: 총괄표제부(fieldSources) value → 초안(recap_candidate), not used as a calc input', () => {
  const m = clone(fixtureRaw);
  m.building.totalFloorAreaSqm = 4700; m.building.fieldSources = { totalFloorAreaSqm: '총괄표제부' };
  m.building.recapTitle = { rawPk: 1, titleOnly: { totalFloorAreaSqm: null, unrecordedFields: [...m.building.unrecordedFields, 'totalFloorAreaSqm'] } };
  const p = build(m);
  assert.equal(cell(p, 'A5').label, LABELS.draft); assert.equal(cell(p, 'A5').draftKind, 'recap_candidate');
  assert.equal(cell(p, 'A5p').value, null, 'recap value is not a calc input');
  assert.deepEqual(checkPackage(p, sanitizeRaw(m), registry, pkgArgs(m)), []);
});

// ===== 9. S6 C10 risks / drafts off / labels =====
await check('C10: every 포함/저촉 row kept with raw wording, 가축사육제한구역 flagged 뺄지 검토, zoning rows excluded with reason', () => {
  const c10 = cell(pkg0, 'C10');
  const names = c10.value.map((l) => l.name);
  assert.ok(names.includes('가축사육제한구역') && c10.value.find((l) => l.name === '가축사육제한구역').reviewFlag === '뺄지 검토');
  assert.equal(c10.value.find((l) => l.name === '토지거래계약에관한허가구역').count, 3);
  assert.ok(c10.excludedRows.some((r) => r.name === '도시지역') && c10.excludedRows.some((r) => r.name === '일반상업지역'));
  // mutation: drop the review flag → K11 C10 intended diff must fail
  const p = clone(main.pkg); for (const l of cell(p, 'C10').value) delete l.reviewFlag;
  assert.equal(checkK11(p, expected).pass, false);
});
await check('P0 package shape (buildPackage without drafts:true): C1–C9, C11, C12 blank (DRAFT_DEFERRED_P1), no sentence generated', () => {
  for (const id of ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C11', 'C12']) {
    const c = cell(pkg0, id); assert.equal(c.value, null, id); assert.equal(c.connection, 'DRAFT_DEFERRED_P1', id); assert.equal(c.label, LABELS.draft, id);
  }
  assert.match(cell(pkg0, 'C12').recommendation, /넣지 않음 권고/);
});
await check('labels per cell: A17/A18 Kakao → 초안(external_unverified); B6 analysis default; owner/field cells blank', () => {
  assert.equal(cell(pkg0, 'A17').draftKind, 'external_unverified'); assert.equal(cell(pkg0, 'A18').draftKind, 'external_unverified');
  assert.equal(cell(pkg0, 'B6').value, 'analysis');
  for (const c of pkg0.cells.filter((x) => [LABELS.owner, LABELS.field].includes(x.label))) assert.equal(c.value, null, c.id);
  assert.ok(pkg0.cells.every((c) => c.humanVerified === false));
});
await check('K11 mutation: change a raw fact (지목) → K11 FAIL', () => {
  const m = clone(fixtureRaw); m.landProfile.landCategory = '전';
  assert.equal(checkK11(build(m), expected).pass, false);
  const m2 = clone(fixtureRaw); m2.landProfile.raw.useRows = m2.landProfile.raw.useRows.filter((r) => r.prposAreaDstrcCodeNm !== '건축선');
  assert.equal(checkK11(build(m2), expected).pass, false, 'a missing sheet risk row must fail');
});
await check('Bangbae 815-11 (isBangbae81511 from the app) → photo cells note 실내 사진 금지', async () => {
  const m = clone(fixtureRaw);
  m.address.lotAddress = '서울 서초구 방배동 815-11'; m.address.roadAddress = '서울 서초구 동광로18길 7'; m.address.officialAddress = m.address.roadAddress;
  m.building.lotAddress = '서울특별시 서초구 방배동 815-11번지'; m.building.roadAddress = '서울특별시 서초구 동광로18길 7 (방배동)';
  m.buildingCandidates = [m.building];
  const r = await replayRun(m, '서울특별시 서초구 동광로18길 7');
  assert.equal(r.state, 'WARNINGS_READY');
  assert.ok(cell(r.pkg, 'D2').notes.some((x) => /실내 사진 금지/.test(x)));
  assert.ok(!cell(pkg0, 'D2').notes.some((x) => /실내 사진 금지/.test(x)));
});

// ===== 10. run folder / mode / live / secrets =====
await check('usage: no mode, both modes, empty address → UsageError; run dir inside repo or non-empty → refused', async () => {
  await assert.rejects(runAgent({ query: QUERY, out: outDir() }), UsageError);
  await assert.rejects(runAgent({ query: QUERY, replay: FIXTURE, live: true, out: outDir() }), UsageError);
  await assert.rejects(runAgent({ query: ' ', replay: FIXTURE, out: outDir() }), UsageError);
  await assert.rejects(runAgent({ query: QUERY, replay: FIXTURE, out: path.join(REPO_ROOT, 'tmp-run') }), /저장소 안/);
  await assert.rejects(runAgent({ query: QUERY, replay: FIXTURE, out: main.dir }), /비어 있지 않습니다/);
  await assert.rejects(runAgent({ query: QUERY, replay: FIXTURE, runRoot: '' }), /DAON_RUN_ROOT/);
  assert.ok(!existsSync(path.join(REPO_ROOT, 'tmp-run')));
});
await check('DAON_RUN_ROOT default: <root>/<YYYYMMDD-HHmm>-<slug>/', async () => {
  const root = path.join(TMP, 'root');
  const r = await runAgent({ query: QUERY, replay: FIXTURE, runRoot: root, commit: 'guard0000000', now: () => new Date('2026-12-26T01:02:00Z') });
  assert.equal(path.basename(r.dir), '20261226-1002-서울특별시-종로구-난계로-233');
});
await check('live: only https production host + /api/property-discovery GET; other hosts refused before any request', async () => {
  const u = buildLiveUrl(QUERY);
  assert.equal(u.hostname, ALLOWED_HOSTS[0]); assert.equal(u.pathname, '/api/property-discovery'); assert.equal(u.searchParams.get('query'), QUERY);
  for (const bad of ['https://evil.example.com', 'http://real-estate-report-lime.vercel.app', 'https://real-estate-report-lime.vercel.app:8443', 'https://x@real-estate-report-lime.vercel.app']) assert.throws(() => buildLiveUrl(QUERY, bad), /허용 호스트/);
  // stubbed fetch: GET, Accept only, one retry on 5xx, no retry on 4xx
  const calls = [];
  const fake = async (url, init) => { calls.push({ url: String(url), init }); return calls.length === 1 ? { status: 503, ok: false } : { status: 200, ok: true, json: async () => ({ status: 'not_found', query: QUERY, publicDataConfigured: true }) }; };
  const res = await fetchDiscoveryLive(QUERY, { fetchImpl: fake });
  assert.equal(res.attempts, 2); assert.equal(calls[0].init.method, 'GET'); assert.deepEqual(Object.keys(calls[0].init.headers), ['Accept']);
  let c4 = 0;
  await assert.rejects(fetchDiscoveryLive(QUERY, { fetchImpl: async () => { c4 += 1; return { status: 403, ok: false }; } }), /HTTP 403/);
  assert.equal(c4, 1);
  assert.equal(fetchCalls, 0, 'the guard never reached the real fetch');
});
await check('secret scan: clean replay PASS; injected serviceKey= / KakaoAK / env sentinel → hit', () => {
  assert.equal(main.log.secretScan.status, 'PASS');
  assert.ok(scanSecrets('https://x?serviceKey=abc').length); assert.ok(scanSecrets('Authorization: KakaoAK 123').length);
  assert.ok(scanSecrets('...0123456789abcdef...', ['0123456789abcdef']).length);
  assert.equal(scanSecrets(readFileSync(path.join(main.dir, 'raw/discovery.json'), 'utf8')).length, 0);
});

// ===== 11. independent review findings (2026-12-26) — each with a mutation =====
await check('R1 address: input needs 시도+시군구; other 시도 / missing 시군구 / different 구 of the same 시 → NEEDS_HUMAN_CHOICE', () => {
  assert.equal(addressGate('난계로 233', base).status, 'NEEDS_HUMAN_CHOICE');
  assert.equal(addressGate('종로구 난계로 233', base).status, 'NEEDS_HUMAN_CHOICE');
  assert.equal(addressGate('부산 종로구 난계로 233', base).status, 'NEEDS_HUMAN_CHOICE');
  assert.equal(addressGate('서울시 종로구 난계로 233', base).status, 'ADDRESS_RESOLVED');
  assert.equal(addressKeys('경기도 성남시 분당구 판교역로 1').sigungu, '성남시 분당구');
  const m = clone(base);
  m.address.roadAddress = '경기 성남시 수정구 판교역로 1'; m.address.officialAddress = m.address.roadAddress;
  m.building.roadAddress = '경기도 성남시 수정구 판교역로 1';
  assert.equal(addressGate('경기도 성남시 분당구 판교역로 1', m).status, 'NEEDS_HUMAN_CHOICE');
  assert.equal(addressGate('경기도 성남시 수정구 판교역로 1', m).status, 'ADDRESS_RESOLVED');
});
await check('R2 zoning: an overlay in primaryUseZone never becomes A15 and stays a C10 risk row', () => {
  const m = clone(fixtureRaw); m.landProfile.primaryUseZone = '대공방어협조구역(위탁고도:54-236m)';
  const p = build(m);
  assert.equal(cell(p, 'A15').value, '일반상업지역', 'falls back to 토지특성 prposArea1Nm');
  assert.ok(cell(p, 'C10').value.some((l) => l.name === '대공방어협조구역(위탁고도:54-236m)'));
  const n = clone(m); n.landProfile.raw.characteristic.prposArea1Nm = '';
  assert.equal(cell(build(n), 'A15').value, null);
  // tampered package: overlay written into A15 → independent check FAIL
  failsWith((x) => { cell(x, 'A15').value = '대공방어협조구역(위탁고도:54-236m)'; cell(x, 'A15').display = cell(x, 'A15').value; }, /independent A15/);
});
await check('R3 A12: no price row → A12 blank (no calendar-year fallback); date is the price row date', () => {
  const m = clone(fixtureRaw); m.landProfile.officialLandPricePerSqm = null; m.landProfile.estimatedOfficialLandValue = null; delete m.landProfile.raw.price;
  const p = build(m);
  assert.equal(cell(p, 'A10').value, null); assert.equal(cell(p, 'A12').value, null); assert.equal(m.landProfile.standardYear, '2026');
  assert.match(cell(pkg0, 'A12').sourceDate, /갱신 2026-05-21/);
  assert.match(cell(pkg0, 'A13').sourceDate, /2026년 기준, 갱신 2026-05-12/);
});
await check('R4 UNKNOWN_EMPTY trades: sheet prints no counts (후보 0건 / 같은 지번 0건) and B4 drops the 0건 < 5건 note', async () => {
  const m = clone(fixtureRaw); m.market.commercial = []; m.market.land = []; m.market.summary = { totalCandidates: 0, comparableCount: 0, excluded: {}, exactLotCount: 0 };
  m.priceEstimate.note = '비교거래 부족(0건 < 5건) — 추정하지 않음';
  const r = await replayRun(m);
  const md = readFileSync(path.join(r.dir, '입력표.md'), 'utf8');
  assert.ok(!/후보 0건|같은 지번 0건|0건 < 5건|0행/.test(md), md.match(/후보 0건|같은 지번 0건|0건 < 5건|0행/)?.[0]);
  assert.ok(cell(r.pkg, 'B4').notes.some((x) => /참고하지 않음/.test(x)));
});
await check('R5 independent check: registry A17 relabelled 공식 사실 / value not equal to raw → FAIL without the rebuild', () => {
  const reg = clone(registry); reg.fields.find((d) => d.id === 'A17').defaultLabel = LABELS.fact;
  const p = buildPackage({ ...pkgArgs(fixtureRaw), registry: reg });
  assert.ok(checkPackage(p, rawS, reg).some((x) => /independent A17/.test(x)));
  failsWith((x) => { cell(x, 'A6').value = '철골구조'; }, /independent A6: 값이 원본 필드와 다름/);
  failsWith((x) => { cell(x, 'C10').value[0].name = '없는구역'; }, /independent C10/);
  failsWith((x) => { cell(x, 'A1').evidence = [{ path: 'address.officialAddress', raw: rawS.address.officialAddress }]; }, /independent A1/);
});
await check('R6 recorded 표제부 values (건폐율·용적률·주차·승강기) become 공식 사실 instead of a silent blank', () => {
  const m = clone(fixtureRaw);
  m.building.buildingCoverageRate = 59.8; m.building.elevatorCount = 2;
  m.building.unrecordedFields = m.building.unrecordedFields.filter((k) => !['buildingCoverageRate', 'elevatorCount'].includes(k));
  const p = build(m);
  assert.equal(cell(p, 'E2').label, LABELS.fact); assert.equal(cell(p, 'E2').value, 59.8);
  assert.equal(cell(p, 'E6').label, LABELS.fact); assert.equal(cell(p, 'E6').value, 2);
  assert.equal(cell(p, 'E3').value, null);
  assert.ok(!cell(p, 'C10').value.find((l) => l.kind === 'register_unrecorded').text.includes('건폐율'));
  assert.deepEqual(checkPackage(p, sanitizeRaw(m), registry, pkgArgs(m)), []);
});
await check('R7 land-use plan: ok but 0 rows → C10 UNKNOWN_EMPTY with a note (not a clean 공식 사실)', () => {
  const m = clone(fixtureRaw); m.landProfile.raw.useRows = [];
  const c10 = cell(build(m), 'C10');
  assert.equal(c10.connection, 'UNKNOWN_EMPTY'); assert.ok(c10.notes.some((x) => /확인하지 못한/.test(x)));
});
const realisticUnconfigured = () => {
  const u = clone(fixtureRaw);
  Object.assign(u, { status: 'partial', publicDataConfigured: false, building: null, floors: [], market: { commercial: [], land: [] }, buildingCandidates: undefined,
    usageEvidence: { state: 'not_configured', positiveMonths: 0, monthly: [] }, operatingBusinessEvidence: { state: 'not_configured', sameAddress: [], nearby: [] },
    providerStatus: { vworldLandProfile: { ok: true }, nearestStation: { ok: true } } });
  delete u.collectedAt; delete u.buildingCandidates; delete u.priceEstimate; delete u.landUseZones; delete u.propertyType;
  return u;
};
await check('R8 realistic publicDataConfigured:false (building:null) → sheet with register check NOT_CONNECTED; realistic both-core failure → BLOCKED_CORE sheet', async () => {
  const r = await replayRun(realisticUnconfigured());
  assert.equal(r.state, 'WARNINGS_READY'); assert.equal(r.pkg.address.registerCheck, 'NOT_CONNECTED');
  assert.match(readFileSync(path.join(r.dir, '입력표.md'), 'utf8'), /건축물대장 미연결/);
  assert.equal(cell(r.pkg, 'A1').connection, 'NOT_CONNECTED'); assert.equal(cell(r.pkg, 'A4').value, 1423.7);
  const b = clone(fixtureRaw);
  Object.assign(b, { status: 'partial', building: null, buildingCandidates: [], floors: [], landProfile: null });
  b.providerStatus.buildingTitle = { ok: false, error: 'HTTP 500' }; b.providerStatus.vworldLandProfile = { ok: false, error: 'timeout' };
  const r2 = await replayRun(b);
  assert.equal(r2.state, 'BLOCKED_CORE'); assert.equal(r2.verdict, 'BLOCKED'); assert.ok(existsSync(path.join(r2.dir, '입력표.md')));
});
await check('R9 live failure → ABORTED with state.json, run-log and BLOCKED tail line (stubbed fetch, no real request)', async () => {
  const r = await runAgent({ query: QUERY, live: true, out: outDir(), commit: 'guard0000000', fetchImpl: async () => { throw new Error('ECONNRESET'); } });
  assert.equal(r.state, 'ABORTED'); assert.equal(r.verdict, 'BLOCKED');
  assert.equal(r.tailLine, 'REPORT-AGENT [다온] DAON mode=live verdict=BLOCKED code=guard00');
  for (const f of ['state.json', 'run-log.json']) assert.ok(existsSync(path.join(r.dir, f)), f);
  assert.equal(fetchCalls, 0);
});
await check('R10 one trade provider failed, the other has rows → PARTIAL, per-provider status, no counts printed', async () => {
  const m = clone(fixtureRaw); m.providerStatus.commercialTrades = { ok: false, error: 'HTTP 500' }; m.market.commercial = [];
  const r = await replayRun(m);
  assert.equal(r.pkg.classification.connection, 'PARTIAL');
  const md = readFileSync(path.join(r.dir, '입력표.md'), 'utf8');
  assert.match(md, /상업업무용 NOT_CONNECTED · 토지 OK/); assert.ok(!/API 전체 요약/.test(md));
});
await check('R12–R14 A5 floor-sum note; A11 earliest 기준일; title-only land area without API land value → no false FAIL', () => {
  assert.ok(cell(pkg0, 'A5').notes.includes('층별개요 14줄 합계 4,683.87㎡, 연면적과 차이 95.17㎡'));
  assert.ok(cell(pkg0, 'A5').notes.includes('옥탑 줄 합계 95.17㎡(차이와 같음)'));
  assert.match(cell(pkg0, 'A11').sourceDate, /^기준일 2026-04-30/);
  const m = clone(fixtureRaw); m.building.landAreaSqm = 1423.7; m.building.unrecordedFields = m.building.unrecordedFields.filter((k) => k !== 'landAreaSqm');
  m.landProfile.landAreaSqm = null; delete m.landProfile.estimatedOfficialLandValue;
  const p = build(m);
  assert.equal(cell(p, 'A11').value, 16372550000);
  assert.deepEqual(checkPackage(p, sanitizeRaw(m), registry, pkgArgs(m)), []);
});
await check('R15 run dir through a symlink into the repo → refused', async () => {
  const link = path.join(TMP, 'repo-link');
  symlinkSync(REPO_ROOT, link);
  await assert.rejects(runAgent({ query: QUERY, replay: FIXTURE, out: path.join(link, 'tmp-run-x') }), /저장소 안/);
  assert.ok(!existsSync(path.join(REPO_ROOT, 'tmp-run-x')));
});
await check('R16 run-log itself is secret-scanned (env sentinel in the log → FAIL + QUARANTINE)', async () => {
  const sentinel = 'SENTINELVALUE0123456789';
  const r = await runAgent({ query: `${QUERY} ${sentinel}`, replay: FIXTURE, out: outDir(), commit: 'guard0000000', sentinels: [sentinel] });
  assert.equal(r.log.secretScan.status, 'FAIL'); assert.equal(r.verdict, 'FAIL');
  assert.ok(existsSync(path.join(r.dir, 'QUARANTINE')));
  assert.ok(r.log.secretScan.hits.some((h) => h.startsWith('run-log.json')));
});
await check('R18 live package sheet says 운영 GET 1회, not 재생; R19 fixture holds no business/POI names', () => {
  const p = build(fixtureRaw, { mode: 'live' });
  const md = renderFillSheet(p, { registry, runInfo: { commit: 'x' } });
  assert.match(md, /운영 GET 1회/); assert.ok(!/저장 응답 재생/.test(md)); assert.match(md, /LIVE_READ\/UNVERIFIED/);
  const text = readFileSync(FIXTURE, 'utf8');
  assert.ok(!/businessName|placeName/.test(text));
  assert.equal(fixtureRaw.operatingBusinessEvidence.nearby.length, 0); assert.ok(fixtureRaw.operatingBusinessEvidence.nearbyCount > 0);
});

// ===== 12. static: no forbidden code paths in the agent =====
await check('static: no DB/IndexedDB/verify/markReady/publish/model/Supabase paths; network only in live.mjs; import allowlist; no workflow runs the agent', () => {
  const dir = path.join(REPO_ROOT, 'scripts/lib/report-draft');
  const files = [...readdirSync(dir).map((f) => path.join(dir, f)), path.join(REPO_ROOT, 'scripts/report-draft-agent.mjs')];
  const forbidden = /markReady|decideVerificationCandidate|createVerificationCandidate|persist\(|@supabase|supabase\.from|createClient\(|indexedDB|from ['"]idb['"]|localBackupService|publish\w*\(|anthropic|openai|api\.anthropic|workers\.ai|env\.AI|AI\.run|generativelanguage|ollama|XMLHttpRequest|WebSocket/i;
  const allowedImports = new Set(['node:crypto', 'node:fs', 'node:path', 'node:url', 'node:child_process', './core.mjs', './check.mjs', './sheet.mjs', './live.mjs', '../ts-module-loader.mjs', './lib/report-draft/run.mjs', './drafts.mjs', './forbidden.mjs', './fixtures.mjs', './warnings.mjs', './render-checks.mjs']);
  for (const file of files) {
    const text = readFileSync(file, 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
    const hit = text.match(forbidden); assert.ok(!hit, `${path.basename(file)}: ${hit?.[0]}`);
    for (const m of text.matchAll(/(?:from\s+|import\s*\(\s*)['"]([^'"]+)['"]/g)) assert.ok(allowedImports.has(m[1]), `${path.basename(file)}: import ${m[1]} not allowed`);
    if (!file.endsWith('live.mjs')) {
      const scrubbed = text.replace(/fetchDiscoveryLive|fetchImpl/g, '');
      assert.ok(!/\bfetch\b|https?:\/\//.test(scrubbed), `${path.basename(file)}: network outside live.mjs`);
    }
  }
  const live = readFileSync(path.join(dir, 'live.mjs'), 'utf8');
  assert.equal((live.match(/fetchImpl\(/g) || []).length, 1, 'one fetch call site');
  assert.match(live, /method: 'GET'/);
  const wf = path.join(REPO_ROOT, '.github/workflows');
  if (existsSync(wf)) for (const f of readdirSync(wf)) assert.ok(!/report-draft-agent|validate-report-agent-p0/.test(readFileSync(path.join(wf, f), 'utf8')), `workflow ${f} runs the agent`);
  const cli = readFileSync(path.join(REPO_ROOT, 'scripts/report-draft-agent.mjs'), 'utf8');
  assert.match(cli, /live: argv\.includes\('--live'\)/, 'live mode only from the explicit --live flag');
});

rmSync(TMP, { recursive: true, force: true });
const failed = results.filter((r) => r.status === 'FAIL');
const skipped = results.filter((r) => r.status === 'SKIP');
const passed = results.filter((r) => r.status === 'PASS');
console.log(`\nreport-draft agent P0 guard: ${passed.length}/${results.length} PASS${skipped.length ? `, ${skipped.length} SKIP` : ''}${failed.length ? `, ${failed.length} FAIL` : ''}`);
if (failed.length) process.exit(1);
