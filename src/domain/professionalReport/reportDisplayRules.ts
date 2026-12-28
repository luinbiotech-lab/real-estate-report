import { lines } from '../../utils/format';

/*
 * Pure display rules shared by the DA:ON 1P / 7P masters (unit-tested in scripts/validate-report-display-rules.mjs).
 *
 * 1. Short display labels (owner decision 2026-11-04, 루인 recommendation): a broker-written short label wins; otherwise
 *    the stored text's first line is printed exactly as written. No keyword substitution, no truncation, no rewriting.
 * 2. Calculated coverage (owner test 2026-11-05): a register coverage of 0 means "unrecorded", not 0%. When building and
 *    land areas exist, a simple building-area ÷ land-area value may be shown, always labelled as calculated, never as
 *    the register value.
 */
export function shortOrFirstLine(shortLabel: string | undefined | null, original: string | undefined | null, fallback = ''): string {
  const short = (shortLabel ?? '').trim();
  if (short) return short;
  return lines(original ?? '')[0] || fallback;
}

export interface CoverageDisplay {
  label: '건폐율' | '단순 건폐율' | '용적률' | '단순 용적률';
  value: string;
  calculated: boolean;
}

const positiveNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;

/**
 * registerDisplay: the already formatted register value (e.g. "57%"), used only when registerRate > 0.
 * Returns null when neither a register value nor a calculable value exists (the row is then omitted).
 */
export function coverageDisplay(registerRate: unknown, registerDisplay: string, buildingAreaPyeong: unknown, landAreaPyeong: unknown): CoverageDisplay | null {
  if (positiveNumber(registerRate)) return { label: '건폐율', value: registerDisplay, calculated: false };
  if (positiveNumber(buildingAreaPyeong) && positiveNumber(landAreaPyeong)) {
    const pct = Math.round((buildingAreaPyeong / landAreaPyeong) * 1000) / 10;
    return { label: '단순 건폐율', value: `약 ${pct.toLocaleString('ko-KR')}%`, calculated: true };
  }
  return null;
}

/**
 * Floor-area ratio when the register does not record one (owner sample review 2026-11-11). Only when the floor rows add up
 * to the register total floor area (within 1%), so a partial floor list never produces a number. Above-ground floors are
 * the rows not marked B/지하/지층. Always labelled as calculated, never as the register value.
 */
export function floorAreaRatioDisplay(registerRate: unknown, registerDisplay: string, floors: Array<{ floor: string; areaSqm: number | null }>, totalFloorAreaSqm: unknown, landAreaSqm: unknown): CoverageDisplay | null {
  if (positiveNumber(registerRate)) return { label: '용적률', value: registerDisplay, calculated: false };
  if (!positiveNumber(totalFloorAreaSqm) || !positiveNumber(landAreaSqm) || !floors.length) return null;
  const areas = floors.map((row) => row.areaSqm);
  if (areas.some((area) => !positiveNumber(area))) return null;
  const total = (areas as number[]).reduce((sum, area) => sum + area, 0);
  if (Math.abs(total - totalFloorAreaSqm) > totalFloorAreaSqm * 0.01) return null;
  const above = floors.filter((row) => !/^(B|b|지하|지층)/.test(row.floor.trim())).reduce((sum, row) => sum + (row.areaSqm as number), 0);
  if (!(above > 0)) return null;
  const pct = Math.round((above / landAreaSqm) * 1000) / 10;
  return { label: '단순 용적률', value: `약 ${pct.toLocaleString('ko-KR')}%`, calculated: true };
}

/**
 * Building age from the approval date, as of the snapshot date (calculated). The reference date is the snapshot's
 * Korean calendar date (KST, UTC+9) whatever the viewer's time zone, so one snapshot always prints the same age
 * (루인 review on #56, 2026-11-11). A date-only asOf (YYYY-MM-DD) is used as written.
 */
