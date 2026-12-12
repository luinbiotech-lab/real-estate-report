import { Link } from 'react-router-dom';
import type { MarketListing } from '../domain/platform/publicMarket';
import { marketPerPyeongManwon } from '../domain/platform/publicMarket';
import BuildingPlaceholder from '../components/platform/BuildingPlaceholder';
import { eokShort } from './format';

export default function ListingCard({ row, demo, active = false, onHover }: { row: MarketListing; demo?: boolean; active?: boolean; onHover?: (id: string | null) => void }) {
  const card = row.snapshot;
  const perPyeong = marketPerPyeongManwon(card);
  const official = card.grade?.criteria.find((item) => item.key === 'official');
  const floor = card.facts.find((fact) => fact.key === 'totalFloorArea');
  const year = card.facts.find((fact) => fact.key === 'completionDate');
  const href = demo ? `/p/search?demo=1` : `/p/${encodeURIComponent(row.publicId)}`;
  return <Link to={href} className={`mk-card ${active ? 'is-active' : ''}`} data-id={row.publicId}
    onMouseEnter={() => onHover?.(row.publicId)} onMouseLeave={() => onHover?.(null)} onFocus={() => onHover?.(row.publicId)} onBlur={() => onHover?.(null)}>
    <span className="mk-card-visual">
      {card.photo ? <img src={card.photo} alt="" loading="lazy" /> : <BuildingPlaceholder compact note={card.photoNote} />}
      {card.grade && <span className={`mk-grade mk-grade-${card.grade.grade}`} title={card.grade.hint}><b>{card.grade.grade}</b>{card.grade.label}</span>}
    </span>
    <span className="mk-card-body">
      <span className="mk-card-price">{eokShort(card.salePrice) || '가격 확인 중'}<small>{card.tradeType}</small></span>
      <span className="mk-card-title">{card.place}</span>
      <span className="mk-card-use">{card.mainUse}</span>
      <span className="mk-card-stats">
        {card.landAreaPyeong > 0 && <span><i>대지</i>{card.landAreaPyeong.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}평</span>}
        {floor && <span><i>연면적</i>{floor.value}</span>}
        {year && <span><i>준공</i>{year.value}</span>}
      </span>
      <span className="mk-card-foot">
        {perPyeong > 0 && <span>평당 {perPyeong.toLocaleString('ko-KR')}만 원 <em>계산</em></span>}
        {official && <span className={`mk-proof ${official.met ? 'met' : ''}`}>공적서류 {official.value}</span>}
      </span>
    </span>
  </Link>;
}
