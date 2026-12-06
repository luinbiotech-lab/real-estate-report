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
