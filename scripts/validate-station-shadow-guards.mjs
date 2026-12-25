// 역 거리 shadow guards (카카오 대체 설계 v0.4 §2·§3·§6, station-dataset-review.md 권장안 A, 2026-12-25).
// Code-only: no dataset download, no network, no DB. Fixtures under tests/fixtures/station are SAMPLE (fake names/coords).
//  1. Flags default off (server env STATION_SHADOW_ENABLED, client STATION_SHADOW_ENABLED, shadow store).
//  2. No STATION_DATASET_PATH → NOT_CONNECTED "데이터 미연결"; flag off → no file read.
//  3. File loader: CSV/XLSX, required columns, WGS84 bounds check (rows outside dropped and counted), CRS-suspect file refused.
//  4. Haversine nearest-N with name, line, metres, source, 기준연도.
//  5. Path ②: origin coordinates only from an allowed public source; VWorld / commercial / unknown / missing → reason code,
//     no file read, no value; the shadow store refuses distances derived from forbidden providers.
//  6. No commercial map API reference and no network in the new code; no write outside the shadow store; contextFor,
//     snapshot freshness and markReady unchanged.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import XLSX from 'xlsx';
import { importTs } from './lib/ts-module-loader.mjs';

let passed = 0;
const check = async (label, fn) => { await fn(); passed += 1; console.log(`PASS ${label}`); };
const read = (path) => readFileSync(path, 'utf8');
const codeOnly = (path) => path.endsWith('.ts')
  ? ts.transpileModule(read(path), { compilerOptions: { removeComments: true, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
  : read(path).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/ \/\/ .*$/gm, '');
const walk = (dir) => readdirSync(dir).flatMap((name) => { const path = join(dir, name); return statSync(path).isDirectory() ? walk(path) : /\.(ts|tsx|mjs|js)$/.test(name) ? [path] : []; });
const FIX = 'tests/fixtures/station';
const SERVER = 'api/_lib/stationDataset.mjs';
const CLIENT = 'src/domain/addressResolutionShadow/stationShadow.ts';
const COMMERCIAL = /kakao|daum\b|naver|google|\btmap/i; // map/geocoding providers that are not the public station file

// No network at all while these checks run.
const realFetch = globalThis.fetch;
globalThis.fetch = async (input) => { throw new Error(`역 거리 검사 중 네트워크 요청: ${String(input)}`); };

const station = await import(`../${SERVER}`);
const shadowStore = await importTs('src/domain/addressResolutionShadow/shadowStore.ts');
const stationShadow = await importTs(CLIENT);

const ORIGIN = Object.freeze({ latitude: 35.0, longitude: 128.0, provider: 'juso-coordinate' });
const ON = (path = `${FIX}/sample-stations-clean.csv`) => ({ STATION_SHADOW_ENABLED: '1', STATION_DATASET_PATH: path });
const spyFs = () => {
  const reads = [];
  return { reads, readFileImpl: async (path) => { reads.push(path); return readFileSync(path); }, statImpl: async (path) => { reads.push(`stat:${path}`); return statSync(path); } };
};
const resolve = async (env, origin = ORIGIN, n = 3) => {
  station.clearStationDatasetCache();
  const fs = spyFs();
  const result = await station.resolveNearestStations({ origin, n, env, ...fs, now: () => '2026-12-25T00:00:00Z' });
  return { result, reads: fs.reads };
};

// ---------------------------------------------------------------- 1. flags
await check('플래그 기본 꺼짐: 서버 env·클라이언트 상수·shadow 저장소', () => {
  assert.equal(station.stationShadowEnabled({}), false);
  assert.equal(station.stationShadowEnabled({ STATION_SHADOW_ENABLED: 'true' }), false, '정확히 "1"만 켬');
  assert.equal(station.stationShadowEnabled({ STATION_SHADOW_ENABLED: '1' }), true);
  assert.equal(stationShadow.STATION_SHADOW_ENABLED, false, '클라이언트 플래그가 기본 켜짐');
  assert.equal(shadowStore.ADDRESS_RESOLUTION_SHADOW_ENABLED, false, 'shadow 저장소가 기본 켜짐');
  assert.equal(shadowStore.addressResolutionShadowStore.enabled, false);
  assert.doesNotMatch(codeOnly(CLIENT), /import\.meta\.env|process\.env/, '클라이언트 플래그를 환경변수로 켤 수 없음');
  for (const file of ['.env.example', 'vercel.json', 'scripts/production.mjs', 'server/env.mjs', 'server/proxy.mjs', 'Dockerfile', '.github/workflows/validate.yml']) {
    if (existsSync(file)) assert.doesNotMatch(read(file), /STATION_SHADOW_ENABLED\s*[=:]\s*['"]?1/, `${file}에서 플래그를 켬`);
  }
  assert.deepEqual([...stationShadow.STATION_ORIGIN_ALLOWED], [...station.ALLOWED_ORIGIN_PROVIDERS], '서버·클라이언트 허용 출처 목록 불일치');
  assert.deepEqual([...shadowStore.STATION_DISTANCE_ORIGIN_PROVIDERS], [...station.ALLOWED_ORIGIN_PROVIDERS], '서버·shadow 저장소 허용 출처 목록 불일치');
});
await check('플래그 꺼짐 → DISABLED, 경로가 있어도 파일을 읽지 않음', async () => {
  const { result, reads } = await resolve({ STATION_DATASET_PATH: `${FIX}/sample-stations.csv` });
  assert.equal(result.state, 'DISABLED'); assert.deepEqual(result.stations, []); assert.equal(reads.length, 0);
});

// ---------------------------------------------------------------- 2. not connected
await check('STATION_DATASET_PATH 없음 → NOT_CONNECTED "데이터 미연결", 읽기 0회', async () => {
  for (const env of [{ STATION_SHADOW_ENABLED: '1' }, { STATION_SHADOW_ENABLED: '1', STATION_DATASET_PATH: '   ' }]) {
    const { result, reads } = await resolve(env);
    assert.equal(result.state, 'NOT_CONNECTED'); assert.equal(result.label, '데이터 미연결');
    assert.deepEqual(result.stations, []); assert.equal(reads.length, 0);
  }
  assert.equal((await resolve(ON(`${FIX}/does-not-exist.csv`))).result.state, 'ERROR', '없는 파일은 ERROR(값 없음)');
  const dir = mkdtempSync(join(tmpdir(), 'daon-station-'));
  try {
    const path = join(dir, 'sample-euc-kr.csv');
    writeFileSync(path, Buffer.from([0xbf, 0xaa, 0xbb, 0xe7, 0xb8, 0xed, 0x0a])); // "역사명" in EUC-KR bytes
    const { result } = await resolve(ON(path));
    assert.deepEqual([result.state, result.errorCode, result.stations], ['ERROR', 'FILE_NOT_PARSEABLE', []], 'UTF-8 아닌 CSV는 깨진 헤더 대신 오류');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
await check('경로 이름은 서버 전용: 브라우저 코드(src)에 STATION_DATASET_PATH 없음', () => {
  assert.deepEqual(walk('src').filter((file) => /STATION_DATASET_PATH/.test(read(file))), []);
});

// ---------------------------------------------------------------- 3. loader
await check('모든 fixture는 SAMPLE: 가짜 역명·README 표기', () => {
  assert.match(read(`${FIX}/README.md`), /^# SAMPLE/);
  for (const name of readdirSync(FIX).filter((file) => file.endsWith('.csv'))) {
    assert.match(name, /^sample-/, name);
    const wb = XLSX.read(readFileSync(`${FIX}/${name}`, 'utf8').replace(/^\uFEFF/, ''), { type: 'string' });
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
    assert.ok(rows.length > 0, name);
    for (const row of rows) assert.match(String(row['역사명']), /^SAMPLE-가상역-/, `${name}: 실제처럼 보이는 역명`);
  }
});
await check('CSV 적재: 범위 밖(위도 33–39·경도 124–132) 행은 버리고 개수 기록, 빈 좌표도 버림 → OK_WITH_DROPPED_ROWS(경고)', async () => {
  const { result, reads } = await resolve(ON(`${FIX}/sample-stations.csv`), ORIGIN, 10);
  assert.equal(result.state, 'OK_WITH_DROPPED_ROWS', '버린 행이 있으면 깨끗한 OK로 보이면 안 됨');
  assert.deepEqual(result.counts, { rows: 8, kept: 5, droppedOutOfBounds: 2, droppedInvalid: 1 });
  assert.deepEqual(result.warnings, ['DROPPED_OUT_OF_BOUNDS:2', 'DROPPED_INVALID:1']);
  assert.ok(reads.length >= 1);
  assert.ok(result.stations.every((item) => !/범위밖|빈좌표/.test(item.name)));
  assert.equal(result.stations.length, 5);
});
await check('WGS84 확인 실패(대부분 TM 값) → COORDINATE_SYSTEM_SUSPECT, 역 0건', async () => {
  const { result } = await resolve(ON(`${FIX}/sample-stations-tm.csv`));
  assert.equal(result.state, 'COORDINATE_SYSTEM_SUSPECT'); assert.deepEqual(result.stations, []);
  assert.equal(result.counts.droppedOutOfBounds, 3);
});
await check('필수 컬럼 없음 → CONTRACT_MISMATCH, 역 0건', async () => {
  const { result } = await resolve(ON(`${FIX}/sample-stations-bad-header.csv`));
  assert.equal(result.state, 'CONTRACT_MISMATCH'); assert.deepEqual(result.stations, []);
  assert.deepEqual(result.missingColumns, ['역위도', '역경도']);
});
await check('XLSX 적재(임시 SAMPLE 파일, 날짜 셀 포함)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'daon-station-'));
  try {
    const sheet = XLSX.utils.aoa_to_sheet([
      ['역번호', '역사명', '노선명', '역위도', '역경도', '운영기관명', '데이터기준일자'],
      ['X1', 'SAMPLE-가상역-X', 'SAMPLE-가상선-X', 35.0, 128.002, 'SAMPLE-가상운영기관', new Date(Date.UTC(2099, 0, 1))],
      ['X2', 'SAMPLE-가상역-Y', 'SAMPLE-가상선-X', '35.0200', '128.0000', 'SAMPLE-가상운영기관', '20990101'],
    ], { cellDates: true });
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, sheet, 'SAMPLE');
    const path = join(dir, 'sample-stations.xlsx');
    writeFileSync(path, XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
    const { result } = await resolve(ON(path), ORIGIN, 2);
    assert.equal(result.state, 'OK');
    assert.deepEqual(result.stations.map((item) => [item.name, item.basisDate, item.basisYear]), [['SAMPLE-가상역-X', '2099-01-01', 2099], ['SAMPLE-가상역-Y', '2099-01-01', 2099]]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
await check('정규화: 날짜 형식 오류·NaN 행은 버림(추정하지 않음)', () => {
  const base = { 역사명: 'SAMPLE-가상역-Z', 노선명: 'SAMPLE-가상선-Z', 역위도: '35.0', 역경도: '128.0', 데이터기준일자: '2099-01-01' };
  const out = station.normalizeStationRows([base, { ...base, 데이터기준일자: '미상' }, { ...base, 역위도: 'abc' }, { ...base, 노선명: '' }]);
  assert.equal(out.state, 'CONTRACT_MISMATCH', '절반 미만만 남으면 파일 전체 거부(좌표계 문제로 부르지 않음)');
  assert.equal(out.reason, 'INVALID_ROWS_MAJORITY'); assert.deepEqual(out.stations, []);
  assert.deepEqual(out.counts, { rows: 4, kept: 1, droppedOutOfBounds: 0, droppedInvalid: 3 });
});
await check('COORDINATE_SYSTEM_SUSPECT 비율은 범위 밖 행만 센다(날짜·이름 오류 행은 좌표계 근거 아님)', () => {
  const base = { 역사명: 'SAMPLE-가상역-Z', 노선명: 'SAMPLE-가상선-Z', 역위도: '35.0', 역경도: '128.0', 데이터기준일자: '2099-01-01' };
  // 3 good + 2 bad-date (40% invalid, below the date threshold) + 0 out of bounds → not a CRS problem.
  const fewBad = station.normalizeStationRows([base, base, base, { ...base, 데이터기준일자: '2099.01.01' }, { ...base, 데이터기준일자: '2099.01.02' }]);
  assert.equal(fewBad.state, 'OK_WITH_DROPPED_ROWS'); assert.equal(fewBad.counts.droppedInvalid, 2);
  // 2 good + 1 out of bounds + 2 invalid names: kept 2 of 3 parsed → not a CRS problem (old rule called it suspect);
  // still refused whole because most rows are unusable, but as CONTRACT_MISMATCH / INVALID_ROWS_MAJORITY.
  const mixed = station.normalizeStationRows([base, base, { ...base, 역위도: '450000.0' }, { ...base, 역사명: '' }, { ...base, 노선명: '' }]);
  assert.equal(mixed.state, 'CONTRACT_MISMATCH', '이름 누락 행이 좌표계 의심 비율을 끌어올리면 안 됨');
  assert.equal(mixed.reason, 'INVALID_ROWS_MAJORITY'); assert.deepEqual(mixed.stations, []);
  assert.deepEqual(mixed.counts, { rows: 5, kept: 2, droppedOutOfBounds: 1, droppedInvalid: 2 });
  // 4 good + 1 out of bounds + 1 blank name → kept 4 of 6: OK_WITH_DROPPED_ROWS (both drop kinds counted, file kept).
  const minor = station.normalizeStationRows([base, base, base, base, { ...base, 역경도: '200.0' }, { ...base, 역사명: '' }]);
  assert.equal(minor.state, 'OK_WITH_DROPPED_ROWS'); assert.deepEqual(minor.warnings, ['DROPPED_OUT_OF_BOUNDS:1', 'DROPPED_INVALID:1']);
  // Out-of-bounds majority of parsed rows → suspect even when invalid rows also exist.
  const tm = station.normalizeStationRows([base, { ...base, 역위도: '450000.0' }, { ...base, 역위도: '451000.0' }, { ...base, 역사명: '' }]);
  assert.equal(tm.state, 'COORDINATE_SYSTEM_SUSPECT'); assert.deepEqual(tm.stations, []);
});
await check('점 구분 날짜(2099.01.01) 파일 → BASIS_DATE_FORMAT_MISMATCH(좌표계 의심 아님), 역 0건, shadow 값 0건', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'daon-station-dotdate-'));
  try {
    const rows = ['역사명,노선명,역위도,역경도,데이터기준일자', 'SAMPLE-가상역-D1,SAMPLE-가상선-D,35.0,128.0,2099.01.01', 'SAMPLE-가상역-D2,SAMPLE-가상선-D,35.01,128.0,2099.01.01',
      'SAMPLE-가상역-D3,SAMPLE-가상선-D,35.02,128.0,2099.01.01', 'SAMPLE-가상역-D4,SAMPLE-가상선-D,35.03,128.0,2099-01-01'];
    const path = join(dir, 'sample-dotted-dates.csv'); writeFileSync(path, rows.join('\n'));
    const { result } = await resolve(ON(path), ORIGIN, 10);
    assert.equal(result.state, 'BASIS_DATE_FORMAT_MISMATCH', '날짜 형식 문제를 좌표계 문제로 보고하면 안 됨');
    assert.notEqual(result.state, 'COORDINATE_SYSTEM_SUSPECT');
    assert.equal(result.reason, 'INVALID_BASIS_DATE_MAJORITY'); assert.equal(result.invalidBasisDateRows, 3);
    assert.deepEqual(result.stations, []); assert.deepEqual(result.counts, { rows: 4, kept: 1, droppedOutOfBounds: 0, droppedInvalid: 3 });
    assert.deepEqual(stationShadow.planStationShadow('P', result), { values: [], skipped: 'BASIS_DATE_FORMAT_MISMATCH' });
    const store = { recordValue: () => { throw new Error('store touched'); } };
    assert.deepEqual(stationShadow.writeStationShadow(store, stationShadow.planStationShadow('P', result), true), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  // Exactly half invalid dates is enough (≥ 50%); and a TM file with dotted dates is reported as the date problem.
  const base = { 역사명: 'SAMPLE-가상역-Z', 노선명: 'SAMPLE-가상선-Z', 역위도: '35.0', 역경도: '128.0', 데이터기준일자: '2099-01-01' };
  assert.equal(station.normalizeStationRows([base, { ...base, 데이터기준일자: '2099.01.01' }]).state, 'BASIS_DATE_FORMAT_MISMATCH');
  assert.equal(station.normalizeStationRows([{ ...base, 역위도: '450000.0', 데이터기준일자: '2099.01.01' }, { ...base, 역위도: '451000.0', 데이터기준일자: '2099.01.01' }]).state, 'BASIS_DATE_FORMAT_MISMATCH');
});
await check("좌표 엄격 파싱: '0x23'·'1e1'·'Infinity'·공백·쉼표는 좌표 아님(Number() 우회 금지)", () => {
  const of = station.coordinateOf;
  for (const [raw, want] of [['35.0', 35], ['+35.5', 35.5], ['-1.25', -1.25], ['128', 128], [' 37.5 ', 37.5], [127.1, 127.1]]) assert.equal(of(raw), want, String(raw));
  for (const bad of ['0x23', '0X23', '1e1', '3.5E1', 'Infinity', '-Infinity', 'NaN', '', ' ', '35.', '.5', '35,0', '0b1', '0o7', '35.0.1', '١٢', null, undefined, Infinity, Number.NaN]) {
    assert.ok(Number.isNaN(of(bad)), String(bad));
  }
  // '0x23' = 35 and '1e2'... with Number(): the hex/exponent rows must be dropped as invalid, not kept as coordinates.
  const base = { 역사명: 'SAMPLE-가상역-H', 노선명: 'SAMPLE-가상선-H', 역위도: '35.0', 역경도: '128.0', 데이터기준일자: '2099-01-01' };
  const out = station.normalizeStationRows([base, base, base, { ...base, 역사명: 'SAMPLE-가상역-HEX', 역위도: '0x23' }, { ...base, 역사명: 'SAMPLE-가상역-EXP', 역위도: '3.5e1' }]);
  assert.equal(out.state, 'OK_WITH_DROPPED_ROWS'); assert.equal(out.counts.droppedInvalid, 2); assert.equal(out.counts.droppedOutOfBounds, 0);
  assert.ok(out.stations.every((item) => !/HEX|EXP/.test(item.name)));
  assert.doesNotMatch(codeOnly(SERVER), /Number\(raw\)\s*;?\s*\n\s*\};\s*\nconst pad/, 'old lenient number() parse removed');
});
await check('빈 파일 → NO_RESULT(헤더 계약 검사보다 먼저)', async () => {
  assert.equal(station.normalizeStationRows([]).state, 'NO_RESULT');
  assert.equal(station.normalizeStationRows(null).state, 'NO_RESULT');
  assert.deepEqual(station.normalizeStationRows([]).counts, { rows: 0, kept: 0, droppedOutOfBounds: 0, droppedInvalid: 0 });
  const dir = mkdtempSync(join(tmpdir(), 'daon-station-empty-'));
  try {
    for (const [name, body] of [['sample-empty.csv', ''], ['sample-bom-only.csv', '\uFEFF'], ['sample-header-only.csv', '역사명,노선명,역위도,역경도,데이터기준일자\n']]) {
      const path = join(dir, name); writeFileSync(path, body);
      const { result } = await resolve(ON(path));
      assert.equal(result.state, 'NO_RESULT', name); assert.deepEqual(result.stations, [], name);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
await check('깨끗한 파일(버린 행 0) → OK, warnings 빈 배열', async () => {
  const { result } = await resolve(ON(), ORIGIN, 10);
  assert.equal(result.state, 'OK'); assert.deepEqual(result.warnings, []);
  assert.deepEqual(result.counts, { rows: 5, kept: 5, droppedOutOfBounds: 0, droppedInvalid: 0 });
  const one = station.normalizeStationRows([
    { 역사명: 'SAMPLE-가상역-Z', 노선명: 'SAMPLE-가상선-Z', 역위도: '35.0', 역경도: '128.0', 데이터기준일자: '2099-01-01' },
    { 역사명: 'SAMPLE-가상역-Z2', 노선명: 'SAMPLE-가상선-Z', 역위도: '35.0', 역경도: '128.0', 데이터기준일자: '2099-01-01' },
    { 역사명: 'SAMPLE-가상역-범위밖', 노선명: 'SAMPLE-가상선-Z', 역위도: '10', 역경도: '128.0', 데이터기준일자: '2099-01-01' },
  ]);
  assert.equal(one.state, 'OK_WITH_DROPPED_ROWS', '범위 밖 1행만 버려도 경고 상태');
  assert.deepEqual(one.warnings, ['DROPPED_OUT_OF_BOUNDS:1']); assert.equal(one.counts.droppedOutOfBounds, 1);
});
await check('데이터기준일자: YYYYMMDD·YYYY-MM-DD만, 달력에 없는 날짜·자릿수 부족은 null(Date.UTC 왕복)', async () => {
  const of = station.basisDateOf;
  assert.equal(of('20261225'), '2026-12-25'); assert.equal(of(20261225), '2026-12-25'); assert.equal(of('2026-12-25'), '2026-12-25');
  assert.equal(of('2028-02-29'), '2028-02-29', '윤년');
  for (const bad of ['2026-02-31', '20260231', '2027-02-29', '2026-13-01', '2026-00-10', '2026-04-31', '202612', '2026-1-5', '2026.12.25', '2026/12/25', '261225', '2026-12-25T00:00', '', '미상', null, 1e8]) {
    assert.equal(of(bad), null, String(bad));
  }
  const dir = mkdtempSync(join(tmpdir(), 'daon-station-date-'));
  try {
    const rows = ['역사명,노선명,역위도,역경도,데이터기준일자', 'SAMPLE-가상역-P,SAMPLE-가상선-P,35.0,128.0,2026-02-31', 'SAMPLE-가상역-Q,SAMPLE-가상선-P,35.0,128.0,202612',
      'SAMPLE-가상역-R,SAMPLE-가상선-P,35.0,128.0,20261225', 'SAMPLE-가상역-S,SAMPLE-가상선-P,35.0,128.0,2026-12-25', 'SAMPLE-가상역-T,SAMPLE-가상선-P,35.0,128.0,2026-12-24'];
    const path = join(dir, 'sample-dates.csv'); writeFileSync(path, rows.join('\n'));
    const { result } = await resolve(ON(path), ORIGIN, 10);
    assert.equal(result.state, 'OK_WITH_DROPPED_ROWS', 'CSV 날짜 자동 변환(2026-02-31→03-03)으로 통과하면 안 됨');
    assert.equal(result.counts.droppedInvalid, 2);
    assert.deepEqual(result.stations.map((item) => item.basisDate).sort(), ['2026-12-24', '2026-12-25', '2026-12-25']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
await check('가까운 역: 같은 역사명+노선명 중복 행은 1건(가까운 쪽)', () => {
  const row = (name, line, latitude) => ({ name, line, latitude, longitude: 128, basisDate: '2099-01-01', basisYear: 2099 });
  const out = station.nearestStations([row('SAMPLE-가상역-A', 'L1', 35.01), row('SAMPLE-가상역-A', 'L1', 35.002), row('SAMPLE-가상역-A', 'L2', 35.003), row('SAMPLE-가상역-B', 'L1', 35.02)], ORIGIN, 3);
  assert.deepEqual(out.map((item) => [item.name, item.line, item.distanceMeters]), [
    ['SAMPLE-가상역-A', 'L1', Math.round(station.haversineMeters(35, 128, 35.002, 128))],
    ['SAMPLE-가상역-A', 'L2', Math.round(station.haversineMeters(35, 128, 35.003, 128))],
    ['SAMPLE-가상역-B', 'L1', Math.round(station.haversineMeters(35, 128, 35.02, 128))],
  ], '환승역(다른 노선)은 유지, 같은 노선 중복만 제거');
});
await check('데이터기준일자 Date 셀은 UTC로 읽음(UTC 자정 경계, 서버 TZ 무관)', () => {
  const base = { 역사명: 'SAMPLE-가상역-Z', 노선명: 'SAMPLE-가상선-Z', 역위도: '35.0', 역경도: '128.0' };
  const dateOf = (date) => station.normalizeStationRows([{ ...base, 데이터기준일자: date }]).stations[0]?.basisDate;
  assert.equal(dateOf(new Date(Date.UTC(2099, 0, 1, 0, 0, 0, 0))), '2099-01-01', 'UTC 자정');
  assert.equal(dateOf(new Date(Date.UTC(2099, 0, 1, 23, 59, 59, 999))), '2099-01-01', 'UTC 하루 끝');
  assert.equal(dateOf(new Date(Date.UTC(2098, 11, 31, 23, 59, 59, 999))), '2098-12-31', '연도 경계 직전');
  assert.equal(station.normalizeStationRows([{ ...base, 데이터기준일자: new Date(Date.UTC(2098, 11, 31, 23, 59, 59, 999)) }]).stations[0].basisYear, 2098);
  assert.equal(dateOf(new Date(Number.NaN)), undefined, 'Invalid Date는 버림');
});

// ---------------------------------------------------------------- 4. haversine nearest N
await check('하버사인 직선거리: 알려진 값(위도 0.01° ≈ 1112m)과 일치', () => {
  assert.equal(Math.round(station.haversineMeters(35, 128, 35.01, 128)), 1112);
  assert.equal(Math.round(station.haversineMeters(35, 128, 35, 128.01)), 911);
  assert.equal(station.haversineMeters(35, 128, 35, 128), 0);
});
await check('가까운 N개: 이름·노선·m·출처·기준연도, 거리순, 환승역은 노선별 행', async () => {
  const { result } = await resolve(ON(), ORIGIN, 4);
  assert.equal(result.state, 'OK');
  assert.deepEqual(result.stations.map((item) => [item.name, item.line, item.distanceMeters]), [
    ['SAMPLE-가상역-B', 'SAMPLE-가상선-1', 911],
    ['SAMPLE-가상역-A', 'SAMPLE-가상선-1', 1112],
    ['SAMPLE-가상역-C', 'SAMPLE-가상선-2', Math.round(station.haversineMeters(35, 128, 35.03, 128.03))],
    ['SAMPLE-가상역-C', 'SAMPLE-가상선-3', Math.round(station.haversineMeters(35, 128, 35.03, 128.031))],
  ]);
  for (const item of result.stations) {
    assert.equal(item.source, '국가철도공단 전국도시철도역사정보표준데이터');
    assert.equal(item.sourceRef, 'data.go.kr/data/15013205');
    assert.equal(item.basisYear, 2099); assert.equal(item.basisDate, '2099-01-01');
    assert.equal(item.distanceState, 'calculated'); assert.equal(item.distanceMethod, 'haversine_straight_line');
  }
  assert.equal((await resolve(ON(), ORIGIN, 99)).result.stations.length, 5, '상한 10, 남은 역 5');
  assert.equal((await resolve(ON())).result.stations.length, 3, '기본 3개');
});

// ---------------------------------------------------------------- 5. path ② origin provenance
await check('경로 ②: 허용되지 않은 좌표 출처는 사유 코드로 거부, 파일 읽기 0회', async () => {
  const cases = [
    [{ ...ORIGIN, provider: 'vworld-geocoder' }, 'VWORLD_DERIVED_NOT_STORABLE'],
    [{ ...ORIGIN, provider: 'VWorld 지오코더' }, 'VWORLD_DERIVED_NOT_STORABLE'],
    [{ ...ORIGIN, provider: 'kakao-local' }, 'COORDINATE_SOURCE_NOT_ALLOWED'],
    [{ ...ORIGIN, provider: 'Kakao Local Address API' }, 'COORDINATE_SOURCE_NOT_ALLOWED'],
    [{ ...ORIGIN, provider: 'naver-geocode' }, 'COORDINATE_SOURCE_NOT_ALLOWED'],
    [{ ...ORIGIN, provider: 'manual' }, 'COORDINATE_SOURCE_NOT_ALLOWED'],
    [{ latitude: 35, longitude: 128 }, 'MISSING_COORDINATE_PROVENANCE'],
    [null, 'MISSING_ORIGIN'],
    [{ ...ORIGIN, latitude: Number.NaN }, 'INVALID_COORDINATE'],
    [{ ...ORIGIN, latitude: '35' }, 'INVALID_COORDINATE'],
    [{ ...ORIGIN, latitude: 450000, longitude: 200000 }, 'COORDINATE_OUT_OF_BOUNDS'],
  ];
  for (const [origin, reason] of cases) {
    const { result, reads } = await resolve(ON(), origin);
    assert.equal(result.state, 'REJECTED', JSON.stringify(origin));
    assert.equal(result.reason, reason, JSON.stringify(origin));
    assert.deepEqual(result.stations, []); assert.equal(reads.length, 0, '거부된 좌표로 파일을 읽음');
  }
});
let seq = 0;
const okResult = async () => (await resolve(ON(), ORIGIN, 2)).result;
await check('shadow 계획: 허용 출처만 값, 역명 actual·거리 calculated(derivedFrom·기준연도)', async () => {
  const plan = stationShadow.planStationShadow('P', await okResult());
  assert.deepEqual(plan.values.map((v) => [v.field, v.value, v.state]), [
    ['nearestStation', 'SAMPLE-가상역-B (SAMPLE-가상선-1)', 'actual'], ['stationDistanceMeters', 911, 'calculated'],
    ['nearestStation', 'SAMPLE-가상역-A (SAMPLE-가상선-1)', 'actual'], ['stationDistanceMeters', 1112, 'calculated'],
  ]);
  assert.ok(plan.values.every((v) => v.provider === 'metro-station-info' && v.basisYear === 2099 && /데이터기준일자 2099-01-01/.test(v.sourceRef)));
  assert.ok(plan.values.filter((v) => v.field === 'stationDistanceMeters').every((v) => v.derivedFrom === 'juso-coordinate'));
  assert.ok(!('patch' in plan));
});
await check('shadow 계획: OK라도 origin이 VWorld·상용·미상이면 값 0건, 실패 상태도 0건', async () => {
  const ok = await okResult();
  for (const provider of ['vworld-geocoder', 'kakao-local', '', 'manual']) {
    assert.deepEqual(stationShadow.planStationShadow('P', { ...ok, origin: { ...ok.origin, provider } }).values, [], provider);
  }
  for (const state of ['OK_WITH_DROPPED_ROWS', 'DISABLED', 'NOT_CONNECTED', 'REJECTED', 'ERROR', 'CONTRACT_MISMATCH', 'COORDINATE_SYSTEM_SUSPECT', 'BASIS_DATE_FORMAT_MISMATCH', 'NO_RESULT']) {
    assert.deepEqual(stationShadow.planStationShadow('P', { ...ok, state }).values, [], state);
  }
  assert.deepEqual(stationShadow.planStationShadow('P', { ...ok, stations: [{ ...ok.stations[0], distanceMeters: Number.NaN }] }).values, [], 'NaN 거리');
  assert.deepEqual(stationShadow.planStationShadow('P', null).values, []);
});
await check('shadow 계획: 버린 행이 있던 결과는 값 0건(상태·warnings·counts 어느 쪽이든)', async () => {
  const dropped = (await resolve(ON(`${FIX}/sample-stations.csv`), ORIGIN, 2)).result;
  assert.equal(dropped.state, 'OK_WITH_DROPPED_ROWS'); assert.ok(dropped.stations.length > 0, '검사용으로는 역 목록 유지');
  assert.deepEqual(stationShadow.planStationShadow('P', dropped), { values: [], skipped: 'OK_WITH_DROPPED_ROWS' });
  const ok = await okResult();
  assert.deepEqual(stationShadow.planStationShadow('P', { ...ok, warnings: ['DROPPED_OUT_OF_BOUNDS:1'] }), { values: [], skipped: 'dropped_rows' });
  assert.deepEqual(stationShadow.planStationShadow('P', { ...ok, counts: { ...ok.counts, droppedOutOfBounds: 1 } }), { values: [], skipped: 'dropped_rows' });
  assert.deepEqual(stationShadow.planStationShadow('P', { ...ok, counts: { ...ok.counts, droppedInvalid: 1 } }), { values: [], skipped: 'dropped_rows' });
});
await check('출처 한계 문서화: 호출자 provider 라벨 신뢰·juso 좌표 어댑터 없음·연결 전 출처 증명 필요', () => {
  for (const file of [SERVER, CLIENT]) {
    const body = read(file);
    assert.match(body, /PROVENANCE LIMIT/, file); assert.match(body, /proof of origin/i, file);
  }
  assert.match(read(SERVER), /No juso-coordinate adapter exists yet/);
  const callers = walk('src').concat(walk('api'), walk('server')).filter((file) => file !== SERVER && file !== CLIENT && /resolveNearestStations|stationDataset|planStationShadow|writeStationShadow/.test(codeOnly(file)));
  assert.deepEqual(callers, [], '출처 증명 없이 호출자가 연결됨');
});
await check('shadow 저장소: VWorld·상용 파생 거리, 출처 없는 거리는 켜져 있어도 거부', () => {
  const store = shadowStore.createAddressResolutionShadowStore(true);
  const distance = { propertyId: 'P', field: 'stationDistanceMeters', value: 500, provider: 'metro-station-info', state: 'calculated', sourceRef: 'x', retrievedAt: '2026-12-25T00:00:00Z', basisYear: 2099 };
  for (const derivedFrom of ['vworld-geocoder', 'VWorld', 'kakao-local', 'Kakao Local Address API']) {
    assert.deepEqual(store.recordValue({ ...distance, derivedFrom }), { written: false, reason: 'forbidden_provider' }, derivedFrom);
  }
  assert.deepEqual(store.recordValue(distance), { written: false, reason: 'invalid_value' }, 'derivedFrom 없는 거리');
  assert.deepEqual(store.recordValue({ ...distance, derivedFrom: '  ' }), { written: false, reason: 'invalid_value' }, '공백 derivedFrom');
  // Allow-list, not a deny-list: any label other than the allowed public origin is refused, whatever it is called.
  for (const derivedFrom of ['manual', 'survey', 'some-new-geocoder', 'metro-station-info', 'juso-road-address', 'JUSO-COORDINATE', 'juso-coordinate-v2', 'x']) {
    assert.deepEqual(store.recordValue({ ...distance, derivedFrom }), { written: false, reason: 'forbidden_provider' }, derivedFrom);
  }
  assert.deepEqual(store.recordValue({ ...distance, derivedFrom: 'juso-coordinate' }), { written: true });
  assert.equal(store.values('P').length, 1);
});
await check('쓰기: 플래그 꺼짐이면 0건, 켜면 shadow 저장소에만 추가(덮어쓰기 없음), 꺼진 저장소는 거부', async () => {
  const plan = stationShadow.planStationShadow('P', await okResult());
  const store = shadowStore.createAddressResolutionShadowStore(true);
  assert.deepEqual(stationShadow.writeStationShadow(store, plan), [{ written: false, reason: 'disabled' }]);
  assert.deepEqual(store.values('P'), []);
  assert.ok(stationShadow.writeStationShadow(store, plan, true).every((r) => r.written === true));
  const first = store.values('P');
  stationShadow.writeStationShadow(store, plan, true);
  assert.deepEqual(store.values('P').slice(0, first.length), first); assert.equal(store.values('P').length, first.length * 2);
  assert.ok(stationShadow.writeStationShadow(shadowStore.createAddressResolutionShadowStore(), plan, true).every((r) => r.written === false));
  assert.ok(stationShadow.writeStationShadow(shadowStore.addressResolutionShadowStore, plan, true).every((r) => r.written === false), '앱 기본 저장소는 꺼짐');
});

// ---------------------------------------------------------------- 6. no commercial API, no network, no write outside the shadow store
await check('새 코드에 상용 지도 API 참조·네트워크·다운로드 없음', () => {
  for (const file of [SERVER, CLIENT]) {
    const code = codeOnly(file);
    assert.doesNotMatch(code, COMMERCIAL, `${file}: 상용 지도 API 참조`);
    assert.doesNotMatch(code, /fetch\(|from 'node:https?'|from 'https?'|XMLHttpRequest|axios|child_process|curl|wget/i, `${file}: 네트워크·다운로드`);
  }
  assert.match(read(SERVER), /^import \{ readFile, stat \} from 'node:fs\/promises';$/m, '파일 접근은 읽기(readFile·stat)뿐');
  assert.doesNotMatch(codeOnly(SERVER), /writeFile|appendFile|createWriteStream|mkdir|rename|unlink|rmSync|copyFile/, '파일 쓰기 없음');
});
await check('shadow 밖 쓰기 없음: 클라이언트 모듈은 type import만, 저장소·Repository·DB 접근 없음', () => {
  assert.doesNotMatch(read(CLIENT), /^import (?!type)/m, '런타임 import 없음');
  assert.doesNotMatch(codeOnly(CLIENT), /indexedDB|openDB|supabase|localStorage|sessionStorage|Repository|fetch\(/i);
  const allowed = new Set([SERVER, CLIENT]);
  const users = ['src', 'api', 'server'].flatMap(walk).filter((file) => !allowed.has(file) && /stationShadow|stationDataset|STATION_SHADOW_ENABLED|STATION_DATASET_PATH/.test(read(file)));
  assert.deepEqual(users, [], 'Property·Data Room·보고서·스냅샷 경로가 역 shadow를 참조함');
  for (const file of ['src/domain/professionalReport/valuePolicy.ts', 'src/services/reportEngine/reportDataBuilder.ts', 'src/services/reportEngine/reportSnapshotService.ts',
    'src/services/reportEngine/reportSnapshotFreshnessService.ts', 'src/services/publicPropertyDiscoveryService.ts', 'src/repositories/propertyDataRoomRepository.ts',
    'src/components/professionalReport/DaonOnePageMaster.tsx', 'src/components/professionalReport/DaonDetail7PageMaster.tsx', 'api/property-discovery.mjs']) {
    assert.doesNotMatch(read(file), /stationShadow|stationDataset|metro-station-info/, file);
  }
});
const { reportValue } = await importTs('src/domain/professionalReport/valuePolicy.ts');
await check('contextFor/reportValue 불변(역·거리 shadow 기록 뒤)', async () => {
  const sources = [{ id: 'nearest-station:P', propertyId: 'P', fieldKey: 'nearbyStation', verificationStatus: 'confirmed', metadata: { explicitFields: ['nearbyStation', 'stationDistance'] } }];
  const verifications = [];
  const fields = ['nearbyStation', 'stationDistance', 'address'];
  const before = fields.map((fieldKey) => reportValue('x', { fieldKey, sources, verifications }));
  stationShadow.writeStationShadow(shadowStore.createAddressResolutionShadowStore(true), stationShadow.planStationShadow('P', await okResult()), true);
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
  runInNewContext(`(function(require, module, exports) { ${compiled}\n})`, { Date })((name) => {
    if (!Object.hasOwn(imports, name)) throw new Error(`Unexpected runtime import: ${name}`);
    return imports[name];
  }, module, module.exports);
  const evaluate = () => module.exports.reportSnapshotFreshnessService.evaluate({ id: 'S', propertyId: 'P', generatedAt: '2026-10-02T00:00:00Z' });
  const before = await evaluate();
  stationShadow.writeStationShadow(shadowStore.createAddressResolutionShadowStore(true), stationShadow.planStationShadow('P', await okResult()), true);
  assert.equal(before.isStale, false); assert.deepEqual(await evaluate(), before);
});
await check('markReady 차단 조건 그대로', () => {
  const service = read('src/services/reportEngine/reportSnapshotService.ts');
  assert.match(service, /const unresolvedCandidates = bundle\.verificationCandidates\.some\(\n\s+\(candidate\) => candidate\.decisionStatus === 'pending' \|\| candidate\.decisionStatus === 'held',/);
  assert.match(service, /const freshness = await reportSnapshotFreshnessService\.evaluate\(current\);/);
});

globalThis.fetch = realFetch;
console.log(`PASS validate-station-shadow-guards ${passed}/${passed}`);
