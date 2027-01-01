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

/** Values one register title returned (총괄표제부 fill-ins excluded). */
function titleValues(building: PropertyDiscoveryResult['building'], landUseZones: PropertyDiscoveryResult['landUseZones']): Values {
  const values = pick(patchOf({ building, landUseZones }), REGISTER_FIELDS);
  // The patch leaves 0 out. The lookup does return 0 basement floors (a blank in the register also arrives as 0).
  if (building?.basementFloors === 0) values.basementFloors = 0;
  return values;
}
/** One set per register title of the lot, the selected title first: a person may have applied another title. */
export const registerValues = (parts: Pick<PropertyDiscoveryResult, 'building' | 'landUseZones'> & { titles?: unknown }): Values[] =>
  [parts.building, ...(Array.isArray(parts.titles) ? parts.titles as PropertyDiscoveryResult['building'][] : [])].map((building) => titleValues(building, parts.landUseZones));
export const landProfileValues = (landProfile: PropertyDiscoveryResult['landProfile']): Values => landProfile ? pick(patchOf({ landProfile }), LAND_FIELDS) : {};
export const addressValues = (address: PropertyDiscoveryResult['address']): Values => address ? pick(address as unknown as Values, ['officialAddress', 'roadAddress', 'lotAddress', 'latitude', 'longitude']) : {};
export const stationValues = (nearestStation: PropertyDiscoveryResult['nearestStation']): Values => nearestStation ? pick(patchOf({ nearestStation }), ['nearbyStation', 'stationDistance']) : {};

/** What a stored lookup row recorded, read from its original values, never from its explicitFields list. Null = not a lookup row. */
function recordedValues(row: PropertyDataSource): Values[] | null {
  const metadata = (row.metadata ?? {}) as Values;
  const kind = row.resourceType === SUPERSEDED_LOOKUP ? metadata.lookupResourceType : row.resourceType;
  if (kind === 'building_register_title') return registerValues({ ...metadata, titles: metadata.buildingTitles } as Parameters<typeof registerValues>[0]);
  if (kind === 'official_land_profile') return [landProfileValues(metadata.landProfile as PropertyDiscoveryResult['landProfile'])];
  if (kind === 'address_resolution') return [addressValues(metadata as unknown as PropertyDiscoveryResult['address'])];
  if (kind === 'nearest_station_observation') return [stationValues(metadata.nearestStation as PropertyDiscoveryResult['nearestStation'])];
  if (kind === 'official_land_value_calculation') return [pick(metadata, ['estimatedOfficialLandValue'])];
  return null;
}

const sameAddress = (a: unknown, b: unknown) => String(a ?? '').replace(/\s+/g, '').toLowerCase() === String(b ?? '').replace(/\s+/g, '').toLowerCase();
export function sameValue(key: string, a: unknown, b: unknown): boolean {
  if (typeof a === 'number' || typeof b === 'number') {
    if (!given(a) || !given(b)) return false;
    // 평 is a conversion and may have been rounded with another factor.
    const tolerance = key === 'latitude' || key === 'longitude' ? 1e-6 : key.endsWith('Pyeong') ? 0.1 : 0.005;
    return Math.abs(Number(a) - Number(b)) < tolerance;
  }
  const text = (value: unknown) => key === 'completionDate' ? String(value).replace(/\D/g, '') : String(value ?? '').trim();
  return text(a) === text(b);
}

function explainedBy({ officialAddress, roadAddress, lotAddress, ...fields }: Values, record?: Values): string[] {
  const addresses = [officialAddress, roadAddress, lotAddress].filter(given);
  const keys = Object.keys(fields).filter((key) => !record || sameValue(key, record[key], fields[key]));
  return addresses.length && (!record || addresses.some((value) => sameAddress(value, record.address))) ? ['address', ...keys] : keys;
}
/** Fields the Property still holds as looked up, from the one value set (title) that fits it best. Without a Property: all returned fields. */
export function explainedFields(values: Values | Values[], current?: Partial<Property>): string[] {
  const sets = Array.isArray(values) ? values : [values];
  return sets.map((set) => explainedBy(set, current as Values | undefined)).reduce((best, next) => next.length > best.length ? next : best);
}

/** Whether a stored row recorded this value for the field. Rows that are not public lookups are not judged here (true). */
export function rowRecorded(row: PropertyDataSource, fieldKey: string, value: unknown): boolean {
  const sets = recordedValues(row);
  return !sets || sets.some((set) => explainedBy(set, { [fieldKey]: value }).includes(fieldKey));
}

/** The earlier lookup row, kept under its own id for fields whose value in use it still explains and the new lookup does not. */
export function supersededLookup(previous: PropertyDataSource | undefined, next: PropertyDataSource, current?: Partial<Property>): PropertyDataSource | null {
  if (!previous || !current || previous.collectedAt === next.collectedAt) return null;
  const now = new Set((next.metadata?.explicitFields as string[] | undefined) ?? []);
  const kept = explainedFields(recordedValues(previous) ?? {}, current).filter((key) => !now.has(key));
  if (!kept.length) return null;
  return {
    ...previous, id: `${previous.id}:${previous.collectedAt}`, fieldKey: undefined, resourceType: SUPERSEDED_LOOKUP,
    sourceName: `${previous.sourceName} (이전 조회)`,
    verificationStatus: previous.verificationStatus === 'confirmed' ? 'imported' : previous.verificationStatus,
    metadata: { ...previous.metadata, explicitFields: kept, lookupResourceType: previous.resourceType, supersededAt: next.collectedAt },
  };
}
