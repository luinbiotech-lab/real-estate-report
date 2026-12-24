import type { Property } from '../types';
import { propertyDataRoomRepository } from '../repositories/propertyDataRoomRepository';
import { ACHIEVABLE_PRICE_SOURCE_PREFIX, type AchievablePriceEstimate } from '../domain/professionalReport/priceLayerView';

export interface DiscoveredAddress {
  query: string; officialAddress: string; roadAddress: string; lotAddress: string;
  latitude: number; longitude: number; region1: string; region2: string; region3: string;
  bCode: string; sigunguCd: string; bjdongCd: string; mountainYn: string; bun: string; ji: string;
}
export interface DiscoveredBuilding {
  buildingName: string; lotAddress: string; roadAddress: string;
  landAreaSqm?: number; landAreaPyeong?: number; buildingAreaSqm?: number; buildingAreaPyeong?: number;
  totalFloorAreaSqm?: number; totalFloorAreaPyeong?: number; buildingCoverageRate?: number; floorAreaRatio?: number;
  structure: string; mainUse: string; groundFloors: number; basementFloors: number;
  householdCount?: number; familyCount?: number; heightM?: number; elevatorCount?: number | null; parkingOfficial?: number | null;
  completionDate: string; rawPk: string;
  registerKind?: string; detailUse?: string; dongName?: string;
  /** Register fields recorded as 0/blank — shown as 미기재, never as a measured 0. */
  unrecordedFields?: string[];
  /** Per-field source when a value did not come from the 표제부 itself (e.g. '총괄표제부'). */
  fieldSources?: Record<string, string>;
  /** Present when 총괄표제부 filled a field the 표제부 left 미기재. */
  recapTitle?: {
    rawPk: string | number; filledFields: string[]; source: string;
    /** The 표제부's own pre-merge values for the filled fields (0/blank = 미기재). */
    titleOnly?: Record<string, unknown> & { unrecordedFields?: string[] };
    counts?: { mainBldCnt: number | null; atchBldCnt: number | null; bylotCnt: number | null };
  };
}
export type DiscoveredPropertyType = 'land' | 'apartment' | 'row_house' | 'officetel' | 'detached' | 'commercial_office' | 'factory_warehouse' | 'mixed' | 'unconfirmed';
export interface PropertyTypeClassification {
  type: DiscoveredPropertyType; label: string; confidence: 'register' | 'partial' | 'parcel_evidence' | 'none';
  basis: string[]; multipleBuildings: boolean; candidates?: DiscoveredPropertyType[];
}
export interface DiscoveredFloor { floorType: string; floor: string; areaSqm?: number; mainUse: string; structure: string }
export interface DiscoveredTrade {
  type: 'commercial' | 'land'; dealAmount?: number; sourceDealAmountTenThousandWon?: number;
  dealAmountSourceUnit?: '만원'; currency?: 'KRW'; dealDate: string; legalDong: string; jibun: string;
  buildingName: string; buildingAreaSqm?: number; landAreaSqm?: number; floor: string; buildingUse: string;
  matchLevel?: 'exact_lot' | 'masked_address_candidate' | 'same_dong_candidate' | 'regional_candidate';
  pricePerSqm?: number; pricePerPyeong?: number;
  buildingType?: string; comparableExclusion?: 'cancelled' | 'share_deal' | 'collective_unit'; landPricePerPyeong?: number;
}
export type ResidentialDealKind = 'sale' | 'jeonse' | 'monthly';
export interface ResidentialDeal {
  propertyType: DiscoveredPropertyType; apiId: string; dealKind: ResidentialDealKind;
  complexName: string; complexDong: string; houseType: string; legalDong: string; jibun: string; floor: string;
  buildYear?: number; exclusiveAreaSqm?: number; exclusiveAreaPyeong?: number; areaBasis: 'exclusive' | 'total_floor' | 'unknown';
  landAreaSqm?: number; dealDate: string;
  matchLevel: 'exact_lot' | 'masked_address_candidate' | 'same_dong_candidate' | 'regional_candidate';
  complexMatch: 'lot_and_name' | 'lot' | 'name' | 'none';
  comparableExclusion?: 'cancelled';
  dealAmount?: number; sourceDealAmountTenThousandWon?: number; pricePerSqm?: number; pricePerPyeong?: number; dealingType?: string;
  deposit?: number; sourceDepositTenThousandWon?: number; monthlyRent?: number; sourceMonthlyRentTenThousandWon?: number;
  contractType?: string; contractTerm?: string; previousDeposit?: number; previousMonthlyRent?: number; depositPerPyeong?: number;
  currency?: 'KRW';
}
export interface ResidentialKindStats {
  count: number; comparableCount: number; cancelledCount: number; latestDealDate?: string;
  medianDealAmount?: number; medianPricePerPyeong?: number; medianDeposit?: number; medianMonthlyRent?: number;
}
export interface ResidentialScopeStats { sale: ResidentialKindStats; jeonse: ResidentialKindStats; monthly: ResidentialKindStats }
export interface ResidentialAreaBand extends ResidentialScopeStats {
  key: string; minAreaSqm?: number; maxAreaSqm?: number; jeonseRatioPercent?: number; jeonseRatioBasis?: string;
}
export interface ResidentialApiStatus { status: 'ok' | 'partial' | 'not_authorized' | 'error'; label: string; detail: string; okMonths: number; totalMonths: number }
export interface ResidentialMarket {
  propertyType: DiscoveredPropertyType;
  target?: { complexName: string; lot: string };
  apiStatus: Record<string, ResidentialApiStatus>;
  summary?: { totalCandidates: number; complexCandidateCount: number; complexNames: string[]; neighbourhood: ResidentialScopeStats; complex: ResidentialScopeStats; areaBands: ResidentialAreaBand[] };
  complexDeals?: ResidentialDeal[];
  neighbourhoodDeals?: ResidentialDeal[];
  months?: string[];
  interpretation?: string;
  error?: string;
}
export interface LandUseZone { type: string; code: string; name: string; representativeYn: string }
export interface LandProfile {
  pnu: string; standardYear: string;
  officialLandPricePerSqm?: number; estimatedOfficialLandValue?: number; landAreaSqm?: number;
  landCategory: string; landUseSituation: string; terrainHeight: string; terrainShape: string; roadSide: string;
  primaryUseZone: string; useZones: string[];
}
export interface MarketSummary {
  totalCandidates: number; exactLotCount: number; latestDealDate?: string; medianDealAmount?: number; medianPricePerPyeong?: number;
  comparableCount?: number; excluded?: { cancelled: number; share_deal: number; collective_unit: number }; medianLandPricePerPyeong?: number;
}
export interface BuildingUsageEvidence {
  state: 'energy_usage_observed' | 'no_public_record' | 'not_configured';
  interpretation: string;
  positiveMonths: number;
  latestObservedMonth?: string;
  monthly: Array<{ useYm: string; electricityKwh?: number; gasKwh?: number }>;
}
export interface OperatingBusiness {
  businessId: string; businessName: string; branchName: string;
  industryLarge: string; industryMiddle: string; industrySmall: string;
  lotAddress: string; roadAddress: string; buildingName: string; floor: string; unit: string;
  longitude?: number; latitude?: number;
}
export interface OperatingBusinessEvidence {
  state: 'operating_business_observed' | 'nearby_business_observed' | 'no_public_record' | 'provider_unavailable' | 'not_configured';
  interpretation: string;
  sameAddress: OperatingBusiness[];
  nearby: OperatingBusiness[];
}
export interface KakaoPoiItem {
  placeId: string; placeName: string; categoryName: string; categoryGroupCode: string; categoryGroupName: string;
  phone: string; lotAddress: string; roadAddress: string; distanceMeters?: number; longitude?: number; latitude?: number; placeUrl: string;
}
export interface KakaoPoiEvidence {
  state: 'same_address_poi_observed' | 'nearby_poi_observed' | 'no_public_record' | 'not_configured';
  interpretation: string;
  sameAddress: KakaoPoiItem[];
  nearby: KakaoPoiItem[];
}
export interface PropertyDiscoveryResult {
  status: 'ok' | 'partial' | 'not_found'; publicDataConfigured: boolean; vworldConfigured?: boolean; address?: DiscoveredAddress;
  building?: DiscoveredBuilding | null; buildingCandidates?: DiscoveredBuilding[]; floors?: DiscoveredFloor[];
  propertyType?: PropertyTypeClassification;
  /** Server-side achievable-price estimate (DA:ON estimate, not an appraisal). */
  priceEstimate?: AchievablePriceEstimate;
  residential?: ResidentialMarket | null;
  landUseZones?: LandUseZone[];
  landProfile?: LandProfile | null;
  market?: { commercial: DiscoveredTrade[]; land: DiscoveredTrade[]; summary?: MarketSummary; exactLot?: DiscoveredTrade[] };
  usageEvidence?: BuildingUsageEvidence;
  operatingBusinessEvidence?: OperatingBusinessEvidence;
  kakaoPoiEvidence?: KakaoPoiEvidence;
  /** Nearest subway station from Kakao Local (straight-line distance from the parcel point). */
  nearestStation?: { name: string; distanceMeters?: number; basis: string } | null;
  providerStatus?: Record<string, { ok: boolean; error?: string; note?: string }>;
  sources?: Record<string,string>; collectedAt?: string;
}

