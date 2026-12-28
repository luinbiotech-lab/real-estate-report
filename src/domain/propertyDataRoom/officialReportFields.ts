/*
 * Which printed values the detail report may attribute to the building register / land-use plan (owner decision
 * 2026-12-28: '자료: 건축물대장' only on values confirmed from official data). A field counts when
 *   1. the public API lookup recorded the same value (a value a person changed afterwards no longer matches), or
 *   2. a person approved a value from an official source (officialEvidence.ts) and the value is still the approved one.
 * 총괄표제부 fill-ins need a person's approval, so their raw row alone never counts. Pure; nothing is written.
 */
import type { Property } from '../../types';
import { discoveryPatchFrom } from '../propertyDiscovery/discoveryPatch';
import { isOfficialSource, officialFieldKeys } from './officialEvidence';
import type { DataRoomBundle, PropertyDataSource } from './types';

export const REGISTER_FIELD_KEYS = [
  'landAreaSqm', 'totalFloorAreaSqm', 'buildingAreaPyeong', 'structure', 'basementFloors', 'groundFloors', 'mainUse', 'zoning',
  'completionDate', 'parkingOfficial', 'landCategory', 'landUseSituation', 'officialLandPricePerSqm', 'buildingCoverageRate',
  'floorAreaRatio', 'roadCondition',
] as const;

const TRUSTED = new Set(['verified', 'confirmed']);
const blank = (value: unknown) => value === undefined || value === null || value === '' || value === 0;
const same = (key: string, a: unknown, b: unknown) => {
  if (typeof a === 'number' || typeof b === 'number') return Math.abs(Number(a) - Number(b)) < 0.005;
  const text = (value: unknown) => key === 'completionDate' ? String(value).replace(/\D/g, '') : String(value).trim();
  return text(a) === text(b);
};

type DiscoveryInput = Parameters<typeof discoveryPatchFrom>[0];

export function officialReportFields(property: Property, bundle: Pick<DataRoomBundle, 'dataSources' | 'verifications' | 'verificationCandidates' | 'spaces'>): string[] {
  const record = property as unknown as Record<string, unknown>;
  const sources = bundle.dataSources.filter((row) => row.propertyId === property.id);
  const rowOf = (resourceType: string) => sources.find((row) => row.resourceType === resourceType && row.sourceType === 'public_api' && TRUSTED.has(row.verificationStatus));
  const register = rowOf('building_register_title')?.metadata ?? {};
  const landProfile = rowOf('official_land_profile')?.metadata?.landProfile;
  const lookup = (parts: Record<string, unknown>) => discoveryPatchFrom({ address: {}, ...parts } as unknown as DiscoveryInput) as unknown as Record<string, unknown>;
  // Register and land profile are read separately too: each may hold its own value for the same field (e.g. 대지면적).
  const recorded = [lookup({ building: register.building, landUseZones: register.landUseZones }), lookup({ landProfile })];

  const approved = officialFieldKeys(property.id, bundle.verifications, sources);
  const candidates = new Map((bundle.verificationCandidates ?? []).map((row) => [row.id, row]));
  const stillApproved = (key: string) => {
    if (!approved.has(key)) return false;
    const row = sources.filter((item) => item.fieldKey === key && item.verificationStatus === 'verified' && isOfficialSource(item))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0];
    const candidate = candidates.get(String(row?.metadata?.verificationCandidateId ?? ''));
    return !candidate || same(key, candidate.candidateValue, record[key]);
  };

  const official: string[] = REGISTER_FIELD_KEYS.filter((key) => !blank(record[key])
    && (recorded.some((patch) => !blank(patch[key]) && same(key, patch[key], record[key])) || stillApproved(key)));
  // The register itself left the ratio blank: '건축물대장 … 미기재' may be printed.
  for (const key of ['buildingCoverageRate', 'floorAreaRatio']) if (register.building && blank(record[key]) && blank(recorded[0][key])) official.push(`${key}:unrecorded`);

  const floors = (bundle.spaces ?? []).filter((space) => space.floor);
  const floorSource = (space: (typeof floors)[number]): PropertyDataSource | undefined => sources.find((row) => row.fieldKey === `space:${space.id}`
    && isOfficialSource(row) && TRUSTED.has(row.verificationStatus)
    && (blank(row.metadata?.areaSqm) || same('areaSqm', row.metadata.areaSqm, space.areaSqm))
    && (blank(row.metadata?.officialUse) || same('officialUse', row.metadata.officialUse, space.name)));
  if (floors.length && floors.every(floorSource)) official.push('floors');
  return official;
}
