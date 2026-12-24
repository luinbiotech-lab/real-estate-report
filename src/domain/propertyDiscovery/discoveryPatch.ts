// Pure discovery → Property patch logic (moved out of publicPropertyDiscoveryService so validators can run it in Node).
import type { Property } from '../../types';
import type { PropertyVerificationCandidate } from '../propertyDataRoom/types';
import type { DiscoveredBuilding, PropertyDiscoveryResult } from '../../services/publicPropertyDiscoveryService';

const AUTO_FILL_LABELS: Record<string, string> = {
  name: '물건명', address: '주소', buildingName: '건물명', landAreaSqm: '대지면적', buildingAreaPyeong: '건축면적', totalFloorAreaSqm: '연면적',
  buildingCoverageRate: '건폐율', floorAreaRatio: '용적률', structure: '구조', mainUse: '주용도', groundFloors: '지상층', basementFloors: '지하층',
  completionDate: '준공일', parkingOfficial: '공부상 주차대수', elevator: '승강기', officialLandPricePerSqm: '개별공시지가', estimatedOfficialLandValue: '공시지가 총액',
  officialLandPriceYear: '공시지가 기준연도', landCategory: '지목', landUseSituation: '토지이용상황', zoning: '용도지역', roadCondition: '도로조건',
  nearbyStation: '인근역', stationDistance: '역 거리',
};

/** Property keys whose value came from 총괄표제부 (api applyRecapTitle), for per-source provenance. */
const RECAP_PROPERTY_KEYS: Record<string, string[]> = {
  landAreaSqm: ['landAreaSqm', 'landAreaPyeong'], buildingAreaSqm: ['buildingAreaPyeong'],
  buildingCoverageRate: ['buildingCoverageRate'], floorAreaRatio: ['floorAreaRatio'], parkingOfficial: ['parkingOfficial', 'parkingSpaces'],
};
// 토지대장 면적 (VWorld) stays ahead of a 총괄표제부 대지면적, as it was before 총괄표제부 was read.
const recapLandAreaYields = (result: PropertyDiscoveryResult) => Number(result.landProfile?.landAreaSqm) > 0;
export function recapPropertyFields(result: PropertyDiscoveryResult): string[] {
  const sources = result.building?.fieldSources || {};
  return Object.entries(sources)
    .filter(([key, source]) => source === '총괄표제부' && !(key === 'landAreaSqm' && recapLandAreaYields(result)))
    .flatMap(([key]) => RECAP_PROPERTY_KEYS[key] || []);
}

/** The 표제부 as the register itself returned it: 총괄표제부 fill-ins undone (review fix 2026-12-24). */
export function titleOnlyBuilding(building: DiscoveredBuilding): DiscoveredBuilding {
  const recap = building.recapTitle;
  const recapKeys = Object.entries(building.fieldSources || {}).filter(([, source]) => source === '총괄표제부').map(([key]) => key);
  if (!recap && !recapKeys.length) return building;
  // Without the pre-merge copy, a 총괄표제부 field is put back to 미기재 rather than kept.
  const fallback: Record<string, unknown> = { unrecordedFields: [...new Set([...(building.unrecordedFields || []), ...recapKeys])] };
  for (const key of recapKeys) {
    fallback[key] = null;
    if (key === 'landAreaSqm') fallback.landAreaPyeong = null;
    if (key === 'buildingAreaSqm') fallback.buildingAreaPyeong = null;
  }
  const restored = { ...building, ...(recap?.titleOnly || fallback) } as DiscoveredBuilding;
  delete restored.recapTitle;
  delete restored.fieldSources;
  const otherSources = Object.fromEntries(Object.entries(building.fieldSources || {}).filter(([, source]) => source !== '총괄표제부'));
  return Object.keys(otherSources).length ? { ...restored, fieldSources: otherSources } : restored;
}

