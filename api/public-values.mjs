/*
 * GET /api/public-values?ref=<public listing id> — 공개 값 전용 읽기 엔드포인트 (2026-12-25, 제안 단계).
 *
 * 상대: daon-platform worker/reportPublic.ts (PROPOSAL, 경로 꺼짐). 그 클라이언트가 부를 수 있는 RER 쪽 짝이다.
 *
 * 기본값 꺼짐: 서버 env PUBLIC_VALUES_API_ENABLED === 'true' 일 때만 동작한다. 꺼져 있으면 요청 내용을 읽지 않고
 *   (메서드·주소·헤더 파싱 없음, 공급원·DB 호출 없음) 404 + NOT_CONNECTED("데이터 미연결")만 돌려준다.
 *
 * 입력 선택: ref = 공개 게시된 매물의 public_id(UUID, public_listings.public_id).
 *   - 주소 입력은 쓰지 않는다. 주소를 받으면 누구나 임의 주소를 조회하는 공개 프록시가 되고(서비스키 한도·비용 소모),
 *     조회가 매물과 묶이지 않아 "게시된 매물만"을 보장할 수 없으며, 카카오 주소 해석에 기대게 된다.
 *   - 내부 Property id는 쓰지 않는다. 구매자 화면에도 나가지 않는 값이고(publicListingStore BUYER_COLUMNS),
 *     미게시 매물까지 조회 대상이 된다.
 *   - public_id는 게시할 때 만들어지는 무작위 UUID라서 추측으로 미게시 매물에 닿을 수 없고, 조회 조건은 반드시
 *     status='published'다. 모르는 id·초안·철회는 모두 같은 404(존재 여부를 구분해 주지 않음).
 *
 * DB: public_id → (게시된) 매물 → 공개 출처 값 조회에는 서버 측 읽기 권한(서비스 롤 또는 새 RPC/view)이 필요하다.
 *   anon은 public_listings에서 property_id를 읽을 수 없다. 스키마·migration·권한 변경은 이 PR 범위 밖이므로
 *   resolvePublishedPublicValues()는 스텁이며 항상 NOT_CONNECTED를 돌려준다 → 켜도 503 + 데이터 미연결.
 *
 * 출력 화이트리스트: 건축물대장 · 토지 · 공시지가 · 실거래 후보, 묶음마다 source·asOf(YYYY-MM-DD).
 *   - 실거래 dealAmount는 원(KRW) = sourceDealAmountTenThousandWon(만원 원값) × 10000, dealAmountSourceUnit='만원'.
 *   - 실거래는 후보다. matchLevel 4단계(exact_lot / masked_address_candidate / same_dong_candidate / regional_candidate)를 그대로 둔다.
 *   - 카카오 값(키·값 어디든 kakao, place_id, URL)과 비밀값은 내보내지 않는다. 내보내기 직전 assertPublicValuesClean()이 한 번 더 막는다.
 *   - 대장 0은 "미기재"다(실측 0 아님) → 면적·층수 0은 싣지 않는다.
 * 실제 응답 E2E: NOT_TESTED (스텁).
 */

export const PUBLIC_VALUES_FLAG = 'PUBLIC_VALUES_API_ENABLED';
export const NOT_CONNECTED_MESSAGE = '데이터 미연결';
export const MAX_TRADE_CANDIDATES = 20;
export const MATCH_LEVELS = Object.freeze(['exact_lot', 'masked_address_candidate', 'same_dong_candidate', 'regional_candidate']);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** 공공 출처 이름만 출처로 인정한다(카카오·민간 지도·매물 사이트 없음). daon-platform PUBLIC_SOURCE와 같은 범위. */
const PUBLIC_SOURCE = /국토교통부|국토부|브이월드|VWorld|공공데이터포털|건축HUB|건축물대장|실거래가 공개시스템|부동산공시가격/i;
/** 카카오 흔적·URL 모양. 키와 값 모두에 적용한다. */
const BLOCKED_KEY = /kakao|place[_-]?id/i;
const BLOCKED_VALUE = /kakao|place[_-]?id|https?:|:\/\/|www\.|\.(com|net|kr|co|io)\b/i;
/** 비밀값 이름·모양(서비스키·토큰·서비스 롤). 값에 이런 모양이 있으면 내보내지 않는다. */
const SECRET_LIKE = /service[_-]?key|serviceKey|api[_-]?key|secret|token|service[_-]?role|authorization|bearer\s|eyJ[A-Za-z0-9_-]{10,}/i;

