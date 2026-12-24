import type { MapProvider } from './types';

/**
 * B9 (카카오 대체 설계 v0.4 §1, 2026-12-24): which provider's image a static map request actually returns.
 *
 * The deployed proxy (api/_lib/providerProxy.mjs `staticMap`) has no Kakao branch: a `provider=kakao` request falls
 * through to NAVER Static Map. So the image stored by the Kakao fallback is a NAVER image and must be labelled as one.
 * Only the label is corrected here; the request and the image bytes stay exactly as before.
 *
 * Note: the local dev proxy (server/proxy.mjs) still calls Kakao staticmap for `provider=kakao`. The label follows the
 * deployed proxy; scripts/validate-kakao-phase0-guards.mjs fails if the deployed proxy ever gains a Kakao branch, so
 * this table must be revisited then.
 */
export type StaticMapImageProvider = 'vworld' | 'naver';
export interface StaticMapProvenance {
  /** Provider object whose createStaticMap() ran (the fallback chain position). */
  requestedProvider: MapProvider['id'];
  /** Provider whose image the deployed proxy returns. */
  imageProvider: StaticMapImageProvider;
  /** Label stored next to the image (import rows, logs). Names the real image provider. */
  label: string;
}

const IMAGE_PROVIDER: Record<MapProvider['id'], StaticMapImageProvider | undefined> = {
  vworld: 'vworld',
  naver: 'naver',
  kakao: 'naver', // providerProxy.mjs staticMap: provider=kakao → NAVER Static Map
  google: undefined,
};
const IMAGE_LABEL: Record<StaticMapImageProvider, string> = {
  vworld: 'VWorld 2D 지도(국토교통부)',
  naver: 'NAVER Static Map',
};

export function staticMapProvenance(requestedProvider: MapProvider['id']): StaticMapProvenance {
  const imageProvider = IMAGE_PROVIDER[requestedProvider];
  if (!imageProvider) throw new Error(`정적 지도 제공자를 알 수 없습니다: ${requestedProvider}`);
  const label = requestedProvider === imageProvider
    ? IMAGE_LABEL[imageProvider]
    : `${IMAGE_LABEL[imageProvider]} (${requestedProvider} fallback 요청 · 실제 이미지 ${IMAGE_LABEL[imageProvider]})`;
  return { requestedProvider, imageProvider, label };
}
