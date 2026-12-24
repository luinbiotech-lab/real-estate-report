import type { Property } from '../../types';
import type { ProfessionalReportViewModel, ReportValue } from './types';

/*
 * Blank-value policy for the DA:ON 1P/7P MASTER (owner decision 2026-10-30).
 *
 * 1. A field without a value is never printed as a "확인 필요" placeholder; the MASTER hides it.
 * 2. Before a report is published (1P print/PDF, 7P confirm or print) the user is shown which fields are blank and is asked
 *    whether to enter them first. Only after the user explicitly chooses to continue is the report published with those
 *    fields hidden, and the page keeps saying so.
 * The lists below are the single source for both the pre-publish check and the regression validator, so the check can
 * never drift from what the MASTER actually hides.
 *
 * Mixed policy (owner decision 2026-10-31, after "빈 항목 때문에 페이지마다 공백이 생긴다"):
 * 3. Core fields (REQUIRED_REPORT_FIELD_KEYS) are flagged as 필수: the pre-publish popup warns about them first and the user
 *    chooses — enter them, or publish anyway after reading the caution (owner refinement 2026-10-31: warn, let the user choose).
 * 4. Other blanks are hidden AND the remaining items move forward within the same row/strip, so no empty slot is left.
 * 5. 7P detail pages without enough real content are omitted as a whole (see detailPagePlan in reportLayoutFill.ts).
 */

export type ReportBlankFieldGroup = '가격' | '공적자료' | '현장·이용' | '입지' | '투자 검토' | '1P 표시 길이';

export interface ReportBlankField {
  key: string;
  label: string;
  group: ReportBlankFieldGroup;
  /** Core field: highlighted as 필수 with a caution in the pre-publish popup; the user decides. */
  required?: boolean;
  /** Not blank but too long for its 1P slot: printed as written and cut after two lines unless a short label is entered. */
  tooLong?: boolean;
}

/** Core fields of both 1P and 7P (owner decision 2026-10-31). */
export const REQUIRED_REPORT_FIELD_KEYS = ['salePrice', 'address', 'landArea', 'totalFloorArea', 'mainUse', 'zoning', 'investmentPoints'] as const;
const markRequired = (field: ReportBlankField): ReportBlankField =>
  (REQUIRED_REPORT_FIELD_KEYS as readonly string[]).includes(field.key) ? { ...field, required: true } : field;

/** Blank core fields — shown first in the popup with a caution. */
export function requiredBlankFields(fields: ReportBlankField[]) {
  return fields.filter((field) => field.required);
}

export const REPORT_REQUIRED_NOTICE = '필수 항목이 비어 있습니다. 이대로 발행하면 보고서의 핵심 정보가 빠지고 해당 영역이 비어 보일 수 있습니다. 입력 후 발행을 권장합니다.';

/** Placeholder phrases that must never be printed in a published MASTER (they read as data but carry none). */
export const REPORT_PLACEHOLDER_PATTERN = /확인 필요|검토 필요|분석 필요/;

/*
 * 1P price-band misread risk (rehearsal 2026-12-24, BYC 숭인동 1-4): with no asking cell the 1P price band leads with the
 * calculated 공시지가 기준 토지가액 (e.g. 약 164억원), which a reader can take for the asking price.
 * The 1P MASTER stays as it is; the app warns before print/PDF and the user chooses.
 * One condition for every trade type (re-review on 5429354): the price band has no 'asking' cell and shows 'official'.
 * 매매 → ask for 희망매매가. 전세/월세 → the 1P never prints 보증금·월세, so entering them is no fix: tell the user to
 * tell the lease terms separately when handing the report over. Shown even after deposit/rent are entered.
 */