export function publicValuesEnabled(env = process.env) {
  return env?.[PUBLIC_VALUES_FLAG] === 'true';
}

export const notConnected = (reason) => ({ status: 'NOT_CONNECTED', message: NOT_CONNECTED_MESSAGE, reason });

/*
 * 스텁. 실제 구현에는 서버 측에서
 *   public_listings where public_id = :ref and status = 'published' → property_id → 그 매물의 공개 출처 값(Data Room 공공 출처 기록)
 * 을 읽는 권한이 필요하다(스키마·권한 변경 = 소유자 승인 사항). 그 전까지 항상 NOT_CONNECTED.
 * 돌려줄 수 있는 값: NOT_CONNECTED | null(모르는 id·미게시·철회) | { recordClass, buildingRegister, land, officialLandPrice, trades }.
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
/** 대장·공급원 0은 미기재. 양수만 값. */
const positive = (v) => { const n = finiteNum(v); return n !== undefined && n > 0 && n < 1e15 ? n : undefined; };
const text = (v) => {
  if (typeof v !== 'string') return undefined;
  const s = v.trim();
  if (!s || s.length > 60 || BLOCKED_VALUE.test(s) || SECRET_LIKE.test(s)) return undefined;
  return s;
};
const date = (v) => {
  const s = typeof v === 'string' ? v.trim() : '';
  return DATE.test(s) && !Number.isNaN(Date.parse(s)) ? s : undefined;
};
const year = (v) => { const n = finiteNum(v); return n !== undefined && Number.isInteger(n) && n >= 1900 && n <= 2100 ? n : undefined; };

function provenance(source, asOf) {
  const s = text(source), d = date(asOf);
  return s && d && PUBLIC_SOURCE.test(s) ? { source: s, asOf: d } : undefined;
}
const compact = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));
/** 출처·기준일이 있고 값이 하나 이상일 때만 묶음을 만든다. */
function section(prov, values) {
  if (!prov) return undefined;
  const kept = compact(values);
  return Object.keys(kept).length ? { ...prov, ...kept } : undefined;
}

/** 만원 → 원. 양의 정수만, 결과가 안전 정수 범위일 때만. 아니면 금액 없음(0원으로 만들지 않음). */
export function manwonToKrw(manwon) {
  if (typeof manwon !== 'number' || !Number.isInteger(manwon) || manwon <= 0) return undefined;
  const krw = manwon * 10000;
  return Number.isSafeInteger(krw) ? krw : undefined;
}

