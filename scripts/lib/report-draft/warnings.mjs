// DA:ON report-draft agent — P1 S7 blank and conflict warnings (설계 v0.2 §3.7).
// The app's own rules are used, not restated: reportBlankFields.ts (필수 7칸, onePageBlankFields, 1P 희망가 경고,
// onePageLengthWarnings 24자, REPORT_PLACEHOLDER_PATTERN), priceLayerView.ts priceLayerCells, reportLayoutFill.ts
// detailPagePlan (7P 쪽 생략). They are loaded by the caller through scripts/lib/ts-module-loader.mjs and passed in as `app`.
// The agent resolves nothing: every warning is for a person to read.
import { addressKeys } from './core.mjs';

/**
 * Thin Property → view-model adapter for detailPagePlan / detailBlankFields: only the fields those two functions read,
 * with the builder's blank rules (reportDataBuilder.ts: text trimmed, numbers > 0, land pyeong from ㎡ when missing,
 * landUnitPrice = salePrice ÷ land pyeong). No Data Room → no comparables, no price estimate, no confirmed zero.
 * The S8 rehearsal renders the real 7P and FAILs when its page count differs from this prediction.
 */
export function viewModelLite(p) {
  const t = (k) => ({ value: String(p[k] ?? '').trim() || null });
  const n = (k) => ({ value: typeof p[k] === 'number' && Number.isFinite(p[k]) && p[k] > 0 ? p[k] : null });
  const landSqm = n('landAreaSqm').value;
  const landPyeong = n('landAreaPyeong').value ?? (landSqm ? Math.round((landSqm / 3.3058) * 100) / 100 : null);
  const sale = n('salePrice').value;
  return {
    identity: { address: t('address') },
    pricing: { salePrice: n('salePrice'), landUnitPrice: { value: sale && landPyeong ? sale / landPyeong : null }, occupancyStatus: t('occupancyStatus'), priceEstimate: null },
    land: { landAreaSqm: { value: landSqm }, landAreaPyeong: { value: landPyeong }, zoning: t('zoning'), roadCondition: t('roadCondition') },
    building: {
      totalFloorAreaSqm: n('totalFloorAreaSqm'), totalFloorAreaPyeong: n('totalFloorAreaPyeong'), buildingAreaPyeong: n('buildingAreaPyeong'),
      structure: t('structure'), mainUse: t('mainUse'), completionDate: t('completionDate'), buildingCoverageRate: n('buildingCoverageRate'),
      floorAreaRatio: n('floorAreaRatio'), parkingOfficial: n('parkingOfficial'), parkingField: n('parkingField'),
    },
    location: { locationAnalysis: t('locationAnalysis') },
    investment: {
      investmentPoints: t('investmentPoints'), features: t('features'), recommendedUse: t('recommendedUse'), developmentPlan: t('developmentPlan'),
      overallOpinion: t('overallOpinion'), nearbyTransactions: t('nearbyTransactions'), comparables: [],
    },
    risks: { risks: t('risks') },
  };
}

/** 7P page plan prediction with the app's detailPagePlan. */
export function predict7p(property, app) {
  const model = viewModelLite(property);
  const hasMap = Boolean(String(property.mapImage || '').trim());
  // Same photo rule as the builder (reportAccessPolicy.internalPhotoAllowed: 방배 815-11 always denied).
  const hasBuildingPhoto = Boolean(app.access.internalPhotoAllowed(property) && String(property.mainImage || '').trim());
  const plan = app.fill.detailPagePlan(model, hasMap, 0, hasBuildingPhoto);
  return { detailPages: plan.pages.map((p) => p.id), detailPageCount: plan.pages.length, omitted: plan.omitted, inputs: { hasMap, comparableCount: 0, hasBuildingPhoto } };
}

const PLACEHOLDER_ONLY = (pattern, v) => typeof v === 'string' && v.trim() !== '' && v.split(/\r?\n/).every((line) => line.trim() === '' || line.trim().replace(new RegExp(pattern.source, 'g'), '').trim() === '');