const AUTO_FILL_LABELS: Record<string, string> = {
  name: '물건명', address: '주소', buildingName: '건물명', landAreaSqm: '대지면적', buildingAreaPyeong: '건축면적', totalFloorAreaSqm: '연면적',
  buildingCoverageRate: '건폐율', floorAreaRatio: '용적률', structure: '구조', mainUse: '주용도', groundFloors: '지상층', basementFloors: '지하층',
  completionDate: '준공일', parkingOfficial: '공부상 주차대수', elevator: '승강기', officialLandPricePerSqm: '개별공시지가', estimatedOfficialLandValue: '공시지가 총액',
  officialLandPriceYear: '공시지가 기준연도', landCategory: '지목', landUseSituation: '토지이용상황', zoning: '용도지역', roadCondition: '도로조건',
  nearbyStation: '인근역', stationDistance: '역 거리',
};

const fieldList = [
  'address','buildingName','latitude','longitude','landAreaSqm','landAreaPyeong','buildingAreaPyeong',
  'totalFloorAreaSqm','totalFloorAreaPyeong','buildingCoverageRate','floorAreaRatio','structure','mainUse',
  'groundFloors','basementFloors','completionDate','parkingOfficial','parkingSpaces','elevator',
  'officialLandPricePerSqm','estimatedOfficialLandValue','officialLandPriceYear','landCategory','landUseSituation','zoning'
];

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
  if (!recap?.titleOnly) return building;
  const restored = { ...building, ...recap.titleOnly } as DiscoveredBuilding;
  delete restored.recapTitle;
  delete restored.fieldSources;
  const otherSources = Object.fromEntries(Object.entries(building.fieldSources || {}).filter(([, source]) => source !== '총괄표제부'));
  return Object.keys(otherSources).length ? { ...restored, fieldSources: otherSources } : restored;
}

