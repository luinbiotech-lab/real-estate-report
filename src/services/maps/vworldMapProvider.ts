import type { AddressCandidate, Coordinates, MapProvider, StaticMapImage } from './types';
import { assertVworldImage } from './staticMapProvenance';
import { MapServiceError } from './types';
import { getProxyStatus, proxyFetch } from './proxyClient';

/*
 * VWorld (국토교통부) static map for reports that are distributed as PDF (2026-11-11 review: public map, redistributable
 * with source attribution; NAVER static map redistribution terms not confirmed). Static map only — geocoding stays on
 * NAVER/Kakao. The centre marker and the attribution are drawn onto the image so they travel with it into 1P/7P/PDF.
 */
export const VWORLD_ATTRIBUTION = '© 국토교통부 브이월드(VWorld)';

const configured = () => getProxyStatus().vworldConfigured;

function loadImage(blob: Blob) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new MapServiceError('request-failed', 'VWorld 지도 이미지를 읽지 못했습니다.')); };
    image.src = url;
  });
}

export const VWORLD_AERIAL_LABEL = '항공사진 · 현장사진 아님';

export async function stampVworldMap(blob: Blob, label = ''): Promise<string> {
  const image = await loadImage(blob);
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new MapServiceError('request-failed', '지도 이미지를 처리할 수 없습니다.');
  ctx.drawImage(image, 0, 0);
  // Centre marker: the map is requested centred on the property coordinates.
  const x = canvas.width / 2; const y = canvas.height / 2;
  ctx.fillStyle = '#d23b2f'; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y - 22, 11, Math.PI * 0.82, Math.PI * 0.18); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(x, y - 22, 4.5, 0, Math.PI * 2); ctx.fill();
  // Source attribution (bottom right).
  ctx.font = '600 13px "Noto Sans KR", "Malgun Gothic", sans-serif';
  const width = ctx.measureText(VWORLD_ATTRIBUTION).width + 14;
  ctx.fillStyle = 'rgba(255,255,255,0.88)'; ctx.fillRect(canvas.width - width - 6, canvas.height - 26, width, 20);
  ctx.fillStyle = '#26384d'; ctx.textBaseline = 'middle'; ctx.fillText(VWORLD_ATTRIBUTION, canvas.width - width + 1, canvas.height - 16);
  // Aerial images carry their kind on the image itself so a report can never present them as a field photograph.
  if (label) {
    ctx.font = '700 15px "Noto Sans KR", "Malgun Gothic", sans-serif';
    const labelWidth = ctx.measureText(label).width + 18;
    ctx.fillStyle = 'rgba(3,47,86,0.9)'; ctx.fillRect(8, 8, labelWidth, 26);
    ctx.fillStyle = '#ffffff'; ctx.textBaseline = 'middle'; ctx.fillText(label, 17, 21);
  }
  return canvas.toDataURL(label ? 'image/jpeg' : 'image/png', 0.9);
}

export const vworldMapProvider: MapProvider = {
  id: 'vworld', label: 'VWorld(국토교통부)', isConfigured: configured,
  async geocode(): Promise<AddressCandidate[]> {
    throw new MapServiceError('request-failed', 'VWorld는 지도 이미지 전용입니다.');
  },
  async createStaticMap({ latitude, longitude }: Coordinates): Promise<StaticMapImage> {
    if (!configured()) throw new MapServiceError('missing-key', 'VWorld API 설정이 없습니다.');
    const response = await proxyFetch('/api/maps/static', { provider: 'vworld', latitude: String(latitude), longitude: String(longitude) });
    assertVworldImage(response); // only a real VWorld image gets the VWorld attribution (B9)
    return { dataUrl: await stampVworldMap(await response.blob()), imageProvider: 'vworld' };
  },
};

/** VWorld aerial image (basemap PHOTO) centred on the property, stamped with the kind label, marker and attribution. */
export async function createVworldAerialImage({ latitude, longitude }: Coordinates): Promise<string> {
  if (!configured()) throw new MapServiceError('missing-key', 'VWorld API 설정이 없습니다.');
  const response = await proxyFetch('/api/maps/static', { provider: 'vworld', layer: 'aerial', latitude: String(latitude), longitude: String(longitude) });
  assertVworldImage(response);
  return stampVworldMap(await response.blob(), VWORLD_AERIAL_LABEL);
}

/*
 * Detail-report location map (owner order 2026-12-16): VWorld street map with the cadastral parcel lines (지적도) laid
 * over the same extent, a centre marker, a scale bar and the source line. If the cadastral layer is unavailable the
 * street map is still returned and the legend says so — the report never claims a 지적도 it does not show.
 */
