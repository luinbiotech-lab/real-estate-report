/*
 * 역 거리 shadow adapter — replaces the commercial station search with a public file (카카오 대체 설계 v0.4 §1·§2·§7,
 * station-dataset-review.md 권장안 A, 2026-12-25).
 *
 * Source: 국가철도공단 「전국도시철도역사정보표준데이터」 (data.go.kr/data/15013205, 이용허락범위 제한 없음, 연간 갱신).
 * It is a file, not an API. This module only reads a local copy whose path is the server env STATION_DATASET_PATH; it
 * never downloads anything and makes no network request.
 *
 * Rules:
 *  - Flag: STATION_SHADOW_ENABLED must be exactly "1" (default off). Off → DISABLED, the file is not even read.
 *  - No STATION_DATASET_PATH → NOT_CONNECTED ("데이터 미연결").
 *  - Column headers (역사명, 노선명, 역위도, 역경도, 데이터기준일자) are ASSUMPTION from the standard's item list; a file
 *    without them is CONTRACT_MISMATCH. The file has not been opened yet (download is an owner action).
 *  - Coordinate system is UNVERIFIED. Values are taken as WGS84 only after a bounds check (lat 33–39, lng 124–132): rows
 *    outside are dropped and counted, and if fewer than half of the otherwise valid rows (kept + droppedOutOfBounds) pass,
 *    the whole file is COORDINATE_SYSTEM_SUSPECT (probably TM/UTM-K, not 위경도) and no station is returned. Rows dropped
 *    for other reasons (bad date, blank name, unparseable number) do not count toward that ratio.
 *  - Coordinates must be plain decimal text (optional sign, digits, optional fraction) or a finite number cell. Number()
 *    would also accept '0x23', '1e1', 'Infinity' or '' → those are invalid rows, never coordinates.
 *  - If half or more of the rows have an invalid 데이터기준일자, the file is BASIS_DATE_FORMAT_MISMATCH (e.g. written
 *    2026.12.25): a date-format problem, not a coordinate one. If half or more of the rows are invalid for any mix of other
 *    reasons, the file is CONTRACT_MISMATCH with reason INVALID_ROWS_MAJORITY. Both return no station.
 *  - Any dropped row (out of bounds or invalid) makes the state OK_WITH_DROPPED_ROWS with a `warnings` array and the drop
 *    counts, never plain OK: the nearest station may be one of the dropped rows, so the result is not clean. The client
 *    shadow writer stores nothing for that state (fail-closed).
 *  - An empty file (no data rows) is NO_RESULT, checked before the header contract.
 *  - 데이터기준일자 must be a real calendar date written YYYYMMDD or YYYY-MM-DD (or an xlsx date cell). It is checked with a
 *    Date.UTC round trip, so 2026-02-31 or 202612 is invalid (row dropped), never rolled over or guessed. CSV is read with
 *    SheetJS raw text values, because its date sniffing silently turns "2026-02-31" into 2026-03-03.
 *  - The same station (역사명 + 노선명) listed twice appears once in the nearest list (the closer row is kept).
 *  - Design §2 path ②: a distance is only computed from an origin coordinate whose provenance is an allowed public source
 *    (ALLOWED_ORIGIN_PROVIDERS). VWorld geocoder coordinates, and any other or missing provenance, are rejected with a
 *    reason code before the file is read, so no distance derived from them exists to be stored.
 *  - Distance = straight-line haversine between the origin and the station's representative point, in metres (계산값,
 *    도보거리 아님). Each station carries the source name and 기준연도 (from 데이터기준일자).
 *  - The result is returned to the caller only. Nothing here writes a file, Property, Data Room row, report or snapshot.
 *
 * PROVENANCE LIMIT (independent review 2026-12-25): `origin.provider` is a label supplied by the caller and is trusted as
 * given — nothing here proves the coordinate really came from juso. No juso-coordinate adapter exists yet (juso P1 is
 * address/법정동코드 only, Q3), so no production caller can produce an allowed origin and this feature is inert even with the
 * flag on. Before any caller is wired, add proof of origin (e.g. the server resolves the coordinate itself from a juso
 * response it fetched, or verifies a server-signed origin token) instead of accepting a provider string.
 */
import { readFile, stat } from 'node:fs/promises';

