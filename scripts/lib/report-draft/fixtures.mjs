// DA:ON report-draft agent — P1 rehearsal fixtures (설계 v0.2 §3.6 Evidence, §3.8). SAMPLE/REHEARSAL only.
// facts: 공식 사실·계산값(연결 OK)만 · with-drafts: + S5 template drafts (초안). Never in either: owner / field cells,
// Kakao values (A17·A18, 좌표), the held C12 draft, '뺄지 검토' risk rows, prices, photos, contacts.
import { LABELS, buildFixtureFacts } from './core.mjs';
import { DRAFT_CELL_IDS } from './drafts.mjs';

// Blank Property shape (same keys as tests/fixtures/report1-byc.json). Blank = not entered; nothing here is a value.
const BLANK_PROPERTY = Object.freeze({
  detailAddress: '', tradeType: '', salePrice: 0, deposit: 0, monthlyRent: 0, negotiable: false, occupancyStatus: '',
  listingStatus: 'unknown', listingStatusSource: '', listingStatusCheckedAt: '', listingStatusNote: '',
  nearbyStation: '', stationDistance: '', buildingAreaPyeong: 0, buildingCoverageRate: 0, floorAreaRatio: 0, elevator: '', parkingSpaces: 0,
  shortHeadline: '', shortOccupancyLabel: '', shortRoadLabel: '', shortUseLabel: '', shortDevelopmentLabel: '',
  features: '', investmentPoints: '', locationAnalysis: '', developmentPlan: '', recommendedUse: '', overallOpinion: '', nearbyTransactions: '',
  brokerAchievablePrice: 0, brokerAchievablePriceRationale: '', brokerAchievablePriceConfirmedAt: '',
  managerName: '', managerPhone: '', managerEmail: '', companyName: '', internalPhotoAllowed: false,
  mainImage: '', additionalImages: [], mapImage: '', locationAnalysisImage: '', briefingItems: [], briefingUpdatedAt: '',
});

/** variant: 'facts' | 'drafts'. purpose overrides reportPurpose (negative control only). */
export function rehearsalFixture(pkg, { variant = 'facts', purpose = null } = {}) {
  const facts = buildFixtureFacts(pkg);
  const tag = pkg.raw.sha256.slice(0, 10);
  const property = {
    id: `rehearsal-agent-${tag}${variant === 'drafts' ? '-d' : ''}${purpose ? `-${purpose}` : ''}`,
    propertyNumber: `REHEARSAL-AGENT-${tag.toUpperCase()}`,
    recordClassSource: 'report-draft-agent',
    ...BLANK_PROPERTY,
    ...facts.property,
  };
  const drafts = [];
  if (variant === 'drafts') {
    for (const c of pkg.cells) {
      if (!DRAFT_CELL_IDS.includes(c.id) || c.label !== LABELS.draft || c.draftKind !== 'template' || c.connection !== 'OK' || typeof c.value !== 'string' || !c.value) continue;
      property[c.keys[0]] = c.value;
      drafts.push(c.id);
    }
  }
  if (purpose) property.reportPurpose = purpose;
  // Every rendered page must carry the rehearsal mark, also when the register has no building name.
  if (!String(property.name || '').trim()) property.name = `${String(property.address || '').trim() || '주소 미상'} [리허설]`;
  return {
    _meta: {
      ...facts._meta,
      status: `SAMPLE/REHEARSAL — not issued${variant === 'drafts' ? ' (초안 포함)' : ''}${purpose ? ` (음성 대조: reportPurpose=${purpose})` : ''}`,
      statusKo: '샘플·리허설용 — 발행본 아님. 이 값으로 만든 PDF를 고객에게 보내지 않습니다.',
      variant: purpose ? `negative-${purpose}` : variant,
      drafts,
      note: variant === 'drafts'
        ? "공식 사실·계산값 + 규칙 템플릿 초안(초안(사람 확인 필요), draftKind template). 대표 입력·현장·카카오 값·C12 보류 초안·'뺄지 검토' 행은 넣지 않음"
        : facts._meta.note,
    },
    property,
  };
}
