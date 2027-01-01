/*
 * Which printed values the detail report may attribute to the building register / land-use plan (owner decision
 * 2026-12-28: '자료: 건축물대장' only on values confirmed from official data). A field counts when
 *   1. the latest public API lookup recorded the same value (a value a person changed afterwards no longer matches; on a
 *      multi-register lot one register title is compared, never a mix), or
 *   2. a person approved a value from an official source (officialEvidence.ts) and the value is still the approved one.
 * Each field keeps the document it came from, so 토지특성 values alone never cite 건축물대장 or 토지이용계획.
 * The form's auto-fill log is not used: it is not tied to a lot, so it can keep values of an address looked up before.
 * 총괄표제부 fill-ins need a person's approval, so their raw row alone never counts. Pure; nothing is written.
 */
import type { Property } from '../../types';
import { discoveryPatchFrom } from '../propertyDiscovery/discoveryPatch';
import { isSameLotAddress, type DiscoveryAddressLike } from '../propertyDetail/discoveryMatch';
import { LOOKUP_STATUSES } from '../propertyDiscovery/lookupProvenance';
import { publicRegisterFloors } from '../propertyDiscovery/registerFloors';
import { isOfficialSource, officialFieldKeys } from './officialEvidence';
import type { DataRoomBundle, DocumentType, PropertyDataSource } from './types';

export const REGISTER_FIELD_KEYS = [
  'landAreaSqm', 'landAreaPyeong', 'totalFloorAreaSqm', 'totalFloorAreaPyeong', 'buildingAreaPyeong', 'structure', 'basementFloors', 'groundFloors', 'mainUse', 'zoning',
  'completionDate', 'parkingOfficial', 'landCategory', 'landUseSituation', 'officialLandPricePerSqm', 'officialLandPriceYear', 'buildingCoverageRate',
  'floorAreaRatio', 'roadCondition',
] as const;

/** building = 건축물대장, land_use = 토지이용계획(용도지역), land_profile = 토지특성·개별공시지가,
 *  land_register = 토지대장, official_document = another public document (지적도, 등기부 등). */
export type OfficialDocumentKind = 'building' | 'land_use' | 'land_profile' | 'land_register' | 'official_document';
const DOCUMENT_KIND: Partial<Record<DocumentType, OfficialDocumentKind>> = {
  building_register: 'building', land_use_plan: 'land_use', land_register: 'land_register', cadastral_map: 'official_document', registry: 'official_document',
};
const KIND: Partial<Record<string, OfficialDocumentKind>> = {
  zoning: 'land_use', landCategory: 'land_profile', landUseSituation: 'land_profile', officialLandPricePerSqm: 'land_profile',
  officialLandPriceYear: 'land_profile', roadCondition: 'land_profile',
};
/** 평 is a conversion: it follows its ㎡ value only while it is blank (converted when printed) or still equals the conversion. */
const PYEONG: Partial<Record<string, string>> = { landAreaPyeong: 'landAreaSqm', totalFloorAreaPyeong: 'totalFloorAreaSqm' };
const isConversion = (pyeong: unknown, sqm: unknown) => Math.abs(Number(pyeong) - Number(sqm) / 3.305785) < 0.1;

const TRUSTED = new Set(['verified', 'confirmed']);
const blank = (value: unknown) => value === undefined || value === null || value === '' || value === 0;
const same = (key: string, a: unknown, b: unknown) => {
  if (typeof a === 'number' || typeof b === 'number') return Math.abs(Number(a) - Number(b)) < 0.005;
  const text = (value: unknown) => key === 'completionDate' ? String(value).replace(/\D/g, '') : String(value).trim();
  return text(a) === text(b);
};

type DiscoveryInput = Parameters<typeof discoveryPatchFrom>[0];

