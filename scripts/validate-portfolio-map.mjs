// Home 지역 필터 + 지도 핀 (2026-11-13) — executable regression checks.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { importTs } from './lib/ts-module-loader.mjs';

const m = await importTs('src/domain/propertyDetail/portfolioMap.ts');
assert.equal(m.regionOf({ address: '서울 서초구 방배동 815-11' }), '서초구');
assert.equal(m.regionOf({ address: '경기도 성남시 분당구 정자동 1' }), '분당구');
assert.equal(m.regionOf({ address: '경기도 화성시 동탄' }), '화성시');
assert.equal(m.regionOf({ address: '' }), m.UNKNOWN_REGION, 'no address → 지역 미확인, never guessed');
assert.equal(m.regionOf({ address: '서울특별시' }), m.UNKNOWN_REGION);
const counts = m.regionCounts([{ address: '' }, { address: '서울 강남구 역삼동' }, { address: '서울 서초구 방배동' }, { address: '서울 서초구 서초동' }]);
assert.deepEqual(counts.map((c) => `${c.region}:${c.count}`), ['서초구:2', '강남구:1', `${m.UNKNOWN_REGION}:1`], 'by count, 지역 미확인 last');

const p = (id, latitude, longitude) => ({ id, name: `<b>${id}`, latitude, longitude, salePrice: 1 });
const { pins, missing } = m.mapPins([p('a', 37.48, 126.99), p('b', undefined, undefined), p('c', 0, 0), p('d', 37.5, Number.NaN), p('e', 35.1, 129.0)], () => '1억');
assert.deepEqual(pins.map((pin) => pin.id), ['a', 'e'], 'only real in-Korea coordinates become pins');
assert.equal(missing, 3, '0/NaN/missing coordinates are counted as 좌표 없음, not placed');
assert.equal(m.escapeHtml('<b>"x" & \'y\''), '&lt;b&gt;&quot;x&quot; &amp; &#39;y&#39;');

// 루인 #61 BLOCKING: two regions → select one → delete its last property → the list falls back to 전체, never sticks at 0.
const before = [{ address: '서울 서초구 방배동 1' }, { address: '서울 성동구 성수동 2' }];
assert.equal(m.effectiveRegion('서초구', m.regionCounts(before)), '서초구');
const afterDelete = before.slice(1);
const fallback = m.effectiveRegion('서초구', m.regionCounts(afterDelete));
assert.equal(fallback, '전체', 'deleted region falls back to 전체');
assert.equal(afterDelete.filter((p) => fallback === '전체' || m.regionOf(p) === fallback).length, 1, 'remaining property stays visible');
assert.equal(m.effectiveRegion('전체', []), '전체');

const page = readFileSync('src/pages/PropertyList.tsx', 'utf8');
for (const marker of ['aria-label="지역"', "activeRegion === '전체' || regionOf(property) === activeRegion", 'effectiveRegion(region, regions)', 'portfolioMapAvailable()', '<PortfolioMapPanel', 'mapPins(filtered']) {
  assert.ok(page.includes(marker), `PropertyList marker missing: ${marker}`);
}
const panel = readFileSync('src/components/PortfolioMapPanel.tsx', 'utf8');
assert.ok(panel.includes('escapeHtml(pin.name)') && panel.includes('escapeHtml(pin.priceLabel)'), 'overlay text must be escaped');
assert.ok(panel.includes('Boolean(getKakaoJavascriptKey())'), 'map is gated on a configured key (no empty map box)');
assert.ok(panel.includes('if (!sdk) { if (active) setError(MAP_INIT_ERROR); return; }'), 'script loaded without kakao.maps shows an explicit error');
assert.ok(panel.includes('hidden={!anyPlaceable || Boolean(error)}'), 'empty map canvas hidden on error');
// 2026-12-14: 좌표 없는 물건은 주소로 표시 위치만 찾는다(저장 안 함), 주소 없는 물건은 목록에만.
{
  const r = m.mapPins([{ id: 'a', name: 'A', address: '서울 서초구 방배동 815-11' }, { id: 'b', name: 'B', address: '  ' }, { id: 'c', name: 'C', latitude: 37.5, longitude: 127 }], () => '1억');
  assert.equal(r.pins.length, 1); assert.equal(r.missing, 2);
  assert.deepEqual(r.unplaced.map((u) => u.id), ['a'], 'only properties with an address are placed by address');
  assert.ok(panel.includes("'portfolio-map-pin is-approx'") && panel.includes('geocodeCache') && !/saveProperty|updateProperty|upsert/.test(panel), 'address pins are marked approximate and never written back');
  const explore = readFileSync('src/pages/ExplorePage.tsx', 'utf8');
  assert.ok(!explore.includes('unplaced='), 'Explore keeps blurred pins only: no exact address-geocoded pins (masking rule)');
  assert.ok(panel.includes('map.setCenter(lastPosition)'), 'a single pin is centred, not left at the default centre');
  for (const f of ['src/components/PortfolioMapPanel.tsx', 'src/components/BrandMapRenderer.tsx', 'src/services/streetView/streetViewService.ts']) {
    assert.ok(readFileSync(f, 'utf8').includes('&autoload=false&libraries=services`'), `${f}: one shared SDK URL with services (same script id)`);
  }
}
console.log('PASS portfolio map: region parsing/counts, coordinate-gated pins, escaping, key gate, home wiring');
