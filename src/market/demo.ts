/*
 * 시안용 예시 매물 (2026-12-11). Design-review fixtures ONLY: invented values, recordClass 'sample', shown with a
 * permanent "시안 · 실제 매물 아님" ribbon, and never on the production host. Production shows published rows only.
 */
import type { MarketListing } from '../domain/platform/publicMarket';
import type { PublicListingSnapshot } from '../domain/platform/publicListingSnapshot';
import type { TrustGrade, TrustGradeResult } from '../domain/platform/trustGrade';
import { TRUST_GRADE_HINT, TRUST_GRADE_LABEL } from '../domain/platform/trustGrade';

export const PRODUCTION_HOSTS = ['real-estate-report-lime.vercel.app'];

/** Demo listings may render only off production and only when asked for with ?demo=1. */
export function demoAllowed(location: Pick<Location, 'hostname' | 'search'>): boolean {
  if (PRODUCTION_HOSTS.includes(location.hostname)) return false;
  return new URLSearchParams(location.search).get('demo') === '1';
}

function grade(value: TrustGrade, official: string, met: boolean): TrustGradeResult {
  return {
    grade: value, label: TRUST_GRADE_LABEL[value], hint: TRUST_GRADE_HINT[value],
    criteria: [
      { key: 'official', label: '필수 공적서류 공식확인', value: official, met },
      { key: 'facts', label: '핵심 값 입력', value: met ? '8/8' : '6/8', met },
    ],
  };
}

function snap(place: string, mainUse: string, price: number, land: number, floor: number, year: string, g: TrustGradeResult): PublicListingSnapshot {
  return {
    place, title: `${place} ${mainUse}`, mainUse, tradeType: '매매',
    priceText: `${(price / 1e8).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}억 원`, salePrice: price, landAreaPyeong: land,
    recordClass: 'sample', photo: '', photoNote: '시안용 일러스트입니다. 실제 건물 사진이 아닙니다.',
    facts: [
      { key: 'landArea', label: '대지면적', value: `${land.toLocaleString('ko-KR')}평`, badge: 'verified', proof: { sources: ['토지대장'], verifiedAt: '2026-12-01' } },
      { key: 'totalFloorArea', label: '연면적', value: `${floor.toLocaleString('ko-KR')}평`, badge: 'verified', proof: { sources: ['일반건축물대장'], verifiedAt: '2026-12-01' } },
      { key: 'completionDate', label: '사용승인', value: year, badge: 'verified' },
      { key: 'mainUse', label: '주용도', value: mainUse, badge: 'input' },
    ],
    pending: [], grade: g,
  };
}

const days = (n: number) => new Date(Date.UTC(2026, 11, 10 - n)).toISOString();

export const DEMO_LISTINGS: MarketListing[] = [
  { publicId: 'demo-1', publishedAt: days(0), snapshot: snap('서울 성동구 성수동2가', '근린생활시설', 8_500_000_000, 62.4, 188.2, '2019', grade('A', '4/4', true)) },
  { publicId: 'demo-2', publishedAt: days(1), snapshot: snap('서울 강남구 논현동', '업무시설', 12_000_000_000, 71.0, 312.5, '2015', grade('A', '4/4', true)) },
  { publicId: 'demo-3', publishedAt: days(2), snapshot: snap('서울 서초구 방배동', '주택 및 근린생활시설', 4_150_000_000, 50.9, 105.6, '1978', grade('B', '3/4', false)) },
  { publicId: 'demo-4', publishedAt: days(3), snapshot: snap('서울 마포구 연남동', '근린생활시설', 3_800_000_000, 40.2, 96.0, '2002', grade('B', '3/4', false)) },
  { publicId: 'demo-5', publishedAt: days(4), snapshot: snap('서울 용산구 한남동', '근린생활시설', 9_500_000_000, 55.0, 142.8, '2011', grade('B', '3/4', false)) },
  { publicId: 'demo-6', publishedAt: days(6), snapshot: snap('서울 송파구 방이동', '업무시설', 5_200_000_000, 68.3, 210.4, '1998', grade('C', '2/4', false)) },
];