/** Warnings for one fixture property (what the app would say before print / PDF). */
export function propertyWarnings(property, app) {
  const onePageBlank = app.blank.onePageBlankFields(property);
  const lengthWarnings = app.blank.onePageLengthWarnings(property);
  const priceWarning = app.blank.onePageAskingPriceWarning(property, app.price.priceLayerCells(property, null));
  // tradeType is an owner input (blank here): the warning the app would show for each trade type, amounts still blank.
  const byTradeType = Object.fromEntries(['매매', '전세', '월세'].map((tradeType) => { const q = { ...property, tradeType }; return [tradeType, app.blank.onePageAskingPriceWarning(q, app.price.priceLayerCells(q, null)) || '']; }));
  const detailBlank = app.blank.detailBlankFields(viewModelLite(property));
  const placeholders = Object.entries(property).filter(([, v]) => PLACEHOLDER_ONLY(app.blank.REPORT_PLACEHOLDER_PATTERN, v)).map(([k]) => k);
  return {
    requiredBlank: app.blank.requiredBlankFields(onePageBlank).map((f) => ({ key: f.key, label: f.label })),
    requiredBlank7p: app.blank.requiredBlankFields(detailBlank).map((f) => ({ key: f.key, label: f.label })),
    onePageBlank: onePageBlank.map((f) => f.label),
    detailBlank: detailBlank.map((f) => f.label),
    onePagePriceWarning: priceWarning || '',
    onePagePriceWarningByTradeType: byTradeType,
    tradeType: property.tradeType || '(비움 — 앱은 매매로 처리)',
    onePageLength: lengthWarnings.map((f) => f.label),
    placeholderOnlyFields: placeholders,
    plan7p: predict7p(property, app),
  };
}

/** Conflicts between cells / sources (§3.7 Quality Gate list). Returns [{kind, cells, detail}]. */
export function conflicts(pkg, raw, { bangbae = false } = {}) {
  const out = [];
  const cell = (id) => pkg.cells.find((c) => c.id === id);
  // 주소: 카카오 대 대장
  if (pkg.address?.registerCheck === 'NOT_CONNECTED') out.push({ kind: 'address', cells: ['A2'], detail: '건축물대장 미연결 — 카카오 해석 주소만 있음. 표제부 주소와 대조하지 못함' });
  for (const [form, k] of [['지번', 'lot'], ['도로명', 'road']]) {
    const src = k === 'lot' ? 'lotAddress' : 'roadAddress';
    const kv = addressKeys(raw.address?.[src]); const rv = addressKeys(raw.building?.[src]);
    const a = [kv.sigungu, kv[k]].join(' '); const b = [rv.sigungu, rv[k]].join(' ');
    if (kv[k] && rv[k] && a !== b) out.push({ kind: 'address', cells: ['A2'], detail: `카카오 ${form} '${a}' ≠ 대장 ${form} '${b}'` });
  }
  // 대지면적: VWorld 대 총괄표제부 후보 / 표제부
  const a4 = cell('A4');
  if (a4?.connection === 'CONFLICT' || a4?.draftKind === 'recap_candidate') out.push({ kind: 'land_area', cells: ['A4'], detail: a4.notes.join(' / ') });
  if (a4?.value && (a4.notes || []).some((n) => /필지 1개/.test(n))) out.push({ kind: 'land_parcel', cells: ['A4', 'A4p', 'A11'], detail: a4.notes.find((n) => /필지 1개/.test(n)) });
  // 연면적 대 층별 합계
  const a5 = cell('A5');
  if (a5?.connection === 'OK' && Array.isArray(raw.floors) && raw.floors.length) {
    const sum = Math.round(raw.floors.reduce((s, f) => s + (Number(f.areaSqm) || 0), 0) * 100) / 100;
    const diff = Math.round((sum - a5.value) * 100) / 100;
    if (diff !== 0) out.push({ kind: 'floor_sum', cells: ['A5'], detail: `층별개요 합계 ${sum}㎡ − 연면적 ${a5.value}㎡ = ${diff}㎡ (${(a5.notes || []).filter((n) => /옥탑/.test(n)).join(' ') || '차이 이유 미확인'})` });
  }
  // 대장 0/미기재
  const unrec = raw.building?.unrecordedFields || [];
  if (unrec.length) out.push({ kind: 'register_unrecorded', cells: ['E1', 'E2', 'E3', 'E4', 'E6'], detail: `표제부 미기재: ${unrec.join(', ')} — 0을 넣지 않음` });
  // 보고서 종류 exclusive_sale인데 B5(위임) 근거 없음
  if (cell('B6')?.value === 'exclusive_sale' && cell('B5')?.value == null) out.push({ kind: 'purpose_without_mandate', cells: ['B6', 'B5'], detail: 'reportPurpose=exclusive_sale인데 B5 위임 근거(출처·일자) 없음' });
  // exact_lot 후보
  const exact = pkg.classification?.exactLotRows || [];
  if (exact.length) out.push({ kind: 'exact_lot_candidate', cells: ['C12'], detail: `같은 지번 후보 ${exact.length}행 — 같은 건물 거래로 오인할 위험(후보일 뿐): ${exact.join(', ')}` });
  // 방배 815-11 실내 사진 칸
  if (bangbae) out.push({ kind: 'bangbae_interior', cells: ['D1', 'D2'], detail: '방배동 815-11: 실내 사진 금지 — D2 추가사진·D1은 실외·도로·주변만(물건별 사진 정책)' });
  // 패키지 안의 CONFLICT 칸
  for (const c of pkg.cells.filter((x) => x.connection === 'CONFLICT' && x.id !== 'A4')) out.push({ kind: 'cell_conflict', cells: [c.id], detail: c.notes.filter((n) => /≠|다름/.test(n)).join(' / ') || '출처 충돌' });
  // 초안 길이 초과(자르지 않음)
  for (const c of pkg.cells.filter((x) => x.lengthWarnings?.length)) out.push({ kind: 'draft_length', cells: [c.id], detail: c.lengthWarnings.join(' / ') });
  return out;
}

