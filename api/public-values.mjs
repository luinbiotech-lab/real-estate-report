/*
 * GET /api/public-values?ref=<public listing id> — 공개 값 전용 읽기 엔드포인트 (2026-12-25, 제안 단계).
 *
 * 상대: daon-platform worker/reportPublic.ts (PROPOSAL, 경로 꺼짐). 그 클라이언트가 부를 수 있는 RER 쪽 짝이다.
 *
 * 켜는 조건(fail closed, 전부 서버 전용):
 *   ① env PUBLIC_VALUES_API_ENABLED === 'true'. 아니면 요청을 읽지 않고(메서드·주소·헤더 파싱 없음, 공급원·DB 호출 없음)
 *      404 + NOT_CONNECTED("데이터 미연결")만 돌려준다.
 *   ② env REPORT_API_PUBLIC_VALUES_KEY(32자 이상) 설정 + 요청 헤더 x-public-values-key 일치(상수 시간 비교).
 *      이름은 소비자(daon-platform worker/reportPublic.ts)의 env.REPORT_API_PUBLIC_VALUES_KEY·헤더와 같다.
 *   ③ 요청 제한 두 개가 주입되어 있어야 한다. 이 저장소에는 아직 서버리스용 공유 요청 제한이 없으므로 기본값은 없음
 *      → ①을 켜도 ②·③이 없으면 503 guard_missing으로 거부한다(인증·제한 없이 켜지지 않음).
 *      - preAuthRateLimit(clientId): 키가 맞지 않는 요청용, 느슨한 IP별 제한(키 추측·비인증 폭주 차단).
 *      - authRateLimit(callerId): 키가 맞는 요청용, 인증된 호출자 기준 제한(callerId = 'auth:' + 비밀값 해시 앞 16자).
 *      유일한 소비자는 Cloudflare Worker라 그 사용자 전부가 CF 송신 IP를 나눠 쓴다. 비인증 폭주가 같은 IP 버킷을 채워도
 *      인증된 호출은 별도 버킷이라 429가 나지 않는다.
 *   순서: 키 일치 여부는 상수 시간으로 먼저 계산만 하고, 어떤 응답(401·405·이후 단계)보다 먼저 해당 제한을 건다
 *      → 키 없이·틀린 키로 추측하는 요청은 401·405 전에 IP별 제한에 걸린다.
 *   ACCEPTED: 맞는 키는 IP별 제한을 거치지 않으므로, 제한에 걸린 IP에서도 맞는 키는 통과한다(429와 200의 차이).
 *      비밀값이 32자 이상 무작위라 추측은 현실적으로 불가능하다는 전제다. 짧거나 사람이 고른 값을 쓰면 이 전제가 깨진다.
 *   비밀값은 코드·vercel.json에 없다. 헤더 이름만 코드에 있다.
 *
 * 입력 선택: ref = 공개 게시된 매물의 public_id(UUID, public_listings.public_id).
 *   - 주소 입력은 쓰지 않는다(임의 주소 조회 프록시가 되고, "게시된 매물만"을 보장할 수 없으며, 카카오 주소 해석에 기댐).
 *   - 내부 Property id는 쓰지 않는다(구매자 화면에도 나가지 않는 값이고 미게시 매물까지 닿음).
 *   - public_id는 게시할 때 만들어지는 무작위 UUID. 모르는 id·초안·철회는 모두 같은 404(본문도 같음: '공개 값 없음').
 *
 * 출력: 운영(operational) 매물의, 사람이 검증한(verificationStatus='verified') 공공 출처 값만.
 *   - 출처는 정확히 일치하는 허용 출처 이름(ALLOWED_SOURCES)만 인정한다. 부분 일치 없음("… AI 추정" 같은 이름은 탈락).
 *   - 추정·계산·AI 추론·미검증 값은 싣지 않는다(라벨 붙여 싣지도 않음).
 *   - sample·qa_fixture·분류 없음(recordClass) 매물은 값 없이 404(공개 응답에 예시 값이 섞이지 않음).
 *   - 실거래는 후보다. 기본 허용은 same_dong_candidate·regional_candidate뿐. exact_lot·masked_address_candidate는
 *     공개 스냅샷 정책(비교 거래 행 비공개)과 겹쳐 루치오 결정 전까지 내보내지 않는다.
 *   - dealAmount는 원(KRW) = sourceDealAmountTenThousandWon(만원 원값) × 10000, dealAmountSourceUnit='만원'.
 *   - 카카오(키·값 어디든 kakao, place_id, URL)와 비밀값 모양은 내보내기 직전 assertPublicValuesClean()이 한 번 더 막는다.
 *   - 대장의 0은 대부분 "미기재"다 → 면적·지상층수 0은 싣지 않는다. 지하층수는 원 필드를 그대로 싣고, 0이면
 *     undergroundFloorsNote='0 또는 미기재'를 붙인다(대장 값만으로 구분 불가).
 *   - 게시된 운영 매물인데 검증된 묶음·거래 후보가 하나도 없으면 status 'NO_VERIFIED_VALUES'(값 없음, 'OK' 아님).
 * 실제 응답 E2E: NOT_TESTED (resolver 스텁).
 */