export const STATION_PROVIDER = 'metro-station-info';
export const STATION_SOURCE_LABEL = '국가철도공단 전국도시철도역사정보표준데이터';
export const STATION_SOURCE_REF = 'data.go.kr/data/15013205';
export const NOT_CONNECTED_LABEL = '데이터 미연결';
/** Origin providers whose coordinates may produce a stored distance (design §2 path ①; juso 좌표 저장 허용은 ASSUMPTION). */
export const ALLOWED_ORIGIN_PROVIDERS = Object.freeze(['juso-coordinate']);
export const KOREA_BOUNDS = Object.freeze({ minLat: 33, maxLat: 39, minLng: 124, maxLng: 132 });
export const MIN_VALID_ROW_RATIO = 0.5;
export const MAX_NEAREST = 10;
export const EARTH_RADIUS_M = 6371008.8; // IUGG mean radius
export const COLUMNS = Object.freeze({ name: '역사명', line: '노선명', latitude: '역위도', longitude: '역경도', basisDate: '데이터기준일자', operator: '운영기관명', stationNo: '역번호' });
const REQUIRED_COLUMNS = ['name', 'line', 'latitude', 'longitude', 'basisDate'];

/** Server flag. Off unless the environment says exactly "1". */
export const stationShadowEnabled = (env = process.env) => String(env.STATION_SHADOW_ENABLED ?? '').trim() === '1';
const datasetPath = (env = process.env) => String(env.STATION_DATASET_PATH ?? '').trim();
export const stationDatasetConfigured = (env = process.env) => Boolean(datasetPath(env));

export const inKoreaBounds = (latitude, longitude) => Number.isFinite(latitude) && Number.isFinite(longitude)
  && latitude >= KOREA_BOUNDS.minLat && latitude <= KOREA_BOUNDS.maxLat && longitude >= KOREA_BOUNDS.minLng && longitude <= KOREA_BOUNDS.maxLng;

export function haversineMeters(lat1, lng1, lat2, lng2) {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Check the caller's origin coordinate and its provenance. Returns null when allowed, otherwise a reason code. */
export function originRejection(origin) {
  if (!origin || typeof origin !== 'object') return 'MISSING_ORIGIN';
  const provider = String(origin.provider ?? '').trim();
  if (!provider) return 'MISSING_COORDINATE_PROVENANCE';
  if (/vworld/i.test(provider)) return 'VWORLD_DERIVED_NOT_STORABLE';
  if (!ALLOWED_ORIGIN_PROVIDERS.includes(provider)) return 'COORDINATE_SOURCE_NOT_ALLOWED';
  const latitude = typeof origin.latitude === 'number' ? origin.latitude : Number.NaN;
  const longitude = typeof origin.longitude === 'number' ? origin.longitude : Number.NaN;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return 'INVALID_COORDINATE';
  if (!inKoreaBounds(latitude, longitude)) return 'COORDINATE_OUT_OF_BOUNDS';
  return null;
}

const text = (value) => String(value ?? '').trim();
const DECIMAL = /^[+-]?\d+(\.\d+)?$/;
/** Strict coordinate parse: a finite number cell, or decimal text only (no hex, exponent, Infinity, blank). */
export const coordinateOf = (value) => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : Number.NaN;
  const raw = text(value);
  return DECIMAL.test(raw) ? Number(raw) : Number.NaN;
};
const pad = (n) => String(n).padStart(2, '0');
/**
 * 데이터기준일자 → YYYY-MM-DD, or null. Accepts a Date (xlsx cellDates, read in UTC) or exactly YYYYMMDD / YYYY-MM-DD text
 * (an integer cell 20261225 is read as its text). The date must survive a Date.UTC round trip: 2026-02-31 → null.
 */
