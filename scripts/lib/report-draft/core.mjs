// DA:ON report-draft agent — P0 core (pure functions; no network, no DB, no model).
// Design: 보고서-초안-에이전트-설계-v0.2 §3.2 S2 (state-wise schema), §3.1 S1 gate (P0 subset), §3.3 S3, §3.4 S4, §3.6 S6, §4.2.
// Nothing here writes to Property, IndexedDB, Supabase or the Data Room, and nothing marks a value verified/confirmed.
import { createHash } from 'node:crypto';
import { applyDrafts } from './drafts.mjs';

export const LABELS = Object.freeze({
  fact: '공식 사실', calc: '계산값', draft: '초안(사람 확인 필요)', owner: '대표 입력 필요', field: '현장 확인 필요',
});
export const LABEL_LIST = Object.freeze(Object.values(LABELS));
export const CONNECTIONS = Object.freeze([
  'OK', 'NOT_CONNECTED', 'UNKNOWN_EMPTY', 'NO_PUBLIC_RECORD', 'CONTRACT_MISMATCH', 'CONFLICT',
  'HUMAN_INPUT', 'AWAITING_INPUT', 'DRAFT_DEFERRED_P1', 'DRAFT_HELD', 'DRAFT_REJECTED',
]);
export const DRAFT_KINDS = Object.freeze(['template', 'ai', 'external_unverified', 'conflict', 'recap_candidate']);
export const MATCH_LEVELS = Object.freeze(['exact_lot', 'masked_address_candidate', 'same_dong_candidate', 'regional_candidate']);
export const STOP_STATES = Object.freeze(['NOT_FOUND', 'NEEDS_HUMAN_CHOICE', 'CONTRACT_MISMATCH', 'BLOCKED_CORE', 'ABORTED']);
export const PACKAGE_SCHEMA = 'daon.report-draft.package@1';

// Providers that need DATA_GO_KR_SERVICE_KEY (publicDataConfigured:false → all NOT_CONNECTED, §3.2 ③).
export const DATA_GO_KR_PROVIDERS = Object.freeze([
  'buildingTitle', 'buildingFloors', 'landUseZones', 'commercialTrades', 'landTrades', 'electricityUsage', 'gasUsage', 'operatingBusinesses',
]);
export const ALL_PROVIDERS = Object.freeze([...DATA_GO_KR_PROVIDERS, 'vworldLandProfile', 'nearestStation']);

// ---------- small helpers ----------
export const sha256 = (text) => createHash('sha256').update(text).digest('hex');
export function canonicalJson(value) {
  const sort = (v) => Array.isArray(v) ? v.map(sort)
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort(v[k])])) : v;
  return JSON.stringify(sort(value));
}
export function getPath(root, path) {
  const parts = String(path).replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
  let cur = root;
  for (const part of parts) {
    if (cur == null) return undefined;
    cur = cur[part];
  }
  return cur;
}
export const deepEqual = (a, b) => canonicalJson(a) === canonicalJson(b);
const fmtNum = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
const positive = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;
const nonBlank = (v) => typeof v === 'string' && v.trim() !== '';
export const pyeongOf = (sqm) => Math.round((sqm / 3.3058) * 100) / 100; // = discoveryPatch.ts:97,121
const round2 = (n) => Math.round(n * 100) / 100;
export function kstDate(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  return new Date(t + 9 * 3600_000).toISOString().slice(0, 10);
}

// ---------- S2: sanitize + state-wise schema (§3.2 ①, 카카오 저장 B1~B9) ----------
/** Strips the fixture wrapper, Kakao POI items and 업소 items (counts kept). Idempotent. */
export function sanitizeRaw(input) {
  const raw = JSON.parse(JSON.stringify(input ?? null));
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  delete raw._fixture;
  const poi = raw.kakaoPoiEvidence;
  if (poi && typeof poi === 'object') {
    const count = (list, prev) => (Array.isArray(list) && list.length ? list.length : Number(prev) || 0);
    raw.kakaoPoiEvidence = {
      state: poi.state,
      interpretation: poi.interpretation,
      nearbyCount: count(poi.nearby, poi.nearbyCount),
      sameAddressCount: count(poi.sameAddress, poi.sameAddressCount),
      nearby: [],
      sameAddress: [],
      sanitized: 'kakao_poi_items_removed',
    };
  }
  // 업소: the agent reads only state + counts; names/addresses of unrelated nearby businesses are not kept.
  const biz = raw.operatingBusinessEvidence;
  if (biz && typeof biz === 'object' && !biz.sanitized) {
    raw.operatingBusinessEvidence = {
      state: biz.state,
      interpretation: biz.interpretation,
      nearbyCount: Array.isArray(biz.nearby) ? biz.nearby.length : Number(biz.nearbyCount) || 0,
      sameAddressCount: Array.isArray(biz.sameAddress) ? biz.sameAddress.length : Number(biz.sameAddressCount) || 0,
      nearby: [],
      sameAddress: [],
      sanitized: 'business_items_removed',
    };
  }
  return raw;
}

const REQUIRED = {
  not_found: ['status', 'query', 'publicDataConfigured'],
  unconfigured: ['status', 'address', 'providerStatus', 'sources'],
  normal: ['status', 'address', 'providerStatus', 'sources', 'collectedAt'],
};
/** Returns {kind, ok, missing}. kind: not_found | unconfigured | normal | invalid. */
export function classifyResponse(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { kind: 'invalid', ok: false, missing: ['<object>'] };
  const has = (k) => raw[k] !== undefined && raw[k] !== null;
  const missingOf = (kind) => REQUIRED[kind].filter((k) => !has(k));
  if (raw.status === 'not_found') {
    const missing = missingOf('not_found');
    return { kind: missing.length ? 'invalid' : 'not_found', ok: !missing.length, missing };
  }
  if (!['ok', 'partial'].includes(raw.status)) return { kind: 'invalid', ok: false, missing: ['status(ok|partial|not_found)'] };
  const kind = raw.publicDataConfigured === false ? 'unconfigured' : raw.publicDataConfigured === true ? 'normal' : 'invalid';
  if (kind === 'invalid') return { kind, ok: false, missing: ['publicDataConfigured(boolean)'] };
  const missing = missingOf(kind);
  const typeErrors = [];
  if (has('address') && typeof raw.address !== 'object') typeErrors.push('address(object)');
  if (has('providerStatus') && typeof raw.providerStatus !== 'object') typeErrors.push('providerStatus(object)');
  if (kind === 'normal' && has('collectedAt') && !Number.isFinite(Date.parse(raw.collectedAt))) typeErrors.push('collectedAt(ISO)');
  const all = [...missing, ...typeErrors];
  return { kind: all.length ? 'invalid' : kind, ok: !all.length, missing: all };
}

