import type { AutoFillLog, Property } from '../types';

/**
 * Only fields a person can edit in the property form are logged, so the count compares like with like.
 * ㎡/평 pairs are recomputed from each other in the form; only the ㎡ side is logged so one edit counts once.
 * Contact, image, coordinate and 공부상 주차 fields are not in this list.
 */
export const AUTO_FILL_LOGGED_KEYS = [
  'name', 'buildingName', 'address', 'nearbyStation', 'stationDistance', 'roadCondition',
  'landAreaSqm', 'officialLandPricePerSqm', 'estimatedOfficialLandValue', 'officialLandPriceYear', 'landCategory', 'landUseSituation',
  'totalFloorAreaSqm', 'buildingAreaPyeong', 'zoning', 'mainUse', 'structure', 'basementFloors', 'groundFloors', 'completionDate',
  'buildingCoverageRate', 'floorAreaRatio', 'elevator', 'parkingSpaces',
] as const;
const LOGGED = new Set<string>(AUTO_FILL_LOGGED_KEYS);

const isMeaningful = (value: unknown) => value !== undefined && value !== null && value !== '' && !(typeof value === 'number' && value === 0);
const normalize = (key: string, value: unknown) => {
  if (key === 'completionDate') return String(value ?? '').replace(/\D/g, '');
  return String(value ?? '').trim();
};
const same = (key: string, a: unknown, b: unknown) => {
  if (typeof a === 'number' || typeof b === 'number') return Number(a || 0) === Number(b || 0);
  return normalize(key, a) === normalize(key, b);
};

/**
 * Record the values the public-data panel put into the form. A value the form already held (e.g. the name a person
 * typed, which '적용' re-sends) is not a machine value and is skipped unless that field was machine-filled before.
 */
export function recordAutoFill(property: Property, patch: Partial<Property>, now: string): Property {
  const record = property as unknown as Record<string, unknown>;
  const previous = property.autoFillLog;
  const values: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (!LOGGED.has(key) || !isMeaningful(value) || typeof value === 'object') continue;
    if (same(key, record[key], value) && !(previous && key in previous.values)) continue;
    values[key] = value;
  }
  const next = { ...property, ...patch };
  if (!Object.keys(values).length) return next;
  next.autoFillLog = {
    source: 'public_discovery',
    values: { ...(previous?.values ?? {}), ...values },
    firstAt: previous?.firstAt || now,
    lastAt: now,
  } satisfies AutoFillLog;
  return next;
}

/**
 * Fields whose final saved value differs from what the panel last supplied (a person changed or cleared it).
 * Definition for reporting: compared against the final saved value; re-applying public data resets a field to machine.
 */
export function humanEditedFields(property: Pick<Property, 'autoFillLog'> & Record<string, unknown>): { autoFilled: number; humanEdited: string[] } {
  const values = property.autoFillLog?.values ?? {};
  const humanEdited = Object.entries(values).filter(([key, value]) => !same(key, property[key], value)).map(([key]) => key);
  return { autoFilled: Object.keys(values).length, humanEdited };
}
