/**
 * Address-resolution shadow store — scaffolding only (카카오 대체 설계 v0.4 §3, phase 0, 2026-12-24).
 *
 * Holds publicly re-derived address / legal-dong / PNU / coordinate / station values and the pending human-review queue
 * SEPARATELY from the Data Room. It is deliberately not part of dataSources or verificationCandidates:
 *  - valuePolicy.contextFor reads the last related source's status, so a new source row would change report values;
 *  - reportSnapshotService.markReady rejects pending/held verificationCandidates;
 *  - reportSnapshotFreshnessService treats any newer Data Room row as stale.
 *
 * Rules (enforced here and by scripts/validate-kakao-phase0-guards.mjs):
 *  - Disabled by default. ADDRESS_RESOLUTION_SHADOW_ENABLED is a code constant, not an env switch; while false every
 *    write is refused and nothing is kept.
 *  - Memory only. This module imports no repository, IndexedDB, Supabase or storage API. Persisting it (the
 *    `address_resolution_shadow` table) needs an owner-approved migration (M1).
 *  - VWorld geocoder results may not be stored at all (data.go.kr/data/15101106: "데이터베이스에 저장할 수 없습니다"),
 *    and neither may distances derived from them. Kakao values are never shadow values (only the legacy side of a
 *    review comparison, and only as a reference string).
 *  - Non-finite numbers and empty values are refused, never patched.
 *  - Nothing here touches Property, the Data Room or a snapshot.
 */

export const ADDRESS_RESOLUTION_SHADOW_ENABLED = false as const;

export type ShadowField =
  | 'roadAddress' | 'lotAddress' | 'legalDongCode' | 'pnu'
  | 'latitude' | 'longitude'
  | 'nearestStation' | 'stationDistanceMeters';

/** Public providers allowed to produce a stored shadow value. */
export type ShadowProvider =
  | 'juso-road-address'   // 행안부 도로명주소 검색API (data.go.kr/data/15057017)
  | 'juso-coordinate'     // juso 좌표제공API, UTM-K → WGS84 (저장 허용은 ASSUMPTION, P0에서 확인)
  | 'metro-station-info'; // 도시철도역사정보 (data.go.kr/data/15013205)

/** Providers that must never be stored. Listed so a caller passing them is refused explicitly. */
export const SHADOW_FORBIDDEN_PROVIDERS = ['vworld-geocoder', 'kakao-local'] as const;

export interface ShadowValue {
  propertyId: string;
  field: ShadowField;
  value: string | number;
  /** Raw provider value before conversion (e.g. UTM-K x/y), kept for provenance. */
  rawValue?: string;
  provider: ShadowProvider | string;
  /** 'actual' = as returned by the public API; 'calculated' = converted/derived (coordinates, distance). */
  state: 'actual' | 'calculated';
  /** Provider request reference (endpoint + key fields, no secrets). */
  sourceRef: string;
  retrievedAt: string;
  /** Data reference year for yearly datasets (역사정보). */
  basisYear?: number;
  /** Provider of the input a calculated value was derived from (e.g. the origin coordinate of a station distance). */
  derivedFrom?: string;
}

export type ShadowReviewReason =
  | 'coordinate_delta_over_30m' | 'multiple_matches' | 'related_lot' | 'no_road_address' | 'value_mismatch';

export interface ShadowReviewItem {
  id: string;
  propertyId: string;
  field: ShadowField;
  /** Current Property value as shown today (reference only, not copied anywhere). */
  currentValue: string;
  proposedValue: string;
  reason: ShadowReviewReason;
  status: 'pending';
  createdAt: string;
}

export type ShadowWriteResult = { written: true } | { written: false; reason: 'disabled' | 'forbidden_provider' | 'invalid_value' };

/** Allow-list: the only origin-coordinate providers a stored station distance may be derived from (design §2 path ①). */
export const STATION_DISTANCE_ORIGIN_PROVIDERS: readonly string[] = ['juso-coordinate'];

const FIELDS: ReadonlySet<string> = new Set<ShadowField>(['roadAddress', 'lotAddress', 'legalDongCode', 'pnu', 'latitude', 'longitude', 'nearestStation', 'stationDistanceMeters']);
const forbidden = (provider: string) => (SHADOW_FORBIDDEN_PROVIDERS as readonly string[]).includes(provider) || /vworld|kakao/i.test(provider);
const validValue = (value: unknown) => typeof value === 'number' ? Number.isFinite(value) : typeof value === 'string' && value.trim() !== '';

export interface AddressResolutionShadowStore {
  readonly enabled: boolean;
  recordValue(value: ShadowValue): ShadowWriteResult;
  enqueueReview(item: ShadowReviewItem): ShadowWriteResult;
  values(propertyId: string): ShadowValue[];
  reviewQueue(propertyId: string): ShadowReviewItem[];
}

/** `enabled` is injectable only so tests can exercise the guards; the app uses the disabled default below. */
export function createAddressResolutionShadowStore(enabled: boolean = ADDRESS_RESOLUTION_SHADOW_ENABLED): AddressResolutionShadowStore {
  const values: ShadowValue[] = [];
  const queue: ShadowReviewItem[] = [];
  return {
    enabled,
    recordValue(value) {
      if (!enabled) return { written: false, reason: 'disabled' };
      if (forbidden(String(value.provider))) return { written: false, reason: 'forbidden_provider' };
      if (value.derivedFrom !== undefined && forbidden(String(value.derivedFrom))) return { written: false, reason: 'forbidden_provider' };
      if (value.field === 'stationDistanceMeters') {
        const origin = String(value.derivedFrom ?? '').trim();
        if (!origin) return { written: false, reason: 'invalid_value' };
        if (!STATION_DISTANCE_ORIGIN_PROVIDERS.includes(origin)) return { written: false, reason: 'forbidden_provider' };
      }
      if (!value.propertyId || !FIELDS.has(value.field) || !validValue(value.value) || !value.sourceRef || !value.retrievedAt) return { written: false, reason: 'invalid_value' };
      values.push({ ...value });
      return { written: true };
    },
    enqueueReview(item) {
      if (!enabled) return { written: false, reason: 'disabled' };
      if (!item.propertyId || !FIELDS.has(item.field) || item.status !== 'pending' || !validValue(item.proposedValue)) return { written: false, reason: 'invalid_value' };
      queue.push({ ...item });
      return { written: true };
    },
    values: (propertyId) => values.filter((item) => item.propertyId === propertyId).map((item) => ({ ...item })),
    reviewQueue: (propertyId) => queue.filter((item) => item.propertyId === propertyId).map((item) => ({ ...item })),
  };
}

/** App-wide instance. Disabled: nothing writes to it in phase 0. */
export const addressResolutionShadowStore = createAddressResolutionShadowStore();
