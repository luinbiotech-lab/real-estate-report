import { publicRegisterFloors } from '../../domain/propertyDiscovery/registerFloors';
import { summarizeLeases } from '../../domain/lease/leaseRoll';
import { findPriceEstimate } from '../../domain/professionalReport/priceLayerView';
import type { DataRoomBundle, DocumentType, VerificationStatus } from '../../domain/propertyDataRoom/types';
import type { ProfessionalReportComparable, ProfessionalReportMedia, ProfessionalReportViewModel, ReportValue } from '../../domain/professionalReport/types';
import { numericReportValue, reportValue } from '../../domain/professionalReport/valuePolicy';
import { calculateUnitPrice, roundArea, sqmToPyeong, pyeongToSqm } from '../../domain/professionalReport/calculations';
import { REQUIRED_DOCUMENT_TYPES } from '../../domain/propertyDataRoom/labels';
import { assessRequiredDocumentReadiness, scopeDataRoomBundle } from '../propertyReadinessService';
import { propertyDataRoomRepository } from '../../repositories/propertyDataRoomRepository';
import { spatialMediaRepository } from '../../repositories/spatialMediaRepository';
import { propertyRepository } from '../../repositories/propertyRepository';
import type { Property } from '../../types';
import { officialReportFields } from '../../domain/propertyDataRoom/officialReportFields';
import { internalPhotoAllowed, reportMediaCategoryAllowed } from '../../domain/professionalReport/reportAccessPolicy';
import { DAON_DETAIL_MASTER_TEMPLATE_ID, DAON_DETAIL_MASTER_TEMPLATE_VERSION } from '../../domain/professionalReport/templateIds';
import { formatNullableArea, formatNullableNumber, formatNullableWon } from '../../utils/format';
import { spatialMediaViewService } from '../spatialMediaViewService';
import { spatialMediaCompatibilityService } from '../spatialMediaCompatibilityService';
import { scopeReportSpatialBundle } from './reportSpatialPropertyScope';
import { assessReportComparableReadiness } from './reportComparableReadiness';

export const REPORT_ENGINE_VERSION = 'report-engine-1';
export const PROFESSIONAL_REPORT_TEMPLATE_ID = DAON_DETAIL_MASTER_TEMPLATE_ID;
export const PROFESSIONAL_REPORT_TEMPLATE_VERSION = DAON_DETAIL_MASTER_TEMPLATE_VERSION;

type BuilderOptions = { generatedAt?: string; templateId?: string; templateVersion?: string };
const emptyCounts = <T extends string>(keys: T[]) => Object.fromEntries(keys.map((key) => [key, 0])) as Record<T, number>;

function mediaItems(property: Property, bundle: DataRoomBundle): ProfessionalReportMedia[] {
  const items: ProfessionalReportMedia[] = [];
  const allowInternal = internalPhotoAllowed(property);

  // Legacy primary photos have no exterior classification: fail closed when restricted.
  if (allowInternal && property.mainImage) items.push({ id: 'property-main', category: 'main', url: property.mainImage, caption: '대표사진', isPrimary: true, verificationStatus: 'confirmed' });
  // Older or imported records may lack additionalImages; a missing list must not abort report generation.
  if (allowInternal) (property.additionalImages ?? []).filter(Boolean).forEach((url, index) => items.push({ id: `property-additional-${index}`, category: 'additional', url, caption: `추가사진 ${index + 1}`, isPrimary: false, verificationStatus: 'confirmed' }));
  if (property.mapImage) items.push({ id: 'property-map', category: 'map', url: property.mapImage, caption: '위치지도', isPrimary: false, verificationStatus: 'imported' });
  if (property.locationAnalysisImage) items.push({ id: 'property-location-analysis', category: 'location_analysis', url: property.locationAnalysisImage, caption: '입지분석 이미지', isPrimary: false, verificationStatus: 'confirmed' });

  for (const media of bundle.media) {
    if (!reportMediaCategoryAllowed(media.category, allowInternal)) continue;
    items.push({ id: media.id, category: media.category, url: media.url ?? null, caption: media.caption || media.fileName, isPrimary: media.isPrimary, verificationStatus: media.verificationStatus });
  }
  return items;
}

function collectValues(input: unknown, path = '', result: Array<{ path: string; value: ReportValue<unknown> }> = []) {
  if (!input || typeof input !== 'object') return result;
  const candidate = input as Partial<ReportValue<unknown>>;
  if (typeof candidate.state === 'string' && typeof candidate.display === 'string' && Array.isArray(candidate.sourceIds)) {
    result.push({ path, value: candidate as ReportValue<unknown> }); return result;
  }
  for (const [key, value] of Object.entries(input)) collectValues(value, path ? `${path}.${key}` : key, result);
  return result;
}