import { timingSafeEqual, createHash } from 'node:crypto';

export const PUBLIC_VALUES_FLAG = 'PUBLIC_VALUES_API_ENABLED';
export const PUBLIC_VALUES_SECRET_ENV = 'REPORT_API_PUBLIC_VALUES_KEY';
export const PUBLIC_VALUES_KEY_HEADER = 'x-public-values-key';
export const MIN_SECRET_LENGTH = 32;
export const NOT_CONNECTED_MESSAGE = '데이터 미연결';
/** 모르는 id·미게시·철회·비운영 매물에 똑같이 쓰는 중립 문구(존재 여부를 드러내지 않음). */
export const NOT_FOUND_MESSAGE = '공개 값 없음';
export const NO_VERIFIED_VALUES_STATUS = 'NO_VERIFIED_VALUES';
export const NO_VERIFIED_VALUES_MESSAGE = '검증된 공개 값 없음';
export const MAX_TRADE_CANDIDATES = 20;
export const MATCH_LEVELS = Object.freeze(['exact_lot', 'masked_address_candidate', 'same_dong_candidate', 'regional_candidate']);
/** 루치오 결정 전 기본 허용 단계. exact_lot·masked_address_candidate는 제외. */
export const PUBLIC_TRADE_LEVELS = Object.freeze(['same_dong_candidate', 'regional_candidate']);
export const UNDERGROUND_ZERO_NOTE = '0 또는 미기재';

/** 정확히 일치해야 하는 허용 출처 이름(묶음별). api/property-discovery.mjs의 sources 이름과 같다. */
export const ALLOWED_SOURCES = Object.freeze({
  buildingRegister: Object.freeze(['국토교통부 건축HUB 건축물대장정보']),
  land: Object.freeze(['국토교통부 VWorld NED 토지정보']),
  officialLandPrice: Object.freeze(['국토교통부 VWorld NED 토지정보']),
  trade: Object.freeze(['국토교통부 상업업무용 부동산 매매 실거래가', '국토교통부 토지 매매 실거래가']),
});

/** 응답에 실을 수 있는 사유 코드. resolver가 다른 값을 주면 'not_connected'로 바꾼다. */
export const REASON_CODES = Object.freeze([
  'disabled', 'guard_missing', 'unauthorized', 'rate_limited', 'method_not_allowed', 'not_found',
  'resolver_not_connected', 'upstream_error', 'guard_blocked', 'not_connected',
]);
const RESOLVER_REASONS = new Set(['resolver_not_connected', 'upstream_error', 'not_connected']);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BLOCKED_KEY = /kakao|place[_-]?id/i;
const BLOCKED_VALUE = /kakao|place[_-]?id|https?:|:\/\/|www\.|\.(com|net|kr|co|io)\b/i;
const SECRET_LIKE = /service[_-]?key|serviceKey|api[_-]?key|secret|token|service[_-]?role|authorization|bearer\s|eyJ[A-Za-z0-9_-]{10,}/i;
/** 추정·계산·AI 추론 표시. 이런 표시가 있는 묶음·행은 통째로 버린다. */
const NON_FACT_BASIS = new Set(['estimated', 'calculated', 'ai_inference', 'needs_on_site_verification', 'sample', 'test']);

export function publicValuesEnabled(env = process.env) {
  return env?.[PUBLIC_VALUES_FLAG] === 'true';
}
const configuredSecret = (env) => {
  const s = typeof env?.[PUBLIC_VALUES_SECRET_ENV] === 'string' ? env[PUBLIC_VALUES_SECRET_ENV] : '';
  return s.length >= MIN_SECRET_LENGTH ? s : '';
};
const reasonCode = (r) => (REASON_CODES.includes(r) ? r : 'not_connected');
export const notConnected = (reason) => ({ status: 'NOT_CONNECTED', message: NOT_CONNECTED_MESSAGE, reason: reasonCode(reason) });
/** 404 본문. 어떤 이유의 not_found든 한 모양(같은 키·같은 값). */
export const notFound = () => ({ status: 'NOT_CONNECTED', message: NOT_FOUND_MESSAGE, reason: 'not_found' });

