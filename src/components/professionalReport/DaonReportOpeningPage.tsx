import type { ProfessionalReportViewModel } from '../../domain/professionalReport/types';
import { reportFrameCopy, reportPurposeOf, reportWording } from '../../domain/professionalReport/reportPurpose';
import { DaonLogoImage } from '../brand/DaonLogoImage';
import { koreaDateLabel } from '../../domain/professionalReport/reportDisplayRules';

const display = (value: { value: unknown; display: string }, fallback = '') =>
  value.value === null || value.value === '' ? fallback : value.display;

/*
 * Detail-report cover (owner decision 2026-11-05: "the cover stays simple, no photos or content; emphasise the company").
 * Revision 2026-11-05 22:30 (owner: "white property name on a full navy page stands out too much; check it matches the
 * body design"): the cover now uses the body's own vocabulary instead of a full-bleed navy page — a navy brand panel
 * with the gold rule (an enlarged version of the content-page title band) carrying the company logo, a white body with
 * navy/gold type like the content pages, and the navy foot bar of the closing page. The property name is navy at a
 * moderate size on white. Blank values are omitted. The content pages follow.
 */
export function DaonReportOpeningPage({ model }: { model: ProfessionalReportViewModel }) {
  const name = display(model.identity.name, '');
  const address = [display(model.identity.address, ''), display(model.identity.detailAddress, '')].filter(Boolean).join(' ');
  const company = display(model.identity.companyName, '') || 'DA:ON ASSET';
  const author = display(model.identity.managerName, '');
  // Korean calendar date of the snapshot, same in every viewer time zone (루인 review on #56).
  const issued = koreaDateLabel(model.generated.generatedAt);
  const title = reportWording(model.identity.reportPurpose?.value).reportTitle;
  const facts = ([['소재지', address], ['작성', [author, company].filter(Boolean).join(' · ')], ['발행일', issued]] as Array<[string, string]>)
    .filter(([, value]) => value && value.trim());
  // 2026-12-16 루치오 "표지 디자인이 필요해": the key numbers a buyer looks for first sit on the cover (only stored values;
  // blanks are omitted), still without photos (2026-11-05 decision: the cover emphasises the company).
  const keyFigures = ([
    [reportPurposeOf(model.identity.reportPurpose?.value) === 'analysis' ? '매매가' : '희망매매가', display(model.pricing.salePrice, '')],
    ['대지면적', [display(model.land.landAreaSqm, ''), display(model.land.landAreaPyeong, '')].filter(Boolean).join(' · ')],
    ['연면적', [display(model.building.totalFloorAreaSqm, ''), display(model.building.totalFloorAreaPyeong, '')].filter(Boolean).join(' · ')],
    ['용도지역', display(model.land.zoning, '')],
  ] as Array<[string, string]>).filter(([, value]) => value && value.trim());
  return <article className="daon-frame-page daon-opening-page daon-cover-simple" data-master-page="opening">
    <header className="dcs-brand">
      <span className="dcs-ornament" aria-hidden="true" />
      <DaonLogoImage className="dcs-logo" />
      <em>REAL ESTATE PROFESSIONAL REPORT</em>
    </header>
    <div className="dcs-body">
      <div className="dcs-title">
        <small>{title}</small>
        {name && <h1>{name}</h1>}
        <i />
      </div>
      {keyFigures.length > 0 && <div className="dcs-figures" style={{ gridTemplateColumns: `repeat(${keyFigures.length}, 1fr)` }}>
        {keyFigures.map(([label, value]) => <div key={label}><small>{label}</small><b>{value}</b></div>)}
      </div>}
      {facts.length > 0 && <dl className="dcs-facts">
        {facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>}
    </div>
    {/* Rehearsal v04 item 3 (PROPOSAL): '매입 검토' only for exclusive_sale. */}
    <p className="dcs-notice">{reportFrameCopy(model.identity.reportPurpose?.value).coverNotice}</p>
    <footer className="dcs-foot"><b>{company}</b><span>고객의 가치를 먼저 생각하는 든든한 부동산 파트너</span></footer>
  </article>;
}
