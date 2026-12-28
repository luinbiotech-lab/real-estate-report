import type { LeaseSummary } from '../lease/leaseRoll';
import type { AchievablePriceEstimate } from './priceLayerView';
import type { BriefingItem } from '../../types';
import type { OfficialDocumentKind } from '../propertyDataRoom/officialReportFields';
import type { DataSourceType, DocumentType, MediaCategory, SpaceType, VerificationStatus } from '../propertyDataRoom/types';

export type ReportValueState = 'actual' | 'missing' | 'disconnected' | 'estimated' | 'calculated' | 'ai_analysis' | 'unverified';

export interface ReportValue<T> {
  value: T | null;
  display: string;
  state: ReportValueState;
  verificationStatus?: VerificationStatus;
  sourceIds: string[];
}

export interface ProfessionalReportDocument {
  id: string; documentType: DocumentType; title: string; originalFileName: string; sourceName: string;
  issuedAt: string | null; uploadedAt: string; verificationStatus: VerificationStatus; version: number;
}

export interface ProfessionalReportMedia {
  id: string; category: MediaCategory | 'main' | 'map' | 'location_analysis' | 'additional';
  url: string | null; caption: string; isPrimary: boolean; verificationStatus: VerificationStatus;
}

export interface ProfessionalReportSource {
  id: string; fieldKey: string | null; resourceType: string | null; sourceType: DataSourceType;
  sourceName: string; sourceReference: string | null; collectedAt: string; sourceDate: string | null;
  confidence: number | null; verificationStatus: VerificationStatus;
}

export interface ProfessionalReportFloor {
  id: string;
  floor: string;
  name: string;
  spaceType: SpaceType;
  areaSqm: number | null;
  use: string;
  currentCondition: string;
  verificationStatus: VerificationStatus;
  sourceIds: string[];
}

export interface ProfessionalReportComparable {
  label: string;
  address: string;
  salePrice: number;
  landAreaPyeong: number;
  landUnitPrice: number;
  approvalYear: number | null;
  tradeDate: string;
  sourceId: string;
  verificationStatus: VerificationStatus;
}

export interface ProfessionalReportSpatial {
  mediaPolicy?: {
    propertyId: string;
    allowInteriorPhotos: boolean;
    allowExteriorPhotos: boolean;
    allowRoadview: boolean;
    allowPublicMap: boolean;
    allowAiVisualization: boolean;
    restrictionNote?: string;
  };
  floorPlans: Array<{
    id: string;
    floorId?: string;
    floorLabel?: string;
    widthPx?: number;
    heightPx?: number;
    scaleStatus?: string;
    extractionStatus: string;
    verificationStatus: string;
  }>;
  spaces: Array<{
    id: string;
    floorId?: string;
    spaceCode?: string;
    spaceName: string;
    spaceType: string;
    areaM2?: number;
    areaPy?: number;
    geometry2d?: Record<string, unknown>;
    estimatedGeometry3d?: Record<string, unknown>;
    verificationStatus: string;
  }>;
  media: Array<{
    id: string;
    mediaType: string;
    originalFilename: string;
    sourceOrigin: string;
    visibilityScope: string;
    verificationStatus: string;
    caption?: string;
  }>;
  generatedAssets?: Array<{
    id: string;
    assetType: string;
    fileFormat: string;
    fileName?: string;
    processingStatus: string;
    version: number;
    modelClass?: string;
    horizontalScaleVerified?: boolean;
    heightStatus?: string;
    sourceFloorPlanAssetId?: string;
  }>;
  viewer: {
    scenes: Array<{
      id: string;
      sceneType: string;
      title: string;
      generationStatus: string;
      verificationStatus: string;
    }>;
    walkthroughRoutes: Array<{
      id: string;
      title: string;
      routeType: string;
      isDefault: boolean;
      stepCount: number;
    }>;
  };
  verification: {
    eventCount: number;
    fieldCheckedOrHigher: number;
    conflictCount: number;
    minimumVerificationLevel: number;
  };
  readiness: {
    spatialReady: boolean;
    walkthroughReady: boolean;
    reportSpatialReady: boolean;
  };
}

