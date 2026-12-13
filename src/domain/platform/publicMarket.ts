/*
 * Public market (2026-12-11, 루치오: "종합 플랫폼으로 확정했는데 개발이 멈췄다").
 * The buyer-side front door at /p: every published listing, browsable without a login. It renders ONLY the published
 * allowlist snapshot (buildPublicListingSnapshot, frozen at publish time) that the anon key may read; it never sees an
 * internal property id. Sample / test records are never shown to the public, even if one was published by mistake.
 * Pure functions so the validator and the page share them.
 */
import type { PublicListingSnapshot } from './publicListingSnapshot';
import { inPriceBand, type PriceBand } from './publicListing';
import { gradeAtLeast, TRUST_GRADES, type TrustGrade } from './trustGrade';

export interface MarketListing {
  publicId: string;
  snapshot: PublicListingSnapshot;
  publishedAt?: string;
}

export type MarketGrade = 'all' | 'A' | 'B' | 'C';
export type MarketSort = 'grade' | 'recent' | 'priceAsc' | 'priceDesc';

export const MARKET_GRADE_LABEL: Record<MarketGrade, string> = { all: '등급 전체', A: 'A 등급만', B: 'B 이상', C: 'C 이상' };
export const MARKET_SORT_LABEL: Record<MarketSort, string> = { grade: '신뢰 등급 높은 순', recent: '최근 게시 순', priceAsc: '가격 낮은 순', priceDesc: '가격 높은 순' };

export interface MarketFilters {
  q: string;
  grade: MarketGrade;
  use: string;
  band: PriceBand;
  sort: MarketSort;
}

export const DEFAULT_MARKET_FILTERS: MarketFilters = { q: '', grade: 'all', use: '전체', band: 'all', sort: 'grade' };

/** Only real, published operational records reach the public list. */
export function publicMarketPool(rows: readonly MarketListing[]): MarketListing[] {
  return rows.filter((row) => row.publicId && row.snapshot && row.snapshot.recordClass === 'operational');
}

const gradeOf = (row: MarketListing): TrustGrade | undefined => row.snapshot.grade?.grade;
const gradeRank = (row: MarketListing) => { const value = gradeOf(row); return value ? TRUST_GRADES.indexOf(value) : TRUST_GRADES.length; };
const publishedTime = (row: MarketListing) => { const time = Date.parse(row.publishedAt ?? ''); return Number.isFinite(time) ? time : 0; };

export function marketUses(rows: readonly MarketListing[]): string[] {
  return [...new Set(rows.map((row) => row.snapshot.mainUse).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko'));
}

export function filterMarket(rows: readonly MarketListing[], filters: MarketFilters): MarketListing[] {
  const q = filters.q.trim().toLowerCase();
  return rows
    .filter((row) => !q || `${row.snapshot.title} ${row.snapshot.place} ${row.snapshot.mainUse}`.toLowerCase().includes(q))
    .filter((row) => filters.use === '전체' || row.snapshot.mainUse === filters.use)
    .filter((row) => inPriceBand(row.snapshot.salePrice, filters.band))
    .filter((row) => {
      if (filters.grade === 'all') return true;
      const value = gradeOf(row);
      return Boolean(value && gradeAtLeast(value, filters.grade));
    })
    .sort((a, b) => {
      if (filters.sort === 'grade') return gradeRank(a) - gradeRank(b) || publishedTime(b) - publishedTime(a);
      // Listings without a price stay at the end in both price orders: '가격 확인 중' is not cheap or expensive.
      if (filters.sort === 'priceAsc') return (a.snapshot.salePrice || Infinity) - (b.snapshot.salePrice || Infinity);
      if (filters.sort === 'priceDesc') return (b.snapshot.salePrice || -1) - (a.snapshot.salePrice || -1);
      return publishedTime(b) - publishedTime(a);
    });
}

/** Land price per pyeong in 만 원, a calculated value; 0 when either input is missing. */
export function marketPerPyeongManwon(snapshot: Pick<PublicListingSnapshot, 'salePrice' | 'landAreaPyeong'>): number {
  return snapshot.salePrice > 0 && snapshot.landAreaPyeong > 0 ? Math.round(snapshot.salePrice / snapshot.landAreaPyeong / 10_000) : 0;
}
