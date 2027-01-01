/*
 * Which Property fields an automatic public lookup may name as its own (2027-01-01).
 * A lookup row explains a printed value only when that provider returned the field AND the Property still holds the same
 * value. A looked-up value that differs waits as a verification candidate, so until a person decides, the value in use
 * keeps the earlier lookup (its own date and original values). Pure; nothing is written here.
 */
import type { Property } from '../../types';
import type { PropertyDataSource } from '../propertyDataRoom/types';
import type { PropertyDiscoveryResult } from '../../services/publicPropertyDiscoveryService';
import { discoveryPatchFrom } from './discoveryPatch';

type Values = Record<string, unknown>;
export const SUPERSEDED_LOOKUP = 'superseded_public_lookup';
/** A public API register row is the register's own record. New rows are 'imported' (외부자료); rows saved before say 'confirmed'. */
export const LOOKUP_STATUSES: ReadonlySet<string> = new Set(['verified', 'confirmed', 'imported']);

const REGISTER_FIELDS = [
  'buildingName', 'landAreaSqm', 'landAreaPyeong', 'buildingAreaPyeong', 'totalFloorAreaSqm', 'totalFloorAreaPyeong', 'buildingCoverageRate',
  'floorAreaRatio', 'structure', 'mainUse', 'groundFloors', 'basementFloors', 'completionDate', 'parkingOfficial', 'parkingSpaces', 'elevator', 'zoning',
];
const LAND_FIELDS = ['officialLandPricePerSqm', 'officialLandPriceYear', 'landCategory', 'landUseSituation', 'landAreaSqm', 'landAreaPyeong', 'zoning', 'roadCondition'];

const given = (value: unknown) => value !== undefined && value !== null && value !== '';
const pick = (values: Values, keys: string[]): Values => Object.fromEntries(keys.filter((key) => given(values[key])).map((key) => [key, values[key]]));
const patchOf = (parts: Partial<PropertyDiscoveryResult>) => discoveryPatchFrom({ address: {}, ...parts } as unknown as PropertyDiscoveryResult) as unknown as Values;

/** Values the building register itself returned (총괄표제부 fill-ins excluded). */
export function registerValues(parts: Pick<PropertyDiscoveryResult, 'building' | 'landUseZones'>): Values {
  const values = pick(patchOf({ building: parts.building, landUseZones: parts.landUseZones }), REGISTER_FIELDS);
  // The patch leaves 0 out, but the register does state "no basement" as 0.
  if (parts.building?.basementFloors === 0) values.basementFloors = 0;
  return values;
}
export const landProfileValues = (landProfile: PropertyDiscoveryResult['landProfile']): Values => landProfile ? pick(patchOf({ landProfile }), LAND_FIELDS) : {};
export const addressValues = (address: PropertyDiscoveryResult['address']): Values => address ? pick(address as unknown as Values, ['officialAddress', 'roadAddress', 'lotAddress', 'latitude', 'longitude']) : {};

/** What a stored lookup row recorded, read from its original values, never from its explicitFields list. */
function recordedValues(row: PropertyDataSource): Values {
  const metadata = (row.metadata ?? {}) as Values;
  if (row.resourceType === 'building_register_title') return registerValues(metadata as Pick<PropertyDiscoveryResult, 'building' | 'landUseZones'>);
  if (row.resourceType === 'official_land_profile') return landProfileValues(metadata.landProfile as PropertyDiscoveryResult['landProfile']);
  if (row.resourceType === 'address_resolution') return addressValues(metadata as unknown as PropertyDiscoveryResult['address']);
  return {};
}

const sameAddress = (a: unknown, b: unknown) => String(a ?? '').replace(/\s+/g, '').toLowerCase() === String(b ?? '').replace(/\s+/g, '').toLowerCase();
function sameValue(key: string, a: unknown, b: unknown): boolean {
  if (typeof a === 'number' || typeof b === 'number') {
    if (!given(a) || !given(b)) return false;
    // 평 is a conversion and may have been rounded with another factor.
    const tolerance = key === 'latitude' || key === 'longitude' ? 1e-6 : key.endsWith('Pyeong') ? 0.1 : 0.005;
    return Math.abs(Number(a) - Number(b)) < tolerance;
  }
  const text = (value: unknown) => key === 'completionDate' ? String(value).replace(/\D/g, '') : String(value ?? '').trim();
  return text(a) === text(b);
}

/** Fields of `values` that the Property still holds unchanged. Without a Property record nothing can be compared: all returned fields. */
export function explainedFields(values: Values, current?: Partial<Property>): string[] {
  const { officialAddress, roadAddress, lotAddress, ...fields } = values;
  const addresses = [officialAddress, roadAddress, lotAddress].filter(given);
  const record = current as Values | undefined;
  const keys = Object.keys(fields).filter((key) => !record || sameValue(key, record[key], fields[key]));
  return addresses.length && (!record || addresses.some((value) => sameAddress(value, record.address))) ? ['address', ...keys] : keys;
}

/** The earlier lookup row, kept under its own id for fields whose value in use it still explains and the new lookup does not. */
export function supersededLookup(previous: PropertyDataSource | undefined, next: PropertyDataSource, current?: Partial<Property>): PropertyDataSource | null {
  if (!previous || !current || previous.collectedAt === next.collectedAt) return null;
  const now = new Set((next.metadata?.explicitFields as string[] | undefined) ?? []);
  const kept = explainedFields(recordedValues(previous), current).filter((key) => !now.has(key));
  if (!kept.length) return null;
  return {
    ...previous, id: `${previous.id}:${previous.collectedAt}`, fieldKey: undefined, resourceType: SUPERSEDED_LOOKUP,
    sourceName: `${previous.sourceName} (이전 조회)`, verificationStatus: 'imported',
    metadata: { ...previous.metadata, explicitFields: kept, lookupResourceType: previous.resourceType, supersededAt: next.collectedAt },
  };
}