/*
 * resolver 명세(구현 전, 스키마·권한 변경 = 소유자 승인 사항):
 *   - 질의는 정확히 한 번: public_listings 에서 public_id = :ref AND status = 'published' 조건을 함께 건 단일 조회
 *     (+ 같은 질의 안에서 property_id → 그 매물의 공개 출처 값·recordClass를 묶어 읽는 RPC/view).
 *   - 먼저 id로 찾고 나중에 status를 보는 2단계 조회를 하지 않는다: 미게시·철회·모르는 id가 같은 경로·같은 시간으로
 *     0행이 되어야 응답 시간으로 존재 여부가 드러나지 않는다. 0행이면 null을 돌려준다(→ 404 not_found).
 *   - 서버 전용 자격(서비스 롤 또는 전용 RPC 권한)만 쓰고 브라우저 번들에 넣지 않는다. 응답 원문은 로그에 쓰지 않는다.
 *   - 돌려주는 값: null | NOT_CONNECTED(reason은 RESOLVER_REASONS 중 하나) |
 *     { recordClass, buildingRegister, land, officialLandPrice, trades } (각 묶음에 source·asOf·verificationStatus).
 * 지금은 스텁: 항상 NOT_CONNECTED.
 */
export async function resolvePublishedPublicValues(_publicId) {
  return notConnected('resolver_not_connected');
}

// ---- 화이트리스트 ------------------------------------------------------------------------------------
const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const finiteNum = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'string' && v.trim() !== '') { const n = Number(v.replaceAll(',', '').trim()); return Number.isFinite(n) ? n : undefined; }
  return undefined;
};
const positive = (v) => { const n = finiteNum(v); return n !== undefined && n > 0 && n < 1e15 ? n : undefined; };
const text = (v) => {
  if (typeof v !== 'string') return undefined;
  const s = v.trim();
  if (!s || s.length > 60 || BLOCKED_VALUE.test(s) || SECRET_LIKE.test(s)) return undefined;
  return s;
};
/** 실제 달력 날짜만(2026-02-31 탈락). */
export function realDate(v) {
  const m = typeof v === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.trim()) : null;
  if (!m) return undefined;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  return y >= 1900 && t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? m[0] : undefined;
}
const year = (v) => { const n = finiteNum(v); return n !== undefined && Number.isInteger(n) && n >= 1900 && n <= 2100 ? n : undefined; };

/** 사람이 검증한 사실 값인지. 추정·계산·AI 추론·예시 표시가 하나라도 있으면 아님. */
function verifiedFact(raw) {
  if (raw.verificationStatus !== 'verified') return false;
  if (raw.estimated === true || raw.aiInference === true || raw.calculated === true) return false;
  return !NON_FACT_BASIS.has(raw.valueBasis) && !NON_FACT_BASIS.has(raw.basis);
}
function provenance(raw, allowed) {
  const asOf = realDate(raw.asOf);
  return typeof raw.source === 'string' && allowed.includes(raw.source) && asOf && verifiedFact(raw) ? { source: raw.source, asOf } : undefined;
}
const compact = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));
function section(prov, values) {
  if (!prov) return undefined;
  const kept = compact(values);
  return Object.keys(kept).length ? { ...prov, ...kept } : undefined;
}

export function manwonToKrw(manwon) {
  if (typeof manwon !== 'number' || !Number.isInteger(manwon) || manwon <= 0) return undefined;
  const krw = manwon * 10000;
  return Number.isSafeInteger(krw) ? krw : undefined;
}

