/*
 * Approximate map positions for the public market (2026-12-11, 2단계 플랫폼).
 * A published snapshot carries only a masked place (구·동 level), never coordinates or a lot number, so the market map
 * places each listing at its district (구) centre. That is deliberate: the pin says "이 구 어딘가", never the building.
 */
export interface GuCentre { gu: string; lat: number; lng: number }

export const SEOUL_GU: readonly GuCentre[] = [
  { gu: '강남구', lat: 37.5172, lng: 127.0473 }, { gu: '서초구', lat: 37.4837, lng: 127.0324 },
  { gu: '송파구', lat: 37.5145, lng: 127.1059 }, { gu: '강동구', lat: 37.5301, lng: 127.1238 },
  { gu: '성동구', lat: 37.5633, lng: 127.0371 }, { gu: '광진구', lat: 37.5385, lng: 127.0823 },
  { gu: '용산구', lat: 37.5324, lng: 126.9900 }, { gu: '중구', lat: 37.5641, lng: 126.9979 },
  { gu: '종로구', lat: 37.5735, lng: 126.9790 }, { gu: '마포구', lat: 37.5663, lng: 126.9019 },
  { gu: '서대문구', lat: 37.5791, lng: 126.9368 }, { gu: '영등포구', lat: 37.5264, lng: 126.8962 },
  { gu: '동작구', lat: 37.5124, lng: 126.9393 }, { gu: '관악구', lat: 37.4784, lng: 126.9516 },
  { gu: '강서구', lat: 37.5509, lng: 126.8495 }, { gu: '양천구', lat: 37.5170, lng: 126.8665 },
  { gu: '구로구', lat: 37.4954, lng: 126.8874 }, { gu: '금천구', lat: 37.4569, lng: 126.8955 },
  { gu: '성북구', lat: 37.5894, lng: 127.0167 }, { gu: '동대문구', lat: 37.5744, lng: 127.0396 },
  { gu: '중랑구', lat: 37.6063, lng: 127.0927 }, { gu: '노원구', lat: 37.6542, lng: 127.0568 },
  { gu: '도봉구', lat: 37.6688, lng: 127.0471 }, { gu: '강북구', lat: 37.6396, lng: 127.0257 },
  { gu: '은평구', lat: 37.6027, lng: 126.9291 },
];

/** Han river, west → east, rough centre line for the drawn map. */
export const HAN_RIVER: ReadonlyArray<[number, number]> = [
  [37.585, 126.79], [37.566, 126.85], [37.551, 126.89], [37.535, 126.93], [37.520, 126.965], [37.515, 127.00],
  [37.523, 127.03], [37.530, 127.06], [37.524, 127.09], [37.533, 127.12], [37.553, 127.15], [37.565, 127.19],
];

export const MAP_BOUNDS = { north: 37.70, south: 37.43, west: 126.79, east: 127.19 };

/** lat/lng → 0..1 box position (simple equirectangular; fine at city scale). */
export function project(lat: number, lng: number) {
  const x = (lng - MAP_BOUNDS.west) / (MAP_BOUNDS.east - MAP_BOUNDS.west);
  const y = (MAP_BOUNDS.north - lat) / (MAP_BOUNDS.north - MAP_BOUNDS.south);
  return { x, y };
}

/** District centre for a masked place such as "서울 서초구 방배동", or null when it is outside Seoul / unknown. */
export function guOf(place: string): GuCentre | null {
  const text = String(place ?? '');
  return SEOUL_GU.find((row) => text.includes(row.gu)) ?? null;
}