export function buildingAgeDisplay(completionDate: unknown, asOf: string): string {
  const match = typeof completionDate === 'string' ? completionDate.match(/^(\d{4})-(\d{2})-(\d{2})/) : null;
  if (!match) return '';
  let refYear: number; let refMonth: number; let refDay: number;
  const dateOnly = typeof asOf === 'string' ? asOf.match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
  if (dateOnly) { refYear = Number(dateOnly[1]); refMonth = Number(dateOnly[2]); refDay = Number(dateOnly[3]); }
  else {
    const time = Date.parse(asOf);
    if (!Number.isFinite(time)) return '';
    const kst = new Date(time + 9 * 3_600_000);
    refYear = kst.getUTCFullYear(); refMonth = kst.getUTCMonth() + 1; refDay = kst.getUTCDate();
  }
  let years = refYear - Number(match[1]);
  if (refMonth < Number(match[2]) || (refMonth === Number(match[2]) && refDay < Number(match[3]))) years -= 1;
  return years >= 0 ? `약 ${years}년 (${match[1]}년 사용승인)` : '';
}

/**
 * Snapshot issue date as the Korean calendar date (KST), independent of the viewer's time zone (루인 review on #56,
 * 2026-11-12). Returns "YYYY. MM. DD" (callers add a trailing dot where the layout uses one); '' for an invalid value.
 */
export function koreaDateLabel(iso: unknown): string {
  const time = typeof iso === 'string' ? Date.parse(iso) : NaN;
  if (!Number.isFinite(time)) return '';
  const kst = new Date(time + 9 * 3_600_000);
  return `${kst.getUTCFullYear()}. ${String(kst.getUTCMonth() + 1).padStart(2, '0')}. ${String(kst.getUTCDate()).padStart(2, '0')}`;
}

/**
 * Comparable land unit price for the report bars (2026-11-12 multi-review): when the stored source unit price differs from
 * sale price ÷ land area by more than 0.5% (the same tolerance as comparableTransactionService / report readiness), the
 * bar uses the reproducible calculated value and keeps the source value for a "원문 확인 필요" note. Nothing is rewritten.
 */
export function comparableUnitDisplay(row: { salePrice: number; landAreaPyeong: number; landUnitPrice: number }) {
  const derived = positiveNumber(row.salePrice) && positiveNumber(row.landAreaPyeong) ? row.salePrice / row.landAreaPyeong : NaN;
  if (!Number.isFinite(derived)) return { value: row.landUnitPrice, mismatch: false, sourceValue: row.landUnitPrice };
  const variancePct = Math.abs((row.landUnitPrice - derived) / derived) * 100;
  return variancePct > 0.5 ? { value: Math.round(derived), mismatch: true, sourceValue: row.landUnitPrice } : { value: row.landUnitPrice, mismatch: false, sourceValue: row.landUnitPrice };
}

export interface ScenarioFacts {
  floors: Array<{ floor: string; name: string; areaSqm: number | null }>;
  totalFloorAreaSqm?: number | null; zoning?: string; road?: string; occupancy?: string;
}

const sqm = (value: number) => `${value.toLocaleString('ko-KR', { maximumFractionDigits: 2 })}㎡`;
const floorGroup = (floors: ScenarioFacts['floors'], pattern: RegExp) => {
  const rows = floors.filter((row) => pattern.test(row.name || ''));
  const area = rows.reduce((sum, row) => sum + (positiveNumber(row.areaSqm) ? Number(row.areaSqm) : 0), 0);
  const labels = [...new Set(rows.map((row) => String(row.floor || '').trim()).filter(Boolean))].join('·');
  return { rows, area, labels };
};
const RESIDENTIAL = /주택|주거|다가구|다세대/;
const COMMERCIAL = /점포|근린|사무|업무|상가|판매|음식/;

/**
 * Evidence lines for a use scenario card, built only from register/Data Room facts already in the report (owner review
 * 2026-11-12: the cards showed only a name). Nothing is inferred beyond the stored values; sums are labelled as floor
 * totals and every use that differs from the register ends with a check line. Lines without data are omitted.
 */
