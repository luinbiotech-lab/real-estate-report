/*
 * 행정안전부 도로명주소 검색 API (juso addrLinkApi) adapter — P1, shadow only (카카오 대체 설계 v0.4 §1·§3·§5, 2026-12-24).
 *
 * Scope: road/lot address and 법정동코드 only. Coordinates are out of scope (Q3). The result is never used for Property,
 * dataSources, verificationCandidates or a report: it is only attached as `addressShadow` to the discovery response when
 * JUSO_SHADOW_ENABLED=1 (default off), and the client writes it only into the address-resolution shadow store.
 *
 * Request/response field names: ASSUMPTION. The official developer guide (business.juso.go.kr) could not be read from the
 * build environment; data.go.kr/data/15057017 confirms only the Korean item list (승인키, 현재 페이지 번호, 페이지당 출력
 * 결과 Row 수, 주소 검색어, 검색결과형식; 도로명주소, 지번주소, 우편번호, 건물관리번호, 시도명, 시군구명, 읍면동명, 관련지번).
 * Every name below must be checked against the official guide before the flag is turned on (see juso-p1-notes.md).
 *
 * Rules:
 *  - No key (JUSO_CONFM_KEY) → NOT_CONNECTED ("데이터 미연결") and no request at all.
 *  - juso error codes (HTTP 200 + errorCode ≠ "0") are reported as ERROR and not retried; no result is NO_RESULT.
 *  - The whole lookup, retries included, is capped at TOTAL_TIMEOUT_MS (3 s): on expiry it returns TIMEOUT at once, so
 *    the discovery response is never delayed beyond that.
 *  - Rows that do not match the expected fields are dropped; if any row is dropped the whole result is CONTRACT_MISMATCH
 *    (never OK or NO_RESULT), so a partly understood answer can never look like a single match.
 *  - Timeout / network / HTTP 5xx: retried twice within the cap, then TIMEOUT or ERROR. A failure never falls back to the 카카오 path.
 *  - A candidate whose 법정동코드 or 지번 numbers do not parse is dropped (never NaN, never guessed).
 *  - The key is never logged or returned.
 *  - JUSO_CONFM_KEY travels in the URL query string (confmKey=…): the juso API takes it there (ASSUMPTION — the official
 *    guide was not read; a header form is not known to exist). So the request URL is itself secret: no code path may log,
 *    return, throw or embed `url` (no console.*, no error message with the URL, no `url` in any result). Network errors are
 *    reduced to a code (NETWORK / TIMEOUT) and the original error object is dropped. Checked by validate-juso-p1-guards.
 */
export const JUSO_ADDR_LINK_URL = 'https://business.juso.go.kr/addrlink/addrLinkApi.do'; // ASSUMPTION (official guide not read)
export const JUSO_PROVIDER = 'juso-road-address';
export const JUSO_SOURCE_LABEL = '행정안전부 도로명주소 검색API';
export const NOT_CONNECTED_LABEL = '데이터 미연결';
const DEFAULT_TIMEOUT_MS = 3000;
export const TOTAL_TIMEOUT_MS = 3000;
const RETRIES = 2;

/** Server flag. Off unless the environment says exactly "1". */
export const jusoShadowEnabled = (env = process.env) => String(env.JUSO_SHADOW_ENABLED ?? '').trim() === '1';
const jusoKey = (env = process.env) => String(env.JUSO_CONFM_KEY ?? '').trim();
export const jusoConfigured = (env = process.env) => Boolean(jusoKey(env));

/** Request parameters (names ASSUMPTION). Exported so the 방배동 815-11 request-shape fixture can be checked. */
export function jusoRequestParams(keyword, confmKey, { currentPage = 1, countPerPage = 10 } = {}) {
  return { confmKey, currentPage: String(currentPage), countPerPage: String(countPerPage), keyword: String(keyword), resultType: 'json' };
}

const intOrUndefined = (value) => {
  const text = String(value ?? '').trim();
  if (!/^\d+$/.test(text)) return undefined;
  const n = Number(text);
  return Number.isSafeInteger(n) ? n : undefined;
};
const text = (value) => String(value ?? '').trim();

/** One juso row → normalized candidate, or null when a required number does not parse. */
export function normalizeJusoRow(row) {
  if (!row || typeof row !== 'object') return null;
  const legalDongCode = text(row.admCd); // 법정동코드 10자리 (ASSUMPTION: field name)
  if (!/^\d{10}$/.test(legalDongCode)) return null;
  const mainNo = intOrUndefined(row.lnbrMnnm); // 지번 본번
  const subNo = intOrUndefined(row.lnbrSlno ?? '0'); // 지번 부번 (0 = 없음)
  if (mainNo === undefined || subNo === undefined) return null;
  const mtYn = text(row.mtYn);
  if (mtYn !== '0' && mtYn !== '1') return null; // 산 여부: 0 대지, 1 산
  return {
    roadAddress: text(row.roadAddrPart1 || row.roadAddr), // 참고항목 제외 도로명주소
    lotAddress: text(row.jibunAddr),
    legalDongCode,
    mountain: mtYn === '1',
    mainNo, subNo,
    sido: text(row.siNm), sigungu: text(row.sggNm), eupmyeondong: text(row.emdNm),
    roadName: text(row.rn),
    buildingManagementNo: text(row.bdMgtSn),
    relatedLots: text(row.relJibun),
  };
}

