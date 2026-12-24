import type { MapProvider, StaticMapImageProvider } from './types';

/**
 * B9 (카카오 대체 설계 v0.4 §1, 2026-12-24): which provider's image a static map request actually returned.
 *
 * The requested provider does not tell: the Vercel proxy (api/_lib/providerProxy.mjs) answers provider=kakao with a
 * NAVER Static Map image, while the container proxy (server/proxy.mjs, started by scripts/production.mjs) calls Kakao
 * staticmap and answers provider=vworld with NAVER. So both proxies send `x-map-image-provider` with the real
 * provider and the label is built only from that header. A missing or unexpected header is recorded as 'unknown',
 * never guessed. Only the label is new; request and image bytes are unchanged.
 */
export const MAP_IMAGE_PROVIDER_HEADER = 'x-map-image-provider';
const KNOWN: ReadonlySet<string> = new Set(['vworld', 'naver', 'kakao']);

export interface StaticMapProvenance {
  /** Provider object whose createStaticMap() ran (the fallback chain position). */
  requestedProvider: MapProvider['id'];
  /** Provider whose image the proxy says it returned (x-map-image-provider), or 'unknown'. */
  imageProvider: StaticMapImageProvider;
  /** Label stored next to the image (import rows, logs). */
  label: string;
}

const IMAGE_LABEL: Record<StaticMapImageProvider, string> = {
  vworld: 'VWorld 2D 지도(국토교통부)',
  naver: 'NAVER Static Map',
  kakao: 'Kakao Map 정적 지도',
  unknown: '정적 지도 제공자 미확인(unknown)',
};

export function imageProviderFromHeader(value: string | null | undefined): StaticMapImageProvider {
  const normalized = String(value ?? '').trim().toLowerCase();
  return KNOWN.has(normalized) ? normalized as StaticMapImageProvider : 'unknown';
}
export const imageProviderFromResponse = (response: { headers: { get(name: string): string | null } }) =>
  imageProviderFromHeader(response.headers.get(MAP_IMAGE_PROVIDER_HEADER));

export function staticMapProvenance(requestedProvider: MapProvider['id'], imageProvider: StaticMapImageProvider): StaticMapProvenance {
  const label = requestedProvider === imageProvider
    ? IMAGE_LABEL[imageProvider]
    : `${IMAGE_LABEL[imageProvider]} (${requestedProvider} 요청)`;
  return { requestedProvider, imageProvider, label };
}
