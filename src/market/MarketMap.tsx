import type { MarketListing } from '../domain/platform/publicMarket';
import { guOf, HAN_RIVER, project, SEOUL_GU } from './geo';
import { eokShort } from './format';

/*
 * District-level market map (2026-12-11). Drawn without a map key: Han river, district names and one price pin per
 * listing at its 구 centre. Pins never point at a building (the public snapshot has no coordinates by design).
 * A tile map (Kakao) can replace the drawing later; the pin contract stays the same.
 */
export default function MarketMap({ rows, activeId, onSelect }: { rows: MarketListing[]; activeId: string | null; onSelect?: (id: string) => void }) {
  const river = HAN_RIVER.map(([lat, lng]) => { const p = project(lat, lng); return `${(p.x * 1000).toFixed(1)},${(p.y * 700).toFixed(1)}`; }).join(' ');
  const perGu = new Map<string, number>();
  const pins = rows.flatMap((row) => {
    const gu = guOf(row.snapshot.place);
    if (!gu) return [];
    const index = perGu.get(gu.gu) ?? 0;
    perGu.set(gu.gu, index + 1);
    const p = project(gu.lat, gu.lng);
    return [{ row, x: p.x * 100, y: p.y * 100 + index * 5.2 }];
  });
  const outside = rows.length - pins.length;
  return <div className="mk-map" aria-label="매물 지도 (구 단위 대략 위치)">
    <svg viewBox="0 0 1000 700" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <defs>
        <pattern id="mk-grid" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M40 0H0V40" fill="none" stroke="currentColor" strokeOpacity="0.06" /></pattern>
      </defs>
      <rect width="1000" height="700" className="mk-map-land" />
      <rect width="1000" height="700" fill="url(#mk-grid)" />
      <polyline points={river} className="mk-map-river" />
      {SEOUL_GU.map((gu) => { const p = project(gu.lat, gu.lng); return <text key={gu.gu} x={p.x * 1000} y={p.y * 700 + 24} className="mk-map-gu">{gu.gu}</text>; })}
    </svg>
    {pins.map(({ row, x, y }) => <button key={row.publicId} type="button" style={{ left: `${x}%`, top: `${y}%` }}
      className={`mk-pin mk-pin-${row.snapshot.grade?.grade ?? 'none'} ${activeId === row.publicId ? 'is-active' : ''}`}
      onClick={() => onSelect?.(row.publicId)} aria-label={`${row.snapshot.place} ${eokShort(row.snapshot.salePrice)}`}>
      {eokShort(row.snapshot.salePrice) || '가격 확인'}
    </button>)}
    <p className="mk-map-note">위치는 구 단위 대략 위치입니다{outside > 0 ? ` · 서울 밖 ${outside}건은 목록에서 확인` : ''}</p>
  </div>;
}
