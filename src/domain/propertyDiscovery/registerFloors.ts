import type { DataRoomBundle, PropertySpace } from '../propertyDataRoom/types';
import { LOOKUP_STATUSES } from './lookupProvenance';
import { isSameLotAddress, type DiscoveryAddressLike } from '../propertyDetail/discoveryMatch';

/**
 * Floor rows of the public register lookup (건축HUB 층별개요), read from the stored lookup record when a report is built.
 * Nothing is copied into the floor/space records: those stay the rows a person, document or agent connected, and they
 * always win. The rows are used only when they add up to the register total floor area (within 1%), so a partial answer,
 * an annex or a second building never becomes a floor table. 옥탑 is normally outside 연면적: it is used only when the
 * total needs it.
 */
export interface RegisterFloorRow { floor: string; officialUse: string; areaSqm: number }
interface LookupFloor { floorType?: string; floor?: string; areaSqm?: number; mainUse?: string }

const TOLERANCE = 0.01;
const isRooftop = (row: LookupFloor) => /옥탑/.test(`${row.floorType ?? ''}${row.floor ?? ''}`);

export function registerFloorLabel(row: LookupFloor): string {
  const value = String(row.floor ?? '').replace(/\s+/g, '');
  if (isRooftop(row)) return '옥탑';
  const below = /지하/.test(row.floorType ?? '') || /^(지하|지층|지\d|B\d)/i.test(value);
  const number = value.match(/^(?:지하|지상|지|B)?(\d+)(?:층|F)?$/i)?.[1];
  if (below) return number || !value || /^(지하|지층|지하층)$/.test(value) ? `B${Number(number ?? 1)}` : `지하 ${value}`;
  return number ? `${Number(number)}F` : value;
}

export function registerFloorRows(totalFloorAreaSqm: unknown, floors: LookupFloor[]): RegisterFloorRow[] {
  const total = Number(totalFloorAreaSqm);
  const rows = floors.filter((row) => Number(row.areaSqm) > 0);
  if (!(total > 0) || !rows.length || rows.some((row) => !String(row.floor ?? '').trim() && !/지하|옥탑/.test(row.floorType ?? ''))) return [];
  const fits = (list: LookupFloor[]) => list.length > 0 && Math.abs(list.reduce((sum, row) => sum + Number(row.areaSqm), 0) - total) <= total * TOLERANCE;
  const main = rows.filter((row) => !isRooftop(row));
  const used = fits(main) ? main : fits(rows) ? rows : [];
  const byFloor = new Map<string, { uses: Set<string>; areaSqm: number }>();
  for (const row of used) {
    const floor = registerFloorLabel(row);
    const entry = byFloor.get(floor) ?? { uses: new Set<string>(), areaSqm: 0 };
    entry.uses.add(String(row.mainUse ?? '').trim() || '용도 미기재');
    entry.areaSqm += Number(row.areaSqm);
    byFloor.set(floor, entry);
  }
  return [...byFloor].map(([floor, { uses, areaSqm }]) => ({ floor, officialUse: [...uses].join(' + '), areaSqm: Math.round(areaSqm * 100) / 100 }));
}

/** Register floors for the lot the property is written at, or null when a connected floor row exists or the record does not qualify. */
export function publicRegisterFloors(property: { id: string; address?: string }, bundle: Pick<DataRoomBundle, 'dataSources'> & Partial<Pick<DataRoomBundle, 'spaces'>>): { sourceId: string; rows: RegisterFloorRow[] } | null {
  if ((bundle.spaces ?? []).some((space) => space.floor)) return null;
  const sources = bundle.dataSources.filter((row) => row.propertyId === property.id);
  // The lot must be written on the record itself: records without it also cannot tell whether the lot held several buildings.
  const row = sources.find((item) => item.resourceType === 'building_register_title' && item.sourceType === 'public_api'
    && LOOKUP_STATUSES.has(item.verificationStatus) && isSameLotAddress(item.metadata?.lookupAddress as DiscoveryAddressLike | undefined, property.address));
  const { building, buildingTitles, floors } = (row?.metadata ?? {}) as { building?: { totalFloorAreaSqm?: number }; buildingTitles?: unknown[]; floors?: LookupFloor[] };
  if (!row || (buildingTitles?.length ?? 0) > 1 || !Array.isArray(floors)) return null;
  const rows = registerFloorRows(building?.totalFloorAreaSqm, floors);
  return rows.length ? { sourceId: row.id, rows } : null;
}

/** The same floors as display rows for the Data Room, so every floor the report counts can be opened there. Never saved. */
export function registerFloorSpaces(property: { id: string; address?: string }, bundle: Parameters<typeof publicRegisterFloors>[1]): PropertySpace[] {
  const found = publicRegisterFloors(property, bundle);
  const at = bundle.dataSources.find((row) => row.id === found?.sourceId)?.collectedAt ?? '';
  return (found?.rows ?? []).map((row) => ({
    id: `register-floor:${row.floor}`, propertyId: property.id, name: row.officialUse, spaceType: 'other', floor: row.floor, areaSqm: row.areaSqm,
    sourceType: 'manual', verificationStatus: 'imported', createdAt: at, updatedAt: at,
  }));
}
