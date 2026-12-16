// 2026-12-16 owner order: detail report 입지 page gets an automatic VWorld street map + cadastral overlay.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webMercatorBbox, vworldCadastralUrl, vworldReportMapUrl, REPORT_MAP } from '../api/_lib/providerProxy.mjs';

const lat = 37.4913849061126; const lon = 126.989728458049;
const [x0, y0, x1, y1] = webMercatorBbox(lat, lon);
const resolution = (2 * Math.PI * 6378137) / 256 / 2 ** REPORT_MAP.zoom;
assert.ok(Math.abs((x1 - x0) / resolution - REPORT_MAP.width) < 1e-6, 'bbox width = image width at zoom');
assert.ok(Math.abs((y1 - y0) / resolution - REPORT_MAP.height) < 1e-6, 'bbox height = image height at zoom');
assert.ok(Math.abs((x0 + x1) / 2 - 6378137 * lon * Math.PI / 180) < 1e-6, 'bbox centred on the point');

const cad = new URL(vworldCadastralUrl(lat, lon, 'KEY', 'example.com'));
assert.equal(cad.origin + cad.pathname, 'https://api.vworld.kr/req/wms');
assert.equal(cad.searchParams.get('LAYERS'), 'lp_pa_cbnd_bubun,lp_pa_cbnd_bonbun');
assert.equal(cad.searchParams.get('TRANSPARENT'), 'true');
assert.equal(cad.searchParams.get('WIDTH'), String(REPORT_MAP.width));
const base = new URL(vworldReportMapUrl(lat, lon, 'KEY', 'example.com'));
assert.equal(base.searchParams.get('zoom'), String(REPORT_MAP.zoom));
assert.equal(base.searchParams.get('size'), `${REPORT_MAP.width},${REPORT_MAP.height}`);

const proxy = readFileSync(new URL('../api/_lib/providerProxy.mjs', import.meta.url), 'utf8');
assert.match(proxy, /Object\.hasOwn\(VWORLD_LAYER_URLS/, 'unknown layer names fall back to the street map');
const snapshot = readFileSync(new URL('../src/services/reportEngine/reportSnapshotService.ts', import.meta.url), 'utf8');
assert.match(snapshot, /withAutoLocationMap\(await reportDataBuilder\.build/, 'draft snapshot gets the automatic map');
assert.match(snapshot, /if \(viewModel\.media\.mapImage\.value\) return viewModel;/, 'an uploaded map is never replaced');
assert.match(snapshot, /catch \{\s*return viewModel;/, 'map failure never blocks a draft');
assert.doesNotMatch(snapshot.split('withAutoLocationMap')[1].split('function applySnapshotMediaPolicy')[0], /propertyRepository|saveProperty|updateProperty/, 'Property record is not written');
const provider = readFileSync(new URL('../src/services/maps/vworldMapProvider.ts', import.meta.url), 'utf8');
assert.match(provider, /'일반 지도 \+ 지적도\(연속지적\)' : '일반 지도 · 지적도 미연결'/, 'legend never claims a missing cadastral layer');
const master = readFileSync(new URL('../src/components/professionalReport/DaonDetail7PageMaster.tsx', import.meta.url), 'utf8');
assert.match(master, /map \? ' map-wide' : ' no-map'/, 'map spans the page width');
assert.match(master, /hasPhotos && !map && <div className="dd-photo-three">/, 'page-3 photo row dropped beside the wide map (no overflow)');
const css = readFileSync(new URL('../src/daon-detail-master.css', import.meta.url), 'utf8');
assert.match(css, /map-wide \.dd-image\.map img\{object-fit:contain/, 'map shown whole: legend/scale/attribution never cropped');
assert.match(provider, /hasVisiblePixels\(cadastralImage\)/, 'empty cadastral tile is not claimed');
assert.match(snapshot, /withTimeout\(mapService\.refreshProviderStatus\(\), 5000\)/, 'status refresh bounded');
assert.match(snapshot, /현장 확인 필요/, 'geocoded pin is labelled as needing a site check');
console.log('PASS report location map: zoom-18 extent alignment, cadastral WMS contract, layer whitelist, snapshot-only fill, honest legend, wide layout');
