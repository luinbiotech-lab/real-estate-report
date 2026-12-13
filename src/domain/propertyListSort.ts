/*
 * Property list sort (2026-12-07 daily D5: listing services such as 네이버부동산·직방 let the list be ordered by price,
 * size and recency; DA:ON only showed "recently updated"). Unset values (0, empty, not a number) always go last, so a
 * property whose price is not entered yet never looks like the cheapest one.
 */
import type { Property } from '../types';

export const PROPERTY_SORTS = [
  { key: 'updated', label: '최근 수정순' },
  { key: 'priceAsc', label: '매매가 낮은순' },
  { key: 'priceDesc', label: '매매가 높은순' },
  { key: 'landDesc', label: '대지 넓은순' },
  { key: 'pricePerPyeongAsc', label: '평당가 낮은순' },
] as const;
export type PropertySortKey = (typeof PROPERTY_SORTS)[number]['key'];

const known = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined);
const time = (value: string | undefined) => { const t = Date.parse(value || ''); return Number.isFinite(t) ? t : undefined; };

function metric(property: Property, key: PropertySortKey): number | undefined {
  switch (key) {
    case 'priceAsc': case 'priceDesc': return known(property.salePrice);
    case 'landDesc': return known(property.landAreaPyeong);
    case 'pricePerPyeongAsc': { const price = known(property.salePrice); const land = known(property.landAreaPyeong); return price && land ? price / land : undefined; }
    default: return time(property.updatedAt);
  }
}

const DESCENDING: ReadonlySet<PropertySortKey> = new Set(['updated', 'priceDesc', 'landDesc']);

/** Stable: equal or unset values keep their incoming order. Returns a new array. */
export function sortProperties(items: readonly Property[], key: PropertySortKey): Property[] {
  const sign = DESCENDING.has(key) ? -1 : 1;
  return items.map((property, index) => ({ property, index, value: metric(property, key) }))
    .sort((a, b) => {
      if (a.value === undefined || b.value === undefined) return a.value === undefined ? (b.value === undefined ? a.index - b.index : 1) : -1;
      return (a.value - b.value) * sign || a.index - b.index;
    })
    .map(({ property }) => property);
}

export const isPropertySortKey = (value: string | null | undefined): value is PropertySortKey => PROPERTY_SORTS.some((sort) => sort.key === value);

/*
 * Price band filter (2026-12-08 daily D5: 직방·호갱노노 let the list be narrowed by price range; DA:ON had none).
 * Bands are for 꼬마빌딩·상가 sale prices. A property with no price entered matches only "전체" and "가격 미입력",
 * so it is never hidden inside a band it might not belong to.
 */
export const PRICE_BANDS = [
  { key: 'all', label: '전체' },
  { key: 'lt10', label: '10억 미만', min: 0, max: 1_000_000_000 },
  { key: '10to30', label: '10억~30억', min: 1_000_000_000, max: 3_000_000_000 },
  { key: '30to50', label: '30억~50억', min: 3_000_000_000, max: 5_000_000_000 },
  { key: '50to100', label: '50억~100억', min: 5_000_000_000, max: 10_000_000_000 },
  { key: 'gte100', label: '100억 이상', min: 10_000_000_000, max: Infinity },
  { key: 'unset', label: '매매가 없음(미입력·임대)' },
] as const;
export type PriceBandKey = (typeof PRICE_BANDS)[number]['key'];

export const isPriceBandKey = (value: string): value is PriceBandKey => PRICE_BANDS.some((band) => band.key === value);

/** Lower bound inclusive, upper bound exclusive (30억 exactly is in 30억~50억). */
export function inPriceBand(property: Property, key: PriceBandKey): boolean {
  if (key === 'all') return true;
  const price = known(property.salePrice);
  if (key === 'unset') return price === undefined;
  const band = PRICE_BANDS.find((item) => item.key === key);
  return price !== undefined && band !== undefined && 'min' in band && price >= band.min && price < band.max;
}

/*
 * 대지 평당가 on the list (2026-12-09 daily D5: 호갱노노·네이버부동산 show 평당가 next to the price; DA:ON did not).
 * Calculated value (매매가 ÷ 대지 평), rounded to 만원; undefined when either input is missing, so no 0 or guess is shown.
 */
export function landPricePerPyeong(property: Property): number | undefined {
  const price = known(property.salePrice);
  const land = known(property.landAreaPyeong);
  return price && land ? Math.round(price / land / 10_000) * 10_000 : undefined;
}

/*
 * List filters kept in the address (2026-12-10 daily D5: 네이버부동산·호갱노노 keep the chosen filters in the URL, so going
 * back from a property or sharing the link shows the same list; DA:ON reset to defaults). Unknown or tampered values fall
 * back to the defaults; defaults are left out of the URL so the plain /properties link stays clean.
 */
export const TRADE_TYPES = ['전체', '매매', '전세', '월세'] as const;
export interface ListFilters { query: string; type: (typeof TRADE_TYPES)[number]; priceBand: PriceBandKey; sort: PropertySortKey }
export const DEFAULT_LIST_FILTERS: ListFilters = { query: '', type: '전체', priceBand: 'all', sort: 'updated' };

export function readListFilters(params: URLSearchParams): ListFilters {
  const type = params.get('type') ?? '';
  const band = params.get('band') ?? '';
  const sort = params.get('sort') ?? '';
  return {
    query: (params.get('q') ?? '').slice(0, 100),
    type: (TRADE_TYPES as readonly string[]).includes(type) ? (type as ListFilters['type']) : DEFAULT_LIST_FILTERS.type,
    priceBand: isPriceBandKey(band) ? band : DEFAULT_LIST_FILTERS.priceBand,
    sort: isPropertySortKey(sort) ? sort : DEFAULT_LIST_FILTERS.sort,
  };
}

/** Returns the new params, keeping any other keys already in the URL. */
export function writeListFilters(current: URLSearchParams, filters: ListFilters): URLSearchParams {
  const next = new URLSearchParams(current);
  const set = (key: string, value: string, fallback: string) => { if (value && value !== fallback) next.set(key, value); else next.delete(key); };
  set('q', filters.query.trim(), '');
  set('type', filters.type, DEFAULT_LIST_FILTERS.type);
  set('band', filters.priceBand, DEFAULT_LIST_FILTERS.priceBand);
  set('sort', filters.sort, DEFAULT_LIST_FILTERS.sort);
  return next;
}