export function scenarioEvidence(title: string, facts: ScenarioFacts): string[] {
  const lines: string[] = [];
  const push = (line: string | false | undefined) => { if (line && !lines.includes(line)) lines.push(line); };
  const residential = floorGroup(facts.floors, RESIDENTIAL);
  const commercial = floorGroup(facts.floors, COMMERCIAL);
  const firstFloor = facts.floors.filter((row) => /^(1F|1층|지상\s*1층?)$/i.test(String(row.floor || '').trim()) && COMMERCIAL.test(row.name || ''));
  const zoning = (facts.zoning || '').trim(); const road = (facts.road || '').trim(); const occupancy = (facts.occupancy || '').trim();
  // Mixed-use names ('주거·업무 복합공간') are matched as residential/mixed first.
  if (/주거|주택|복합|거주/.test(title)) {
    push(residential.area > 0 && `공부상 주택 ${residential.labels} ${sqm(residential.area)}(층별 합계)`);
    push(commercial.area > 0 && `근생·점포 ${commercial.labels} ${sqm(commercial.area)}(층별 합계)`);
    push(zoning && `용도지역 ${zoning}`);
  } else if (/사옥|업무|사무|오피스|본사/.test(title)) {
    // Floors are listed as registered; "whole-building use" is never asserted (occupancy may say part is leased).
    push(positiveNumber(facts.totalFloorAreaSqm) && `연면적 ${sqm(Number(facts.totalFloorAreaSqm))}${facts.floors.length ? ` · 공부상 ${[...new Set(facts.floors.map((row) => row.floor).filter(Boolean))].join('·')}` : ''}`);
    push(occupancy && `명도: ${occupancy}`);
    push(residential.area > 0 && `공부상 주택 ${sqm(residential.area)}(${residential.labels}) 업무 사용 시 용도변경 확인 필요`);
  } else if (/F&B|카페|식음|음식|레스토랑|리테일|상가|매장|플래그십|쇼룸/i.test(title)) {
    push(road && `도로: ${road}`);
    push(firstFloor.length > 0 && `1층 공부상 ${firstFloor.map((row) => `${row.name}${positiveNumber(row.areaSqm) ? ` ${sqm(Number(row.areaSqm))}` : ''}`).join(' · ')}`);
    // The permitted-use check line stays even when the zoning is not on file.
    push(zoning ? `용도지역 ${zoning} · 업종별 허용 여부 확인 필요` : '용도지역 미확인 · 업종별 허용 여부 확인 필요');
  } else {
    push(zoning && `용도지역 ${zoning}`);
    push(positiveNumber(facts.totalFloorAreaSqm) && `연면적 ${sqm(Number(facts.totalFloorAreaSqm))}`);
  }
  return lines.slice(0, 3);
}

/*
 * 3. Numbered cards (rehearsal B1, 2026-12-24): numbers follow the cards that actually print. A hidden empty card never
 *    leaves a gap, so the list always starts at 01.
 */
export function numberVisible<T extends { copy: string }>(items: T[]): Array<T & { index: number }> {
  return items.filter((item) => (item.copy ?? '').trim()).map((item, i) => ({ ...item, index: i + 1 }));
}

/*
 * 4. Page source line (rehearsal B3, 2026-12-24): "현장 확인" is printed only when the Data Room records an on-site check
 *    (spatial verificationStatus 'field_checked'). Otherwise the page cites the register alone, never an unperformed check.
 */
type FieldCheckRows = Array<{ verificationStatus?: string | null }> | undefined;
export function hasFieldCheckRecord(spatial: { floorPlans?: FieldCheckRows; spaces?: FieldCheckRows; media?: FieldCheckRows } | null | undefined): boolean {
  if (!spatial) return false;
  return [spatial.floorPlans, spatial.spaces, spatial.media].some((rows) => (rows ?? []).some((row) => row?.verificationStatus === 'field_checked'));
}

/*
 * Register attribution (owner decision 2026-12-28): a page or card cites 건축물대장·토지이용계획 only for values confirmed
 * from official data (verification.officialFields: field → document). `cited` lists the documents behind the printed
 * values: all of them confirmed → the MASTER wording; some typed in → '…·일부 입력값'; none confirmed → '입력값'.
 * Nothing printed, or an older Snapshot without the record → no source is claimed.
 */