export const ONE_PAGE_MISSING_ASKING_PRICE_WARNING = '희망매매가가 비어 있습니다. 이대로 만들면 공시지가 토지가액(계산값)이 맨 앞 금액으로 보여 호가로 오해될 수 있습니다.';
export const ONE_PAGE_LEASE_PRICE_WARNING = '이 1P는 보증금·월세를 싣지 않아 공시지가 토지가액(계산값)이 맨 앞 금액으로 보입니다. 호가로 오해될 수 있으니 임대 조건은 전달할 때 따로 알려 주세요.';

type AskingPriceInput = Pick<Partial<Property>, 'tradeType' | 'salePrice' | 'deposit' | 'monthlyRent'>;
const isLease = (p: AskingPriceInput) => p.tradeType === '전세' || p.tradeType === '월세';
/** 월세 무보증(deposit 0) is an entered value; only a missing/invalid deposit is blank. */
const missingAmount = (value: number | null | undefined) => typeof value !== 'number' || !Number.isFinite(value) || value < 0;

/** The asking-price blank field for this trade type, or null when the asking price is entered. */
export function askingPriceBlankField(p: AskingPriceInput): ReportBlankField | null {
  if (p.tradeType === '전세') return blankNumber(p.deposit) ? { key: 'leasePrice', label: '희망 보증금', group: '가격', required: true } : null;
  if (p.tradeType === '월세') return missingAmount(p.deposit) || blankNumber(p.monthlyRent) ? { key: 'leasePrice', label: '희망 보증금·월세', group: '가격', required: true } : null;
  return blankNumber(p.salePrice) ? { key: 'salePrice', label: '희망매매가', group: '가격', required: true } : null;
}

/**
 * Warning text when the 1P price band (cells = priceLayerCells, the same cells the 1P draws) has no asking cell and
 * leads with the calculated 공시지가 토지가액; '' when there is no such risk.
 */
export function onePageAskingPriceWarning(p: AskingPriceInput, cells: ReadonlyArray<{ key: string }>) {
  if (cells.some((cell) => cell.key === 'asking') || !cells.some((cell) => cell.key === 'official')) return '';
  return isLease(p) ? ONE_PAGE_LEASE_PRICE_WARNING : ONE_PAGE_MISSING_ASKING_PRICE_WARNING;
}

export const REPORT_BLANK_HIDE_NOTICE = '입력되지 않은 항목은 리포트에서 숨김 처리되어 발행됩니다.';

export function isBlankText(value: string | null | undefined) {
  return !value || !value.trim();
}

const blankNumber = (value: number | null | undefined) => typeof value !== 'number' || !Number.isFinite(value) || value <= 0;
const blankCount = (value: number | null | undefined) => typeof value !== 'number' || !Number.isFinite(value);
const blankLines = (value: string | null | undefined) => isBlankText(value) || !String(value).split(/\r?\n|[•]/).some((line) => line.trim());

/**
 * 1P slots whose printed text would exceed two lines (owner decision 2026-11-04, Luin review on PR #46): the original is
 * never shortened automatically, so the user is warned before publishing and can enter a short label instead.
 */
export const ONE_PAGE_CHIP_MAX_CHARS = 24;
export function onePageLengthWarnings(p: Property): ReportBlankField[] {
  const firstLine = (value?: string) => String(value || '').split(/\r?\n|[•]/).map((line) => line.trim()).find(Boolean) || '';
  const shown = (short: string | undefined, original: string | undefined) => (short || '').trim() || firstLine(original);
  const checks: Array<[string, string, string]> = [
    ['shortOccupancyLabel', '현재 이용·명도', shown(p.shortOccupancyLabel, p.occupancyStatus)],
    ['shortRoadLabel', '도로 조건', shown(p.shortRoadLabel, p.roadCondition)],
    ['shortUseLabel', '활용 제안', shown(p.shortUseLabel, p.recommendedUse)],
    ['shortDevelopmentLabel', '개발·인허가 계획', shown(p.shortDevelopmentLabel, p.developmentPlan)],
  ];
  return checks.filter(([, , text]) => text.length > ONE_PAGE_CHIP_MAX_CHARS)
    .map(([key, label]) => ({ key, label: `${label} 문구가 길어 1P에서 잘림`, group: '1P 표시 길이' as const, tooLong: true }));
}