// ---------- §4.2 provider connection ----------
export function providerConnections(raw, kind) {
  const out = {};
  for (const name of ALL_PROVIDERS) {
    const status = raw?.providerStatus?.[name];
    if (kind === 'unconfigured' && DATA_GO_KR_PROVIDERS.includes(name)) out[name] = { connection: 'NOT_CONNECTED', reason: 'publicDataConfigured:false' };
    else if (!status) out[name] = { connection: 'NOT_CONNECTED', reason: 'providerStatus 없음' };
    else if (status.ok !== true) out[name] = { connection: 'NOT_CONNECTED', reason: `ok:false${status.error ? ` (${String(status.error).slice(0, 120)})` : ''}` };
    else out[name] = { connection: 'OK', reason: 'ok:true' };
  }
  // 업소: ok:true + state provider_unavailable/not_configured is still 미연결 (api :467, :503, :654)
  const biz = raw?.operatingBusinessEvidence?.state;
  if (out.operatingBusinesses.connection === 'OK' && ['provider_unavailable', 'not_configured'].includes(biz)) {
    out.operatingBusinesses = { connection: 'NOT_CONNECTED', reason: `ok:true 이지만 state:'${biz}'` };
  }
  // 실거래·에너지: ok:true with 0 rows cannot be told apart from swallowed monthly failures (api :401–414, :506–516)
  const rows = (type) => (Array.isArray(raw?.market?.[type]) ? raw.market[type].length : 0);
  if (out.commercialTrades.connection === 'OK' && rows('commercial') === 0) out.commercialTrades = { connection: 'UNKNOWN_EMPTY', reason: 'ok:true, 행 0 — 0건 또는 조회 실패' };
  if (out.landTrades.connection === 'OK' && rows('land') === 0) out.landTrades = { connection: 'UNKNOWN_EMPTY', reason: 'ok:true, 행 0 — 0건 또는 조회 실패' };
  const monthly = Array.isArray(raw?.usageEvidence?.monthly) ? raw.usageEvidence.monthly : [];
  for (const [name, key] of [['electricityUsage', 'electricityKwh'], ['gasUsage', 'gasKwh']]) {
    if (out[name].connection === 'OK' && !monthly.some((m) => positive(m?.[key]))) out[name] = { connection: 'UNKNOWN_EMPTY', reason: 'ok:true, 관측 월 0 — 사용 없음 또는 조회 실패' };
  }
  return out;
}

// ---------- S1 (P0 subset): exact-match gate, never guesses (§3.1 ②③④) ----------
const SIDO = [['서울특별시', '서울'], ['서울시', '서울'], ['부산광역시', '부산'], ['부산시', '부산'], ['대구광역시', '대구'], ['대구시', '대구'],
  ['인천광역시', '인천'], ['인천시', '인천'], ['광주광역시', '광주'], ['대전광역시', '대전'], ['대전시', '대전'], ['울산광역시', '울산'], ['울산시', '울산'],
  ['세종특별자치시', '세종'], ['세종시', '세종'], ['경기도', '경기'], ['강원특별자치도', '강원'], ['강원도', '강원'], ['충청북도', '충북'], ['충청남도', '충남'],
  ['전북특별자치도', '전북'], ['전라북도', '전북'], ['전라남도', '전남'], ['경상북도', '경북'], ['경상남도', '경남'], ['제주특별자치도', '제주'], ['제주도', '제주']];
const SIDO_SHORT = new Set(SIDO.map(([, s]) => s));
/** {sido, sigungu (full 시·군·구 chain, e.g. '성남시 분당구'), road, lot, mountain} — '' when absent. */
export function addressKeys(text) {
  let s = String(text || '').replace(/\([^)]*\)/g, ' ').replace(/번지/g, ' ').replace(/\s+/g, ' ').trim();
  for (const [long, short] of SIDO) s = s.replace(new RegExp(`^${long}(?=\\s|$)`), short);
  const tokens = s.split(' ').filter(Boolean);
  const sido = SIDO_SHORT.has(tokens[0]) ? tokens[0] : '';
  const chain = [];
  for (const t of tokens.slice(sido ? 1 : 0)) {
    if (/(시|군|구)$/.test(t) && !/(로|길|동|리|가)$/.test(t) && !/\d/.test(t)) chain.push(t);
    else break;
  }
  const num = (n) => String(n).replace(/-0+$/, '').replace(/^0+(?=\d)/, '');
  const road = s.match(/([가-힣A-Za-z0-9.]+(?:로|길))\s*(\d+(?:-\d+)?)(?:\s|$)/);
  const lot = s.match(/([가-힣A-Za-z0-9]+(?:동|리|가)\d*)\s+(산\s*)?(\d+(?:-\d+)?)(?:\s|$)/);
  return {
    sido,
    sigungu: chain.join(' '),
    road: road ? `${road[1]} ${num(road[2])}` : '',
    lot: lot ? `${lot[1]} ${lot[2] ? '산' : ''}${num(lot[3])}` : '',
    mountain: Boolean(lot?.[2]),
  };
}
/**
 * Continues only when the input (with 시도 + full 시군구) equals the Kakao resolution AND the 표제부 address exactly.
 * When the 표제부 provider itself is not connected (key missing / provider failure), the register half cannot be checked:
 * the gate then requires the Kakao match alone and records registerCheck:'NOT_CONNECTED' (shown on the sheet).
 */
export function addressGate(input, raw, providers = null) {
  const checks = [];
  const fail = (reason) => ({ status: 'NEEDS_HUMAN_CHOICE', reason, checks });
  const candidates = Array.isArray(raw.buildingCandidates) ? raw.buildingCandidates.length : 0;
  checks.push({ check: 'buildingCandidates', value: candidates });
  if (candidates >= 2) return fail(`건축물대장 표제부 후보 ${candidates}건(한 필지 여러 동) — 사람이 고름`);
  if (raw.address?.mountainYn === 'Y') return fail('산 지번 — 사람이 확인');
  const inKeys = addressKeys(input);
  checks.push({ check: 'inputKeys', value: inKeys });
  if (inKeys.mountain) return fail('입력이 산 지번 — 사람이 확인');
  if (!inKeys.sido || !inKeys.sigungu) return fail('입력에 시도와 시군구가 모두 있어야 함(같은 도로명이 여러 지역에 있을 수 있음)');
  if (!inKeys.road && !inKeys.lot) return fail('입력에서 도로명+건물번호 또는 지번을 읽지 못함');
  const by = inKeys.road ? 'road' : 'lot';
  const kakaoText = by === 'road' ? (raw.address?.roadAddress || raw.address?.officialAddress) : raw.address?.lotAddress;
  const kakao = addressKeys(kakaoText);
  const registerConnected = !providers || providers.buildingTitle?.connection === 'OK';
  const regText = by === 'road' ? raw.building?.roadAddress : raw.building?.lotAddress;
  const reg = raw.building ? addressKeys(regText) : null;
  const sides = [['카카오', kakao]];
  if (registerConnected) {
    if (!reg) return fail('건축물대장 표제부 주소 없음 — 일치 검사 불가');
    sides.push(['대장', reg]);
  }
  for (const [name, k] of sides) {
    checks.push({ check: `exact_${by}_${name}`, input: { sido: inKeys.sido, sigungu: inKeys.sigungu, key: inKeys[by] }, got: { sido: k.sido, sigungu: k.sigungu, key: k[by] } });
    if (k.sido !== inKeys.sido || k.sigungu !== inKeys.sigungu || k[by] !== inKeys[by]) {
      return fail(`입력 '${inKeys.sido} ${inKeys.sigungu} ${inKeys[by]}'이 ${name} '${k.sido} ${k.sigungu} ${k[by]}'와 정확히 같지 않음`);
    }
  }
  return {
    status: 'ADDRESS_RESOLVED', by, key: `${inKeys.sido} ${inKeys.sigungu} ${inKeys[by]}`, checks,
    registerCheck: registerConnected ? 'MATCHED' : 'NOT_CONNECTED',
    humanCheckFirst: '해석된 지번이 맞는지 사람이 확인(카카오는 첫 결과만 줌 · 큐 첫 항목, P2)',
  };
}