/** 입력 이름은 api/property-discovery.mjs normalizeTitle()을 따르고, 출력 이름은 daon-platform 계약을 따른다. */
function buildingRegisterSection(raw) {
  if (!isObj(raw)) return undefined;
  return section(provenance(raw.source, raw.asOf), {
    mainUse: text(raw.mainUse),
    structure: text(raw.structure),
    groundFloors: positive(raw.groundFloors),
    undergroundFloors: positive(raw.undergroundFloors ?? raw.basementFloors),
    totalFloorAreaSqm: positive(raw.totalFloorAreaSqm),
    buildingAreaSqm: positive(raw.buildingAreaSqm),
    approvalDate: date(raw.approvalDate ?? raw.completionDate),
  });
}
/** 입력 이름은 normalizeLandProfile()을 따른다. */
function landSection(raw) {
  if (!isObj(raw)) return undefined;
  return section(provenance(raw.source, raw.asOf), {
    landCategory: text(raw.landCategory),
    landAreaSqm: positive(raw.landAreaSqm),
    useZone: text(raw.useZone ?? raw.primaryUseZone),
  });
}
function officialLandPriceSection(raw) {
  if (!isObj(raw)) return undefined;
  return section(provenance(raw.source, raw.asOf), {
    pricePerSqmKrw: positive(raw.pricePerSqmKrw ?? raw.officialLandPricePerSqm),
    baseYear: year(raw.baseYear ?? raw.standardYear),
  });
}
/** 입력은 normalizeTrade() 결과 + source·asOf. 금액은 만원 원값에서 다시 계산하고, 정규화 dealAmount와 어긋나면 금액을 싣지 않는다. */
function tradeCandidate(raw) {
  if (!isObj(raw) || !MATCH_LEVELS.includes(raw.matchLevel)) return undefined;
  if (raw.comparableExclusion) return undefined; // 해제·지분·집합 거래는 비교 후보가 아니다
  const prov = provenance(raw.source, raw.asOf);
  if (!prov) return undefined;
  const out = { ...prov, matchLevel: raw.matchLevel, ...compact({ dealDate: date(raw.dealDate), buildingUse: text(raw.buildingUse), buildingAreaSqm: positive(raw.buildingAreaSqm), landAreaSqm: positive(raw.landAreaSqm) }) };
  const manwon = finiteNum(raw.sourceDealAmountTenThousandWon);
  const krw = raw.dealAmountSourceUnit === '만원' && (raw.currency === undefined || raw.currency === 'KRW') ? manwonToKrw(manwon) : undefined;
  if (krw !== undefined && (raw.dealAmount === undefined || raw.dealAmount === krw)) {
    Object.assign(out, { dealAmount: krw, sourceDealAmountTenThousandWon: manwon, dealAmountSourceUnit: '만원', currency: 'KRW' });
  }
  return out.dealDate || out.dealAmount !== undefined ? out : undefined;
}
const recordClassOf = (v) => (v === 'operational' ? 'operational' : v === 'sample' ? 'sample' : 'unknown');

/** 공개 값 응답. 새 객체로 화이트리스트 키만 옮긴다(원본은 건드리지 않음). */
export function buildPublicValues(raw) {
  const input = isObj(raw) ? raw : {};
  const out = { status: 'OK', recordClass: recordClassOf(input.recordClass), transactionCandidates: [] };
  const b = buildingRegisterSection(input.buildingRegister); if (b) out.buildingRegister = b;
  const l = landSection(input.land); if (l) out.land = l;
  const p = officialLandPriceSection(input.officialLandPrice); if (p) out.officialLandPrice = p;
  const trades = Array.isArray(input.trades) ? input.trades : Array.isArray(input.transactionCandidates) ? input.transactionCandidates : [];
  for (const row of trades) {
    if (out.transactionCandidates.length >= MAX_TRADE_CANDIDATES) break;
    const t = tradeCandidate(row);
    if (t) out.transactionCandidates.push(t);
  }
  return out;
}

/** 키·값 전체를 훑어 카카오·place_id·URL·비밀값 모양을 찾는다. 검사 스크립트도 같은 함수를 쓴다. */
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

/**
 * NOT_CONNECTED는 항상 2xx가 아닌 상태로 보낸다: daon-platform 클라이언트는 res.ok이면 본문을 정리해 status 'OK'로 만들기
 * 때문에, 200 + NOT_CONNECTED를 보내면 "값 없음 OK"로 바뀐다. 실패 사유는 본문에만 남고 로그에는 쓰지 않는다.
 */
export function createPublicValuesHandler({ env = process.env, resolve = resolvePublishedPublicValues } = {}) {
  return async function handler(request, response) {
    if (!publicValuesEnabled(env)) return send(response, 404, notConnected('disabled'));
    if (request.method !== 'GET') { response.setHeader('allow', 'GET'); return send(response, 405, notConnected('method_not_allowed')); }
    let ref = '';
    try { ref = new URL(request.url || '/', 'https://vercel.invalid').searchParams.get('ref')?.trim() ?? ''; } catch { ref = ''; }
    if (!UUID.test(ref)) return send(response, 404, notConnected('not_found'));
    let resolved;
    try { resolved = await resolve(ref.toLowerCase()); } catch { return send(response, 503, notConnected('upstream_error')); }
    if (resolved === null || resolved === undefined) return send(response, 404, notConnected('not_found'));
    if (resolved.status === 'NOT_CONNECTED') return send(response, 503, notConnected(String(resolved.reason || 'not_connected')));
    try { return send(response, 200, assertPublicValuesClean(buildPublicValues(resolved))); }
    catch { return send(response, 500, notConnected('guard_blocked')); }
  };
}

export default createPublicValuesHandler();
