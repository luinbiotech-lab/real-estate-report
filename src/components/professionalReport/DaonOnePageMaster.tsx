import type { ReactNode } from 'react';
import { DaonLogoImage } from '../brand/DaonLogoImage';
import { shortOrFirstLine } from '../../domain/professionalReport/reportDisplayRules';
import { reportWording } from '../../domain/professionalReport/reportPurpose';
import {
  ApartmentOutlined,
  AssignmentTurnedInOutlined,
  BusinessOutlined,
  CalendarMonthOutlined,
  DescriptionOutlined,
  GroupsOutlined,
  LayersOutlined,
  LightbulbOutlined,
  LocalParkingOutlined,
  LocationOnOutlined,
  StraightenOutlined,
} from '@mui/icons-material';
import type { Property } from '../../types';
import { lines } from '../../utils/format';
import { priceLayerCells, type AchievablePriceEstimate } from '../../domain/professionalReport/priceLayerView';
import { DAON_ONE_PAGE_MASTER_TEMPLATE_ID, DAON_ONE_PAGE_MASTER_TEMPLATE_VERSION } from '../../domain/professionalReport/templateIds';
import { equalColumns } from '../../domain/professionalReport/reportLayoutFill';

// Blank-value policy (owner decision 2026-10-30): a missing value is hidden, never printed as a '확인 필요' placeholder.
// Fixed grid cells keep their slot (layout of the approved MASTER is unchanged) and list-like entries are omitted.
// Area as stored: both units when both exist; otherwise only the unit that exists (no "- (36평)" placeholder — owner
// iPhone PDF 2026-11-07).
// 2026-12-22 (G1-b rehearsal): thousands separator like the price band and the 7P (1,388.08평, not 1388.08평). Digits unchanged.
const areaNum = (v: number) => v.toLocaleString('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/\.00$/, '');
const areaPair = (sqm: number, py: number) => sqm && py ? `${areaNum(sqm)}㎡ (${areaNum(py)}평)` : sqm ? `${areaNum(sqm)}㎡` : py ? `${areaNum(py)}평` : '';
const first = (value: string, fallback: string) => lines(value)[0] || fallback;
const hasNumber = (value: number | undefined) => typeof value === 'number' && Number.isFinite(value);
const floorText = (p: Property) => {
  const basement = hasNumber(p.basementFloors) && p.basementFloors > 0 ? `지하 ${p.basementFloors}층` : '';
  const ground = hasNumber(p.groundFloors) && p.groundFloors > 0 ? `지상 ${p.groundFloors}층` : '';
  return [basement, ground].filter(Boolean).join(' / ');
};

function DaonLogo() {
  return <div className="d1-logo d1-logo-image" aria-label="DA:ON ASSET">
    <DaonLogoImage className="d1-logo-img" />
  </div>;
}

function Fact({ label, value, icon, wide = false }: { label: string; value: string; icon: ReactNode; wide?: boolean }) {
  if (!value || !value.trim()) return null;
  return <div className="d1-fact" style={wide ? { gridColumn: '1 / -1' } : undefined}>
    <b><span className="d1-fact-icon">{icon}</span><span className="d1-fact-label">{label}</span></b>
    <span className="d1-fact-value" title={value}>{value}</span>
  </div>;
}

/** Large figure with a smaller unit, as in the reference price band ("41억 5,000만원"). */
function PriceFigure({ value }: { value: string }) {
  const match = value.match(/^(.*?)(\s*만?\s*원)$/);
  if (!match) return <strong title={value}>{value}</strong>;
  return <strong title={value}>{match[1]}<small className="d1-price-unit">{match[2].replace(/\s+/g, '')}</small></strong>;
}

interface BandCell { key: string; label: string; value: string; note: string; unit?: 'total' | 'per_pyeong' }

export function DaonOnePageMaster({ property: p, priceEstimate = null }: { property: Property; priceEstimate?: AchievablePriceEstimate | null }) {
  const wording = reportWording(p.reportPurpose);
  const points = [...lines(p.features), ...lines(p.investmentPoints)].filter(Boolean).slice(0, 7);
  const officialParking = hasNumber(p.parkingOfficial)
    ? `${p.parkingOfficial}대`
    // Legacy parkingSpaces starts at 0 on every new property, so 0 there is "not entered", not "no parking".
    // A real 0 is recorded as parkingOfficial / parkingField (same rule as the 7P value policy).
    : hasNumber(p.parkingSpaces) && p.parkingSpaces > 0
      ? `${p.parkingSpaces}대 (입력값)`
      : '';
  const fieldParking = hasNumber(p.parkingField)
    ? `${p.parkingField}대 가능${p.parkingFieldNote ? ` · ${p.parkingFieldNote}` : ' · 현장 이용 기준'}`
    : '';
  const parking = hasNumber(p.parkingField)
    ? `${p.parkingField}대 가능*`
    : hasNumber(p.parkingOfficial)
      ? `${p.parkingOfficial}대`
      : hasNumber(p.parkingSpaces) && p.parkingSpaces > 0
        ? `${p.parkingSpaces}대`
        : '';
  const parkingNote = hasNumber(p.parkingField) ? `* ${p.parkingFieldNote || '현장 이용 기준'}` : '';
  const heroHeadline = shortOrFirstLine(p.shortHeadline, p.investmentPoints, first(p.features, '입지와 활용가치를 함께 검토하는 자산'));
  // Broker-checked short labels win; otherwise the stored first line is printed as written (owner decision 2026-11-04).
  const occupancySummary = shortOrFirstLine(p.shortOccupancyLabel, p.occupancyStatus);
  const roadSummary = shortOrFirstLine(p.shortRoadLabel, p.roadCondition);
  const roadAddress = p.address ? p.address.split(' ').slice(-2).join(' ') : '';
  const highlightItems = [
    { text: roadSummary, icon: <LocationOnOutlined /> },
    { text: occupancySummary, icon: <GroupsOutlined /> },
    { text: shortOrFirstLine(p.shortUseLabel, p.recommendedUse), icon: <ApartmentOutlined /> },
    { text: shortOrFirstLine(p.shortDevelopmentLabel, p.developmentPlan), icon: <DescriptionOutlined /> },
  ];

  // Mixed blank policy (owner decision 2026-10-31): present items move forward and each row is re-divided among them,
  // so a hidden value never leaves an empty slot. Core values (price, address, areas, use, zoning) are mandatory upstream.
  // Price layers (owner decision 2026-11-02, 안 B): 매도 희망가 · 공시지가 기준 토지가액 · 주변 실거래 토지 평당 · 거래가능가격.
  // Only present layers are drawn and the band is re-divided among them (no empty cell). The asking price keeps the
  // reference band's full figure ("41억 5,000만원"); each cell carries its basis line (입력값·계산값·후보·추정).
  const layerCells: BandCell[] = priceLayerCells(p, priceEstimate).map((cell) => ({
    key: cell.key, label: cell.label, value: cell.value, unit: cell.unit,
    // Basis line; the land unit-price cell also says it is not a total (루인 review on #43).
    note: cell.unit === 'per_pyeong' ? `${cell.badge} · 총액 아님` : cell.badge === '입력값' ? cell.sub : cell.badge,
  }));
  // Fewer than two price layers (e.g. an analysis report with no asking price and no estimate): stored area facts lead
  // the band so it does not shrink to one lonely cell (multi-model review 2026-11-05). Price layers are never dropped.
  const pyeong = (v?: number) => v && v > 0 ? `${v.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}평` : '';
  const areaCells: BandCell[] = ([['land', '대지면적', pyeong(p.landAreaPyeong)], ['gross', '연면적', pyeong(p.totalFloorAreaPyeong)]] as Array<[string, string, string]>)
    .filter(([, , value]) => value).map(([key, label, value]) => ({ key, label, value, note: '' }));
  const priceCells: BandCell[] = layerCells.length >= 2 ? layerCells : [...areaCells, ...layerCells];
  const statusCells = [
    occupancySummary && <div key="occupancy"><AssignmentTurnedInOutlined className="d1-status-icon" /><b>{occupancySummary}</b></div>,
    roadSummary && <div key="road"><LocationOnOutlined className="d1-status-icon" /><b>{roadSummary}</b></div>,
    parking && <div key="parking"><LocalParkingOutlined className="d1-status-icon" /><b>{parking}</b>{parkingNote && <small>{parkingNote}</small>}</div>,
  ].filter(Boolean);
  const presentHighlights = highlightItems.filter((item) => item.text);
  // The 12 fact slots stay as written (MASTER guard); hidden ones collapse and, when an odd number remain, the last
  // present fact spans the full row so the grid never ends with an empty half-cell.
  const factValues: Array<[string, string]> = [
    ['주소', p.address || ''], ['주용도', p.mainUse || ''], ['토지면적', areaPair(p.landAreaSqm, p.landAreaPyeong)], ['용도지역', p.zoning || ''],
    ['지목', p.landCategory || ''], ['사용승인일', p.completionDate || ''], ['연면적', areaPair(p.totalFloorAreaSqm, p.totalFloorAreaPyeong)],
    ['건축면적', p.buildingAreaPyeong ? `${areaNum(p.buildingAreaPyeong)}평` : ''], ['규모', floorText(p)], ['공부상 주차', officialParking],
    ['현장 주차', fieldParking], ['현재 이용·명도', occupancySummary],
  ];
  const presentFactLabels = factValues.filter(([, value]) => value && value.trim()).map(([label]) => label);
  const wideFact = presentFactLabels.length % 2 === 1 ? presentFactLabels[presentFactLabels.length - 1] : '';
  // 2026-12-23 개선 시안(루치오 승인 전, 미병합): 사진이 없으면 회색 빈 칸 대신 이미 입력된 공공자료 요약을 크게 보여 준다.
  // 값은 Property에 있는 것만 쓰고 새로 만들지 않는다(없으면 예전 '대표 외관사진 · 데이터 미연결' 그대로).
  const heroInfo = ([
    ['위치', [p.address, p.detailAddress].filter(Boolean).join(' ')],
    ['교통', [p.nearbyStation, p.stationDistance].filter(Boolean).join(' · ')],
    ['용도지역', p.zoning || ''],
    ['도로', roadSummary],
  ] as Array<[string, string]>).filter(([, value]) => value && value.trim());
  // 값 없는 입지 카드는 빈 도식만 남기지 않고 숨기며, 남은 카드가 줄을 나눠 쓴다(빈칸 숨김 규칙과 같은 방식).
  const miniCards = [
    (roadAddress || p.roadCondition) && <article key="road"><b>ROAD ACCESS</b><div className="d1-road-diagram"><i/><span>본건</span></div>{roadAddress && <p>{roadAddress} · 주요 도로 연결</p>}{p.roadCondition && <small>{p.roadCondition}</small>}</article>,
    (p.nearbyStation || p.stationDistance) && <article key="transit"><b>TRANSIT</b><div className="d1-transit-diagram"><i/><i/></div>{p.nearbyStation && <p>{p.nearbyStation}</p>}{p.stationDistance && <small>{p.stationDistance}</small>}</article>,
    first(p.locationAnalysis, '') && <article key="network"><b>LIVING NETWORK</b><div className="d1-network"><span>주거</span><span>본건</span><span>상권</span></div><p>{first(p.locationAnalysis, '')}</p></article>,
  ].filter(Boolean);

  return <div className="daon-one-page-master" data-template-id={DAON_ONE_PAGE_MASTER_TEMPLATE_ID} data-template-version={DAON_ONE_PAGE_MASTER_TEMPLATE_VERSION}>
    <article className={`d1-sheet${presentHighlights.length ? '' : ' d1-sheet-no-highlight'}${priceCells.length ? '' : ' d1-sheet-no-price'}`}>
      <header className="d1-header">
        <div className="d1-head-copy">
          <small>가치를 보는 안목, 새로운 가능성을 만듭니다.</small>
          <h1 className={`${wording.titlePrefix} | ${p.name}`.length > 22 ? 'd1-title-long' : undefined}>{wording.titlePrefix} | {p.name}</h1>
          <p>{p.address}{p.detailAddress ? ` ${p.detailAddress}` : ''}</p>
        </div>
        <DaonLogo />
        <div className="d1-tagline">More Than Real Estate<br/>A Better Tomorrow</div>
      </header>

      {priceCells.length > 0 && <section className={`d1-price-band d1-price-band-layers d1-price-band-${priceCells.length}`} style={{ gridTemplateColumns: equalColumns(priceCells.length, 'minmax(0,1fr)') }} data-testid="d1-price-layers">
        {priceCells.map((cell) => <div key={cell.key} data-price-layer={cell.key} data-price-unit={cell.unit} data-long={cell.value.length > 13 ? 'true' : undefined}><small>{cell.label}</small><PriceFigure value={cell.value} />{cell.note && <em>{cell.note}</em>}</div>)}
      </section>}

      <section className="d1-status-strip" style={{ gridTemplateColumns: statusCells.length ? `${equalColumns(statusCells.length, 'minmax(0,1fr)')} 32mm` : '1fr' }}>
        {statusCells}
        <span>PRIME LOCATION<br/>VALUABLE ASSET</span>
      </section>

      <section className={`d1-main-grid${points.length ? '' : ' d1-main-grid-solo'}`}>
        <div className="d1-left">
          <div className="d1-hero">
            {p.mainImage ? <img src={p.mainImage} alt={`${p.name} 대표 외관`} /> : heroInfo.length ? <div className="d1-empty d1-hero-info" data-testid="d1-hero-info"><small className="d1-hero-info-tag">외관 사진 준비 중 · 입력된 공공자료 요약</small><dl>{heroInfo.map(([label, value]) => <div key={label}><dt>{label}</dt><dd title={value}>{value}</dd></div>)}</dl></div> : <div className="d1-empty">대표 외관사진<br/><small>데이터 미연결</small></div>}
            <div className="d1-hero-copy">
              <h2>{heroHeadline}</h2>
              <p>DA:ON ASSET<br/>{wording.heroTag}</p>
            </div>
          </div>
          <div className="d1-facts-grid">
            <Fact icon={<LocationOnOutlined />} label="주소" value={p.address || ''} wide={wideFact === '주소'} />
            <Fact icon={<BusinessOutlined />} label="주용도" value={p.mainUse || ''} wide={wideFact === '주용도'} />
            <Fact icon={<StraightenOutlined />} label="토지면적" value={areaPair(p.landAreaSqm, p.landAreaPyeong)} wide={wideFact === '토지면적'} />
            <Fact icon={<LayersOutlined />} label="용도지역" value={p.zoning || ''} wide={wideFact === '용도지역'} />
            <Fact icon={<DescriptionOutlined />} label="지목" value={p.landCategory || ''} wide={wideFact === '지목'} />
            <Fact icon={<CalendarMonthOutlined />} label="사용승인일" value={p.completionDate || ''} wide={wideFact === '사용승인일'} />
            <Fact icon={<StraightenOutlined />} label="연면적" value={areaPair(p.totalFloorAreaSqm, p.totalFloorAreaPyeong)} wide={wideFact === '연면적'} />
            <Fact icon={<ApartmentOutlined />} label="건축면적" value={p.buildingAreaPyeong ? `${areaNum(p.buildingAreaPyeong)}평` : ''} wide={wideFact === '건축면적'} />
            <Fact icon={<ApartmentOutlined />} label="규모" value={floorText(p)} wide={wideFact === '규모'} />
            <Fact icon={<LocalParkingOutlined />} label="공부상 주차" value={officialParking} wide={wideFact === '공부상 주차'} />
            <Fact icon={<LocalParkingOutlined />} label="현장 주차" value={fieldParking} wide={wideFact === '현장 주차'} />
            <Fact icon={<AssignmentTurnedInOutlined />} label="현재 이용·명도" value={occupancySummary} wide={wideFact === '현재 이용·명도'} />
          </div>
        </div>

        {/* 2026-12-04 (루인 review of PR #83, option A): the 1P is the externally distributed sheet. A stored NAVER static map
            was cropped (object-fit cover + caption) so its logo/copyright disappeared, and commercial PDF use of the map is
            not yet confirmed. Until both are settled in a separate PR, the 1P never prints mapImage and always uses the
            no-map layout (the layout 루치오 approved on 12/2). The detail report map (contain, logo visible) is unchanged. */}
        <div className="d1-right d1-right-no-map">
          {/* No points entered: the section is hidden like other blank fields (the pre-print blank-field popup already lists
              '핵심 투자포인트'); an empty titled box is not printed. */}
          {points.length > 0 && <section className="d1-points">
            <div className="d1-section-title"><b>핵심 포인트</b><small>KEY INVESTMENT HIGHLIGHTS</small></div>
            <ol>{points.map((point, index) => <li key={`${point}-${index}`}><span>✓</span><b title={point}>{point}</b></li>)}</ol>
          </section>}
        </div>
      </section>

      {miniCards.length > 0 && <section className="d1-mini-grid" style={{ gridTemplateColumns: equalColumns(miniCards.length, 'minmax(0,1fr)') }}>{miniCards}</section>}

      {presentHighlights.length > 0 && <section className="d1-highlight-strip" style={{ gridTemplateColumns: equalColumns(presentHighlights.length) }}>
        {presentHighlights.map((item, index) => <div key={`${item.text}-${index}`}><span className="d1-highlight-icon">{item.icon}</span><b>{item.text}</b></div>)}
      </section>}

      <section className="d1-use"><strong><LightbulbOutlined /><span>활용 제안</span></strong><p>{lines(p.recommendedUse).join(' · ') || '활용 방향은 현장 및 인허가 검토 후 확정합니다.'}</p></section>

      <footer className="d1-footer">
        <DaonLogo />
        <div className="d1-contact"><strong>{p.managerName || '김은미 대표 / 공인중개사'}</strong><span>M&nbsp; {p.managerPhone || '010 9953 1270'} &nbsp;&nbsp; E&nbsp; {p.managerEmail || 'daonasset.korea@gmail.com'}</span></div>
        <div className="d1-footer-note">REAL ESTATE<br/>CREATES<br/>A BETTER TOMORROW<small>{wording.footerNote}</small></div>
      </footer>
    </article>
  </div>;
}