// ---------- S3: candidate classification (API matchLevel as given, never re-classified) ----------
export function classifyTrades(raw, providers) {
  const rows = [];
  const dropped = [];
  for (const [type, provider] of [['commercial', 'commercialTrades'], ['land', 'landTrades']]) {
    const list = Array.isArray(raw?.market?.[type]) ? raw.market[type] : [];
    list.forEach((row, index) => {
      const path = `market.${type}[${index}]`;
      const src = Number(row?.sourceDealAmountTenThousandWon);
      if (!(Number.isFinite(src) && row?.dealAmount === src * 10000 && row?.dealAmountSourceUnit === '만원')) {
        dropped.push({ path, reason: 'CONTRACT_MISMATCH', detail: `dealAmount ${row?.dealAmount} ≠ ${row?.sourceDealAmountTenThousandWon} × 10000 (단위 ${row?.dealAmountSourceUnit})` });
        return;
      }
      if (!MATCH_LEVELS.includes(row.matchLevel)) {
        dropped.push({ path, reason: 'UNKNOWN_MATCH_LEVEL', detail: String(row.matchLevel) });
        return;
      }
      rows.push({
        path, type, provider, candidate: true, confirmed: false,
        matchLevel: row.matchLevel, comparableExclusion: row.comparableExclusion || null,
        dealDate: row.dealDate, legalDong: row.legalDong, jibun: row.jibun,
        sourceDealAmountTenThousandWon: src, dealAmountSourceUnit: '만원', dealAmount: row.dealAmount, currency: row.currency,
        buildingUse: row.buildingUse || '', buildingType: row.buildingType || '', dealingGbn: row.raw?.dealingGbn || '',
        landAreaSqm: row.landAreaSqm, buildingAreaSqm: row.buildingAreaSqm,
        cancelSiblings: [],
      });
    });
  }
  // 같은 지번·면적에 취소 기록이 있으면 표시 (1호 C12 방식)
  const areaOf = (r) => (r.type === 'land' ? r.landAreaSqm : r.landAreaSqm || r.buildingAreaSqm);
  for (const row of rows) {
    if (row.comparableExclusion === 'cancelled') continue;
    row.cancelSiblings = rows
      .filter((o) => o !== row && o.comparableExclusion === 'cancelled' && o.type === row.type && o.jibun === row.jibun && areaOf(o) === areaOf(row))
      .map((o) => ({ path: o.path, dealDate: o.dealDate, sourceDealAmountTenThousandWon: o.sourceDealAmountTenThousandWon }));
  }
  const count = (pred) => rows.filter(pred).length;
  const byMatchLevel = Object.fromEntries(MATCH_LEVELS.map((m) => [m, count((r) => r.matchLevel === m)]));
  const byExclusion = {};
  for (const r of rows) if (r.comparableExclusion) byExclusion[r.comparableExclusion] = (byExclusion[r.comparableExclusion] || 0) + 1;
  const tradeConn = [providers.commercialTrades.connection, providers.landTrades.connection];
  let connection = 'OK';
  if (tradeConn.every((c) => c === 'NOT_CONNECTED')) connection = 'NOT_CONNECTED';
  else if (!rows.length && dropped.length) connection = 'CONTRACT_MISMATCH';
  else if (!rows.length) connection = tradeConn.includes('NOT_CONNECTED') ? 'NOT_CONNECTED' : 'UNKNOWN_EMPTY';
  else if (tradeConn.some((c) => c !== 'OK')) connection = 'PARTIAL';
  return {
    connection,
    byProvider: { commercialTrades: providers.commercialTrades.connection, landTrades: providers.landTrades.connection },
    basis: '표시 행 기준(종류별 최대 40행)',
    displayedRows: rows.length,
    apiSummary: raw?.market?.summary ? { ...raw.market.summary } : null,
    byMatchLevel,
    byExclusion,
    comparableCandidates: rows.filter((r) => !r.comparableExclusion).map((r) => r.path),
    exactLotRows: rows.filter((r) => r.matchLevel === 'exact_lot').map((r) => r.path),
    rows,
    dropped,
    priceEstimateState: raw?.priceEstimate?.state ?? null,
    rule: 'API matchLevel·comparableExclusion 그대로. exact_lot 행도 후보로만 둠(지번이 같아도 본건 거래로 보지 않음). 비교거래 확정은 사람이 Data Room에서',
  };
}

// ---------- S4/S6: cell derivation ----------
function titleOnly(raw) {
  const b = raw?.building;
  if (!b) return null;
  const recapKeys = Object.entries(b.fieldSources || {}).filter(([, s]) => s === '총괄표제부').map(([k]) => k);
  if (!b.recapTitle && !recapKeys.length) return { building: b, recapKeys: [] };
  const restored = { ...b, ...(b.recapTitle?.titleOnly || {}) };
  for (const k of recapKeys) if (!(b.recapTitle?.titleOnly && k in b.recapTitle.titleOnly)) restored[k] = null;
  restored.unrecordedFields = [...new Set([...(b.recapTitle?.titleOnly?.unrecordedFields || b.unrecordedFields || []), ...recapKeys])];
  return { building: restored, recapKeys };
}
const collectedDate = (raw, ctx) => kstDate(raw.collectedAt || ctx?.receivedAt || '') || '날짜 미상';
const SOURCE = {
  buildingTitle: (raw) => raw.sources?.building || '국토교통부 건축HUB 건축물대장정보',
  vworld: (raw) => raw.sources?.landProfile || '국토교통부 VWorld NED 토지정보',
  kakaoStation: () => 'Kakao Local 지하철역 검색',
};
const UNRECORDED_NAMES = [['buildingCoverageRate', '건폐율'], ['floorAreaRatio', '용적률'], ['buildingAreaSqm', '건축면적'], ['parkingOfficial', '주차'],
  ['elevatorCount', '승강기'], ['totalFloorAreaSqm', '연면적'], ['landAreaSqm', '대지면적']];

