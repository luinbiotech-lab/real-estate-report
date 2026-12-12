import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { MapOutlined, SearchRounded, ViewListRounded } from '@mui/icons-material';
import MarketLayout from './MarketLayout';
import ListingCard from './ListingCard';
import MarketMap from './MarketMap';
import { useMarketListings } from './useMarketListings';
import {
  DEFAULT_MARKET_FILTERS, filterMarket, MARKET_GRADE_LABEL, MARKET_SORT_LABEL, marketUses,
  type MarketFilters, type MarketGrade, type MarketSort,
} from '../domain/platform/publicMarket';
import { PRICE_BAND_LABEL, type PriceBand } from '../domain/platform/publicListing';

/** Filters live in the URL so a search can be shared or bookmarked. */
function readFilters(params: URLSearchParams): MarketFilters {
  const pick = <T extends string>(key: string, allowed: readonly T[], fallback: T) => { const v = params.get(key) as T | null; return v && allowed.includes(v) ? v : fallback; };
  return {
    q: (params.get('q') ?? '').slice(0, 60),
    grade: pick<MarketGrade>('grade', Object.keys(MARKET_GRADE_LABEL) as MarketGrade[], 'all'),
    use: params.get('use') || '전체',
    band: pick<PriceBand>('band', Object.keys(PRICE_BAND_LABEL) as PriceBand[], 'all'),
    sort: pick<MarketSort>('sort', Object.keys(MARKET_SORT_LABEL) as MarketSort[], 'grade'),
  };
}

export default function MarketSearch() {
  const { rows, error, demo } = useMarketListings();
  const [params, setParams] = useSearchParams();
  const filters = readFilters(params);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [view, setView] = useState<'list' | 'map'>('list');
  useEffect(() => { document.title = 'DA:ON · 매물 찾기'; }, []);

  const set = (key: keyof MarketFilters, value: string) => {
    const next = new URLSearchParams(params);
    if (!value || value === DEFAULT_MARKET_FILTERS[key]) next.delete(key); else next.set(key, value);
    setParams(next, { replace: true });
  };
  const pool = useMemo(() => rows ?? [], [rows]);
  const uses = useMemo(() => marketUses(pool), [pool]);
  const shown = useMemo(() => filterMarket(pool, filters), [pool, filters]);
  const select = (id: string) => { setActiveId(id); document.querySelector(`.mk-card[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); setView('list'); };

  return <MarketLayout demo={demo} wide>
    <div className="mk-search-page">
      <div className="mk-filterbar" role="search">
        <label className="mk-filter-q"><SearchRounded aria-hidden="true" /><input value={filters.q} onChange={(event) => set('q', event.target.value.slice(0, 60))} placeholder="지역·용도" aria-label="지역·용도 검색" data-testid="market-search" /></label>
        <select value={filters.band} onChange={(event) => set('band', event.target.value)} aria-label="가격대">{(Object.keys(PRICE_BAND_LABEL) as PriceBand[]).map((v) => <option key={v} value={v}>{PRICE_BAND_LABEL[v]}</option>)}</select>
        <select value={filters.grade} onChange={(event) => set('grade', event.target.value)} aria-label="신뢰 등급">{(Object.keys(MARKET_GRADE_LABEL) as MarketGrade[]).map((v) => <option key={v} value={v}>{MARKET_GRADE_LABEL[v]}</option>)}</select>
        <select value={filters.use} onChange={(event) => set('use', event.target.value)} aria-label="주용도"><option value="전체">용도 전체</option>{uses.map((v) => <option key={v} value={v}>{v}</option>)}</select>
        <select value={filters.sort} onChange={(event) => set('sort', event.target.value)} aria-label="정렬">{(Object.keys(MARKET_SORT_LABEL) as MarketSort[]).map((v) => <option key={v} value={v}>{MARKET_SORT_LABEL[v]}</option>)}</select>
      </div>
      <div className={`mk-split view-${view}`}>
        <section className="mk-results" aria-label="매물 목록">
          <p className="mk-count" role="status">{rows ? `매물 ${shown.length}건` : '불러오는 중…'}</p>
          {rows && !pool.length && <p className="mk-empty">{error || '아직 공개된 매물이 없습니다. 담당 중개사가 서류와 값을 확인한 매물부터 올라옵니다.'}</p>}
          {rows && pool.length > 0 && !shown.length && <p className="mk-empty">조건에 맞는 매물이 없습니다. <button type="button" className="mk-link" onClick={() => setParams(demo ? { demo: '1' } : {}, { replace: true })}>조건 지우기</button></p>}
          <div className="mk-result-list">{shown.map((row) => <ListingCard key={row.publicId} row={row} demo={demo} active={activeId === row.publicId} onHover={setActiveId} />)}</div>
        </section>
        <section className="mk-map-pane" aria-label="지도"><MarketMap rows={shown} activeId={activeId} onSelect={select} /></section>
      </div>
      <button type="button" className="mk-view-toggle" onClick={() => setView(view === 'list' ? 'map' : 'list')}>
        {view === 'list' ? <><MapOutlined /> 지도로 보기</> : <><ViewListRounded /> 목록으로 보기</>}
      </button>
    </div>
  </MarketLayout>;
}