/**
 * 총괄표제부 values never reach Property automatically (re-review 2026-12-24: the 1P/7P masters print Property values
 * with no state marker). Each one becomes a pending verification candidate; only a human approval copies it into
 * Property (propertyDataRoomService.decideVerificationCandidate). parkingSpaces (on-site count) is never a candidate.
 */
export function recapVerificationCandidates(
  propertyId: string, result: PropertyDiscoveryResult, current: Partial<Property> | undefined,
  existing: PropertyVerificationCandidate[], now: string, newId: () => string,
): PropertyVerificationCandidate[] {
  const building = result.building;
  if (!building?.recapTitle) return [];
  const merged = building as unknown as Record<string, unknown>;
  const record = (current || {}) as Record<string, unknown>;
  const same = (a: unknown, b: unknown) => Number(a) === Number(b);
  return recapPropertyFields(result)
    // One 대지면적 candidate (㎡); approving it also sets 평 (approvedCandidatePatch). parkingSpaces is the on-site count.
    .filter((fieldKey) => fieldKey !== 'parkingSpaces' && fieldKey !== 'landAreaPyeong')
    .map((fieldKey) => ({ fieldKey, candidateValue: merged[fieldKey] }))
    .filter(({ fieldKey, candidateValue }) => Number(candidateValue) > 0
      && !same(record[fieldKey], candidateValue)
      && !existing.some((candidate) => candidate.fieldKey === fieldKey && candidate.decisionStatus === 'pending' && same(candidate.candidateValue, candidateValue)))
    .map(({ fieldKey, candidateValue }) => ({
      id: newId(), propertyId, fieldKey, currentValue: record[fieldKey], candidateValue,
      sourceType: 'public_api' as const,
      sourceName: result.sources?.buildingRecap || '국토교통부 건축HUB 건축물대장 총괄표제부',
      sourceReference: String(building.recapTitle?.rawPk || result.address?.lotAddress || ''),
      confidence: 0.8, decisionStatus: 'pending' as const,
      note: '표제부 미기재 칸을 총괄표제부 값으로 보완한 후보입니다. 같은 건물·필지의 값인지 사람이 확인한 뒤에만 반영합니다.',
      createdAt: now,
    }));
}