const charDate = (lp) => {
  const c = lp?.raw?.characteristic || {};
  return [c.stdrYear ? `${c.stdrYear}년 기준` : '', c.lastUpdtDt ? `갱신 ${c.lastUpdtDt}` : ''].filter(Boolean).join(', ');
};
const priceDate = (lp) => {
  const p = lp?.raw?.price || {};
  return [p.stdrYear ? `${p.stdrYear}년 ${p.stdrMt ? `${Number(p.stdrMt)}월 1일 ` : ''}기준` : '', p.pblntfDe ? `공시 ${p.pblntfDe}` : '', p.lastUpdtDt ? `갱신 ${p.lastUpdtDt}` : ''].filter(Boolean).join(', ');
};
function floorSumNotes(raw, ctx, total) {
  if (ctx.providers.buildingFloors.connection !== 'OK' || !Array.isArray(raw.floors) || !raw.floors.length) return [];
  const sum = (pred) => round2(raw.floors.filter(pred).reduce((acc, f) => acc + (Number(f.areaSqm) || 0), 0));
  const all = sum(() => true);
  const rooftop = sum((f) => f.floorType === '옥탑');
  const diff = round2(all - total);
  const notes = [`층별개요 ${raw.floors.length}줄 합계 ${fmtNum(all)}㎡, 연면적과 차이 ${fmtNum(diff)}㎡`];
  if (rooftop > 0) notes.push(`옥탑 줄 합계 ${fmtNum(rooftop)}㎡${rooftop === diff ? '(차이와 같음)' : ''}`);
  return notes;
}
function blank(connection, notes = [], extra = {}) {
  return { value: null, display: '', connection, evidence: [], notes, ...extra };
}
function ev(raw, path) { return { path, raw: getPath(raw, path) }; }