export type RegisterBasis = { cited: string[]; state: 'official' | 'mixed' | 'input' | 'none' };
const DOCUMENT_LABEL = { building: '건축물대장', land_use: '토지이용계획', land_profile: '토지특성', land_register: '토지대장', official_document: '공적 문서' } as const;
export const MASTER_BASIS: RegisterBasis = { cited: ['건축물대장'], state: 'official' };
export function registerBasis(official: Record<string, keyof typeof DOCUMENT_LABEL> | undefined, printed: Array<[key: string, value: unknown]>): RegisterBasis {
  const keys = printed.filter(([, value]) => value !== null && value !== undefined && value !== '' && value !== false).map(([key]) => key);
  if (!official || !keys.length) return { cited: [], state: 'none' };
  const kinds = keys.map((key) => official[key]).filter(Boolean);
  // Another document is named only when neither MASTER document backs a printed value.
  const named = (['building', 'land_use'] as const).filter((kind) => kinds.includes(kind));
  const cited = (named.length ? named : (['land_profile', 'land_register', 'official_document'] as const).filter((kind) => kinds.includes(kind))).map((kind) => DOCUMENT_LABEL[kind]);
  return { cited, state: !kinds.length ? 'input' : kinds.length === keys.length ? 'official' : 'mixed' };
}

const citedText = ({ cited, state }: RegisterBasis) => [...cited, ...(state === 'mixed' ? ['일부 입력값'] : [])].join('·');
const hasSource = ({ state }: RegisterBasis) => state === 'official' || state === 'mixed';
const generalRegister = (text: string) => text.replace('건축물대장', '일반건축물대장');

export function profileSourceLine(fieldChecked: boolean, basis: RegisterBasis = MASTER_BASIS): string {
  const field = fieldChecked ? '·현장 확인' : '';
  if (hasSource(basis)) return `자료기준: ${citedText({ ...basis, cited: basis.cited.includes('건축물대장') ? ['건축물대장'] : basis.cited })}${field}`;
  if (basis.state === 'input') return `자료기준: 입력값${field} · 계약 전 건축물대장 확인`;
  return fieldChecked ? '자료기준: 현장 확인 · 계약 전 건축물대장 확인' : '계약 전 건축물대장 확인';
}
export const overviewSourceLine = (basis: RegisterBasis) => hasSource(basis) ? `자료기준: ${citedText(basis)}` : `${basis.state === 'input' ? '자료기준: 입력값 · ' : ''}계약 전 공적 자료 확인`;
export const overviewBasisCopy = (basis: RegisterBasis) => hasSource(basis) ? `${citedText(basis)} 기준, 계약 전 재확인` : `${basis.state === 'input' ? '입력값 기준, ' : ''}계약 전 공적 자료 확인`;
export const judgementBasisTitle = (basis: RegisterBasis) => `활용 판단 기준${hasSource(basis) ? ` (${citedText({ ...basis, cited: basis.cited.includes('건축물대장') ? ['건축물대장'] : basis.cited })})` : basis.state === 'input' ? ' (입력값)' : ''}`;
export const buildingSourceLine = (basis: RegisterBasis) => hasSource(basis) ? `자료기준: ${generalRegister(citedText(basis))}` : `${basis.state === 'input' ? '자료기준: 입력값 · ' : ''}계약 전 건축물대장 확인`;
export const landUseCardMeta = (basis: RegisterBasis) => hasSource(basis) ? `자료: ${citedText(basis)} · 계약 전 확인원 재발급` : `${basis.state === 'input' ? '입력값 · ' : ''}계약 전 토지이용계획 확인`;
export const buildingCardMeta = (basis: RegisterBasis) => hasSource(basis) ? `자료: ${generalRegister(citedText(basis))} · 위반건축물 여부 확인` : `${basis.state === 'input' ? '입력값 · ' : ''}계약 전 건축물대장·위반건축물 확인`;

/*
 * Page 3 location source: only a field check of the surroundings counts, i.e. a field_checked spatial media item whose
 * type is location evidence (roadview / map / drone). Floor plans, spaces and plain photos (which may be interior) do not.
 */