/** 지하층수: 원 필드(ugrndFlrCnt) 우선, 없으면 정규화 값. 0은 0으로 싣고 '0 또는 미기재'를 붙인다. */
function undergroundFloors(raw) {
  const v = raw.ugrndFlrCnt ?? raw.undergroundFloors ?? raw.basementFloors;
  const n = finiteNum(v);
  if (n === undefined || !Number.isInteger(n) || n < 0 || n > 200) return {};
  return n === 0 ? { undergroundFloors: 0, undergroundFloorsNote: UNDERGROUND_ZERO_NOTE } : { undergroundFloors: n };
}
function buildingRegisterSection(raw) {
  if (!isObj(raw)) return undefined;
  return section(provenance(raw, ALLOWED_SOURCES.buildingRegister), {
    mainUse: text(raw.mainUse),
    structure: text(raw.structure),
    groundFloors: positive(raw.groundFloors),
    ...undergroundFloors(raw),
    totalFloorAreaSqm: positive(raw.totalFloorAreaSqm),
    buildingAreaSqm: positive(raw.buildingAreaSqm),
    approvalDate: realDate(raw.approvalDate ?? raw.completionDate),
  });
}
function landSection(raw) {
  if (!isObj(raw)) return undefined;
  return section(provenance(raw, ALLOWED_SOURCES.land), {
    landCategory: text(raw.landCategory),
    landAreaSqm: positive(raw.landAreaSqm),
    useZone: text(raw.useZone ?? raw.primaryUseZone),
  });
}
function officialLandPriceSection(raw) {
  if (!isObj(raw)) return undefined;
  return section(provenance(raw, ALLOWED_SOURCES.officialLandPrice), {
    pricePerSqmKrw: positive(raw.pricePerSqmKrw ?? raw.officialLandPricePerSqm),
    baseYear: year(raw.baseYear ?? raw.standardYear),
  });
}
function tradeCandidate(raw) {
  if (!isObj(raw) || !PUBLIC_TRADE_LEVELS.includes(raw.matchLevel)) return undefined;
  if (raw.comparableExclusion) return undefined;
  const prov = provenance(raw, ALLOWED_SOURCES.trade);
  if (!prov) return undefined;
  const out = { ...prov, matchLevel: raw.matchLevel, ...compact({ dealDate: realDate(raw.dealDate), buildingUse: text(raw.buildingUse), buildingAreaSqm: positive(raw.buildingAreaSqm), landAreaSqm: positive(raw.landAreaSqm) }) };
  const manwon = finiteNum(raw.sourceDealAmountTenThousandWon);
  const krw = raw.dealAmountSourceUnit === '만원' && (raw.currency === undefined || raw.currency === 'KRW') ? manwonToKrw(manwon) : undefined;
  if (krw !== undefined && (raw.dealAmount === undefined || raw.dealAmount === krw)) {
    Object.assign(out, { dealAmount: krw, sourceDealAmountTenThousandWon: manwon, dealAmountSourceUnit: '만원', currency: 'KRW' });
  }
  return out.dealDate || out.dealAmount !== undefined ? out : undefined;
}

/**
 * 공개 값 응답, 또는 null(운영 매물이 아님 → 값 없이 404). 새 객체로 화이트리스트 키만 옮긴다.
 * 검증된 묶음·거래 후보가 하나도 남지 않으면 status 'NO_VERIFIED_VALUES'(빈 'OK'로 보이지 않게).
 */
export function buildPublicValues(raw) {
  if (!isObj(raw) || raw.recordClass !== 'operational') return null;
  const out = { status: 'OK', recordClass: 'operational', transactionCandidates: [] };
  const b = buildingRegisterSection(raw.buildingRegister); if (b) out.buildingRegister = b;
  const l = landSection(raw.land); if (l) out.land = l;
  const p = officialLandPriceSection(raw.officialLandPrice); if (p) out.officialLandPrice = p;
  const trades = Array.isArray(raw.trades) ? raw.trades : [];
  for (const row of trades) {
    if (out.transactionCandidates.length >= MAX_TRADE_CANDIDATES) break;
    const t = tradeCandidate(row);
    if (t) out.transactionCandidates.push(t);
  }
  const hasValues = out.buildingRegister || out.land || out.officialLandPrice || out.transactionCandidates.length > 0;
  if (!hasValues) return { status: NO_VERIFIED_VALUES_STATUS, message: NO_VERIFIED_VALUES_MESSAGE, recordClass: 'operational', transactionCandidates: [] };
  return out;
}

export function publicValuesLeaks(value, path = '$') {
  const out = [];
  if (typeof value === 'string') { if (BLOCKED_VALUE.test(value) || SECRET_LIKE.test(value)) out.push(path); }
  else if (Array.isArray(value)) value.forEach((v, i) => out.push(...publicValuesLeaks(v, `${path}[${i}]`)));
  else if (isObj(value)) for (const [k, v] of Object.entries(value)) {
    if (BLOCKED_KEY.test(k) || SECRET_LIKE.test(k)) out.push(`${path}.${k}(key)`);
    out.push(...publicValuesLeaks(v, `${path}.${k}`));
  }
  return out;
}
export function assertPublicValuesClean(body) {
  const leaks = publicValuesLeaks(body);
  if (leaks.length) throw new Error(`public-values guard: ${leaks.length} blocked field(s)`);
  return body;
}