function deriveOfficial(fieldDef, raw, ctx) {
  if (fieldDef.derive === 'risks') return deriveRisks(raw, ctx);
  const prov = ctx.providers[fieldDef.provider] || { connection: 'NOT_CONNECTED', reason: '공급원 없음' };
  if (prov.connection !== 'OK') return blank(prov.connection, [`공급원 ${fieldDef.provider}: ${prov.reason}`]);
  const t = ctx.title;
  const regDate = `조회 ${collectedDate(raw, ctx)}`;
  const lp = raw.landProfile;
  switch (fieldDef.derive) {
    case 'titleText':
    case 'titleNumber': {
      const key = fieldDef.path.split('.').pop();
      if (!t) return blank('NO_PUBLIC_RECORD', ['건축물대장 표제부 없음']);
      if (t.recapKeys.includes(key)) {
        const v = getPath(raw, fieldDef.path);
        return { value: v, display: String(v), connection: 'OK', label: LABELS.draft, draftKind: 'recap_candidate', origin: 'draft', evidence: [ev(raw, fieldDef.path)], sourceName: raw.sources?.buildingRecap || '건축물대장 총괄표제부', sourceDate: regDate, notes: ['총괄표제부 후보(사람 확인 전, 계산 입력에 쓰지 않음)'] };
      }
      const v = t.building[key];
      const recorded = fieldDef.derive === 'titleNumber' ? positive(v) && !(t.building.unrecordedFields || []).includes(key) : nonBlank(v);
      if (!recorded) return blank('NO_PUBLIC_RECORD', ['공부상 미기재(0·빈 값은 미기재로 봄)']);
      const display = fieldDef.derive === 'titleNumber' ? `${fmtNum(v)}${fieldDef.unit || ''}` : String(v).trim();
      const notes = key === 'totalFloorAreaSqm' ? floorSumNotes(raw, ctx, v) : [];
      return { value: fieldDef.derive === 'titleNumber' ? v : String(v).trim(), display, connection: 'OK', evidence: [ev(raw, fieldDef.path)], sourceName: SOURCE.buildingTitle(raw), sourceDate: regDate, notes };
    }
    case 'registerAddress': {
      if (!t || !(nonBlank(t.building.roadAddress) || nonBlank(t.building.lotAddress))) return blank('NO_PUBLIC_RECORD', ['표제부 주소 없음']);
      const value = { roadAddress: t.building.roadAddress || '', lotAddress: t.building.lotAddress || '' };
      const display = [value.roadAddress, value.lotAddress && `지번 ${value.lotAddress}`].filter(Boolean).join(' / ');
      const notes = [];
      if (raw.address?.officialAddress) notes.push(`앱 주소 칸 값('${raw.address.officialAddress}')은 카카오 주소 API 해석값(초안 성격)`);
      return { value, display, connection: 'OK', evidence: [ev(raw, 'building.roadAddress'), ev(raw, 'building.lotAddress')], sourceName: `${SOURCE.buildingTitle(raw)} 표제부 도로명·지번 주소`, sourceDate: regDate, notes };
    }
    case 'mainUse': {
      if (!t || !nonBlank(t.building.mainUse)) return blank('NO_PUBLIC_RECORD', ['주용도 미기재']);
      const detail = nonBlank(t.building.detailUse) ? ` (상세: ${t.building.detailUse.trim()})` : '';
      return { value: { mainUse: t.building.mainUse.trim(), detailUse: (t.building.detailUse || '').trim() }, display: `${t.building.mainUse.trim()}${detail}`, connection: 'OK', evidence: [ev(raw, 'building.mainUse'), ev(raw, 'building.detailUse')], sourceName: SOURCE.buildingTitle(raw), sourceDate: regDate, notes: [] };
    }
    case 'floorCounts': {
      if (!t || !positive(t.building.groundFloors)) return blank('NO_PUBLIC_RECORD', ['지상층수 미기재']);
      const g = t.building.groundFloors;
      const b = t.building.basementFloors;
      const notes = [];
      const parts = [`지상 ${g}층`];
      if (positive(b)) parts.push(`지하 ${b}층`);
      else notes.push('지하층 0 — 지하 없음과 미기재를 구분할 수 없어 적지 않음');
      return { value: { groundFloors: g, basementFloors: positive(b) ? b : null }, display: parts.join(' / '), connection: 'OK', evidence: [ev(raw, 'building.groundFloors'), ev(raw, 'building.basementFloors')], sourceName: SOURCE.buildingTitle(raw), sourceDate: regDate, notes };
    }
    case 'landArea': {
      // App order (discoveryPatch.ts): 표제부 대지면적 first, then VWorld. Recap values never count as official.
      const titleArea = t && !t.recapKeys.includes('landAreaSqm') && positive(t.building.landAreaSqm) && !(t.building.unrecordedFields || []).includes('landAreaSqm') ? t.building.landAreaSqm : null;
      const vw = positive(lp?.landAreaSqm) ? lp.landAreaSqm : null;
      const pnu = lp?.pnu || '';
      const parcelNote = `필지 1개(PNU ${pnu || '미상'}) 기준, 걸친 필지 미확인 → 토지대장 확인`;
      if (titleArea && vw && titleArea !== vw) {
        return { value: titleArea, display: `${fmtNum(titleArea)}㎡`, connection: 'CONFLICT', label: LABELS.draft, draftKind: 'conflict', origin: 'draft', evidence: [ev(raw, 'building.landAreaSqm'), ev(raw, 'landProfile.landAreaSqm')], sourceName: '건축물대장 표제부 대 VWorld 토지특성', sourceDate: regDate, notes: [`표제부 ${fmtNum(titleArea)}㎡ ≠ VWorld ${fmtNum(vw)}㎡ — 사람이 정함`] };
      }
      if (titleArea) return { value: titleArea, display: `${fmtNum(titleArea)}㎡`, connection: 'OK', evidence: [ev(raw, 'building.landAreaSqm')], sourceName: SOURCE.buildingTitle(raw), sourceDate: regDate, notes: [] };
      if (vw) {
        const evidence = [ev(raw, 'landProfile.landAreaSqm')];
        if (lp?.raw?.characteristic?.lndpclAr !== undefined) evidence.push(ev(raw, 'landProfile.raw.characteristic.lndpclAr'));
        return { value: vw, display: `${fmtNum(vw)}㎡`, connection: 'OK', evidence, sourceName: `${SOURCE.vworld(raw)} 토지특성 lndpclAr`, sourceDate: charDate(lp), notes: [parcelNote, '건축물대장 표제부 대지면적 미기재'] };
      }
      if (t?.recapKeys.includes('landAreaSqm') && positive(raw.building.landAreaSqm)) {
        return { value: raw.building.landAreaSqm, display: `${fmtNum(raw.building.landAreaSqm)}㎡`, connection: 'OK', label: LABELS.draft, draftKind: 'recap_candidate', origin: 'draft', evidence: [ev(raw, 'building.landAreaSqm')], sourceName: '건축물대장 총괄표제부', sourceDate: regDate, notes: ['총괄표제부 후보(사람 확인 전, 계산 입력에 쓰지 않음)'] };
      }
      return blank('NO_PUBLIC_RECORD', ['대지면적 공부상 미기재']);
    }
    case 'landNumber': {
      const v = getPath(raw, fieldDef.path);
      if (!positive(v)) return blank('NO_PUBLIC_RECORD', ['값 없음']);
      const price = lp?.raw?.price;
      const evidence = [ev(raw, fieldDef.path)];
      if (price?.pblntfPclnd !== undefined) evidence.push(ev(raw, 'landProfile.raw.price.pblntfPclnd'));
      return { value: v, display: `${fmtNum(v)}${fieldDef.unit || ''}`, connection: 'OK', evidence, sourceName: `${SOURCE.vworld(raw)} 개별공시지가`, sourceDate: priceDate(lp), notes: [] };
    }
    case 'priceYear': {
      // A12 comes from the price row itself (API standardYear falls back to the calendar year when there is no price row).
      const v = lp?.raw?.price?.stdrYear;
      if (!nonBlank(v) || !positive(lp?.officialLandPricePerSqm)) return blank('NO_PUBLIC_RECORD', ['개별공시지가 행 없음 — 기준연도도 비움']);
      return { value: String(v).trim(), display: String(v).trim(), connection: 'OK', evidence: [ev(raw, 'landProfile.raw.price.stdrYear')], sourceName: `${SOURCE.vworld(raw)} 개별공시지가`, sourceDate: priceDate(lp), notes: [] };
    }
    case 'landText': {
      const v = getPath(raw, fieldDef.path);
      if (!nonBlank(v)) return blank('NO_PUBLIC_RECORD', ['값 없음']);
      return { value: String(v).trim(), display: String(v).trim(), connection: 'OK', evidence: [ev(raw, fieldDef.path)], sourceName: `${SOURCE.vworld(raw)} 토지특성`, sourceDate: charDate(lp), notes: [] };
    }
    case 'zoning': {
      // Priority as discoveryPatch.ts (landUseZones → primaryUseZone), but only names on the 용도지역 whitelist count:
      // the API's primaryUseZone can fall back to the first overlay (구역·지구), which is not a zoning district.
      const isZone = (n) => ctx.registry.riskRules.zoningNames.includes(String(n || '').trim());
      const zones = (raw.landUseZones || []).map((z) => z?.name).filter(isZone);
      if (zones.length && ctx.providers.landUseZones.connection === 'OK') return { value: zones.join(', '), display: zones.join(', '), connection: 'OK', evidence: [ev(raw, 'landUseZones')], sourceName: '건축HUB 지역지구', sourceDate: regDate, notes: [] };
      const useDate = (lp?.raw?.useRows || []).map((r) => r.lastUpdtDt).filter(Boolean).sort().at(-1);
      if (isZone(lp?.primaryUseZone)) {
        return { value: lp.primaryUseZone.trim(), display: lp.primaryUseZone.trim(), connection: 'OK', evidence: [ev(raw, 'landProfile.primaryUseZone')], sourceName: `${SOURCE.vworld(raw)} 토지특성·토지이용계획`, sourceDate: useDate ? `갱신 ${useDate}` : '', notes: [] };
      }
      if (isZone(lp?.raw?.characteristic?.prposArea1Nm)) {
        return { value: lp.raw.characteristic.prposArea1Nm.trim(), display: lp.raw.characteristic.prposArea1Nm.trim(), connection: 'OK', evidence: [ev(raw, 'landProfile.raw.characteristic.prposArea1Nm')], sourceName: `${SOURCE.vworld(raw)} 토지특성 prposArea1Nm`, sourceDate: charDate(lp), notes: [] };
      }
      return blank('NO_PUBLIC_RECORD', [`용도지역 없음(목록 밖 값: ${lp?.primaryUseZone || '—'})`]);
    }
    case 'roadSide': {
      if (!nonBlank(lp?.roadSide)) return blank('NO_PUBLIC_RECORD', ['도로접면 없음']);
      return { value: `도로접면 ${lp.roadSide} (토지특성)`, display: `도로접면 ${lp.roadSide} (토지특성)`, connection: 'OK', evidence: [ev(raw, 'landProfile.roadSide')], sourceName: `${SOURCE.vworld(raw)} 토지특성 roadSideCodeNm`, sourceDate: charDate(lp), notes: ['실제 도로 폭은 재지 않음'] };
    }
    default: throw new Error(`unknown official derive ${fieldDef.derive}`);
  }
}

