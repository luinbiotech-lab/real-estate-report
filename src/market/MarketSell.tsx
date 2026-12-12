import { useEffect } from 'react';
import MarketLayout from './MarketLayout';
import { useMarketListings } from './useMarketListings';

const STEPS: Array<[string, string]> = [
  ['주소 입력', '도로명이나 지번 주소만 넣으면 됩니다.'],
  ['공적자료 정리', '건축물대장·토지 정보·실거래 후보를 먼저 모아 드립니다.'],
  ['서류 확인', '담당 중개사가 등기·대장 원본과 값을 하나씩 대조합니다.'],
  ['검증 매물 공개', '공개할 값과 주소 수준을 매도인과 정한 뒤 올립니다.'],
];

/** Seller entrance (2026-12-11 시안). Submission opens after the owner-submission table is approved (운영 DB 게이트). */
export default function MarketSell() {
  const { demo } = useMarketListings();
  useEffect(() => { document.title = 'DA:ON · 내 건물 맡기기'; }, []);
  return <MarketLayout demo={demo}>
    <section className="mk-sell-page">
      <p className="mk-eyebrow">매도인</p>
      <h1>내 건물, 근거부터 정리해서<br />제값에 소개합니다</h1>
      <ol className="mk-steps">{STEPS.map(([title, body], index) => <li key={title}><span>{index + 1}</span><div><h3>{title}</h3><p>{body}</p></div></li>)}</ol>
      <div className="mk-sell-box">
        <label htmlFor="mk-sell-address">건물 주소</label>
        <div><input id="mk-sell-address" placeholder="예: 서울 서초구 동광로" disabled /><button type="button" disabled>접수 준비 중</button></div>
        <p>접수 기능은 곧 열립니다. 지금은 담당 중개사에게 직접 문의해 주세요.</p>
      </div>
    </section>
  </MarketLayout>;
}