function floorSortKey(floor?: string) {
  const normalized = String(floor ?? '').trim().toUpperCase();
  const basement = normalized.match(/^B(\d+)$/);
  if (basement) return -Number(basement[1]);
  const ground = normalized.match(/^(\d+)(?:F|층)?$/);
  if (ground) return Number(ground[1]);
  return Number.NEGATIVE_INFINITY;
}

// Historical/imported Data Room rows may bypass the current input validator.
// Never turn null/blank prices or areas into fabricated zero-value report facts.
function comparablePositiveNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!/^[0-9]+(?:[.][0-9]+)?$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function comparableDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(trimmed)) return null;
  const date = new Date(`${trimmed}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === trimmed ? trimmed : null;
}

function comparableRows(bundle: DataRoomBundle): ProfessionalReportComparable[] {
  const source = bundle.dataSources.find((item) => item.resourceType === 'comparable_transaction_set' && item.fieldKey === 'nearbyTransactions');
  const rows = source?.metadata?.rows;
  if (!source || !Array.isArray(rows)) return [];
  const result: ProfessionalReportComparable[] = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const value = row as Record<string, unknown>;
    const label = typeof value.label === 'string' ? value.label.trim() : '';
    const salePrice = comparablePositiveNumber(value.salePrice);
    const landAreaPyeong = comparablePositiveNumber(value.landAreaPyeong);
    const landUnitPrice = comparablePositiveNumber(value.landUnitPrice);
    const tradeDate = comparableDate(value.tradeDate);
    if (!label || salePrice === null || landAreaPyeong === null || landUnitPrice === null || !tradeDate) continue;
    const rawYear = value.approvalYear;
    const parsedYear = rawYear === null || rawYear === undefined || rawYear === '' ? null : Number(rawYear);
    const approvalYear = typeof parsedYear === 'number' && Number.isInteger(parsedYear) &&
      parsedYear >= 1800 && parsedYear <= 2100 ? parsedYear : null;
    result.push({
      label, address: typeof value.address === 'string' ? value.address : '',
      salePrice, landAreaPyeong, landUnitPrice, approvalYear, tradeDate,
      sourceId: source.id, verificationStatus: source.verificationStatus,
    });
  }
  return result.sort((left, right) => right.tradeDate.localeCompare(left.tradeDate));
}

export function buildProfessionalReportViewModel(property: Property, inputBundle: DataRoomBundle, options: BuilderOptions = {}): ProfessionalReportViewModel {
  const bundle = scopeDataRoomBundle(inputBundle, property.id);
  const verifications = bundle.verifications; const sources = bundle.dataSources;
  const context = (fieldKey: string, extra: Partial<Parameters<typeof reportValue>[1]> = {}) => ({ fieldKey, verifications, sources, ...extra });
  const text = (fieldKey: keyof Property, disconnected = false) => reportValue(String(property[fieldKey] ?? '').trim(), context(String(fieldKey), { disconnected }));
  const number = (fieldKey: keyof Property, formatter?: (value: number) => string) => numericReportValue(property[fieldKey] as number | undefined, context(String(fieldKey), { formatter: formatter as (value: never) => string }));

  const storedLandPyeong = property.landAreaPyeong > 0 ? property.landAreaPyeong : null;
  const storedLandSqm = property.landAreaSqm > 0 ? property.landAreaSqm : null;
  const landPyeong = storedLandPyeong ?? roundArea(sqmToPyeong(storedLandSqm));
  const landSqm = storedLandSqm ?? roundArea(pyeongToSqm(storedLandPyeong));
  const landPyeongCalculated = !storedLandPyeong && landPyeong !== null;
  const landSqmCalculated = !storedLandSqm && landSqm !== null;
  const unitPrice = calculateUnitPrice(property.salePrice, landPyeong);
  const allowInternal = internalPhotoAllowed(property);
  const media = mediaItems(property, bundle);

  const identity = {
    id: property.id, propertyNumber: text('propertyNumber'), name: text('name'), buildingName: text('buildingName'),
    tradeType: text('tradeType'), address: text('address'), detailAddress: text('detailAddress'),
    managerName: text('managerName'), managerPhone: text('managerPhone'), managerEmail: text('managerEmail'), companyName: text('companyName'), shortHeadline: text('shortHeadline'), reportPurpose: text('reportPurpose'),
  };
  const pricing = {
    salePrice: number('salePrice', formatNullableWon), deposit: number('deposit', formatNullableWon), monthlyRent: number('monthlyRent', formatNullableWon),
    landUnitPrice: numericReportValue(unitPrice, context('landUnitPrice', { calculated: unitPrice !== null, formatter: formatNullableWon as (value: never) => string })),
    negotiable: reportValue(property.negotiable, context('negotiable', { formatter: ((value: boolean) => value ? '협의 가능' : '협의 없음') as (value: never) => string })),
    occupancyStatus: text('occupancyStatus'),
    priceEstimate: findPriceEstimate(bundle.dataSources, property.id),
    // Rent roll + rent-only yield (owner order 2026-12-16). Rows are broker input; totals/yield are calculations.
    leases: summarizeLeases(property.leaseRows ?? [], { deposit: property.deposit, monthlyRent: property.monthlyRent }, property.salePrice),
    brokerAchievablePrice: number('brokerAchievablePrice', formatNullableWon),
    brokerAchievablePriceRationale: text('brokerAchievablePriceRationale'),
    brokerAchievablePriceConfirmedAt: text('brokerAchievablePriceConfirmedAt'),
    listingStatus: reportValue(
      property.listingStatus && property.listingStatus !== 'unknown' ? property.listingStatus : null,
      context('listingStatus', {
        formatter: ((value: string) => ({
          daon_exclusive: 'DA:ON 전속',
          daon_active: 'DA:ON 매물',
          external_observed: '외부 매물 확인',
          off_market_confirmed: '비매물 확인',
        }[value] || value)) as (value: never) => string,
      }),
    ),
  };
  // No connected floor row: use the register lookup's own floor rows (same lot, sum = 연면적), marked as imported.
  const registerFloors = publicRegisterFloors(property, bundle);
  const connectedFloors = [...(bundle.spaces ?? [])]
    .filter((space) => space.floor)
    .sort((left, right) => floorSortKey(right.floor) - floorSortKey(left.floor) || left.name.localeCompare(right.name, 'ko'))
    .map((space) => {
      const fieldKey = `space:${space.id}`;
      const verification = bundle.verifications.find((item) => item.fieldKey === fieldKey);
      const sourceIds = bundle.dataSources
        .filter((source) => source.fieldKey === fieldKey || source.sourceReference === space.id || source.metadata?.spaceId === space.id)
        .map((source) => source.id);
      return {
        id: space.id,
        floor: space.floor || '',
        name: space.name,
        spaceType: space.spaceType,
        areaSqm: typeof space.areaSqm === 'number' ? space.areaSqm : null,
        use: space.recommendedUse || space.name,
        currentCondition: space.currentCondition || '',
        verificationStatus: verification?.status ?? space.verificationStatus,
        sourceIds,
      };
    });
  const floorSpaces = registerFloors ? registerFloors.rows
    .map((row) => ({
      id: `register-floor:${row.floor}`, floor: row.floor, name: row.officialUse, spaceType: 'other' as const, areaSqm: row.areaSqm,
      use: row.officialUse, currentCondition: '', verificationStatus: 'imported' as const, sourceIds: [registerFloors.sourceId],
    }))
    .sort((left, right) => floorSortKey(right.floor) - floorSortKey(left.floor)) : connectedFloors;
  // 12/22: a new property starts every area at 0, so 0 means "not entered" and must not print as '건축면적 0평'.
  const area = (fieldKey: 'totalFloorAreaSqm' | 'totalFloorAreaPyeong' | 'buildingAreaPyeong', unit: '평' | '㎡') => {
    const raw = property[fieldKey] as number | undefined;
    return numericReportValue(typeof raw === 'number' && raw > 0 ? raw : undefined, context(fieldKey, { formatter: ((value: number) => formatNullableArea(value, unit)) as (value: never) => string }));
  };
  const building = {
    totalFloorAreaSqm: area('totalFloorAreaSqm', '㎡'),
    totalFloorAreaPyeong: area('totalFloorAreaPyeong', '평'),
    buildingAreaPyeong: area('buildingAreaPyeong', '평'),
    mainUse: text('mainUse'), structure: text('structure'), basementFloors: number('basementFloors', (value) => formatNullableNumber(value, '층')),
    groundFloors: number('groundFloors', (value) => formatNullableNumber(value, '층')), completionDate: text('completionDate'),
    buildingCoverageRate: number('buildingCoverageRate', (value) => formatNullableNumber(value, '%')),
    floorAreaRatio: number('floorAreaRatio', (value) => formatNullableNumber(value, '%')), elevator: text('elevator'),
    parkingSpaces: number('parkingSpaces', (value) => formatNullableNumber(value, '대')),
    parkingOfficial: number('parkingOfficial', (value) => formatNullableNumber(value, '대')),
    parkingField: number('parkingField', (value) => formatNullableNumber(value, '대')),
    parkingFieldNote: text('parkingFieldNote'),
    floors: floorSpaces,
  };
  const land = {
    landAreaSqm: numericReportValue(landSqm, context('landAreaSqm', { calculated: landSqmCalculated, formatter: ((value: number) => formatNullableArea(value, '㎡')) as (value: never) => string })),
    landAreaPyeong: numericReportValue(landPyeong, context('landAreaPyeong', { calculated: landPyeongCalculated, formatter: ((value: number) => formatNullableArea(value, '평')) as (value: never) => string })),
    zoning: text('zoning'), roadCondition: text('roadCondition'),
    officialLandPricePerSqm: number('officialLandPricePerSqm', formatNullableWon),
    estimatedOfficialLandValue: numericReportValue(property.estimatedOfficialLandValue, context('estimatedOfficialLandValue', { calculated: true, formatter: formatNullableWon as (value: never) => string })),
    officialLandPriceYear: text('officialLandPriceYear'),
    landCategory: text('landCategory'),
    landUseSituation: text('landUseSituation'),
  };
  const location = {
    latitude: numericReportValue(property.latitude, context('latitude')), longitude: numericReportValue(property.longitude, context('longitude')),
    nearbyStation: text('nearbyStation'), stationDistance: text('stationDistance'), locationAnalysis: text('locationAnalysis'),
    briefingItems: reportValue(property.briefingItems ?? [], context('briefingItems', { disconnected: !property.briefingItems })),
  };
  const mediaGroup = {
    mainImage: reportValue(allowInternal ? property.mainImage : null, context('mainImage', { disconnected: false })),
    mapImage: reportValue(property.mapImage, context('mapImage', { disconnected: !property.latitude || !property.longitude })),
    locationAnalysisImage: reportValue(property.locationAnalysisImage, context('locationAnalysisImage')),
    additionalImages: reportValue(allowInternal ? property.additionalImages ?? [] : [], context('additionalImages')),
    items: media,
    internalPhotoAllowed: allowInternal,
  };
  const documents = {
    items: bundle.documents.map((document) => ({ id: document.id, documentType: document.documentType, title: document.title, originalFileName: document.originalFileName, sourceName: document.sourceName, issuedAt: document.issuedAt ?? null, uploadedAt: document.uploadedAt, verificationStatus: document.verificationStatus, version: document.version })),
    count: bundle.documents.length, verifiedCount: bundle.documents.filter((document) => document.verificationStatus === 'verified').length,
  };
  const digitalTwin = { connected: bundle.digitalTwinAssets.length > 0, count: bundle.digitalTwinAssets.length, readyCount: bundle.digitalTwinAssets.filter((asset) => asset.processingStatus === 'ready').length };
  const verificationCounts = emptyCounts<VerificationStatus>(['verified', 'confirmed', 'imported', 'calculated', 'estimated', 'ai_analysis', 'unverified', 'missing']);
  bundle.verifications.forEach((item) => { verificationCounts[item.status] += 1; });
  bundle.documents.forEach((item) => { verificationCounts[item.verificationStatus] += 1; });
  bundle.dataSources.forEach((item) => { verificationCounts[item.verificationStatus] += 1; });
  const verification = { items: bundle.verifications.map((item) => ({ fieldKey: item.fieldKey, status: item.status, note: item.note, verifiedAt: item.verifiedAt ?? null })), counts: verificationCounts, officialFields: officialReportFields(property, bundle) };
  const investment = {
    features: text('features'), investmentPoints: text('investmentPoints'), developmentPlan: text('developmentPlan'),
    recommendedUse: text('recommendedUse'), nearbyTransactions: text('nearbyTransactions'), comparables: comparableRows(bundle), overallOpinion: text('overallOpinion'),
  };
  const risks = { risks: text('risks') };
  const sourceItems = bundle.dataSources.map((source) => ({ id: source.id, fieldKey: source.fieldKey ?? null, resourceType: source.resourceType ?? null, sourceType: source.sourceType, sourceName: source.sourceName, sourceReference: source.sourceReference ?? null, collectedAt: source.collectedAt, sourceDate: source.sourceDate ?? null, confidence: source.confidence ?? null, verificationStatus: source.verificationStatus }));

  const partial = { identity, pricing, building, land, location, media: mediaGroup, investment, risks };
  const values = collectValues(partial);
  const qualityCounts = emptyCounts(['actual', 'missing', 'disconnected', 'estimated', 'calculated', 'ai_analysis', 'unverified'] as const);
  values.forEach(({ value }) => { qualityCounts[value.state] += 1; });
  // Apply the Data Room's official verification policy; confirmed-only is insufficient.
  const requiredDocumentReadiness = assessRequiredDocumentReadiness(bundle, property.id);
  const requiredDocumentsMissing = REQUIRED_DOCUMENT_TYPES.filter((type: DocumentType) => !requiredDocumentReadiness.connected.includes(type));
  const requiredDocumentsVerified = requiredDocumentReadiness.verified.length === REQUIRED_DOCUMENT_TYPES.length;
  const unresolvedCandidates = bundle.verificationCandidates.some((candidate) => candidate.decisionStatus === 'pending' || candidate.decisionStatus === 'held');
  const comparableReadiness = assessReportComparableReadiness(bundle);
  const dataQuality = {
    counts: qualityCounts,
    missingFields: values.filter(({ value }) => value.state === 'missing').map(({ path }) => path),
    disconnectedFields: values.filter(({ value }) => value.state === 'disconnected').map(({ path }) => path),
    requiredDocumentsMissing,
    reportReady: requiredDocumentsMissing.length === 0 && requiredDocumentsVerified && !unresolvedCandidates && comparableReadiness.ready,
  };

  return {
    ...partial, documents, digitalTwin, verification, dataQuality, sources: { items: sourceItems, count: sourceItems.length },
    generated: {
      generatedAt: options.generatedAt ?? new Date().toISOString(),
      propertyUpdatedAt: property.updatedAt,
      engineVersion: REPORT_ENGINE_VERSION,
      templateId: options.templateId ?? PROFESSIONAL_REPORT_TEMPLATE_ID,
      templateVersion: options.templateVersion ?? PROFESSIONAL_REPORT_TEMPLATE_VERSION,
      dataPolicy: 'property-and-data-room-only',
    },
  };
}

export class ReportDataBuilder {
  constructor(private readonly now: () => string = () => new Date().toISOString()) {}

  async build(propertyId: string, options: Omit<BuilderOptions, 'generatedAt'> = {}): Promise<ProfessionalReportViewModel> {
    const [property, bundle] = await Promise.all([
      propertyRepository.getById(propertyId),
      propertyDataRoomRepository.getBundle(propertyId),
    ]);
    if (!property) throw new Error('보고서를 생성할 물건을 찾을 수 없습니다.');
    // A repository response for a different Property must never become this report's Snapshot.
    if (property.id !== propertyId) throw new Error('보고서 대상 물건 ID가 조회 결과와 일치하지 않습니다. 다시 조회해 주세요.');
    const scopedBundle = scopeDataRoomBundle(bundle, property.id);
    const typedSpatialBundle = await spatialMediaRepository.getBundle(propertyId).catch(() => undefined);
    const spatialBundle = typedSpatialBundle
      ? spatialMediaCompatibilityService.mergePreferTyped(scopeReportSpatialBundle(typedSpatialBundle, property.id), scopedBundle)
      : spatialMediaCompatibilityService.fromLegacyBundle(scopedBundle);
    const viewModel = buildProfessionalReportViewModel(property, scopedBundle, { ...options, generatedAt: this.now() });
    const spatial = spatialMediaViewService.buildReportSpatialSnapshot(spatialBundle, internalPhotoAllowed(property));
    return {
      ...viewModel,
      spatial: {
        ...spatial,
        generatedAssets: scopedBundle.digitalTwinAssets
          .filter((asset) => asset.propertyId === propertyId && (asset.assetType === 'glb' || asset.assetType === 'gltf') && !asset.deletedAt)
          .map((asset) => ({
            id: asset.id,
            assetType: asset.assetType,
            fileFormat: asset.fileFormat,
            fileName: asset.fileName,
            processingStatus: asset.processingStatus,
            version: asset.version,
            modelClass: typeof asset.metadata.modelClass === 'string' ? asset.metadata.modelClass : undefined,
            horizontalScaleVerified: asset.metadata.horizontalScaleVerified === true,
            heightStatus: typeof asset.metadata.heightStatus === 'string' ? asset.metadata.heightStatus : undefined,
            sourceFloorPlanAssetId: typeof asset.metadata.sourceFloorPlanAssetId === 'string' ? asset.metadata.sourceFloorPlanAssetId : undefined,
          })),
      },
    };
  }
}

export const reportDataBuilder = new ReportDataBuilder();