export function officialReportFields(property: Property, bundle: Pick<DataRoomBundle, 'dataSources' | 'verifications' | 'verificationCandidates' | 'spaces'> & Partial<Pick<DataRoomBundle, 'documents'>>): Record<string, OfficialDocumentKind> {
  const record = property as unknown as Record<string, unknown>;
  const sources = bundle.dataSources.filter((row) => row.propertyId === property.id);
  // A lookup row counts only for the lot the property is written at: the row stays when the address changes and the new lot
  // returns no register. Rows saved before 2026-12-28 carry no lot, so the address row of the same lookup names it.
  const addressRow = sources.find((row) => row.resourceType === 'address_resolution');
  const lotOf = (row: PropertyDataSource) => (row.metadata?.lookupAddress ?? (addressRow?.collectedAt === row.collectedAt ? addressRow.metadata : null)) as DiscoveryAddressLike | null;
  const rowOf = (resourceType: string) => sources.find((row) => row.resourceType === resourceType && row.sourceType === 'public_api' && LOOKUP_STATUSES.has(row.verificationStatus) && isSameLotAddress(lotOf(row), property.address));
  const register = rowOf('building_register_title')?.metadata ?? {};
  const landProfile = rowOf('official_land_profile')?.metadata?.landProfile;
  const lookup = (parts: Record<string, unknown>) => discoveryPatchFrom({ address: {}, ...parts } as unknown as DiscoveryInput) as unknown as Record<string, unknown>;
  // Register and land profile are read separately: each may hold its own value for the same field (e.g. 대지면적).
  const titles = Array.isArray(register.buildingTitles) && register.buildingTitles.length ? register.buildingTitles as unknown[] : [register.building];
  const matches = (patch: Record<string, unknown>, key: string) => !blank(patch[key]) && same(key, patch[key], record[key]);
  const score = (patch: Record<string, unknown>) => REGISTER_FIELD_KEYS.filter((key) => matches(patch, key)).length;
  const fromRegister = titles.map((building) => lookup({ building, landUseZones: register.landUseZones })).reduce((best, next) => score(next) > score(best) ? next : best);
  const fromLandProfile = lookup({ landProfile });

  const approved = officialFieldKeys(property.id, bundle.verifications, sources);
  const candidates = new Map((bundle.verificationCandidates ?? []).map((row) => [row.id, row]));
  const approvedKind = (key: string): OfficialDocumentKind | null => {
    if (!approved.has(key)) return null;
    const row = sources.filter((item) => item.fieldKey === key && item.verificationStatus === 'verified' && isOfficialSource(item))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
    const candidateId = row?.metadata?.verificationCandidateId;
    // An approval that cannot be compared with the value it approved is not used.
    if (candidateId && !same(key, candidates.get(String(candidateId))?.candidateValue, record[key])) return null;
    if (row?.sourceType !== 'official_document') return KIND[key] ?? 'building';
    const document = (bundle.documents ?? []).find((item) => item.id === row.sourceReference);
    return (document && DOCUMENT_KIND[document.documentType]) ?? 'official_document';
  };

  const official: Record<string, OfficialDocumentKind> = {};
  for (const key of REGISTER_FIELD_KEYS) {
    const sqmKey = PYEONG[key];
    if (sqmKey) {
      if (official[sqmKey] && (blank(record[key]) || isConversion(record[key], record[sqmKey]))) official[key] = official[sqmKey];
      continue;
    }
    if (blank(record[key])) continue;
    const kind = matches(fromRegister, key) ? KIND[key] ?? 'building'
      : matches(fromLandProfile, key) ? KIND[key] ?? 'land_profile'
      : approvedKind(key);
    if (kind) official[key] = kind;
  }
  // The register itself left the ratio blank: '건축물대장 … 미기재' may be printed.
  for (const key of ['buildingCoverageRate', 'floorAreaRatio']) if (register.building && blank(record[key]) && blank(fromRegister[key])) official[`${key}:unrecorded`] = 'building';

  const floors = (bundle.spaces ?? []).filter((space) => space.floor);
  const floorSource = (space: (typeof floors)[number]): PropertyDataSource | undefined => sources.find((row) => row.fieldKey === `space:${space.id}`
    && isOfficialSource(row) && TRUSTED.has(row.verificationStatus)
    && (blank(row.metadata?.areaSqm) || same('areaSqm', row.metadata.areaSqm, space.areaSqm))
    && (blank(row.metadata?.officialUse) || same('officialUse', row.metadata.officialUse, space.name)));
  if (floors.length ? floors.every(floorSource) : publicRegisterFloors(property, bundle)) official.floors = 'building';
  return official;
}
