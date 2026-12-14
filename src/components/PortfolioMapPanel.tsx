import { useEffect, useRef, useState } from 'react';
import { escapeHtml, type MapPin, type UnplacedPin } from '../domain/propertyDetail/portfolioMap';
import { getKakaoJavascriptKey, loadScript } from '../services/streetView/sdkLoader';

type LatLng = object;
type KakaoMaps = {
  load(callback: () => void): void;
  LatLng: new (lat: number, lng: number) => LatLng;
  LatLngBounds: new () => { extend(value: LatLng): void };
  Map: new (node: HTMLElement, options: object) => { setBounds(bounds: unknown, padding?: number): void; setCenter(value: LatLng): void; setLevel(level: number): void };
  CustomOverlay: new (options: object) => { setMap(map: unknown): void };
  services?: { Geocoder: new () => { addressSearch(address: string, callback: (result: Array<{ x: string; y: string }>, status: string) => void): void }; Status: { OK: string } };
};
// Address → coordinates found this session (display only; never saved to the property).
const geocodeCache = new Map<string, { lat: number; lng: number } | null>();
const GEOCODE_LIMIT = 30;
const NO_UNPLACED: UnplacedPin[] = [];
const runtime = () => (window as typeof window & { kakao?: { maps: KakaoMaps } }).kakao?.maps;

/** Shown only when a Kakao JavaScript key is configured; otherwise the home keeps the list + 지역 필터 without an empty map box. */
const MAP_INIT_ERROR = '지도 SDK를 초기화하지 못했습니다(Kakao 지도 키·도메인 등록 확인 필요).';

export const portfolioMapAvailable = () => Boolean(getKakaoJavascriptKey());

export default function PortfolioMapPanel({ pins, missing, unplaced = NO_UNPLACED, activeId, onOpen }: {
  pins: MapPin[]; missing: number; unplaced?: UnplacedPin[]; activeId?: string; onOpen: (id: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const [approx, setApprox] = useState(0);
  const anyPlaceable = pins.length > 0 || unplaced.length > 0;

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    let active = true;
    node.replaceChildren();
    setError('');
    setApprox(0);
    if (!pins.length && !unplaced.length) return;
    const key = getKakaoJavascriptKey();
    loadScript('kakao-maps-sdk', `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(key)}&autoload=false&libraries=services`).then(() => {
      // Script loaded but no kakao.maps (blocked key/domain): say so instead of leaving an empty map (루인 #61).
      const sdk = runtime();
      if (!sdk) { if (active) setError(MAP_INIT_ERROR); return; }
      sdk.load(() => {
      const maps = runtime();
      if (!active || !maps) { if (active) setError(MAP_INIT_ERROR); return; }
      const first = pins.length ? new maps.LatLng(pins[0].latitude, pins[0].longitude) : new maps.LatLng(37.5665, 126.978);
      const map = new maps.Map(node, { center: first, level: 6 });
      const bounds = new maps.LatLngBounds();
      let placed = 0;
      let lastPosition: LatLng | undefined;
      const addPin = (pin: { id: string; name: string; priceLabel: string }, lat: number, lng: number, isApprox: boolean) => {
        const position = new maps.LatLng(lat, lng);
        bounds.extend(position);
        lastPosition = position;
        placed += 1;
        const el = document.createElement('button');
        el.type = 'button';
        el.className = isApprox ? 'portfolio-map-pin is-approx' : 'portfolio-map-pin';
        el.dataset.pinId = pin.id;
        if (isApprox) el.title = '주소로 찾은 위치(좌표 미저장)';
        el.innerHTML = `<b>${escapeHtml(pin.priceLabel)}</b><span>${escapeHtml(pin.name)}</span>`;
        el.addEventListener('click', () => onOpen(pin.id));
        new maps.CustomOverlay({ map, position, yAnchor: 1.15, content: el });
      };
      const fit = () => { if (placed > 1) map.setBounds(bounds, 48); else if (placed === 1 && lastPosition) { map.setCenter(lastPosition); map.setLevel(4); } };
      pins.forEach((pin) => addPin(pin, pin.latitude, pin.longitude, false));
      fit();
      const services = maps.services;
      if (!services || !unplaced.length) return;
      const geocoder = new services.Geocoder();
      const queue = unplaced.slice(0, GEOCODE_LIMIT);
      let approxCount = 0;
      const next = () => {
        const pin = queue.shift();
        if (!pin || !active) { if (active) { setApprox(approxCount); fit(); } return; }
        const cached = geocodeCache.get(pin.address);
        const place = (hit: { lat: number; lng: number } | null) => {
          if (hit && active) { addPin(pin, hit.lat, hit.lng, true); approxCount += 1; }
          next();
        };
        if (cached !== undefined) { place(cached); return; }
        geocoder.addressSearch(pin.address, (result, status) => {
          const first = status === services.Status.OK ? result[0] : undefined;
          const hit = first && Number.isFinite(Number(first.y)) && Number.isFinite(Number(first.x)) ? { lat: Number(first.y), lng: Number(first.x) } : null;
          // Cache only definite answers; a transient error is retried on the next render.
          if (hit || status === 'ZERO_RESULT') geocodeCache.set(pin.address, hit);
          place(hit);
        });
      };
      next();
    }); }).catch(() => { if (active) setError('지도를 불러오지 못했습니다(Kakao 지도 키·도메인 등록 확인 필요).'); });
    return () => { active = false; node.replaceChildren(); };
  }, [pins, unplaced, onOpen]);

  // Card hover highlights its pin without rebuilding the map.
  useEffect(() => {
    ref.current?.querySelectorAll<HTMLElement>('[data-pin-id]').forEach((el) => el.classList.toggle('is-active', el.dataset.pinId === activeId));
  }, [activeId, pins]);

  return <aside className="portfolio-map" aria-label="물건 지도">
    <div ref={ref} className="portfolio-map-canvas" hidden={!anyPlaceable || Boolean(error)} />
    {!anyPlaceable && <p className="portfolio-map-note">주소나 좌표가 있는 물건이 없습니다. 물건 정보에 주소를 넣으면 지도에 표시됩니다.</p>}
    {error && <p className="portfolio-map-note">{error} · 목록은 그대로 사용할 수 있습니다.</p>}
    <p className="portfolio-map-foot">{error ? '지도 미표시' : `지도 표시 ${pins.length + approx}건`}{approx ? ` (주소 기준 위치 ${approx}건)` : ''}{missing - approx > 0 ? ` · 위치 못 찾음 ${missing - approx}건(목록에만 표시)` : ''}</p>
  </aside>;
}