function deriveRisks(raw, ctx) {
  const rules = ctx.registry.riskRules;
  const lp = raw.landProfile;
  const vworld = ctx.providers.vworldLandProfile;
  const rows = vworld.connection === 'OK' && Array.isArray(lp?.raw?.useRows) ? lp.raw.useRows : [];
  const zoningNames = new Set(rules.zoningNames);
  const groups = new Map();
  const excludedRows = [];
  rows.forEach((row, i) => {
    const name = String(row?.prposAreaDstrcCodeNm || '').trim();
    const relation = String(row?.cnflcAtNm || '').trim();
    const path = `landProfile.raw.useRows[${i}]`;
    if (!name || !rules.relations.includes(relation)) { excludedRows.push({ path, name, relation, reason: `관계 '${relation}'은 포함/저촉이 아님` }); return; }
    if (zoningNames.has(name)) { excludedRows.push({ path, name, relation, reason: '용도지역 행(용도지역 목록, A15 칸)' }); return; }
    const key = `${name}|${relation}`;
    if (!groups.has(key)) groups.set(key, { name, relation, paths: [], dates: [] });
    groups.get(key).paths.push(path);
    if (row.lastUpdtDt) groups.get(key).dates.push(row.lastUpdtDt);
  });
  const lines = [...groups.values()].map((g) => ({
    kind: 'land_use_plan', name: g.name, relation: g.relation, count: g.paths.length, paths: g.paths,
    text: `${g.name} ${g.relation}${g.paths.length > 1 ? `(지정 기록 ${g.paths.length}건)` : ''}`,
    ...(rules.reviewFlagTerms.some((term) => g.name.includes(term)) ? { reviewFlag: rules.reviewFlag } : {}),
  }));
  const evidence = lines.flatMap((l) => l.paths.map((p) => ev(raw, p)));
  const t = ctx.title;
  if (t && ctx.providers.buildingTitle.connection === 'OK') {
    const unrec = new Set(t.building.unrecordedFields || []);
    // 대지면적 is left out when A4 holds a VWorld value (the line explains the blank E1–E4/E6 cells).
    if (ctx.cells.A4?.connection === 'OK' && ctx.cells.A4?.value) unrec.delete('landAreaSqm');
    const names = UNRECORDED_NAMES.filter(([k]) => unrec.has(k)).map(([, n]) => n);
    if (names.length) {
      const year = /^\d{4}/.test(t.building.completionDate || '') ? `(${t.building.completionDate.slice(0, 4)}년 사용승인)` : '';
      lines.push({ kind: 'register_unrecorded', fields: UNRECORDED_NAMES.filter(([k]) => unrec.has(k)).map(([k]) => k), paths: ['building.unrecordedFields'], text: `건축물대장에 ${names.join('·')} 미기재${year}` });
      evidence.push(ev(raw, 'building.unrecordedFields'));
      if (year) evidence.push(ev(raw, 'building.completionDate'));
    }
  }
  // Land-use plan state: provider failure → NOT_CONNECTED; ok but 0 rows → UNKNOWN_EMPTY (an empty body is not "no restriction").
  const planState = vworld.connection !== 'OK' ? 'NOT_CONNECTED' : rows.length ? 'OK' : 'UNKNOWN_EMPTY';
  const planNote = planState === 'NOT_CONNECTED' ? `토지이용계획 데이터 미연결(${vworld.reason}) — 규제 행을 확인하지 못함`
    : planState === 'UNKNOWN_EMPTY' ? '토지이용계획 행 0 — 규제 없음이 아니라 확인하지 못한 것으로 봄' : '';
  if (!lines.length) return blank(planState === 'OK' ? 'NO_PUBLIC_RECORD' : planState, [planNote || '포함/저촉 행 없음'], { excludedRows });
  const useDate = rows.map((r) => r.lastUpdtDt).filter(Boolean).sort().at(-1);
  const notes = ['원문 용어 그대로 옮김(줄이거나 고쳐 쓰지 않음). 행마다 허가 대상·용도·기간은 이 자료에 없음'];
  if (lines.some((l) => l.reviewFlag)) notes.push(`'${rules.reviewFlag}' 표시 행은 대표가 뺄지 정함`);
  if (planNote) notes.push(planNote);
  return { value: lines, display: lines.map((l) => l.text).join('\n'), connection: planState, evidence, sourceName: `${SOURCE.vworld(raw)} 토지이용계획 cnflcAtNm(포함/저촉) · 건축물대장 unrecordedFields`, sourceDate: useDate ? `갱신 ${useDate} · 조회 ${collectedDate(raw, ctx)}` : `조회 ${collectedDate(raw, ctx)}`, notes, excludedRows };
}

function deriveCalc(fieldDef, raw, ctx) {
  if (fieldDef.derive === 'awaitingInput') {
    return blank('AWAITING_INPUT', [`${fieldDef.inputs[0]} 입력 뒤 앱이 계산: ${fieldDef.formula}`], { formula: fieldDef.formula, inputs: fieldDef.inputs });
  }
  const inputs = fieldDef.inputs.map((id) => ctx.cells[id]);
  const usable = (c) => c && c.label === LABELS.fact && c.connection === 'OK' && positive(c.value);
  const badIndex = inputs.findIndex((c) => !usable(c));
  if (badIndex >= 0) {
    const bad = inputs[badIndex];
    const reason = !bad ? `입력 칸 ${fieldDef.inputs[badIndex]} 없음` : bad.label !== LABELS.fact ? `입력 ${bad.id}가 공식 사실이 아님(${bad.draftKind || bad.label})` : `입력 ${bad.id} 비어 있음(${bad.connection})`;
    return blank(bad?.connection === 'NOT_CONNECTED' ? 'NOT_CONNECTED' : 'NO_PUBLIC_RECORD', [`계산하지 않음 — ${reason}. 0을 넣지 않음`], { formula: fieldDef.formula, inputs: fieldDef.inputs });
  }
  let value;
  let display;
  if (fieldDef.derive === 'pyeong') { value = pyeongOf(inputs[0].value); display = `${fmtNum(value)}평`; }
  else if (fieldDef.derive === 'product') {
    value = Math.round(inputs[0].value * inputs[1].value);
    display = `${fmtNum(value)}원 (약 ${fmtNum(Math.round(value / 1e7) / 10)}억)`;
  } else throw new Error(`unknown calc ${fieldDef.derive}`);
  const notes = [];
  if (fieldDef.note) notes.push(fieldDef.note);
  if (inputs.some((c) => c.id === 'A4')) notes.push('A4가 필지 1개 값이면 이 값도 필지 1개 기준');
  let connection = 'OK';
  let label;
  let draftKind;
  let origin;
  const evidence = [];
  if (fieldDef.crossCheck) {
    const api = getPath(raw, fieldDef.crossCheck);
    if (api !== undefined && api !== null) evidence.push(ev(raw, fieldDef.crossCheck));
    if (positive(api) && api !== value) {
      connection = 'CONFLICT'; label = LABELS.draft; draftKind = 'conflict'; origin = 'draft';
      notes.push(`API 값 ${fmtNum(api)} ≠ 계산 ${fmtNum(value)} — 사람이 정함`);
    } else if (positive(api)) notes.push(`API 값(${fieldDef.crossCheck})과 같음`);
  }
  // 기준일 = the earliest date among the input cells (§3.4 Evidence); each input's own basis is listed too.
  const dates = inputs.flatMap((c) => String(c.sourceDate || '').match(/\d{4}-\d{2}-\d{2}/g) || []).sort();
  const sourceDate = `${dates[0] ? `기준일 ${dates[0]}(입력 칸 중 가장 이른 날짜)` : '기준일 미상'} · 입력: ${inputs.map((c) => `${c.id} ${c.sourceDate || '—'}`).join(' / ')}`;
  return { value, display, connection, label, draftKind, origin, formula: fieldDef.formula, inputs: fieldDef.inputs, evidence, sourceName: `계산: ${fieldDef.formula}`, sourceDate, notes };
}

