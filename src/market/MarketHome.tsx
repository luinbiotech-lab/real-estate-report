import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowForwardRounded, DescriptionOutlined, FactCheckOutlined, SearchRounded, VerifiedOutlined } from '@mui/icons-material';
import MarketLayout from './MarketLayout';
import ListingCard from './ListingCard';
import { useMarketListings } from './useMarketListings';
import { filterMarket, DEFAULT_MARKET_FILTERS } from '../domain/platform/publicMarket';

const QUICK = ['강남구', '서초구', '성동구', '용산구', '마포구', '송파구'];

export default function MarketHome() {
  const { rows, demo } = useMarketListings();
  const [q, setQ] = useState('');
  const navigate = useNavigate();
  const go = (query: string) => navigate(`/p/search?${new URLSearchParams({ ...(query ? { q: query } : {}), ...(demo ? { demo: '1' } : {}) })}`);
  useEffect(() => { document.title = 'DA:ON · 근거가 확인된 건물 매물'; }, []);
  const latest = filterMarket(rows ?? [], { ...DEFAULT_MARKET_FILTERS, sort: 'recent' }).slice(0, 3);
  const officialAll = (rows ?? []).filter((row) => row.snapshot.grade?.criteria.find((c) => c.key === 'official')?.met).length;

  return <MarketLayout demo={demo}>
    <section className="mk-hero">
      <div className="mk-hero-inner">
        <p className="mk-eyebrow">상업용 건물 · 꼬마빌딩 매매</p>
        <h1>숫자마다 근거가 붙은<br />건물만 보여 드립니다</h1>
        <p className="mk-hero-lead">면적·용도·준공연도 하나하나에 어떤 공적서류로 확인했는지 표시합니다. 확인되지 않은 값은 확인 중이라고 씁니다.</p>
        <form className="mk-search" role="search" onSubmit={(event) => { event.preventDefault(); go(q.trim()); }}>
          <SearchRounded aria-hidden="true" />
          <input value={q} onChange={(event) => setQ(event.target.value.slice(0, 60))} placeholder="지역이나 용도로 찾기" aria-label="지역·용도 검색" />
          <button type="submit">찾기</button>
        </form>
        <div className="mk-quick" aria-label="빠른 지역">{QUICK.map((gu) => <button key={gu} type="button" onClick={() => go(gu)}>{gu}</button>)}</div>
      </div>
      <dl className="mk-hero-stats">
        <div><dt>공개 매물</dt><dd>{rows ? `${rows.length}건` : '–'}</dd></div>
        <div><dt>서류 4종 확인</dt><dd>{rows ? `${officialAll}건` : '–'}</dd></div>
        <div><dt>매수자 이용료</dt><dd>무료</dd></div>
      </dl>
    </section>

    <section className="mk-section">
      <div className="mk-section-head"><h2>새로 공개된 매물</h2><button type="button" className="mk-link" onClick={() => go('')}>전체 보기 <ArrowForwardRounded /></button></div>
      {rows && rows.length === 0 && <p className="mk-empty">아직 공개된 매물이 없습니다. 담당 중개사가 서류와 값을 확인한 매물부터 올라옵니다.</p>}
      <div className="mk-card-row">{latest.map((row) => <ListingCard key={row.publicId} row={row} demo={demo} />)}</div>
    </section>

    <section className="mk-section mk-why">
      <h2>다온은 이렇게 다릅니다</h2>
      <div className="mk-why-grid">
        <article><VerifiedOutlined /><h3>값마다 근거</h3><p>대지면적은 토지대장, 연면적은 건축물대장처럼 값마다 확인한 서류와 날짜를 붙입니다.</p></article>
        <article><FactCheckOutlined /><h3>매수 전 확인표</h3><p>공적서류 4종을 확보했는지, 아직 확인 중인 값은 무엇인지 매물마다 그대로 보여 드립니다.</p></article>
        <article><DescriptionOutlined /><h3>전문 보고서</h3><p>1쪽 요약은 바로 보고, 상세 투자 보고서와 서류는 열람 신청 후 담당 중개사가 열어 드립니다.</p></article>
      </div>
    </section>

    <section className="mk-section mk-sell">
      <div><h2>건물을 팔 계획이 있으신가요?</h2><p>주소만 넣으면 공적자료를 먼저 정리해 드리고, 담당 중개사가 서류를 확인해 검증 매물로 올립니다.</p></div>
      <button type="button" className="mk-cta" onClick={() => navigate(`/p/sell${demo ? '?demo=1' : ''}`)}>내 건물 맡기기 <ArrowForwardRounded /></button>
    </section>
  </MarketLayout>;
}
