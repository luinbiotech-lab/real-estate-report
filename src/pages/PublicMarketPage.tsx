import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CircularProgress, InputAdornment, MenuItem, Select, TextField } from '@mui/material';
import { ChevronRightRounded, SearchRounded, VerifiedUserOutlined } from '@mui/icons-material';
import { publicListingStore } from '../services/publicListingStore';
import {
  DEFAULT_MARKET_FILTERS, filterMarket, MARKET_GRADE_LABEL, MARKET_SORT_LABEL, marketPerPyeongManwon, marketUses, publicMarketPool,
  type MarketFilters, type MarketGrade, type MarketListing, type MarketSort,
} from '../domain/platform/publicMarket';
import { PRICE_BAND_LABEL, type PriceBand } from '../domain/platform/publicListing';
import { TRUST_GRADE_HINT, TRUST_GRADE_LABEL, TRUST_GRADES } from '../domain/platform/trustGrade';
import BuildingPlaceholder from '../components/platform/BuildingPlaceholder';
import TrustGradeBadge from '../components/platform/TrustGradeBadge';
import '../platform.css';
import '../public-listing.css';

/*
 * Public market /p (2026-12-11). The buyer's front door: every published listing, no login, anon key only.
 * Cards come from the published allowlist snapshot, so a buyer sees here exactly what /p/<public id> shows.
 */