/** Fields the 1P MASTER would hide for this property. Order follows the sheet top → bottom. */
export function onePageBlankFields(p: Property): ReportBlankField[] {
  const checks: Array<[boolean, ReportBlankField]> = [
    [blankNumber(p.landAreaPyeong) && blankNumber(p.landAreaSqm), { key: 'landArea', label: '토지면적', group: '공적자료' }],
    [blankNumber(p.totalFloorAreaPyeong) && blankNumber(p.totalFloorAreaSqm), { key: 'totalFloorArea', label: '연면적', group: '공적자료' }],
    [isBlankText(p.address), { key: 'address', label: '주소', group: '공적자료' }],
    [isBlankText(p.mainUse), { key: 'mainUse', label: '주용도', group: '공적자료' }],
    [isBlankText(p.zoning), { key: 'zoning', label: '용도지역', group: '공적자료' }],
    [isBlankText(p.landCategory), { key: 'landCategory', label: '지목', group: '공적자료' }],
    [isBlankText(p.completionDate), { key: 'completionDate', label: '사용승인일', group: '공적자료' }],
    [blankNumber(p.buildingAreaPyeong), { key: 'buildingArea', label: '건축면적', group: '공적자료' }],
    [blankNumber(p.groundFloors) && blankNumber(p.basementFloors), { key: 'floors', label: '규모(층수)', group: '공적자료' }],
    [blankCount(p.parkingOfficial) && (blankCount(p.parkingSpaces) || p.parkingSpaces === 0), { key: 'parkingOfficial', label: '공부상 주차', group: '공적자료' }],
    [blankCount(p.parkingField), { key: 'parkingField', label: '현장 주차', group: '현장·이용' }],
    [blankLines(p.occupancyStatus), { key: 'occupancyStatus', label: '현재 이용·명도', group: '현장·이용' }],
    [blankLines(p.roadCondition), { key: 'roadCondition', label: '도로 조건', group: '입지' }],
    [isBlankText(p.nearbyStation), { key: 'nearbyStation', label: '인근역', group: '입지' }],
    [isBlankText(p.stationDistance), { key: 'stationDistance', label: '역 접근거리', group: '입지' }],
    [blankLines(p.locationAnalysis), { key: 'locationAnalysis', label: '입지·배후수요 분석', group: '입지' }],
    [blankLines(p.features) && blankLines(p.investmentPoints), { key: 'investmentPoints', label: '핵심 투자포인트', group: '투자 검토' }],
    [blankLines(p.recommendedUse), { key: 'recommendedUse', label: '활용 제안', group: '투자 검토' }],
    [blankLines(p.developmentPlan), { key: 'developmentPlan', label: '개발·인허가 계획', group: '투자 검토' }],
  ];
  const asking = askingPriceBlankField(p);
  return [...(asking ? [asking] : []), ...checks.filter(([blank]) => blank).map(([, field]) => markRequired(field))];
}

const blankValue = (item: ReportValue<unknown> | undefined) => !item || item.value === null || item.value === undefined || item.value === ''
  || (Array.isArray(item.value) && item.value.length === 0);