export function basisDateOf(value) {
  let year; let month; let day;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    [year, month, day] = [value.getUTCFullYear(), value.getUTCMonth() + 1, value.getUTCDate()]; // UTC: independent of server TZ
  } else {
    const match = text(value).match(/^(\d{4})(\d{2})(\d{2})$/) ?? text(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return null;
    [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  }
  if (year < 1990 || year > 2100) return null;
  const roundTrip = new Date(Date.UTC(year, month - 1, day));
  if (roundTrip.getUTCFullYear() !== year || roundTrip.getUTCMonth() !== month - 1 || roundTrip.getUTCDate() !== day) return null;
  return `${year}-${pad(month)}-${pad(day)}`;
}

/** Normalize parsed sheet rows. Pure: exported for tests. */
export function normalizeStationRows(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const emptyCounts = { rows: 0, kept: 0, droppedOutOfBounds: 0, droppedInvalid: 0 };
  if (!list.length) return { state: 'NO_RESULT', stations: [], counts: emptyCounts }; // empty file: before the header contract
  const headers = new Set(list.flatMap((row) => Object.keys(row ?? {}).map((key) => key.replace(/^\uFEFF/, '').trim())));
  const missing = REQUIRED_COLUMNS.filter((key) => !headers.has(COLUMNS[key]));
  if (missing.length) return { state: 'CONTRACT_MISMATCH', missingColumns: missing.map((key) => COLUMNS[key]), stations: [], counts: { rows: list.length, kept: 0, droppedOutOfBounds: 0, droppedInvalid: 0 } };
  const stations = [];
  let droppedOutOfBounds = 0;
  let droppedInvalid = 0;
  let invalidBasisDates = 0;
  for (const source of list) {
    const row = Object.fromEntries(Object.entries(source ?? {}).map(([key, value]) => [key.replace(/^\uFEFF/, '').trim(), value]));
    const name = text(row[COLUMNS.name]);
    const line = text(row[COLUMNS.line]);
    const latitude = coordinateOf(row[COLUMNS.latitude]);
    const longitude = coordinateOf(row[COLUMNS.longitude]);
    const basisDate = basisDateOf(row[COLUMNS.basisDate]);
    if (!basisDate) invalidBasisDates += 1;
    if (!name || !line || !Number.isFinite(latitude) || !Number.isFinite(longitude) || !basisDate) { droppedInvalid += 1; continue; }
    if (!inKoreaBounds(latitude, longitude)) { droppedOutOfBounds += 1; continue; }
    stations.push({ name, line, latitude, longitude, basisDate, basisYear: Number(basisDate.slice(0, 4)), operator: text(row[COLUMNS.operator]) || undefined, stationNo: text(row[COLUMNS.stationNo]) || undefined });
  }
  const counts = { rows: list.length, kept: stations.length, droppedOutOfBounds, droppedInvalid };
  // Most rows carry a date that is not YYYYMMDD / YYYY-MM-DD → a date-format contract problem (not a coordinate one).
  if (invalidBasisDates >= list.length * MIN_VALID_ROW_RATIO) {
    return { state: 'BASIS_DATE_FORMAT_MISMATCH', reason: 'INVALID_BASIS_DATE_MAJORITY', invalidBasisDateRows: invalidBasisDates, stations: [], counts };
  }
  // Too many otherwise valid rows fail the 위경도 bounds → the file is probably not WGS84; refuse it whole.
  // Only droppedOutOfBounds counts here: rows dropped for other reasons say nothing about the coordinate system.
  const parsed = stations.length + droppedOutOfBounds;
  if (droppedOutOfBounds > 0 && stations.length < parsed * MIN_VALID_ROW_RATIO) return { state: 'COORDINATE_SYSTEM_SUSPECT', stations: [], counts };
  // Most rows unusable for a mix of other reasons → refuse the file as a contract mismatch rather than keep the few left.
  if (stations.length < list.length * MIN_VALID_ROW_RATIO) {
    return { state: 'CONTRACT_MISMATCH', reason: 'INVALID_ROWS_MAJORITY', stations: [], counts };
  }
  const warnings = [
    ...(droppedOutOfBounds ? [`DROPPED_OUT_OF_BOUNDS:${droppedOutOfBounds}`] : []),
    ...(droppedInvalid ? [`DROPPED_INVALID:${droppedInvalid}`] : []),
  ];
  // A dropped row may have been the nearest station: never report such a file as clean.
  if (warnings.length) return { state: 'OK_WITH_DROPPED_ROWS', warnings, stations, counts };
  return { state: 'OK', warnings, stations, counts };
}

let cache = null; // { key, dataset }
async function parseFile(path, buffer) {
  const module = await import('xlsx');
  const XLSX = module.default ?? module;
  // CSV must be UTF-8 (BOM optional); an EUC-KR file fails here (FILE_NOT_PARSEABLE) instead of producing garbled headers.
  // raw: true keeps every CSV cell as text, so SheetJS cannot roll an impossible date (2026-02-31 → 03-03) or guess a type.
  const workbook = /\.csv$/i.test(path)
    ? XLSX.read(new TextDecoder('utf-8', { fatal: true }).decode(buffer).replace(/^\uFEFF/, ''), { type: 'string', raw: true, dense: true })
    : XLSX.read(buffer, { type: 'buffer', cellDates: true, dense: true });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  return sheet ? XLSX.utils.sheet_to_json(sheet, { raw: true, defval: '' }) : [];
}

/** Load and normalize the local dataset file (CSV UTF-8 / XLSX). Cached per path + mtime + size. */
export async function loadStationDataset({ env = process.env, readFileImpl = readFile, statImpl = stat } = {}) {
  const path = datasetPath(env);
  if (!path) return { state: 'NOT_CONNECTED', label: NOT_CONNECTED_LABEL, stations: [] };
  let info;
  try { info = await statImpl(path); } catch { return { state: 'ERROR', errorCode: 'FILE_NOT_READABLE', stations: [] }; }
  const key = `${path}|${info.mtimeMs}|${info.size}`;
  if (cache?.key === key) return cache.dataset;
  let rows;
  try { rows = await parseFile(path, await readFileImpl(path)); } catch { return { state: 'ERROR', errorCode: 'FILE_NOT_PARSEABLE', stations: [] }; }
  const dataset = normalizeStationRows(rows);
  cache = { key, dataset };
  return dataset;
}
export const clearStationDatasetCache = () => { cache = null; };

/** Nearest N stations (by straight-line distance) to an allowed origin, one per 역사명 + 노선명. Pure: exported for tests. */
export function nearestStations(stations, origin, n = 3) {
  const count = Math.max(1, Math.min(MAX_NEAREST, Number.isSafeInteger(n) ? n : 3));
  const seen = new Set();
  return stations
    .map((station) => ({ station, meters: haversineMeters(origin.latitude, origin.longitude, station.latitude, station.longitude) }))
    .sort((a, b) => a.meters - b.meters || a.station.name.localeCompare(b.station.name) || a.station.line.localeCompare(b.station.line))
    .filter(({ station }) => { const key = `${station.name}\u0000${station.line}`; if (seen.has(key)) return false; seen.add(key); return true; })
    .slice(0, count)
    .map(({ station, meters }) => ({
      name: station.name,
      line: station.line,
      distanceMeters: Math.round(meters),
      distanceState: 'calculated',
      distanceMethod: 'haversine_straight_line',
      source: STATION_SOURCE_LABEL,
      sourceRef: STATION_SOURCE_REF,
      basisYear: station.basisYear,
      basisDate: station.basisDate,
      ...(station.operator ? { operator: station.operator } : {}),
    }));
}

/**
 * Entry point. `origin` = { latitude, longitude, provider } supplied by the caller.
 * Order: flag → origin provenance → dataset path → file. A rejected origin never causes a file read.
 */
export async function resolveNearestStations({ origin, n = 3, env = process.env, readFileImpl, statImpl, now = () => new Date().toISOString() } = {}) {
  const base = { provider: STATION_PROVIDER, retrievedAt: now(), stations: [] };
  if (!stationShadowEnabled(env)) return { ...base, state: 'DISABLED' };
  const rejection = originRejection(origin);
  if (rejection) return { ...base, state: 'REJECTED', reason: rejection, originProvider: String(origin?.provider ?? '') || undefined };
  const dataset = await loadStationDataset({ env, readFileImpl, statImpl });
  const { stations, ...meta } = dataset;
  const originInfo = { provider: origin.provider, latitude: origin.latitude, longitude: origin.longitude };
  // OK_WITH_DROPPED_ROWS still lists stations (with warnings and counts) for inspection; the shadow writer refuses it.
  if (dataset.state !== 'OK' && dataset.state !== 'OK_WITH_DROPPED_ROWS') return { ...base, ...meta, origin: originInfo };
  return { ...base, ...meta, origin: originInfo, stations: nearestStations(stations, origin, n) };
}
