/**
 * 역 거리 → shadow store writer (카카오 대체 설계 v0.4 §2·§3·§7, 2026-12-25).
 *
 * Input is the result of the server station adapter (api/_lib/stationDataset.mjs, flag STATION_SHADOW_ENABLED=1, default
 * off). Output goes ONLY to an AddressResolutionShadowStore: this module returns no Property patch and imports nothing that
 * can write Property, dataSources, verificationCandidates, a report or a snapshot.
 *
 * Design §2 path ②: a distance is planned only when the origin coordinate came from an allowed public source
 * (STATION_ORIGIN_ALLOWED). Any other origin (VWorld geocoder, commercial map APIs, unknown or missing) gives no value at
 * all. Each stored distance carries derivedFrom = the origin provider, so the store can refuse it as well.
 *
 * Values: nearestStation = "역사명 (노선명)" (state 'actual', as listed in the dataset); stationDistanceMeters = straight-line
 * metres (state 'calculated', 도보거리 아님). Both keep the dataset 기준연도 and 데이터기준일자 in basisYear / sourceRef.
 *
 * Fail-closed: only state 'OK' with zero dropped rows and no warnings is planned. OK_WITH_DROPPED_ROWS (the file had rows
 * dropped as out of bounds or invalid, so a dropped row could have been the nearest station) plans nothing, and so do
 * BASIS_DATE_FORMAT_MISMATCH, CONTRACT_MISMATCH and COORDINATE_SYSTEM_SUSPECT (file refused whole).
 *
 * PROVENANCE LIMIT: result.origin.provider is a label the server copied from its caller; it is not proof of origin. No
 * juso-coordinate adapter exists yet, so nothing can produce an allowed origin and this writer is inert. Proof of origin
 * must be added on the server before any caller is wired (see api/_lib/stationDataset.mjs header).
 */
import type { AddressResolutionShadowStore, ShadowValue, ShadowWriteResult } from './shadowStore';

/** Client flag. A code constant (not an env switch) so it cannot be turned on without a reviewed change. */
export const STATION_SHADOW_ENABLED = false as const;
/** Must match ALLOWED_ORIGIN_PROVIDERS in api/_lib/stationDataset.mjs (checked by the guard script). */
export const STATION_ORIGIN_ALLOWED: readonly string[] = ['juso-coordinate'];

export interface StationShadowStation {
  name: string; line: string; distanceMeters: number; distanceState: 'calculated';
  source: string; sourceRef: string; basisYear: number; basisDate: string; operator?: string;
}
export interface StationShadowResult {
  provider: 'metro-station-info';
  state: 'OK' | 'OK_WITH_DROPPED_ROWS' | 'DISABLED' | 'NOT_CONNECTED' | 'REJECTED' | 'ERROR' | 'CONTRACT_MISMATCH' | 'COORDINATE_SYSTEM_SUSPECT' | 'BASIS_DATE_FORMAT_MISMATCH' | 'NO_RESULT';
  reason?: string;
  retrievedAt: string;
  origin?: { provider: string; latitude: number; longitude: number };
  warnings?: string[];
  counts?: { rows: number; kept: number; droppedOutOfBounds: number; droppedInvalid: number };
  stations: StationShadowStation[];
}
export interface StationShadowPlan { values: ShadowValue[]; skipped?: string }

const validStation = (item: StationShadowStation) => typeof item?.name === 'string' && item.name.trim() !== ''
  && typeof item.line === 'string' && item.line.trim() !== ''
  && Number.isFinite(item.distanceMeters) && item.distanceMeters >= 0
  && Number.isSafeInteger(item.basisYear) && /^\d{4}-\d{2}-\d{2}$/.test(String(item.basisDate ?? ''));

export function planStationShadow(propertyId: string, result: StationShadowResult | null | undefined): StationShadowPlan {
  if (!result || result.provider !== 'metro-station-info') return { values: [], skipped: 'no_result' };
  if (result.state !== 'OK') return { values: [], skipped: result.state };
  if ((result.warnings?.length ?? 0) > 0 || (result.counts?.droppedOutOfBounds ?? 0) > 0 || (result.counts?.droppedInvalid ?? 0) > 0) {
    return { values: [], skipped: 'dropped_rows' };
  }
  const originProvider = String(result.origin?.provider ?? '').trim();
  if (!STATION_ORIGIN_ALLOWED.includes(originProvider)) return { values: [], skipped: 'origin_not_allowed' };
  const stations = result.stations ?? [];
  if (!stations.length) return { values: [], skipped: 'no_station' };
  if (!stations.every(validStation)) return { values: [], skipped: 'invalid_station' };
  const values: ShadowValue[] = [];
  stations.forEach((station, index) => {
    const sourceRef = `${station.sourceRef} · ${station.source} · 데이터기준일자 ${station.basisDate} · 순위 ${index + 1} · 기준좌표 ${originProvider} · 직선거리`;
    const common = { propertyId, provider: 'metro-station-info', sourceRef, retrievedAt: result.retrievedAt, basisYear: station.basisYear } as const;
    values.push({ ...common, field: 'nearestStation', value: `${station.name} (${station.line})`, state: 'actual' });
    values.push({ ...common, field: 'stationDistanceMeters', value: station.distanceMeters, state: 'calculated', derivedFrom: originProvider });
  });
  return { values };
}

/** Write a plan into the shadow store. Off unless both this flag and the store are enabled. */
export function writeStationShadow(store: AddressResolutionShadowStore, plan: StationShadowPlan, enabled: boolean = STATION_SHADOW_ENABLED): ShadowWriteResult[] {
  if (!enabled) return [{ written: false, reason: 'disabled' }];
  return plan.values.map((item) => store.recordValue(item));
}