/** Fields the 7P MASTER would hide for this snapshot view model. */
export function detailBlankFields(model: ProfessionalReportViewModel): ReportBlankField[] {
  const checks: Array<[boolean, ReportBlankField]> = [
    [blankValue(model.pricing.salePrice), { key: 'salePrice', label: '희망매매가', group: '가격' }],
    [blankValue(model.pricing.landUnitPrice), { key: 'landUnitPrice', label: '토지 평당가', group: '가격' }],
    [blankValue(model.identity.address), { key: 'address', label: '소재지', group: '공적자료' }],
    [blankValue(model.land.landAreaSqm) && blankValue(model.land.landAreaPyeong), { key: 'landArea', label: '토지면적', group: '공적자료' }],
    [blankValue(model.building.totalFloorAreaSqm) && blankValue(model.building.totalFloorAreaPyeong), { key: 'totalFloorArea', label: '연면적', group: '공적자료' }],
    [blankValue(model.building.buildingAreaPyeong), { key: 'buildingArea', label: '건축면적', group: '공적자료' }],
    [blankValue(model.building.structure), { key: 'structure', label: '구조', group: '공적자료' }],
    [blankValue(model.building.mainUse), { key: 'mainUse', label: '주용도', group: '공적자료' }],
    [blankValue(model.land.zoning), { key: 'zoning', label: '용도지역', group: '공적자료' }],
    [blankValue(model.building.completionDate), { key: 'completionDate', label: '사용승인일', group: '공적자료' }],
    [blankValue(model.building.buildingCoverageRate), { key: 'buildingCoverageRate', label: '건폐율', group: '공적자료' }],
    [blankValue(model.building.floorAreaRatio), { key: 'floorAreaRatio', label: '용적률', group: '공적자료' }],
    [blankValue(model.building.parkingOfficial), { key: 'parkingOfficial', label: '공부상 주차', group: '공적자료' }],
    [blankValue(model.building.parkingField), { key: 'parkingField', label: '현장 주차', group: '현장·이용' }],
    [blankValue(model.pricing.occupancyStatus), { key: 'occupancyStatus', label: '현재 이용·명도', group: '현장·이용' }],
    [blankValue(model.land.roadCondition), { key: 'roadCondition', label: '도로 조건', group: '입지' }],
    [blankValue(model.location.locationAnalysis), { key: 'locationAnalysis', label: '입지·배후수요 분석', group: '입지' }],
    [blankValue(model.investment.investmentPoints) && blankValue(model.investment.features), { key: 'investmentPoints', label: '매입 검토 포인트', group: '투자 검토' }],
    [blankValue(model.investment.recommendedUse), { key: 'recommendedUse', label: '활용 시나리오', group: '투자 검토' }],
    [blankValue(model.investment.developmentPlan), { key: 'developmentPlan', label: '개발·신축 검토', group: '투자 검토' }],
    [blankValue(model.investment.overallOpinion), { key: 'overallOpinion', label: '종합 의견', group: '투자 검토' }],
    [blankValue(model.risks.risks), { key: 'risks', label: '권리·리스크', group: '투자 검토' }],
  ];
  return checks.filter(([blank]) => blank).map(([, field]) => markRequired(field));
}

export type ReportPublishAction = 'print' | 'finalize';

/**
 * Pre-publish decision. Blank fields always require one explicit acknowledgement per page visit before publishing; the
 * acknowledgement is tied to the exact blank set, so entering or clearing a value invalidates it.
 */
export function blankFieldsSignature(fields: ReportBlankField[]) {
  return fields.map((field) => field.key).sort().join('|');
}

export function needsBlankFieldConfirmation(fields: ReportBlankField[], acknowledgedSignature: string | null) {
  return fields.length > 0 && acknowledgedSignature !== blankFieldsSignature(fields);
}

/**
 * 1P pre-publish decision including the price-band misread warning (review 3 on 4d81c2c): the warning alone (no blank
 * fields, e.g. a lease with deposit/rent entered) still requires one explicit acknowledgement, and the warning is part of
 * the signature so a changed warning asks again.
 */
export function onePageConfirmationSignature(fields: ReportBlankField[], priceWarning: string) {
  return [blankFieldsSignature(fields), priceWarning ? `price-warning:${priceWarning}` : ''].join('#');
}

export function needsOnePageConfirmation(fields: ReportBlankField[], priceWarning: string, acknowledgedSignature: string | null) {
  return (Boolean(priceWarning) || fields.length > 0) && acknowledgedSignature !== onePageConfirmationSignature(fields, priceWarning);
}

export function blankFieldsSummary(fields: ReportBlankField[]) {
  if (!fields.length) return '';
  return fields.map((field) => field.label).join(', ');
}