export const publicPropertyDiscoveryService = {
  async discover(query: string): Promise<PropertyDiscoveryResult> {
    const response = await fetch(`/api/property-discovery?${new URLSearchParams({ query })}`, { cache: 'no-store' });
    const body = await response.json().catch(() => ({})) as PropertyDiscoveryResult & { message?: string };
    if (!response.ok) throw new Error(body.message || `공공데이터 조회 실패 (${response.status})`);
    return body;
  },

  patchFrom(result: PropertyDiscoveryResult): Partial<Property> {
    const address = result.address;
    const building = result.building;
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
      if (building.landAreaSqm && !(building.fieldSources?.landAreaSqm === '총괄표제부' && recapLandAreaYields(result))) {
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
  },

  /**
   * Fill only the fields the person has not entered yet (2026-12-20 owner request: 공공 무료 정보는 사람이 입력하지 않게).
   * Values already typed are never overwritten; the explicit '공적정보 적용' buttons still replace them.
   */
  fillEmpty(property: Property, result: PropertyDiscoveryResult): { patch: Partial<Property>; filled: string[] } {
    const full = this.patchFrom(result);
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
  },

  async refreshExisting(property: Property, result: PropertyDiscoveryResult) {
    await this.persist(property.id, result);
    const patch = this.patchFrom(result);
    const existingCandidates = await propertyDataRoomRepository.getVerificationCandidates(property.id);
    const created = [];
    const now = result.collectedAt || new Date().toISOString();
    const isMeaningful = (value: unknown) => value !== undefined && value !== null && value !== '' && !(typeof value === 'number' && value === 0);
    const same = (a: unknown, b: unknown) => {
      if (typeof a === 'number' || typeof b === 'number') return Number(a || 0) === Number(b || 0);
      return String(a ?? '').trim() === String(b ?? '').trim();
    };
    for (const [fieldKey, candidateValue] of Object.entries(patch)) {
      if (fieldKey === 'name') continue;
      if (!isMeaningful(candidateValue)) continue;
      const currentValue = property[fieldKey as keyof Property];
      if (fieldKey === 'address' && result.address) {
        const normalizeAddress = (value: unknown) => String(value ?? '').replace(/\s+/g, '').toLowerCase();
        const currentAddress = normalizeAddress(currentValue);
        const equivalentAddresses = [result.address.officialAddress, result.address.roadAddress, result.address.lotAddress]
          .filter(Boolean)
          .map(normalizeAddress);
        if (equivalentAddresses.includes(currentAddress)) continue;
      }
      if (same(currentValue, candidateValue)) continue;
      const duplicate = existingCandidates.some((candidate) =>
        candidate.fieldKey === fieldKey &&
        candidate.decisionStatus === 'pending' &&
        same(candidate.candidateValue, candidateValue)
      );
      if (duplicate) continue;
      const addressField = ['address', 'latitude', 'longitude'].includes(fieldKey);
      const calculatedField = fieldKey === 'estimatedOfficialLandValue';
      const landProfileField = ['officialLandPricePerSqm','officialLandPriceYear','landCategory','landUseSituation','roadCondition'].includes(fieldKey)
        || (fieldKey === 'zoning' && Boolean(result.landProfile));
      const stationField = fieldKey === 'nearbyStation' || fieldKey === 'stationDistance';
      const candidate = {
        id: crypto.randomUUID(),
        propertyId: property.id,
        fieldKey,
        currentValue,
        candidateValue,
        sourceType: addressField || stationField ? 'map_provider' as const : calculatedField ? 'calculated' as const : 'public_api' as const,
        sourceName: addressField
          ? result.sources?.address || 'Kakao Local Address API'
          : stationField
            ? result.nearestStation?.basis || 'Kakao Local 지하철역(SW8)'
          : calculatedField
            ? '개별공시지가 × 공개 토지면적 계산'
            : landProfileField
              ? result.sources?.landProfile || '국토교통부 VWorld NED 토지정보'
              : result.sources?.building || '국토교통부 건축HUB 건축물대장정보',
        sourceReference: addressField || stationField
          ? result.address?.lotAddress || result.address?.officialAddress
          : calculatedField || landProfileField
            ? result.landProfile?.pnu || result.address?.lotAddress
            : result.building?.rawPk || result.address?.lotAddress,
        confidence: addressField ? 0.99 : 0.95,
        decisionStatus: 'pending' as const,
        note: '공공데이터 자동조회 결과가 현재 Property 값과 달라 검토가 필요합니다.',
        createdAt: now,
      };
      await propertyDataRoomRepository.saveVerificationCandidate(candidate);
      created.push(candidate);
    }
    return { persisted: true, candidateCount: created.length, candidates: created };
  },

  async persist(propertyId: string, result: PropertyDiscoveryResult) {
    if (!result.address) return;
    const now = result.collectedAt || new Date().toISOString();
    await propertyDataRoomRepository.saveDataSource({
      id: `public-address:${propertyId}`, propertyId, fieldKey: 'address', resourceType: 'address_resolution',
      sourceType: 'map_provider', sourceName: result.sources?.address || 'Kakao Local Address API',
      sourceReference: result.address.lotAddress || result.address.officialAddress, collectedAt: now,
      verificationStatus: 'confirmed', metadata: { ...result.address, explicitFields: ['address','latitude','longitude'] }, createdAt: now,
    });
    if (result.landProfile) {
      await propertyDataRoomRepository.saveDataSource({
        id: `official-land-profile:${propertyId}`, propertyId, resourceType: 'official_land_profile',
        sourceType: 'public_api', sourceName: result.sources?.landProfile || '국토교통부 VWorld NED 토지정보',
        sourceReference: result.landProfile.pnu || result.address.lotAddress, collectedAt: now,
        sourceDate: result.landProfile.standardYear ? `${result.landProfile.standardYear}-01-01` : undefined,
        verificationStatus: 'confirmed',
        metadata: {
          landProfile: result.landProfile,
          explicitFields: ['officialLandPricePerSqm','officialLandPriceYear','landCategory','landUseSituation','landAreaSqm','landAreaPyeong','zoning','roadCondition'],
        },
        createdAt: now,
      });
    }
    if (result.nearestStation?.name) {
      // Kakao map POI + straight-line distance: an observation, never a confirmed fact (walking time not measured).
      await propertyDataRoomRepository.saveDataSource({
        id: `nearest-station:${propertyId}`, propertyId, fieldKey: 'nearbyStation', resourceType: 'nearest_station_observation',
        sourceType: 'map_provider', sourceName: result.nearestStation.basis || 'Kakao Local 지하철역(SW8)',
        sourceReference: result.address.lotAddress || result.address.officialAddress, collectedAt: now,
        verificationStatus: 'imported',
        metadata: { nearestStation: result.nearestStation, explicitFields: ['nearbyStation','stationDistance'], distanceSemantics: 'straight_line_from_parcel_point' },
        createdAt: now,
      });
    }
    if (result.landProfile?.estimatedOfficialLandValue) {
      await propertyDataRoomRepository.saveDataSource({
        id: `official-land-value-calculation:${propertyId}`, propertyId, fieldKey: 'estimatedOfficialLandValue',
        resourceType: 'official_land_value_calculation', sourceType: 'calculated',
        sourceName: '개별공시지가 × 공개 토지면적 계산',
        sourceReference: result.landProfile.pnu || result.address.lotAddress, collectedAt: now,
        sourceDate: result.landProfile.standardYear ? `${result.landProfile.standardYear}-01-01` : undefined,
        verificationStatus: 'calculated',
        metadata: {
          formula: 'officialLandPricePerSqm * landAreaSqm',
          officialLandPricePerSqm: result.landProfile.officialLandPricePerSqm,
          landAreaSqm: result.landProfile.landAreaSqm,
          estimatedOfficialLandValue: result.landProfile.estimatedOfficialLandValue,
          explicitFields: ['estimatedOfficialLandValue'],
          semantics: 'derived_value_not_appraisal_or_market_value',
        },
        createdAt: now,
      });
    }
    if (result.building) {
      // Fields that 총괄표제부 filled are attributed to their own source, not to the 표제부 (2026-12-24, G1).
      const recapFields = recapPropertyFields(result);
      await propertyDataRoomRepository.saveDataSource({
        id: `building-register:${propertyId}`, propertyId, resourceType: 'building_register_title',
        sourceType: 'public_api', sourceName: result.sources?.building || '국토교통부 건축HUB 건축물대장정보',
        sourceReference: result.building.rawPk || result.address.lotAddress, collectedAt: now,
        verificationStatus: 'confirmed',
        metadata: { building: titleOnlyBuilding(result.building), floors: result.floors || [], landUseZones: result.landUseZones || [], explicitFields: fieldList.filter((key) => !recapFields.includes(key)) }, createdAt: now,
      });
      if (result.building.recapTitle && recapFields.length) {
        await propertyDataRoomRepository.saveDataSource({
          id: `building-register-recap:${propertyId}`, propertyId, resourceType: 'building_register_recap_title',
          sourceType: 'public_api', sourceName: result.sources?.buildingRecap || '국토교통부 건축HUB 건축물대장 총괄표제부',
          sourceReference: String(result.building.recapTitle.rawPk || result.address.lotAddress), collectedAt: now,
          // A 총괄표제부 value is a register value pending human verification, never printed as a verified fact.
          verificationStatus: 'unverified',
          metadata: { recapTitle: result.building.recapTitle, needsHumanVerification: true, recapValues: Object.fromEntries(result.building.recapTitle.filledFields.map((key) => [key, (result.building as unknown as Record<string, unknown>)[key] ?? null])), fieldSources: result.building.fieldSources || {}, explicitFields: recapFields, semantics: 'register_recap_value_not_calculated' },
          createdAt: now,
        });
      }
    }
    if ((result.market?.commercial.length || 0) + (result.market?.land.length || 0) > 0) {
      await propertyDataRoomRepository.saveDataSource({
        id: `public-market:${propertyId}`, propertyId, fieldKey: 'nearbyTransactions', resourceType: 'public_transaction_snapshot',
        sourceType: 'market_data', sourceName: '국토교통부 실거래가 공개자료',
        sourceReference: `${result.address.region2} 최근 6개월`, collectedAt: now,
        // Public transaction rows are candidates (masked lots, other buildings), never confirmed comparables. A
        // 'confirmed' status here used to make the report's nearbyTransactions field look confirmed by automation alone.
        verificationStatus: 'imported',
        metadata: { market: result.market, explicitFields: ['nearbyTransactions'], evidenceSemantics: 'transaction_candidates_not_confirmed_comparables' },
        createdAt: now,
      });
    }
    if (result.priceEstimate) {
      // DA:ON estimate (owner decision 2026-11-01): stored as an estimated Data Room source, never as a Property fact.
      await propertyDataRoomRepository.saveDataSource({
        id: `${ACHIEVABLE_PRICE_SOURCE_PREFIX}${propertyId}`, propertyId, fieldKey: 'achievablePrice', resourceType: 'achievable_price_estimate',
        sourceType: 'calculated', sourceName: 'DA:ON 거래가능가격 추정(공개 실거래 비교)',
        sourceReference: `${result.address.region3 || result.address.region2} 최근 6개월 · ${result.priceEstimate.method}`, collectedAt: now,
        verificationStatus: 'estimated',
        metadata: { estimate: result.priceEstimate, explicitFields: ['achievablePrice'], evidenceSemantics: 'daon_estimate_not_appraisal' },
        createdAt: now,
      });
    }
    if (result.usageEvidence && result.usageEvidence.state !== 'not_configured') {
      await propertyDataRoomRepository.saveDataSource({
        id: `building-energy:${propertyId}`, propertyId, fieldKey: 'occupancyStatus', resourceType: 'building_energy_usage_evidence',
        sourceType: 'public_api', sourceName: result.sources?.energy || '국토교통부 건축HUB 건물에너지정보',
        sourceReference: result.address.lotAddress, collectedAt: now,
        verificationStatus: 'imported',
        metadata: {
          usageEvidence: result.usageEvidence,
          evidenceSemantics: 'occupancy_supporting_evidence_only',
          occupancyConfirmed: false,
        },
        createdAt: now,
      });
    }
    if (result.operatingBusinessEvidence && !['not_configured', 'provider_unavailable'].includes(result.operatingBusinessEvidence.state)) {
      await propertyDataRoomRepository.saveDataSource({
        id: `operating-businesses:${propertyId}`, propertyId, fieldKey: 'occupancyStatus', resourceType: 'operating_business_evidence',
        sourceType: 'public_api', sourceName: result.sources?.operatingBusinesses || '소상공인시장진흥공단 상가(상권)정보',
        sourceReference: result.address.lotAddress, collectedAt: now,
        verificationStatus: 'imported',
        metadata: {
          evidence: result.operatingBusinessEvidence,
          evidenceSemantics: 'commercial_activity_supporting_evidence_only',
          occupancyConfirmed: false,
        },
        createdAt: now,
      });
    }
    if (result.kakaoPoiEvidence && result.kakaoPoiEvidence.state !== 'not_configured') {
      await propertyDataRoomRepository.saveDataSource({
        id: `kakao-poi-activity:${propertyId}`, propertyId, fieldKey: 'occupancyStatus', resourceType: 'kakao_poi_activity_evidence',
        sourceType: 'map_provider', sourceName: result.sources?.kakaoPoi || 'Kakao Local Category Search',
        sourceReference: result.address.roadAddress || result.address.lotAddress, collectedAt: now,
        verificationStatus: 'imported',
        metadata: {
          evidence: result.kakaoPoiEvidence,
          evidenceSemantics: 'commercial_activity_supporting_evidence_only',
          occupancyConfirmed: false,
        },
        createdAt: now,
      });
    }
  },
};
