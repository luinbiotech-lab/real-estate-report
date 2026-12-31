import type { PropertySpace, SpaceType } from '../propertyDataRoom/types';

/**
 * Floor rows of the public register lookup (건축HUB 층별개요) → one row per floor for the Data Room floor table.
 * The rows are kept only when they add up to the register total floor area (within 1%), so a partial answer, an annex
 * building or a second building on the lot never becomes a floor table. 옥탑 is normally outside 연면적: it is used only
 * when the total needs it, otherwise it stays in the raw lookup record.
 */
export interface RegisterFloorRow { floor: string; officialUse: string; areaSqm: number; spaceType: SpaceType }
interface LookupFloor { floorType?: string; floor?: string; areaSqm?: number; mainUse?: string }
interface LookupResult {
  building?: { totalFloorAreaSqm?: number; rawPk?: string | number } | null;
  buildingCandidates?: unknown[]; floors?: LookupFloor[];
}

export const PUBLIC_FLOOR_PREFIX = 'public-floor:';
const TOLERANCE = 0.01;

export function registerFloorLabel(raw: string): string {
  const value = raw.replace(/\s+/g, '');
  if (value === '지층') return 'B1';
  const basement = value.match(/^지하(?:(\d+)층?)?$/);
  if (basement) return `B${basement[1] ?? 1}`;
  const ground = value.match(/^(?:지상)?(\d+)층?$/);
  return ground ? `${ground[1]}F` : value.toUpperCase();
}

export function inferSpaceType(officialUse: string): SpaceType {
  if (/주택|주거|다가구|다세대|아파트/i.test(officialUse)) return 'residential';
  if (/점포|근린생활|상가|판매|소매/i.test(officialUse)) return 'retail';
  if (/사무|업무|오피스/i.test(officialUse)) return 'office';
  if (/주차/i.test(officialUse)) return 'parking';
  if (/창고/i.test(officialUse)) return 'storage';
  if (/기계|전기실/i.test(officialUse)) return 'mechanical';
  return 'other';
}

const round = (value: number) => Math.round(value * 100) / 100;
const isRooftop = (row: LookupFloor) => /옥탑/.test(`${row.floorType ?? ''}${row.floor ?? ''}`);

export function registerFloorRows(result: LookupResult): RegisterFloorRow[] {
  const total = Number(result.building?.totalFloorAreaSqm);
  if (!(total > 0) || (result.buildingCandidates?.length ?? 1) > 1) return [];
  const rows = (result.floors ?? []).filter((row) => Number(row.areaSqm) > 0 && (row.floor ?? '').trim() && (row.mainUse ?? '').trim());
  const fits = (list: LookupFloor[]) => list.length > 0 && Math.abs(list.reduce((sum, row) => sum + Number(row.areaSqm), 0) - total) <= total * TOLERANCE;
  const main = rows.filter((row) => !isRooftop(row));
  const used = fits(main) ? main : fits(rows) ? rows : [];
  const byFloor = new Map<string, { uses: Set<string>; areaSqm: number }>();
  for (const row of used) {
    const floor = registerFloorLabel(row.floor!);
    const entry = byFloor.get(floor) ?? { uses: new Set<string>(), areaSqm: 0 };
    entry.uses.add(row.mainUse!.trim());
    entry.areaSqm += Number(row.areaSqm);
    byFloor.set(floor, entry);
  }
  return [...byFloor].map(([floor, { uses, areaSqm }]) => {
    const officialUse = [...uses].join(' + ');
    return { floor, officialUse, areaSqm: round(areaSqm), spaceType: inferSpaceType(officialUse) };
  });
}

/**
 * What a lookup changes in the stored floor rows. Rows from a document, a person or an agent always win: public rows are
 * then removed, never mixed in. A lookup that returned no floor rows for the same building keeps the earlier ones.
 */
export function planPublicFloorSpaces(propertyId: string, result: LookupResult, existing: PropertySpace[], now: string): { save: Array<{ space: PropertySpace; row: RegisterFloorRow }>; remove: PropertySpace[] } {
  if (!result.building) return { save: [], remove: [] };
  const mine = existing.filter((space) => space.id.startsWith(PUBLIC_FLOOR_PREFIX));
  if (existing.some((space) => space.floor && !space.id.startsWith(PUBLIC_FLOOR_PREFIX))) return { save: [], remove: mine };
  const scope = `${PUBLIC_FLOOR_PREFIX}${propertyId}:${result.building.rawPk || 'lot'}:`;
  const save = registerFloorRows(result).map((row) => {
    const id = `${scope}${row.floor}`;
    return { row, space: {
      id, propertyId, name: row.officialUse, spaceType: row.spaceType, floor: row.floor, areaSqm: row.areaSqm,
      sourceType: 'manual' as const, verificationStatus: 'imported' as const,
      createdAt: mine.find((space) => space.id === id)?.createdAt ?? now, updatedAt: now,
    } };
  });
  const kept = new Set(save.map(({ space }) => space.id));
  const noAnswer = !(result.floors ?? []).length;
  return { save, remove: mine.filter((space) => !kept.has(space.id) && !(noAnswer && space.id.startsWith(scope))) };
}