export default function PublicMarketPage() {
  const [rows, setRows] = useState<MarketListing[] | null>(null);
  const [error, setError] = useState('');
  const [filters, setFilters] = useState<MarketFilters>(DEFAULT_MARKET_FILTERS);
  const set = <K extends keyof MarketFilters>(key: K, value: MarketFilters[K]) => setFilters((current) => ({ ...current, [key]: value }));

  useEffect(() => {
    let active = true;
    document.title = 'DA:ON 검증 매물 · 근거가 확인된 건물';
    publicListingStore.listPublished()
      .then((records) => { if (active) setRows(publicMarketPool(records.map((record) => ({ publicId: record.publicId, snapshot: record.snapshot, publishedAt: record.publishedAt })))); })
      .catch(() => { if (active) { setRows([]); setError('매물 목록을 불러오지 못했습니다. 잠시 후 다시 열어 주세요.'); } });
    return () => { active = false; };
  }, []);

  const pool = useMemo(() => rows ?? [], [rows]);
  const uses = useMemo(() => marketUses(pool), [pool]);
  const shown = useMemo(() => filterMarket(pool, filters), [pool, filters]);
  const filtered = JSON.stringify(filters) !== JSON.stringify(DEFAULT_MARKET_FILTERS);

  return <div className="public-shell">
    <header className="public-topbar">
      <Link className="public-brand" to="/p"><i>D</i><span><b>DA:ON</b><small>근거가 확인된 건물 매물</small></span></Link>
      <span className="public-topbar-note"><VerifiedUserOutlined /><span>값마다 공적서류 근거를 표시합니다</span></span>
    </header>
    <main className="public-content market-content">
      <section className="market-hero" aria-label="소개">
        <p className="eyebrow">상업용 건물 · 꼬마빌딩 매매</p>
        <h1>숫자마다 근거가 붙은 건물 매물</h1>
        <p>면적·용도·준공 같은 값마다 어떤 공적서류로 확인했는지 보여 드립니다. 신뢰 등급(A~D)은 서류와 담당 중개사 확인만으로 계산합니다.</p>
        <ul className="market-grade-legend" aria-label="신뢰 등급 뜻">{TRUST_GRADES.map((grade) => <li key={grade} className={`grade-${grade}`} title={TRUST_GRADE_HINT[grade]}><b>{grade}</b><span>{TRUST_GRADE_LABEL[grade]}</span></li>)}</ul>
      </section>

      <section className="panel market-filters" aria-label="매물 찾기">
        <TextField size="small" className="market-search" value={filters.q} placeholder="지역·용도로 찾기 (예: 서초구)"
          onChange={(event) => set('q', event.target.value.slice(0, 60))} inputProps={{ 'aria-label': '지역·용도 검색', 'data-testid': 'market-search' }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchRounded fontSize="small" /></InputAdornment> }} />
        <div className="market-toolbar">
          <Select size="small" value={filters.grade} onChange={(event) => set('grade', event.target.value as MarketGrade)} aria-label="신뢰 등급" data-testid="market-grade">{(Object.keys(MARKET_GRADE_LABEL) as MarketGrade[]).map((value) => <MenuItem key={value} value={value}>{MARKET_GRADE_LABEL[value]}</MenuItem>)}</Select>
          <Select size="small" value={filters.use} onChange={(event) => set('use', event.target.value)} aria-label="주용도"><MenuItem value="전체">주용도 전체</MenuItem>{uses.map((value) => <MenuItem key={value} value={value}>{value}</MenuItem>)}</Select>
          <Select size="small" value={filters.band} onChange={(event) => set('band', event.target.value as PriceBand)} aria-label="가격대">{(Object.keys(PRICE_BAND_LABEL) as PriceBand[]).map((value) => <MenuItem key={value} value={value}>{PRICE_BAND_LABEL[value]}</MenuItem>)}</Select>
          <Select size="small" value={filters.sort} onChange={(event) => set('sort', event.target.value as MarketSort)} aria-label="정렬">{(Object.keys(MARKET_SORT_LABEL) as MarketSort[]).map((value) => <MenuItem key={value} value={value}>{MARKET_SORT_LABEL[value]}</MenuItem>)}</Select>
        </div>
      </section>

      <p className="explore-count market-count" role="status">{rows ? `공개 매물 ${shown.length}건${filtered && shown.length !== pool.length ? ` / 전체 ${pool.length}건` : ''}` : ''}</p>
      {rows === null && <div className="public-empty"><CircularProgress /></div>}
      {rows !== null && !pool.length && <div className="public-empty market-empty">
        <h1>{error ? '목록을 불러오지 못했습니다' : '지금 공개된 매물이 없습니다'}</h1>
        <p>{error || '담당 중개사가 공적서류와 값을 확인한 매물만 이곳에 올라옵니다. 곧 첫 매물을 공개합니다.'}</p>
      </div>}
      {rows !== null && pool.length > 0 && !shown.length && <p className="home-empty">조건에 맞는 매물이 없습니다. 등급·가격 조건을 넓혀 보세요. <button type="button" className="market-reset" onClick={() => setFilters(DEFAULT_MARKET_FILTERS)}>조건 지우기</button></p>}
      <ul className="explore-cards market-cards">{shown.map((row) => {
        const card = row.snapshot;
        const perPyeong = marketPerPyeongManwon(card);
        const official = card.grade?.criteria.find((item) => item.key === 'official');
        return <li key={row.publicId}>
          <Link to={`/p/${encodeURIComponent(row.publicId)}`} className="explore-card">
            <span className="explore-card-visual">{card.photo ? <img src={card.photo} alt="" loading="lazy" /> : <BuildingPlaceholder compact note={card.photoNote} />}</span>
            <span className="explore-card-body">
              <span className="explore-card-top"><TrustGradeBadge grade={card.grade} />{card.tradeType && <em className="market-trade">{card.tradeType}</em>}</span>
              <strong>{card.title}</strong>
              <span className="explore-card-price">{card.priceText}</span>
              <span className="explore-card-facts">{card.landAreaPyeong > 0 ? `대지 ${card.landAreaPyeong.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}평` : '대지 확인 중'}{perPyeong > 0 && <> · 평당 {perPyeong.toLocaleString('ko-KR')}만 원 <i>계산값</i></>}</span>
              {official && <span className={`explore-card-proof ${official.met ? 'met' : ''}`}><span>필수 공적서류 공식확인 <b>{official.value}</b></span></span>}
              {row.publishedAt && <span className="market-published">{row.publishedAt.slice(0, 10)} 게시</span>}
            </span>
            <ChevronRightRounded className="explore-card-arrow" />
          </Link>
        </li>;
      })}</ul>
    </main>
    <footer className="public-footer">
      DA:ON은 자료실에 실제로 있는 공적서류와 담당자가 확인한 값만 &lsquo;공식확인&rsquo;으로 표시합니다. 평당가는 매매가를 대지면적으로 나눈 계산값이며,
      사진이 없는 매물의 그림은 실제 건물이 아닌 일러스트입니다. 계약 전에는 권리관계와 현장을 다시 확인해야 합니다.
      <span className="public-source-line"> 공공데이터 출처: 국토교통부(건축HUB 건축물대장·건물에너지정보, 실거래가 공개시스템), 국토교통부 브이월드(토지정보). 값은 수집 시점 기준입니다.</span>
      <span className="market-staff-link"> 중개사이신가요? <a href="/">업무 공간 로그인</a></span>
    </footer>
  </div>;
}