const LOCATION_MEDIA_TYPES = new Set(['roadview_capture', 'map_capture', 'drone_image']);
export function hasLocationFieldCheckRecord(spatial: { media?: Array<{ mediaType?: string | null; verificationStatus?: string | null }> } | null | undefined): boolean {
  return (spatial?.media ?? []).some((row) => row?.verificationStatus === 'field_checked' && LOCATION_MEDIA_TYPES.has(String(row?.mediaType ?? '')));
}

export function locationSourceLine(fieldChecked: boolean): string {
  return fieldChecked ? '입지표현: 공개 지도·현장 확인 기준' : '입지표현: 공개 지도 기준';
}

/*
 * 5. "확인된" comparables wording (rehearsal 2026-12-24 item 9, PROPOSAL awaiting 루치오's approval): 7P says "확인된"
 *    (page 4 footer and price-position text, page 7 acquisition fallback) and "입지 프리미엄" only when every comparable is
 *    'verified'. 'confirmed' is NOT enough: comparableTransactionService marks a set 'confirmed' after transcription from
 *    the provider text ("독립 공식 원천 검증 미완료"). Whether 'confirmed' should also count is the owner's call.
 *    Candidates only (or none) → candidate / neutral wording.
 */
const VERIFIED_COMPARABLE_STATUSES = new Set(['verified']);
export function comparablesVerified(rows: Array<{ verificationStatus?: string | null }> | null | undefined): boolean {
  return (rows ?? []).length > 0 && (rows ?? []).every((row) => VERIFIED_COMPARABLE_STATUSES.has(String(row?.verificationStatus ?? '')));
}

export function comparableSourceLine(verified: boolean): string {
  return verified ? '비교거래: 확인된 공개 실거래 기준' : '비교거래: 공개 실거래 후보 기준';
}

export function locationReasonTitle(verified: boolean): string {
  return verified ? '입지 프리미엄의 근거' : '입지·도로 조건';
}

export function priceBasisCopy(verified: boolean): string {
  return `도로조건, 명도·실사용 가능성, 기존 건물의 활용성과 같은 개별 조건을 ${verified ? '확인된 비교사례' : '비교사례 후보'}와 함께 설명합니다.`;
}

// decisionBasis: reportFrameCopy(purpose).decisionBasis — '매입 판단 근거' for exclusive_sale, '판단 근거' otherwise (PROPOSAL, rehearsal v04).
export function acquisitionFallbackCopy(verified: boolean, decisionBasis: string): string {
  return verified ? `확인된 토지·건물·입지·명도·권리 정보를 종합해 ${decisionBasis}를 확정합니다.` : `토지·건물·입지·명도·권리 정보를 종합해 ${decisionBasis}를 검토합니다.`;
}

/**
 * Short address of the 1P ROAD ACCESS cell: road name + building number, or 동 + lot number. Floor, building name and
 * bracketed notes such as "(숭인동)" are left out, so the cell never prints half of one. When neither pattern is found,
 * the last two parts are used as before. "815번지 11호" (= 815-11) stays as written: 815 alone is another lot. It is an address only; it says nothing about road access.
 */
export function roadCellAddress(address: string | null | undefined): string {
  let text = String(address ?? '');
  for (let previous = ''; previous !== text;) { previous = text; text = text.replace(/[(（[][^()（）[\]]*[)）\]]/g, ' '); }
  text = text.replace(/[(（[].*$/, ' ').replace(/\s+/g, ' ').trim();
  const end = '(?:번지)?(?=$|[\\s,;]|외)';
  const road = new RegExp(`(?:^|\\s)(\\S*(?:로|길)(?: \\d+(?:-\\d+)?번?길)? (?:지하 ?)?\\d+(?:-\\d+)?)${end}`).exec(text);
  const lot = new RegExp(`(?:^|\\s)((?:\\S*(?:로|동) \\d가|\\S*(?:동|리|\\d가)) (?:산 ?)?\\d+(?:-\\d+|번지 ?\\d+호?)?)${end}`).exec(text);
  return road?.[1] ?? lot?.[1] ?? text.split(/[\s,]+/).filter(Boolean).slice(-2).join(' ');
}