/**
 * Search one keyword. fetchImpl and env are injectable for tests; production uses global fetch and process.env.
 * Returns { state, provider, label, ... } — never throws.
 */
export async function searchJusoAddress(keyword, { env = process.env, fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS, totalTimeoutMs = TOTAL_TIMEOUT_MS, now = () => new Date().toISOString() } = {}) {
  const base = { provider: JUSO_PROVIDER, source: JUSO_SOURCE_LABEL, query: String(keyword ?? ''), retrievedAt: now() };
  const confmKey = jusoKey(env);
  if (!confmKey) return { ...base, state: 'NOT_CONNECTED', label: NOT_CONNECTED_LABEL, candidates: [] };
  if (!base.query.trim()) return { ...base, state: 'ERROR', errorCode: 'EMPTY_KEYWORD', candidates: [] };
  // Secret-bearing URL (confmKey in the query, see header): pass it to fetchImpl only; never log, return or rethrow it.
  const url = `${JUSO_ADDR_LINK_URL}?${new URLSearchParams(jusoRequestParams(base.query, confmKey))}`;
  const deadline = Date.now() + totalTimeoutMs;
  const overall = AbortSignal.timeout(totalTimeoutMs);
  let timer;
  // Hard cap: resolves TIMEOUT at the deadline even if fetchImpl ignores the abort signal.
  const expired = new Promise((resolve) => { timer = setTimeout(() => resolve({ ...base, state: 'TIMEOUT', errorCode: 'TOTAL_TIMEOUT', candidates: [] }), totalTimeoutMs); });
  try { return await Promise.race([attempts(), expired]); } finally { clearTimeout(timer); }

  async function attempts() {
  let last = { state: 'ERROR', errorCode: 'UNKNOWN' };
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return { ...base, state: 'TIMEOUT', errorCode: 'TOTAL_TIMEOUT', candidates: [] };
    let response;
    try {
      response = await fetchImpl(url, { signal: AbortSignal.any([AbortSignal.timeout(Math.min(timeoutMs, remaining)), overall]) });
    } catch (error) {
      const timedOut = error?.name === 'TimeoutError' || error?.name === 'AbortError';
      last = { state: timedOut ? 'TIMEOUT' : 'ERROR', errorCode: timedOut ? 'TIMEOUT' : 'NETWORK' };
      continue;
    }
    if (response.status >= 500) { last = { state: 'ERROR', errorCode: `HTTP_${response.status}` }; continue; }
    if (!response.ok) return { ...base, state: 'ERROR', errorCode: `HTTP_${response.status}`, candidates: [] };
    let data;
    try { data = await response.json(); } catch { return { ...base, state: 'ERROR', errorCode: 'INVALID_JSON', candidates: [] }; }
    const common = data?.results?.common ?? {};
    const errorCode = text(common.errorCode);
    if (errorCode !== '0') return { ...base, state: 'ERROR', errorCode: errorCode || 'MISSING_ERROR_CODE', errorMessage: text(common.errorMessage), candidates: [] };
    const rows = Array.isArray(data?.results?.juso) ? data.results.juso : [];
    const candidates = rows.map(normalizeJusoRow).filter(Boolean);
    const dropped = rows.length - candidates.length;
    if (dropped > 0) return { ...base, state: 'CONTRACT_MISMATCH', errorCode: 'FIELD_MISSING_OR_INVALID', totalCount: intOrUndefined(common.totalCount), dropped, candidates: [] };
    if (!candidates.length) return { ...base, state: 'NO_RESULT', totalCount: intOrUndefined(common.totalCount) ?? 0, dropped: 0, candidates: [] };
    return { ...base, state: 'OK', totalCount: intOrUndefined(common.totalCount) ?? candidates.length, dropped: 0, candidates };
  }
  return { ...base, ...last, candidates: [] };
  }
}

/** Flagged entry point for the discovery handler: null when the flag is off (response unchanged). */
export async function resolveAddressShadow(keyword, options = {}) {
  const env = options.env ?? process.env;
  if (!jusoShadowEnabled(env)) return null;
  try { return await searchJusoAddress(keyword, { ...options, env }); }
  catch { return { provider: JUSO_PROVIDER, source: JUSO_SOURCE_LABEL, query: String(keyword ?? ''), state: 'ERROR', errorCode: 'ADAPTER', candidates: [] }; }
}
