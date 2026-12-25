/*
 * Report purpose (owner decision 2026-11-05, after Luin / multi-model review of the Yeouido test): every report used to
 * print "전속매각 / EXCLUSIVE SALE" even for an analysis-only building, which reads as a listing the broker holds a
 * mandate for. The purpose is chosen per property.
 * PROPOSAL (rehearsal 2026-12-24 item 5, awaiting 루치오's approval): the exclusive-sale wording prints only when the
 * purpose is explicitly 'exclusive_sale'. An empty purpose is 'unset' and prints neutral wording, so a default value never
 * stands in for a confirmed exclusive mandate. The exclusive and analysis wording are unchanged.
 */
export type ReportPurpose = 'exclusive_sale' | 'analysis' | 'unset';

export interface ReportPurposeWording {
  titlePrefix: string; heroTag: string; pageTag: string; contactCta: string; footerNote: string; coverTag: string; reportTitle: string;
}

const WORDING: Record<ReportPurpose, ReportPurposeWording> = {
  exclusive_sale: {
    titlePrefix: '전속매각', heroTag: 'EXCLUSIVE SALE', pageTag: 'EXCLUSIVE SALE REPORT', contactCta: '전속매각 문의',
    footerNote: '본 자료는 매각 검토용 요약자료이며 계약 전 권리관계 및 현장 재확인이 필요합니다.', coverTag: '전속매각', reportTitle: '부동산 전속매각 보고서',
  },
  analysis: {
    titlePrefix: '분석 보고서', heroTag: 'ANALYSIS REPORT', pageTag: 'ANALYSIS REPORT', contactCta: '문의',
    footerNote: '본 자료는 공개 자료 기반 분석 자료이며 매물 정보가 아닙니다. 권리관계와 현장은 별도 확인이 필요합니다.', coverTag: '분석 보고서', reportTitle: '부동산 분석 보고서',
  },
  // Neutral: a neutral English label (not the analysis type's 'ANALYSIS REPORT'), a neutral title, and a footer that claims neither a sale mandate nor "not a listing".
  unset: {
    titlePrefix: '부동산 보고서', heroTag: 'PROPERTY REPORT', pageTag: 'PROPERTY REPORT', contactCta: '문의',
    footerNote: '본 자료는 검토용 요약자료이며 계약 전 권리관계 및 현장 재확인이 필요합니다.', coverTag: '부동산 보고서', reportTitle: '부동산 보고서',
  },
};

export function reportPurposeOf(value: unknown): ReportPurpose {
  return value === 'analysis' ? 'analysis' : value === 'exclusive_sale' ? 'exclusive_sale' : 'unset';
}

export function reportWording(value: unknown): ReportPurposeWording {
  return WORDING[reportPurposeOf(value)];
}

/*
 * PROPOSAL (rehearsal v04 2026-12-25 item 3, awaiting 루치오's approval — MASTER copy change): the 7P detail master and
 * its cover printed fixed purchase wording ('매입 …', 'ACQUISITION CASE') for every report, so an analysis report (not a
 * listing) read as a purchase proposal. The purchase wording now prints only for 'exclusive_sale'; 'analysis' and an
 * empty purpose get neutral wording of about the same length. Copy only: layout, fonts, colors and box sizes unchanged.
 */
export interface ReportFrameCopy {
  coverNotice: string; p1Subtitle: string; p1PointsBar: string; p1InsightTitle: string; p3Subtitle: string;
  p4ReasonsBar: string; p5Subtitle: string; p6DecisionBar: string; p7Subtitle: string; p7CaseLabel: string; decisionBasis: string;
}

// The original MASTER wording, unchanged.
const PURCHASE_COPY: ReportFrameCopy = {
  coverNotice: '본 보고서는 수신인의 매입 검토를 위해 작성되었으며, 작성자의 동의 없이 복제·배포할 수 없습니다.',
  p1Subtitle: '매입 관점에서 보는 핵심 제안',
  p1PointsBar: '매입 검토 포인트',
  p1InsightTitle: '매입의 핵심은 “건물” 하나가 아니라 선택지입니다.',
  p3Subtitle: '입지와 생활권 수요를 매입 가치로 연결하는 방법',
  p4ReasonsBar: '가격을 매입 논리로 바꾸는 세 가지 포인트',
  p5Subtitle: '매입 후 바로 실행할 수 있는 세 가지 방향',
  p6DecisionBar: '매입 후 의사결정 포인트',
  p7Subtitle: '권리·공적자료·인허가 체크와 매입 결론',
  p7CaseLabel: 'ACQUISITION CASE',
  decisionBasis: '매입 판단 근거',
};

const NEUTRAL_COPY: ReportFrameCopy = {
  coverNotice: '본 보고서는 수신인의 검토를 위해 작성되었으며, 작성자의 동의 없이 복제·배포할 수 없습니다.',
  p1Subtitle: '자산 관점에서 보는 핵심 제안',
  p1PointsBar: '핵심 검토 포인트',
  p1InsightTitle: '자산의 핵심은 “건물” 하나가 아니라 선택지입니다.',
  p3Subtitle: '입지와 생활권 수요를 자산 가치로 연결하는 방법',
  p4ReasonsBar: '가격 판단의 근거가 되는 세 가지 포인트',
  p5Subtitle: '활용 측면에서 검토할 수 있는 세 가지 방향',
  p6DecisionBar: '건물 활용 의사결정 포인트',
  p7Subtitle: '권리·공적자료·인허가 체크와 검토 결론',
  // 'unset' gets a neutral English label, not the analysis type's own label (same rule as reportWording).
  p7CaseLabel: 'REVIEW CASE',
  decisionBasis: '판단 근거',
};

const FRAME_COPY: Record<ReportPurpose, ReportFrameCopy> = {
  exclusive_sale: PURCHASE_COPY,
  analysis: { ...NEUTRAL_COPY, p7CaseLabel: 'ANALYSIS CASE' },
  unset: NEUTRAL_COPY,
};

export function reportFrameCopy(value: unknown): ReportFrameCopy {
  return FRAME_COPY[reportPurposeOf(value)];
}
