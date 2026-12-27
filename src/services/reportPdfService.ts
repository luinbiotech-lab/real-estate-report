import type { ReportRenderPayload } from '../render/reportRenderPayload';

/*
 * Fixed-engine report PDF client (2026-11-16). The report is not printed by this device's browser any more (iOS print
 * ignored the A4 margins and shrank every page to ~88%); the shown data is sent to /api/report-pdf and the PDF that the
 * server's headless Chromium prints comes back. Photos are copied inline because the renderer has no network.
 */

export const MAX_PDF_REQUEST_CHARS = 4_100_000; // keep under the 4.5 MB serverless body limit
const MAX_IMAGE_EDGE = 1600;

export class ReportPdfError extends Error {
  constructor(message: string, readonly code: string) { super(message); }
}

/** Addresses that must be copied inline: anything the renderer could not load by itself. */
export function needsInlineCopy(src: string): boolean {
  if (!src) return false;
  if (src.startsWith('/assets/')) return false; // part of the deployed bundle, served to the renderer
  return true; // data: photos too (2026-12-27): they are re-encoded and shrunk like any other photo
}

/*
 * Photos uploaded in the property form are stored as full-size data: URLs (a phone photo is 3–7 MB of text). The PDF
 * request used to carry every one of them inside property/snapshot, drawn or not, so two or three phone photos made
 * the request exceed the limit even when the report shows none of them (measured 2026-12-27: three 2.1 MB photos that
 * the 1P does not draw → "사진이 많거나 커서" error). Now each data: photo drawn in the report travels once, shrunk, under
 * a short key; a data: photo the report does not draw is replaced by a 1×1 blank (same key for all), so array
 * lengths and field presence stay as they were and nothing undrawn leaves the device.
 */
export const UNUSED_INLINE_IMAGE_KEY = 'pdf-inline:unused';
const BLANK_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const isDataImage = (value: string) => value.startsWith('data:image/');

/** Swap data: photos in the payload for keys: drawn ones → their key, undrawn ones → the blank key. */
export function replaceInlineImages<T>(value: T, keyFor: (dataUrl: string) => string | undefined): { value: T; unused: number } {
  let unused = 0;
  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') {
      if (!isDataImage(node)) return node;
      const key = keyFor(node);
      if (key) return key;
      unused += 1;
      return UNUSED_INLINE_IMAGE_KEY;
    }
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === 'object') return Object.fromEntries(Object.entries(node as Record<string, unknown>).map(([k, v]) => [k, walk(v)]));
    return node;
  };
  return { value: walk(value) as T, unused };
}

async function toJpegDataUrl(blob: Blob, quality: number): Promise<string> {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('canvas unavailable');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', quality);
}

/** Copy every image shown in the report inline. Returns the map and the addresses that could not be copied. */
export async function collectReportImages(container: HTMLElement, quality = 0.86): Promise<{ images: Record<string, string>; failed: string[]; inlineKeys: Map<string, string> }> {
  const sources = [...new Set([...container.querySelectorAll('img')].map((img) => img.getAttribute('src') || '').filter(needsInlineCopy))];
  const images: Record<string, string> = {};
  const failed: string[] = [];
  const inlineKeys = new Map<string, string>(); // data: photo → short key used in the payload
  for (const src of sources) {
    const key = isDataImage(src) ? `pdf-inline:${inlineKeys.size}` : src;
    if (isDataImage(src)) inlineKeys.set(src, key);
    try {
      const response = await fetch(src, { cache: 'force-cache' });
      if (!response.ok) throw new Error(String(response.status));
      images[key] = await toJpegDataUrl(await response.blob(), quality);
    } catch {
      if (isDataImage(src)) { inlineKeys.delete(src); continue; } // keeps its original bytes in the payload, as before
      failed.push(src);
    }
  }
  return { images, failed, inlineKeys };
}

async function readError(response: Response): Promise<ReportPdfError> {
  try {
    const body = await response.json() as { message?: string; code?: string };
    if (body?.message) return new ReportPdfError(body.message, body.code || `HTTP_${response.status}`);
  } catch { /* not JSON */ }
  return new ReportPdfError(`PDF 생성 서버 응답 오류 (${response.status})`, `HTTP_${response.status}`);
}

/** Build the payload with inline photos, shrinking photo quality once if the request would be too large. */
export async function buildReportPdfRequest(container: HTMLElement, base: Omit<ReportRenderPayload, 'images'>): Promise<{ body: string; failed: string[] }> {
  for (const quality of [0.86, 0.7, 0.55]) {
    const { images, failed, inlineKeys } = await collectReportImages(container, quality);
    // A drawn data: photo that could not be re-encoded keeps its original bytes (it was drawn, so it must arrive).
    const drawn = new Set([...container.querySelectorAll('img')].map((img) => img.getAttribute('src') || '').filter(isDataImage));
    const { value: compact, unused } = replaceInlineImages(base, (dataUrl) => inlineKeys.get(dataUrl) ?? (drawn.has(dataUrl) ? dataUrl : undefined));
    const body = JSON.stringify({ ...compact, images: unused ? { ...images, [UNUSED_INLINE_IMAGE_KEY]: BLANK_PNG } : images });
    if (body.length <= MAX_PDF_REQUEST_CHARS) return { body, failed };
  }
  throw new ReportPdfError('사진이 많거나 커서 PDF 요청 한도(약 4MB)를 넘습니다. 보고서에 쓰는 사진 수를 줄여 주세요.', 'PAYLOAD_TOO_LARGE');
}

/** POST the payload and return the PDF. Throws ReportPdfError with a user-facing Korean message. */
export async function requestReportPdf(body: string): Promise<{ blob: Blob; pages: number; brokenImages: number }> {
  let response: Response;
  try {
    response = await fetch('/api/report-pdf', { method: 'POST', headers: { 'content-type': 'application/json' }, body, cache: 'no-store' });
  } catch {
    throw new ReportPdfError('PDF 생성 서버에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.', 'NETWORK');
  }
  if (!response.ok) throw await readError(response);
  const blob = await response.blob();
  if (blob.type && !blob.type.includes('pdf')) throw new ReportPdfError('PDF가 아닌 응답을 받았습니다.', 'NOT_PDF');
  return { blob, pages: Number(response.headers.get('x-report-pages') || 0), brokenImages: Number(response.headers.get('x-report-broken-images') || 0) };
}

/** Save the PDF with the given name (works on desktop browsers and iOS/Android share or download). */
export function saveReportPdf(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName.endsWith('.pdf') ? fileName : `${fileName}.pdf`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