export interface ProfessionalReportViewModel {
  identity: {
    id: string; propertyNumber: ReportValue<string>; name: ReportValue<string>; buildingName: ReportValue<string>;
    tradeType: ReportValue<string>; address: ReportValue<string>; detailAddress: ReportValue<string>;
    managerName: ReportValue<string>; managerPhone: ReportValue<string>; managerEmail: ReportValue<string>; companyName: ReportValue<string>;
    /** Optional broker-checked hero line (owner decision 2026-11-05). */
    shortHeadline?: ReportValue<string>;
    /** 'exclusive_sale', 'analysis', or empty → neutral wording (proposal 2026-12-25; was default exclusive_sale, owner decision 2026-11-05). Report wording only. */
    reportPurpose?: ReportValue<string>;
  };
  pricing: {
    salePrice: ReportValue<number>; deposit: ReportValue<number>; monthlyRent: ReportValue<number>;
    landUnitPrice: ReportValue<number>; negotiable: ReportValue<boolean>; occupancyStatus: ReportValue<string>;
    listingStatus: ReportValue<string>;
    /** DA:ON achievable-price estimate frozen into the Snapshot (owner decision 2026-11-01; not an appraisal). Absent in older Snapshots. */
    priceEstimate?: AchievablePriceEstimate | null;
    /** 임대차 현황·수익률 (2026-12-16). Absent in older Snapshots. */
    leases?: LeaseSummary;
    brokerAchievablePrice?: ReportValue<number>; brokerAchievablePriceRationale?: ReportValue<string>; brokerAchievablePriceConfirmedAt?: ReportValue<string>;
  };
  building: {
    totalFloorAreaSqm: ReportValue<number>; totalFloorAreaPyeong: ReportValue<number>; buildingAreaPyeong: ReportValue<number>;
    mainUse: ReportValue<string>; structure: ReportValue<string>; basementFloors: ReportValue<number>;
    groundFloors: ReportValue<number>; completionDate: ReportValue<string>; buildingCoverageRate: ReportValue<number>;
    floorAreaRatio: ReportValue<number>; elevator: ReportValue<string>;
    /** Legacy value retained for old snapshots/UI. */
    parkingSpaces: ReportValue<number>;
    parkingOfficial: ReportValue<number>;
    parkingField: ReportValue<number>;
    parkingFieldNote: ReportValue<string>;
    /** Legacy snapshots are normalized to an empty array at the snapshot boundary. */
    floors: ProfessionalReportFloor[];
  };
  land: {
    landAreaSqm: ReportValue<number>; landAreaPyeong: ReportValue<number>; zoning: ReportValue<string>; roadCondition: ReportValue<string>;
    officialLandPricePerSqm: ReportValue<number>; estimatedOfficialLandValue: ReportValue<number>; officialLandPriceYear: ReportValue<string>;
    landCategory: ReportValue<string>; landUseSituation: ReportValue<string>;
  };
  location: {
    latitude: ReportValue<number>; longitude: ReportValue<number>; nearbyStation: ReportValue<string>;
    stationDistance: ReportValue<string>; locationAnalysis: ReportValue<string>; briefingItems: ReportValue<BriefingItem[]>;
  };
  media: {
    mainImage: ReportValue<string>; mapImage: ReportValue<string>; locationAnalysisImage: ReportValue<string>;
    additionalImages: ReportValue<string[]>; items: ProfessionalReportMedia[]; internalPhotoAllowed: boolean;
  };
  documents: { items: ProfessionalReportDocument[]; count: number; verifiedCount: number };
  digitalTwin: { connected: boolean; count: number; readyCount: number };
  spatial?: ProfessionalReportSpatial;
  verification: { items: Array<{ fieldKey: string; status: VerificationStatus; note: string; verifiedAt: string | null }>; counts: Record<VerificationStatus, number>;
    /** Fields whose printed value comes from official data (2026-12-28). Absent in older Snapshots: no source is claimed. */
    officialFields?: Record<string, OfficialDocumentKind> };
  dataQuality: {
    counts: Record<ReportValueState, number>; missingFields: string[]; disconnectedFields: string[];
    requiredDocumentsMissing: DocumentType[]; reportReady: boolean;
  };
  investment: {
    features: ReportValue<string>; investmentPoints: ReportValue<string>; developmentPlan: ReportValue<string>;
    recommendedUse: ReportValue<string>; nearbyTransactions: ReportValue<string>; comparables: ProfessionalReportComparable[]; overallOpinion: ReportValue<string>;
  };
  risks: { risks: ReportValue<string> };
  sources: { items: ProfessionalReportSource[]; count: number };
  generated: {
    generatedAt: string; propertyUpdatedAt: string; engineVersion: string; templateId: string; templateVersion: string;
    dataPolicy: 'property-and-data-room-only';
  };
}