// ---- HTTP ------------------------------------------------------------------------------------------------
function send(response, status, body) {
  response.statusCode = status;
  response.setHeader('content-type', 'application/json; charset=utf-8');
  response.setHeader('cache-control', 'no-store');
  response.setHeader('x-content-type-options', 'nosniff');
  response.end(JSON.stringify(body));
}
const digest = (s) => createHash('sha256').update(String(s)).digest();
function keyMatches(request, secret) {
  const h = request.headers?.[PUBLIC_VALUES_KEY_HEADER];
  const given = Array.isArray(h) ? '' : typeof h === 'string' ? h : '';
  return given !== '' && timingSafeEqual(digest(given), digest(secret));
}
/*
 * NOT_TESTED: Vercel에서 x-real-ip / x-forwarded-for를 믿어도 되는지(플랫폼이 덮어쓰는지, 클라이언트가 위조할 수 있는지)
 * 확인하지 않았다. 요청 제한을 켜기 전에 실제 배포에서 반드시 검증해야 한다(위조 가능하면 제한을 우회할 수 있음).
 */
const clientId = (request) => {
  const h = request.headers ?? {};
  const ip = String(h['x-real-ip'] ?? String(h['x-forwarded-for'] ?? '').split(',')[0] ?? '').trim();
  return ip ? createHash('sha256').update(ip).digest('hex').slice(0, 16) : '';
};
/** 인증된 호출자 버킷 id. 비밀값 자체가 아니라 해시 앞 16자(키를 바꾸면 버킷도 바뀜). */
const callerId = (secret) => `auth:${createHash('sha256').update(`public-values-caller:${secret}`).digest('hex').slice(0, 16)}`;

/**
 * NOT_CONNECTED는 항상 2xx가 아닌 상태로 보낸다(daon-platform 클라이언트는 2xx이면 본문을 정리하고, 본문 status가 'OK'가 아니면 NOT_CONNECTED).
 * NO_VERIFIED_VALUES는 200으로 보낸다(정상 결과: 게시됐지만 검증 값 없음). 값 묶음은 싣지 않는다.
 * preAuthRateLimit(clientId)·authRateLimit(callerId) → true(허용) | false(초과). 둘 다 주입되지 않으면 켜지지 않는다.
 * 키가 틀리면 preAuthRateLimit만, 맞으면 authRateLimit만 돈다. 둘 다 메서드 검사·401보다 먼저 돈다.
 * build는 시험용 주입점이다(기본값 buildPublicValues). 출력 가드 assertPublicValuesClean은 주입할 수 없다(항상 적용).
 */
async function underLimit(limit, id) {
  try { return id !== '' && (await limit(id)) === true; } catch { return false; }
}

export function createPublicValuesHandler({ env = process.env, resolve = resolvePublishedPublicValues, preAuthRateLimit, authRateLimit, build = buildPublicValues } = {}) {
  return async function handler(request, response) {
    if (!publicValuesEnabled(env)) return send(response, 404, notConnected('disabled'));
    const secret = configuredSecret(env);
    if (!secret || typeof preAuthRateLimit !== 'function' || typeof authRateLimit !== 'function') return send(response, 503, notConnected('guard_missing'));
    // 키 일치는 계산만 하고(상수 시간), 응답은 해당 요청 제한 뒤에 낸다.
    const authenticated = keyMatches(request, secret);
    // 비인증(키 없음·틀림): IP별 제한이 401·405보다 먼저. 인증: 호출자 버킷(비인증 폭주와 분리).
    const allowed = authenticated ? await underLimit(authRateLimit, callerId(secret)) : await underLimit(preAuthRateLimit, clientId(request));
    if (!allowed) return send(response, 429, notConnected('rate_limited'));
    if (request.method !== 'GET') { response.setHeader('allow', 'GET'); return send(response, 405, notConnected('method_not_allowed')); }
    if (!authenticated) return send(response, 401, notConnected('unauthorized'));
    let ref = '';
    try { ref = new URL(request.url || '/', 'https://vercel.invalid').searchParams.get('ref')?.trim() ?? ''; } catch { ref = ''; }
    if (!UUID.test(ref)) return send(response, 404, notFound());
    let resolved;
    try { resolved = await resolve(ref.toLowerCase()); } catch { return send(response, 503, notConnected('upstream_error')); }
    if (resolved === null || resolved === undefined) return send(response, 404, notFound());
    if (resolved.status === 'NOT_CONNECTED') return send(response, 503, notConnected(RESOLVER_REASONS.has(resolved.reason) ? resolved.reason : 'not_connected'));
    const body = build(resolved);
    if (!body) return send(response, 404, notFound());
    try { return send(response, 200, assertPublicValuesClean(body)); }
    catch { return send(response, 500, notConnected('guard_blocked')); }
  };
}

export default createPublicValuesHandler();