export function discoveryPatchFrom(result: PropertyDiscoveryResult): Partial<Property> {
  const address = result.address;
  // 총괄표제부 fill-ins stay out of Property (they are verification candidates); only the 표제부's own values patch.
  const building = result.building ? titleOnlyBuilding(result.building) : result.building;
  const landProfile = result.landProfile;
  if (!address) return {};

  const patch: Partial<Property> = {
    name: building?.buildingName || address.lotAddress || address.officialAddress,
    address: address.officialAddress || address.lotAddress,
    latitude: address.latitude,
    longitude: address.longitude,
  };

  if (building) {
    if (building.buildingName?.trim()) patch.buildingName = building.buildingName.trim();
    if (building.landAreaSqm) {
      patch.landAreaSqm = building.landAreaSqm;
      patch.landAreaPyeong = Math.round((building.landAreaSqm / 3.3058) * 100) / 100;
    }
    if (building.buildingAreaPyeong) patch.buildingAreaPyeong = building.buildingAreaPyeong;
    if (building.totalFloorAreaSqm) patch.totalFloorAreaSqm = building.totalFloorAreaSqm;
    if (building.totalFloorAreaPyeong) patch.totalFloorAreaPyeong = building.totalFloorAreaPyeong;
    // A register that leaves 건폐율·용적률 blank reports 0; 0 is 미기재, never a real ratio (2026-12-20, 방배동 815-11).
    const recorded = (key: 'buildingCoverageRate' | 'floorAreaRatio') => !building.unrecordedFields?.includes(key) && Number(building[key]) > 0;
    if (recorded('buildingCoverageRate')) patch.buildingCoverageRate = building.buildingCoverageRate;
    if (recorded('floorAreaRatio')) patch.floorAreaRatio = building.floorAreaRatio;
    if (building.structure) patch.structure = building.structure;
    if (building.mainUse) patch.mainUse = building.mainUse;
    if (building.groundFloors) patch.groundFloors = building.groundFloors;
    if (building.basementFloors) patch.basementFloors = building.basementFloors;
    if (building.completionDate) patch.completionDate = building.completionDate;
    // A register 0 is "not recorded" (api normalizeTitle); never turn it into a printed '0대'.
    if (typeof building.parkingOfficial === 'number' && building.parkingOfficial > 0) {
      patch.parkingOfficial = building.parkingOfficial;
      patch.parkingSpaces = building.parkingOfficial;
    }
    if (typeof building.elevatorCount === 'number' && building.elevatorCount > 0) patch.elevator = String(building.elevatorCount);
  }

  if (!patch.landAreaSqm && landProfile?.landAreaSqm) {
    patch.landAreaSqm = landProfile.landAreaSqm;
    patch.landAreaPyeong = Math.round((landProfile.landAreaSqm / 3.3058) * 100) / 100;
  }
  if (landProfile?.officialLandPricePerSqm) patch.officialLandPricePerSqm = landProfile.officialLandPricePerSqm;
  if (landProfile?.estimatedOfficialLandValue) patch.estimatedOfficialLandValue = landProfile.estimatedOfficialLandValue;
  if (landProfile?.standardYear) patch.officialLandPriceYear = landProfile.standardYear;
  if (landProfile?.landCategory) patch.landCategory = landProfile.landCategory;
  if (landProfile?.landUseSituation) patch.landUseSituation = landProfile.landUseSituation;

  // landProfile.useZones mixes the zoning district with every overlay (구역·지구·권역), so it must not become the
  // Property zoning; the primary district comes first (found by the 2026-11-05 owner test, 여의도동 14-26).
  const zoning = (result.landUseZones || []).map((zone) => zone.name).filter(Boolean).join(', ')
    || landProfile?.primaryUseZone
    || (landProfile?.useZones || []).filter((zone) => /지역$/.test(zone) && !/^도시지역$/.test(zone)).join(', ')
    || '';
  if (zoning) patch.zoning = zoning;
  // VWorld 토지특성 도로접면 (e.g. 세로각지(가)) is the official road-contact class of the parcel.
  if (landProfile?.roadSide) patch.roadCondition = `도로접면 ${landProfile.roadSide} (토지특성)`;
  const station = result.nearestStation;
  if (station?.name) {
    patch.nearbyStation = station.name;
    if (station.distanceMeters != null) patch.stationDistance = `${Math.round(station.distanceMeters).toLocaleString('ko-KR')}m (직선)`;
  }

  return patch;
}

/**
 * Fill only the fields the person has not entered yet (2026-12-20 owner request: 공공 무료 정보는 사람이 입력하지 않게).
 * Values already typed are never overwritten; the explicit '공적정보 적용' buttons still replace them.
 */
export function discoveryFillEmpty(property: Property, result: PropertyDiscoveryResult): { patch: Partial<Property>; filled: string[] } {
  const full = discoveryPatchFrom(result);
  // 공부상 주차(parkingOfficial) is not the on-site count (parkingSpaces); only an explicit '적용' copies it there.
  delete full.parkingSpaces;
  // 대지면적 ㎡/평 travel together: never fill one half next to a typed other half.
  const typed = (value: unknown) => value != null && value !== '' && value !== 0;
  if (typed(property.landAreaSqm) || typed(property.landAreaPyeong)) { delete full.landAreaSqm; delete full.landAreaPyeong; }
  const patch: Partial<Property> = {};
  const filled: string[] = [];
  const record = property as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(full) as [keyof Property, unknown][]) {
    if (value == null || value === '') continue;
    const current = record[key as string];
    const empty = current == null || current === '' || current === 0;
    if (!empty || value === current) continue;
    (patch as Record<string, unknown>)[key as string] = value;
    const label = AUTO_FILL_LABELS[key as string];
    if (label && !filled.includes(label)) filled.push(label);
  }
  return { patch, filled };
}
