/**
 * juso → shadow store writer (카카오 대체 설계 v0.4 §3, P1, 2026-12-24). Address and 법정동코드 only; no coordinates (Q3).
 *
 * Input is the `addressShadow` block the discovery API adds when its server flag JUSO_SHADOW_ENABLED=1 is on
 * (api/_lib/jusoAddress.mjs). Output goes ONLY to an AddressResolutionShadowStore. This module returns no Property patch
 * and imports nothing that can write Property, dataSources, verificationCandidates or a report.
 *
 * Matching (design §3):
 *  - exactly one candidate with a road address → shadow values (roadAddress, lotAddress, legalDongCode);
 *  - several candidates → one 'multiple_matches' review item, no values;
 *  - one candidate without a road address → lot/법정동 values + 'no_road_address' review item;
 *  - a candidate listing 관련지번 → 'related_lot' review item;
 *  - an existing property whose current address differs → 'value_mismatch' review item.
 * Review items never copy the current (카카오 유래) Property value: currentValue stays '' and the reviewer compares
 * against the live Property at review time. Nothing is written for NOT_CONNECTED / ERROR / TIMEOUT / NO_RESULT, and there
 * is no 카카오 fallback.
 * Privacy: nothing written to the store carries the user's raw search text (shadow.query); see sourceRef below.
 */
import type { AddressResolutionShadowStore, ShadowReviewItem, ShadowValue, ShadowWriteResult } from './shadowStore';

/** Client flag. A code constant (not an env switch) so it cannot be turned on without a reviewed change. */
export const JUSO_SHADOW_ENABLED = false as const;

export interface JusoCandidate {
  roadAddress: string; lotAddress: string; legalDongCode: string;
  mountain: boolean; mainNo: number; subNo: number;
  relatedLots?: string;
}
export interface JusoAddressShadow {
  provider: 'juso-road-address';
  state: 'OK' | 'NOT_CONNECTED' | 'ERROR' | 'TIMEOUT' | 'NO_RESULT' | 'CONTRACT_MISMATCH';
  query: string;
  retrievedAt: string;
  candidates: JusoCandidate[];
}
export interface JusoShadowPlan { values: ShadowValue[]; reviews: ShadowReviewItem[]; skipped?: string }

const normalize = (value: unknown) => String(value ?? '').replace(/\s+/g, '').toLowerCase();
const lotKey = (candidate: JusoCandidate) => `${candidate.mountain ? '산' : ''}${candidate.mainNo}${candidate.subNo ? `-${candidate.subNo}` : ''}`;
const validCandidate = (item: JusoCandidate) => /^\d{10}$/.test(String(item?.legalDongCode ?? ''))
  && Number.isSafeInteger(item?.mainNo) && Number.isSafeInteger(item?.subNo) && typeof item?.mountain === 'boolean';

export function planJusoShadow(
  propertyId: string,
  shadow: JusoAddressShadow | null | undefined,
  current: { address?: string } | null,
  makeId: () => string,
): JusoShadowPlan {
  if (!shadow || shadow.provider !== 'juso-road-address') return { values: [], reviews: [], skipped: 'no_shadow' };
  if (shadow.state !== 'OK') return { values: [], reviews: [], skipped: shadow.state };
  const candidates = (shadow.candidates ?? []).filter(validCandidate);
  if (!candidates.length) return { values: [], reviews: [], skipped: 'no_valid_candidate' };
  const at = shadow.retrievedAt;
  const review = (field: ShadowReviewItem['field'], proposedValue: string, reason: ShadowReviewItem['reason']): ShadowReviewItem => ({
    id: makeId(), propertyId, field, currentValue: '', proposedValue, reason, status: 'pending', createdAt: at,
  });
  if (candidates.length > 1) {
    return { values: [], reviews: [review('lotAddress', candidates.map((item) => item.lotAddress || lotKey(item)).join(' | '), 'multiple_matches')] };
  }
  const [match] = candidates;
  // The raw user-typed search text (shadow.query) is NOT persisted: it can hold personal or free-form input. The stored
  // reference names the matched 법정동코드 and 지번 only, which is enough to trace the value back to the juso row.
  const sourceRef = `juso:addrLinkApi · 법정동코드 ${match.legalDongCode} · 지번 ${lotKey(match)}`;
  const value = (field: ShadowValue['field'], v: string): ShadowValue => ({ propertyId, field, value: v, provider: 'juso-road-address', state: 'actual', sourceRef, retrievedAt: at });
  const values: ShadowValue[] = [value('legalDongCode', match.legalDongCode)];
  if (match.lotAddress) values.push(value('lotAddress', match.lotAddress));
  const reviews: ShadowReviewItem[] = [];
  if (match.roadAddress) values.push(value('roadAddress', match.roadAddress));
  else reviews.push(review('roadAddress', match.lotAddress || lotKey(match), 'no_road_address'));
  if (match.relatedLots) reviews.push(review('lotAddress', match.relatedLots, 'related_lot'));
  const currentAddress = normalize(current?.address);
  if (currentAddress && ![match.roadAddress, match.lotAddress].filter(Boolean).map(normalize).includes(currentAddress)) {
    reviews.push(review(match.roadAddress ? 'roadAddress' : 'lotAddress', match.roadAddress || match.lotAddress, 'value_mismatch'));
  }
  return { values, reviews };
}

/** Write a plan into the shadow store. Off unless both this flag and the store are enabled. */
export function writeJusoShadow(store: AddressResolutionShadowStore, plan: JusoShadowPlan, enabled: boolean = JUSO_SHADOW_ENABLED): ShadowWriteResult[] {
  if (!enabled) return [{ written: false, reason: 'disabled' }];
  return [...plan.values.map((item) => store.recordValue(item)), ...plan.reviews.map((item) => store.enqueueReview(item))];
}