function deriveDraft(fieldDef, raw, ctx) {
  switch (fieldDef.derive) {
    case 'stationName':
    case 'stationDistance': {
      const prov = ctx.providers.nearestStation;
      const st = raw.nearestStation;
      if (prov.connection !== 'OK') return blank(prov.connection, [`nearestStation: ${prov.reason}`]);
      if (fieldDef.derive === 'stationName') {
        if (!nonBlank(st?.name)) return blank('NO_PUBLIC_RECORD', ['역 결과 없음']);
        return { value: st.name, display: st.name, connection: 'OK', evidence: [ev(raw, 'nearestStation.name')], sourceName: SOURCE.kakaoStation(), sourceDate: `조회 ${collectedDate(raw, ctx)}`, notes: ['공공 출처 아님. 카카오 저장 허용 범위 검토 중(감사 B2)'] };
      }
      if (!(typeof st?.distanceMeters === 'number' && Number.isFinite(st.distanceMeters))) return blank('NO_PUBLIC_RECORD', ['거리 없음']);
      const display = `${Math.round(st.distanceMeters).toLocaleString('ko-KR')}m (직선)`; // = discoveryPatch.ts stationDistance
      return { value: display, display, connection: 'OK', evidence: [ev(raw, 'nearestStation.distanceMeters'), ev(raw, 'nearestStation.basis')], sourceName: `${SOURCE.kakaoStation()} · ${st.basis || ''}`.trim(), sourceDate: `조회 ${collectedDate(raw, ctx)}`, notes: [fieldDef.note, '걸어서 가는 거리가 아님'].filter(Boolean) };
    }
    case 'reportPurposeDefault':
      return { value: 'analysis', display: "`analysis` (화면: '분석 보고서 (매물 아님)')", connection: 'OK', templateId: fieldDef.templateId, evidence: [], sourceName: '설계 v0.2 §12 기본값', sourceDate: '', notes: ['위임(B5) 확인 전 기본값. 비우면 코드 기본값 exclusive_sale. 대표가 위임 근거를 보고 바꿈'] };
    case 'nearbyTransactionsHeld': {
      const c = ctx.classification;
      const notes = [`${fieldDef.recommendation}. 후보가 시세 근거로 읽힐 위험은 사람이 판단`, 'P1(S5)에서 보류 초안을 만듦. P0는 분류만(§S3 분류표)'];
      if (c.connection !== 'OK') notes.push(`실거래 ${c.connection === 'UNKNOWN_EMPTY' ? '0건 또는 조회 실패(구분 불가)' : c.connection}`);
      return blank('DRAFT_DEFERRED_P1', notes, { recommendation: fieldDef.recommendation });
    }
    case 'draftDeferred':
      return blank('DRAFT_DEFERRED_P1', ['P1(S5 규칙 템플릿)에서 생성. P0는 서술 초안을 만들지 않음']);
    default: throw new Error(`unknown draft derive ${fieldDef.derive}`);
  }
}

function deriveHuman(fieldDef, raw, ctx) {
  const notes = [];
  const t = ctx.title;
  if (fieldDef.note) notes.push(fieldDef.note);
  switch (fieldDef.derive) {
    case 'priceEstimateNote':
      if (ctx.classification.connection !== 'OK') notes.push(`자동 추정은 참고하지 않음: 실거래 공급원 상태 ${ctx.classification.connection}(근거 거래 수를 알 수 없음)`);
      else if (raw.priceEstimate?.state) notes.push(`자동 추정 상태 '${raw.priceEstimate.state}'${raw.priceEstimate.note ? ` — ${raw.priceEstimate.note}` : ''}. 추정값을 이 칸에 넣지 않음`);
      break;
    case 'activityEvidenceNote': {
      const months = (raw.usageEvidence?.monthly || []).filter((m) => positive(m?.electricityKwh) || positive(m?.gasKwh));
      const e = ctx.providers.electricityUsage.connection;
      if (months.length) notes.push(`에너지 관측(활동 흔적, 점유 확정 아님): ${months.map((m) => `${m.useYm.slice(0, 4)}-${m.useYm.slice(4)} ${[positive(m.electricityKwh) ? `전기 ${fmtNum(m.electricityKwh)}kWh` : '', positive(m.gasKwh) ? `가스 ${fmtNum(m.gasKwh)}` : ''].filter(Boolean).join('·')}`).join(', ')}`);
      else notes.push(`에너지: ${e === 'UNKNOWN_EMPTY' ? '관측 0 — 사용 없음 또는 조회 실패(구분 불가)' : e}`);
      const b = ctx.providers.operatingBusinesses;
      if (b.connection === 'OK') notes.push(`같은 주소 업소 ${raw.operatingBusinessEvidence?.sameAddressCount ?? (raw.operatingBusinessEvidence?.sameAddress || []).length}곳(소상공인 상가정보, 활동 흔적)`);
      else notes.push(`업소: 데이터 미연결(${b.reason})`);
      notes.push('임차인 수·명도 가능 여부는 대표 자료가 필요');
      break;
    }
    case 'unrecordedNote': {
      const unrec = t?.building?.unrecordedFields || [];
      const op = fieldDef.officialWhenRecorded;
      if (op && t && ctx.providers.buildingTitle.connection === 'OK' && !t.recapKeys.includes(fieldDef.unrecordedKey) && !unrec.includes(fieldDef.unrecordedKey)) {
        const v = t.building[op.path.split('.').pop()];
        if (positive(v)) {
          return { value: v, display: `${fmtNum(v)}${op.unit}`, connection: 'OK', label: LABELS.fact, origin: 'public_raw', evidence: [ev(raw, op.path)], sourceName: SOURCE.buildingTitle(raw), sourceDate: `조회 ${collectedDate(raw, ctx)}`, notes: [...notes, '표제부 기재값(사람 검증 아님)', ...(op.note ? [op.note] : [])] };
        }
      }
      if (unrec.includes(fieldDef.unrecordedKey)) notes.push('표제부 미기재. 0을 넣지 않음');
      if (t?.recapKeys.includes(fieldDef.unrecordedKey) && raw.building?.[fieldDef.unrecordedKey] != null) notes.push(`총괄표제부 후보 값 ${raw.building[fieldDef.unrecordedKey]} — 사람 확인 전 반영하지 않음`);
      if (fieldDef.referenceCalc === 'groundFloorAreaRatio' && ctx.cells.A4?.label === LABELS.fact && ctx.cells.A4.connection === 'OK' && ctx.providers.buildingFloors.connection === 'OK') {
        const ground = round2((raw.floors || []).filter((f) => f.floorType === '지상').reduce((s, f) => s + (Number(f.areaSqm) || 0), 0));
        if (ground > 0) notes.push(`참고: 지상층 합계 ${fmtNum(ground)}㎡ ÷ 대지 ${fmtNum(ctx.cells.A4.value)}㎡ = 약 ${fmtNum(Math.round((ground / ctx.cells.A4.value) * 1000) / 10)}%(층별개요 계산, 공부상 수치 아님 → 이 칸에 넣지 않음)`);
      }
      break;
    }
    case 'photoPolicyNote':
      notes.push('실제 촬영 사진·촬영일·촬영자 필요. 생성 이미지·다른 건물 사진 금지');
      if (ctx.bangbae) notes.push('방배동 815-11: 실내 사진 금지 — 실외·도로·주변만(물건별 사진 정책)');
      else if (fieldDef.id === 'D2') notes.push('실내 사진은 매도인이 허락할 때만');
      break;
    default: break;
  }
  return blank('HUMAN_INPUT', notes);
}