export const REPORT_MAP_ZOOM = 18;
export function reportMapMetersPerPixel(latitude: number, zoom = REPORT_MAP_ZOOM) {
  return (2 * Math.PI * 6378137 * Math.cos(latitude * Math.PI / 180)) / 256 / 2 ** zoom;
}
export function reportMapScaleBar(latitude: number, maxPixels = 160) {
  const mpp = reportMapMetersPerPixel(latitude);
  const steps = [10, 20, 25, 50, 100, 200, 250, 500];
  const meters = steps.filter((step) => step / mpp <= maxPixels).pop() ?? 10;
  return { meters, pixels: Math.round(meters / mpp) };
}

function hasVisiblePixels(image: HTMLImageElement) {
  const probe = document.createElement('canvas'); probe.width = 128; probe.height = 72;
  const ctx = probe.getContext('2d'); if (!ctx) return false;
  ctx.drawImage(image, 0, 0, 128, 72);
  const data = ctx.getImageData(0, 0, 128, 72).data;
  let visible = 0; for (let i = 3; i < data.length; i += 4) if (data[i] > 24) visible += 1;
  return visible > 20;
}

export async function createReportLocationMap({ latitude, longitude }: Coordinates, pinNote = ''): Promise<{ dataUrl: string; cadastral: boolean }> {
  if (!configured()) throw new MapServiceError('missing-key', 'VWorld API 설정이 없습니다.');
  const query = (layer: string) => proxyFetch('/api/maps/static', { provider: 'vworld', layer, latitude: String(latitude), longitude: String(longitude) }).then((response) => { assertVworldImage(response); return response.blob(); }).then(loadImage);
  const [base, cadastralImage] = await Promise.all([query('report'), query('cadastral').catch(() => null)]);
  // An empty transparent tile is not a cadastral map: the legend must not claim one.
  const cadastral = cadastralImage && hasVisiblePixels(cadastralImage) ? cadastralImage : null;
  const canvas = document.createElement('canvas');
  canvas.width = base.naturalWidth; canvas.height = base.naturalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new MapServiceError('request-failed', '지도 이미지를 처리할 수 없습니다.');
  ctx.drawImage(base, 0, 0);
  if (cadastral) { ctx.globalAlpha = 0.85; ctx.drawImage(cadastral, 0, 0, canvas.width, canvas.height); ctx.globalAlpha = 1; }
  const x = canvas.width / 2; const y = canvas.height / 2;
  ctx.fillStyle = 'rgba(210,59,47,0.16)'; ctx.strokeStyle = '#d23b2f'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(x, y, 34, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#d23b2f'; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y - 26, 13, Math.PI * 0.82, Math.PI * 0.18); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(x, y - 26, 5, 0, Math.PI * 2); ctx.fill();
  // Legend (top left).
  const legend = cadastral ? '일반 지도 + 지적도(연속지적)' : '일반 지도 · 지적도 미연결';
  ctx.font = '700 17px "Noto Sans KR", "Malgun Gothic", sans-serif'; ctx.textBaseline = 'middle';
  const legendWidth = ctx.measureText(legend).width + 22;
  ctx.fillStyle = 'rgba(3,47,86,0.92)'; ctx.fillRect(10, 10, legendWidth, 32);
  ctx.fillStyle = '#ffffff'; ctx.fillText(legend, 21, 26);
  if (pinNote) {
    ctx.font = '600 14px "Noto Sans KR", "Malgun Gothic", sans-serif';
    const noteWidth = ctx.measureText(pinNote).width + 18;
    ctx.fillStyle = 'rgba(255,255,255,0.92)'; ctx.fillRect(10, 46, noteWidth, 26);
    ctx.fillStyle = '#7a2a22'; ctx.fillText(pinNote, 19, 59);
  }
  // Scale bar (bottom left).
  const scale = reportMapScaleBar(latitude);
  ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.fillRect(10, canvas.height - 40, scale.pixels + 70, 30);
  ctx.strokeStyle = '#26384d'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(18, canvas.height - 18); ctx.lineTo(18 + scale.pixels, canvas.height - 18); ctx.moveTo(18, canvas.height - 24); ctx.lineTo(18, canvas.height - 18); ctx.moveTo(18 + scale.pixels, canvas.height - 24); ctx.lineTo(18 + scale.pixels, canvas.height - 18); ctx.stroke();
  ctx.fillStyle = '#26384d'; ctx.font = '700 15px "Noto Sans KR", "Malgun Gothic", sans-serif'; ctx.fillText(`${scale.meters}m`, 26 + scale.pixels, canvas.height - 22);
  // Source attribution (bottom right).
  ctx.font = '600 14px "Noto Sans KR", "Malgun Gothic", sans-serif';
  const width = ctx.measureText(VWORLD_ATTRIBUTION).width + 16;
  ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.fillRect(canvas.width - width - 8, canvas.height - 32, width, 24);
  ctx.fillStyle = '#26384d'; ctx.fillText(VWORLD_ATTRIBUTION, canvas.width - width, canvas.height - 20);
  return { dataUrl: canvas.toDataURL('image/jpeg', 0.88), cadastral: Boolean(cadastral) };
}
