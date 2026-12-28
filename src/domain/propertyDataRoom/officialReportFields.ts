/*
 * Which printed values the detail report may attribute to the building register / land-use plan (owner decision
 * 2026-12-28: '자료: 건축물대장' only on values confirmed from official data). A field counts when
 *   1. the public API lookup recorded the same value (a value a person changed afterwards no longer matches), or the form's
 *      auto-fill log holds it (the chosen building of a multi-register lot, or a 공시지가 from an earlier lookup), or
 *   2. a person approved a value from an official source (officialEvidence.ts) and the value is still the approved one.
 * Each field keeps the document it came from, so 토지특성 values alone never cite 건축물대장 or 토지이용계획.
 * 총괄표제부 fill-ins need a person's approval, so their raw row alone never counts. Pure; nothing is written.
 */
import type { Property } from '../../types';
import { discoveryPatchFrom } from '../propertyDiscovery/discoveryPatch';
import { isOfficialSource, officialFieldKeys } from './officialEvidence';
import type { DataRoomBundle, PropertyDataSource } from './types';

export const REGISTER_FIELD_KEYS = [
  'landAreaSqm', 'landAreaPyeong', 'totalFloorAreaSqm', 'totalFloorAreaPyeong', 'buildingAreaPyeong', 'structure', 'basementFloors', 'groundFloors', 'mainUse', 'zoning',
  'completionDate', 'parkingOfficial', 'landCategory', 'landUseSituation', 'officialLandPricePerSqm', 'officialLandPriceYear', 'buildingCoverageRate',
  'floorAreaRatio', 'roadCondition',
] as const;

/** building = 건축물대장, land_use = 토지이용계획(용도지역), land_profile = 토지특성·개별공시지가. */
export type OfficialDocumentKind = 'building' | 'land_use' | 'land_profile';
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

export function officialReportFields(property: Property, bundle: Pick<DataRoomBundle, 'dataSources' | 'verifications' | 'verificationCandidates' | 'spaces'>): Record<string, OfficialDocumentKind> {
  const record = property as unknown as Record<string, unknown>;
  const sources = bundle.dataSources.filter((row) => row.propertyId === property.id);
  const rowOf = (resourceType: string) => sources.find((row) => row.resourceType === resourceType && row.sourceType === 'public_api' && TRUSTED.has(row.verificationStatus));
  const register = rowOf('building_register_title')?.metadata ?? {};
  const landProfile = rowOf('official_land_profile')?.metadata?.landProfile;
  const lookup = (parts: Record<string, unknown>) => discoveryPatchFrom({ address: {}, ...parts } as unknown as DiscoveryInput) as unknown as Record<string, unknown>;
  // Register and land profile are read separately: each may hold its own value for the same field (e.g. 대지면적).
  const fromRegister = lookup({ building: register.building, landUseZones: register.landUseZones });
  const fromLandProfile = lookup({ landProfile });
  const autoFilled = (property.autoFillLog?.source === 'public_discovery' ? property.autoFillLog.values : {}) as Record<string, unknown>;
  const matches = (patch: Record<string, unknown>, key: string) => !blank(patch[key]) && same(key, patch[key], record[key]);

  const approved = officialFieldKeys(property.id, bundle.verifications, sources);
  const candidates = new Map((bundle.verificationCandidates ?? []).map((row) => [row.id, row]));
  const approvedKind = (key: string): OfficialDocumentKind | null => {
    if (!approved.has(key)) return null;
    const row = sources.filter((item) => item.fieldKey === key && item.verificationStatus === 'verified' && isOfficialSource(item))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
    const candidateId = row?.metadata?.verificationCandidateId;
    // An approval that cannot be compared with the value it approved is not used.
    if (candidateId && !same(key, candidates.get(String(candidateId))?.candidateValue, record[key])) return null;
    return key === 'roadCondition' && row?.sourceType === 'official_document' ? 'land_use' : KIND[key] ?? 'building';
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
      : matches(autoFilled, key) ? KIND[key] ?? (key === 'landAreaSqm' && blank(fromRegister.landAreaSqm) ? 'land_profile' : 'building')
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
  if (floors.length && floors.every(floorSource)) official.floors = 'building';
  return official;
}