export function buildPackage({ registry, raw, input, mode, rawSha256, registrySha256, responseKind, bangbae = false, appPatch = null, receivedAt = null, addressCheck = null, drafts = false }) {
  const providers = providerConnections(raw, responseKind);
  const ctx = { registry, providers, title: titleOnly(raw), cells: {}, bangbae, classification: null, receivedAt };
  ctx.classification = classifyTrades(raw, providers);
  const cells = [];
  for (const def of registry.fields) {
    let d;
    if (def.kind === 'official') d = deriveOfficial(def, raw, ctx);
    else if (def.kind === 'calc') d = deriveCalc(def, raw, ctx);
    else if (def.kind === 'draft') d = deriveDraft(def, raw, ctx);
    else d = deriveHuman(def, raw, ctx);
    const label = d.label || def.defaultLabel;
    const draftKind = label === LABELS.draft ? (d.draftKind || def.draftKind || 'template') : undefined;
    const origin = d.value == null ? 'blank' : d.origin || (def.kind === 'official' ? 'public_raw' : def.kind === 'calc' ? 'calculated' : 'draft');
    const cell = {
      id: def.id, section: def.section, field: def.field, keys: def.keys, label,
      ...(draftKind ? { draftKind } : {}),
      value: d.value ?? null, display: d.display || '', origin, humanVerified: false, connection: d.connection,
      evidence: d.evidence || [], sourceName: d.sourceName || '', sourceDate: d.sourceDate || '', notes: d.notes || [],
      ...(d.formula ? { formula: d.formula, inputs: d.inputs } : {}),
      ...(d.templateId ? { templateId: d.templateId } : {}),
      ...(d.recommendation ? { recommendation: d.recommendation } : {}),
      ...(d.excludedRows?.length ? { excludedRows: d.excludedRows } : {}),
    };
    ctx.cells[def.id] = cell;
    cells.push(cell);
  }
  // S4 ③: app (discoveryPatchFrom) value differs → CONFLICT, label lowered to 초안.
  const appCrossCheck = [];
  if (appPatch) {
    for (const cell of cells) {
      if (cell.value == null || !['public_raw', 'calculated'].includes(cell.origin) || cell.keys.length !== 1) continue;
      const key = cell.keys[0];
      if (['name', 'address', 'risks'].includes(key) || !(key in appPatch)) continue;
      const mine = cell.value && typeof cell.value === 'object' ? cell.value[key] : cell.value;
      const same = typeof mine === 'number' ? Number(appPatch[key]) === mine : String(appPatch[key]) === String(mine);
      appCrossCheck.push({ id: cell.id, key, same });
      if (!same) {
        cell.connection = 'CONFLICT'; cell.label = LABELS.draft; cell.draftKind = 'conflict'; cell.origin = 'draft';
        cell.notes.push(`앱 discoveryPatchFrom 값 '${appPatch[key]}'와 다름 — 사람이 정함`);
      }
    }
  }
  // P1 S5: rule-template drafts (no model). Off unless asked, so the P0 package shape stays reproducible.
  // The agent has no Data Room access, so it never sees a verified comparable (verifiedComparables=false).
  const draftSummary = drafts ? applyDrafts(cells, { cells: ctx.cells, raw, providers, classification: ctx.classification, registry, reportPurpose: ctx.cells.B6?.value, verifiedComparables: false }) : null;
  const labelCounts = Object.fromEntries(LABEL_LIST.map((l) => [l, cells.filter((c) => c.label === l).map((c) => c.id)]));
  const core = ['buildingTitle', 'vworldLandProfile'].every((p) => providers[p].connection !== 'OK');
  return {
    packageSchema: PACKAGE_SCHEMA,
    _meta: {
      status: mode === 'replay' ? 'SAMPLE/REPLAY' : 'LIVE_READ/UNVERIFIED',
      statusKo: mode === 'replay' ? '저장 응답 재생 결과(샘플). 실데이터 E2E 아님. 발행본 아님' : '운영 공공조회 1회 읽기 결과. 사람 검증 전. 발행본 아님',
      note: '공식 사실 = 공공자료 원문 그대로(사람 검증 아님, humanVerified:false). 후보 거래는 확정이 아님',
    },
    input: { query: input, mode },
    registry: { id: registry.registryId, version: registry.version, sha256: registrySha256 },
    raw: { sha256: rawSha256, kind: responseKind, collectedAt: raw.collectedAt || null, ...(raw.collectedAt ? {} : { receivedAt }), status: raw.status },
    address: addressCheck ? { by: addressCheck.by, key: addressCheck.key, registerCheck: addressCheck.registerCheck, humanCheckFirst: addressCheck.humanCheckFirst } : null,
    state: core ? 'BLOCKED_CORE' : 'SHEET_READY',
    providers,
    classification: ctx.classification,
    appCrossCheck,
    ...(draftSummary ? { drafts: draftSummary } : {}),
    cells,
    labelCounts,
  };
}

// ---------- fixture (facts only, SAMPLE/REHEARSAL) — scaffolding for P1 S8 ----------
export function buildFixtureFacts(pkg) {
  const property = { recordClass: 'qa_fixture', reportPurpose: 'analysis' };
  const included = [];
  for (const c of pkg.cells) {
    if (c.value == null || ![LABELS.fact, LABELS.calc].includes(c.label) || c.connection !== 'OK') continue;
    included.push(c.id);
    if (c.id === 'A2') continue; // app address field is the Kakao value; the rehearsal sets it from the register road address below
    if (c.id === 'A7') property.mainUse = c.value.mainUse;
    else if (c.id === 'A8') { property.groundFloors = c.value.groundFloors; if (c.value.basementFloors) property.basementFloors = c.value.basementFloors; }
    else if (c.id === 'C10') property.risks = c.value.filter((l) => !l.reviewFlag).map((l) => l.text).join('\n');
    else property[c.keys[0]] = c.value;
  }
  const a2 = pkg.cells.find((c) => c.id === 'A2');
  if (a2?.value?.roadAddress) property.address = a2.value.roadAddress.replace(/\s*\([^)]*\)\s*$/, '');
  if (property.buildingName) property.name = `${property.buildingName} [리허설]`;
  return {
    _meta: {
      status: 'SAMPLE/REHEARSAL — not issued', recordClass: 'qa_fixture',
      source: `report-draft package ${pkg.registry.id}@${pkg.registry.version}, raw ${pkg.raw.sha256.slice(0, 12)}`,
      included, note: "공식 사실·계산값(연결 OK)만. 초안·대표 입력·현장 칸은 넣지 않음. C10의 '뺄지 검토' 행은 넣지 않음",
    },
    property,
  };
}