export function buildWarnings(pkg, raw, fixtures, app, { bangbae = false } = {}) {
  return {
    schema: 'daon.report-draft.warnings@1',
    note: '앱 발행 전 경고를 미리 계산한 것(앱 규칙을 가져다 씀). 에이전트는 해결하지 않음 — 사람이 읽고 판단',
    byFixture: Object.fromEntries(Object.entries(fixtures).map(([k, f]) => [k, propertyWarnings(f.property, app)])),
    conflicts: conflicts(pkg, raw, { bangbae }),
  };
}

export function renderWarningsMd(w, pkg) {
  const L = [`# 경고 (S7, 자동 계산) — ${pkg.input.query}`, '', `> ${pkg._meta.status} · 앱 규칙(reportBlankFields·priceLayerView·reportLayoutFill)을 그대로 불러 계산. 에이전트는 해결하지 않습니다.`, ''];
  for (const [k, x] of Object.entries(w.byFixture)) {
    L.push(`## fixture: ${k}`, '');
    L.push(`- 필수 빈칸(1P): ${x.requiredBlank.map((f) => f.label).join(', ') || '없음'} · 필수 빈칸(7P): ${x.requiredBlank7p.map((f) => f.label).join(', ') || '없음'}`);
    L.push(`- 1P 희망가 경고(tradeType ${x.tradeType}): ${x.onePagePriceWarning || '없음'}`);
    L.push(`- 거래 유형별 1P 경고(대표가 정함): ${Object.entries(x.onePagePriceWarningByTradeType).map(([t, w]) => `${t} ${w ? `'${w}'` : '없음'}`).join(' · ')}`);
    L.push(`- 1P 숨김 칸: ${x.onePageBlank.join(', ') || '없음'}`);
    L.push(`- 7P 숨김 칸: ${x.detailBlank.join(', ') || '없음'}`);
    L.push(`- 1P 칩 길이(24자) 초과: ${x.onePageLength.join(', ') || '없음'} · 자리표시뿐인 칸: ${x.placeholderOnlyFields.join(', ') || '없음'}`);
    L.push(`- 7P 예상 상세 쪽: ${x.plan7p.detailPages.join(', ')} (${x.plan7p.detailPageCount}쪽) · 빠지는 쪽: ${x.plan7p.omitted.map((o) => `${o.id} ${o.title}(${o.reason})`).join(' / ') || '없음'}`, '');
  }
  L.push('## 충돌·주의', '', '| 종류 | 칸 | 내용 |', '|---|---|---|');
  for (const c of w.conflicts) L.push(`| ${c.kind} | ${c.cells.join(', ')} | ${String(c.detail).replace(/\|/g, '\\|')} |`);
  if (!w.conflicts.length) L.push('| — | — | 없음 |');
  L.push('');
  return `${L.join('\n')}\n`;
}
