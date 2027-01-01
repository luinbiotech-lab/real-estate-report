// Unit tests for the DA:ON 1P/7P display rules (루인 request on PR #46, 2026-11-05):
//  - short display labels win, otherwise the stored first line is printed verbatim (no rewriting/truncation);
//  - register coverage 0 is "unrecorded"; a calculated coverage is shown only with both areas and is always labelled.
import { readFileSync } from 'node:fs';

import { importTs } from './lib/ts-module-loader.mjs';

const fail = (message) => { throw new Error(message); };
const eq = (actual, expected, message) => { if (actual !== expected) fail(`${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); };
const rules = await importTs('src/domain/professionalReport/reportDisplayRules.ts');
const { shortOrFirstLine, coverageDisplay } = rules;

// 1. shortOrFirstLine
eq(shortOrFirstLine('국회 앞 업무용 빌딩', '첫 줄\n둘째 줄'), '국회 앞 업무용 빌딩', 'short label wins');
eq(shortOrFirstLine('  짧은 문구  ', '원문'), '짧은 문구', 'short label is trimmed');
eq(shortOrFirstLine('', '현재 소유자 직접 사용 중이며 잔금일 기준 전체 명도 협의가 가능합니다.\n둘째 줄'), '현재 소유자 직접 사용 중이며 잔금일 기준 전체 명도 협의가 가능합니다.', 'blank short label → original first line verbatim (no rewrite to 명도 가능)');
eq(shortOrFirstLine('   ', '82.5㎡ 코너 대지'), '82.5㎡ 코너 대지', 'whitespace short label → original; numbers not truncated');
eq(shortOrFirstLine(undefined, undefined, '기본 문구'), '기본 문구', 'both missing → fallback');
eq(shortOrFirstLine(null, '', ''), '', 'both empty → empty (row omitted by caller)');
eq(shortOrFirstLine(undefined, '\n\n둘째 줄만 있음'), '둘째 줄만 있음', 'leading blank lines skipped');

// 1b. ROAD ACCESS cell (2026-12-28): address only, no half-cut bracket, and no road claim without a stored road condition.
eq(rules.roadCellAddress('서울특별시 종로구 난계로 233'), '난계로 233', 'last two parts of the address');
eq(rules.roadCellAddress('서울특별시 종로구 난계로 233 (숭인동)'), '난계로 233', 'bracketed dong dropped');
eq(rules.roadCellAddress('서울 예시구 예시로 1 (시연용 가상 주소)'), '예시로 1', 'bracketed note with spaces is not cut in half');
eq(rules.roadCellAddress('서울 예시구 예시로 1 (시연용 가상'), '예시로 1', 'unclosed bracket dropped');
eq(rules.roadCellAddress('(가상 주소)'), '', 'only a note → empty');
for (const [input, want] of [
  ['서울특별시 종로구 난계로 233, 3층 (숭인동)', '난계로 233'], ['서울특별시 종로구 난계로 233 동대문빌딩', '난계로 233'],
  ['서울 종로구 난계로 233 (숭인동 (구관))', '난계로 233'], ['서울 종로구 난계로 233,(숭인동)', '난계로 233'], ['서울 종로구 난계로 233（숭인동）', '난계로 233'],
  ['서울 서초구 방배로42길 17-23, 101동 1203호', '방배로42길 17-23'], ['서울 강남구 테헤란로 10길 5', '테헤란로 10길 5'], ['서울 중구 세종대로 지하 101', '세종대로 지하 101'],
  ['서울 서초구 방배동 815-11 외 2필지', '방배동 815-11'], ['서울 종로구 숭인동 산 1-2', '숭인동 산 1-2'], ['서울 종로구 종로1가 24', '종로1가 24'],
  ['서울 서초구 방배동 815-11번지 상가 101', '방배동 815-11'], ['서울 서초구 방배동 815-11번지 일대', '방배동 815-11'], ['서울 종로구 종로 5가 24', '종로 5가 24'],
  ['경기 양평군 양서면 양수리 123', '양수리 123'], ['서울 종로구 숭인동', '종로구 숭인동'],
  ['서울 서초구 방배동 815번지 11호', '방배동 815번지 11호'], ['서울 서초구 방배동 815번지11호 2층', '방배동 815번지11호'], ['서울 서초구 방배동 815번지', '방배동 815'], ['서울 서초구 방배동 815번지 11', '방배동 815번지 11'], ['서울 서초구 방배동 815번지 3층', '방배동 815'],
  ['서울 종로구 숭인동 1-2외 3필지', '숭인동 1-2'], ['서울 성동구 성수동 2가 280-1', '성수동 2가 280-1'],
  ['경기 성남시 분당구 판교역로 235-1번길 3', '판교역로 235-1번길 3'], ['서울 종로구 난계로 233; 2층', '난계로 233'],
]) eq(rules.roadCellAddress(input), want, `road cell address: ${input}`);
eq(rules.roadCellAddress(undefined), '', 'missing address → empty');
{
  const onePage = readFileSync('src/components/professionalReport/DaonOnePageMaster.tsx', 'utf8');
  if (!onePage.includes('const roadAddress = roadCellAddress(p.address);')) fail('1P road cell must use roadCellAddress');
  if (!onePage.includes('const hasTransit = !isBlankText(p.nearbyStation) || !isBlankText(p.stationDistance);') || !onePage.includes('{hasTransit && <article><b>TRANSIT</b>')) fail('1P TRANSIT cell must be printed only with station data');
  if (onePage.includes('주요 도로 연결')) fail('1P must not print a fixed road-access claim');
  if (!onePage.includes('{roadAddress && <p>{roadAddress}</p>}{p.roadCondition && <small>{p.roadCondition}</small>}')) fail('1P road cell prints the address and the stored road condition only');
}

// 2. coverageDisplay
const reg = coverageDisplay(57.0, '57%', 61.8, 360);
eq(reg?.label, '건폐율', 'register value keeps register label'); eq(reg?.value, '57%', 'register display printed as given'); eq(reg?.calculated, false, 'register value is not calculated');
const calc = coverageDisplay(0, '0%', 24.8, 50.85);
eq(calc?.label, '단순 건폐율', 'register 0 + both areas → calculated label'); eq(calc?.value, '약 48.8%', 'calculated value = building ÷ land, 1 decimal, 약 prefix'); eq(calc?.calculated, true, 'flagged calculated');
eq(coverageDisplay(0, '0%', 0, 50.85), null, 'register 0 + no building area → omitted (never 0%)');
eq(coverageDisplay(0, '0%', 24.8, 0), null, 'register 0 + no land area → omitted');
eq(coverageDisplay(null, '', 24.8, undefined), null, 'missing values → omitted');
// 2b. Calculated FAR (owner sample review 2026-11-11): Bangbae 815-11 floors B1 103.14 + 1F 40.99×2 + 2F 81.98 + 3F 81.98
// = 349.08 (register total) → above ground 245.94 / 168.1 = 146.3%.
const bbFloors = [{ floor: 'B1', areaSqm: 103.14 }, { floor: '1F', areaSqm: 40.99 }, { floor: '1F', areaSqm: 40.99 }, { floor: '2F', areaSqm: 81.98 }, { floor: '3F', areaSqm: 81.98 }];
eq(JSON.stringify(rules.floorAreaRatioDisplay(0, '', bbFloors, 349.08, 168.1)), JSON.stringify({ label: '단순 용적률', value: '약 146.3%', calculated: true }), 'FAR calculated from complete floors');
eq(rules.floorAreaRatioDisplay(0, '', bbFloors.slice(1), 349.08, 168.1), null, 'partial floor list → no FAR');
eq(rules.floorAreaRatioDisplay(0, '', [...bbFloors.slice(0, 4), { floor: '3F', areaSqm: null }], 349.08, 168.1), null, 'floor without area → no FAR');
eq(rules.floorAreaRatioDisplay(180, '180%', bbFloors, 349.08, 168.1).calculated, false, 'register FAR wins');
eq(rules.buildingAgeDisplay('1978-07-31', '2026-11-11T00:00:00Z'), '약 48년 (1978년 사용승인)', 'building age');
eq(rules.buildingAgeDisplay('1978-12-31', '2026-11-11T00:00:00Z'), '약 47년 (1978년 사용승인)', 'building age before anniversary');
eq(rules.buildingAgeDisplay('', '2026-11-11T00:00:00Z'), '', 'no date → empty');
// KST reference date, same result in every viewer time zone (루인 review on #56): 2026-11-11T00:00Z is 11-11 09:00 KST,
// 2026-11-10T15:00Z is 11-11 00:00 KST (anniversary reached), 2026-11-10T14:59Z is 11-10 23:59 KST (not yet).
eq(rules.buildingAgeDisplay('1978-11-11', '2026-11-11T00:00:00Z'), '약 48년 (1978년 사용승인)', 'anniversary day (KST)');
eq(rules.buildingAgeDisplay('1978-11-11', '2026-11-10T15:00:00Z'), '약 48년 (1978년 사용승인)', 'KST midnight boundary reached');
eq(rules.buildingAgeDisplay('1978-11-11', '2026-11-10T14:59:59Z'), '약 47년 (1978년 사용승인)', 'one second before KST midnight');
eq(rules.buildingAgeDisplay('1978-11-11', '2026-11-11'), '약 48년 (1978년 사용승인)', 'date-only asOf used as written');
eq(rules.buildingAgeDisplay('1978-11-11', 'not a date'), '', 'invalid asOf → empty');
eq(rules.koreaDateLabel('2026-11-10T15:00:00Z'), '2026. 11. 11', 'KST issue date at midnight');
eq(rules.koreaDateLabel('2026-11-10T14:59:59Z'), '2026. 11. 10', 'KST issue date one second before midnight');
eq(rules.koreaDateLabel(''), '', 'invalid issue date → empty');
// Comparable unit price (2026-11-12 multi-review): seed 811-20 stores 7,905만 but 45억 ÷ 56.29평 = 7,994만 → bar uses the
// calculated value and flags the row; a consistent row (2112: 51억 ÷ 59.89평 = 8,516만) keeps the source value.
{
  const a = rules.comparableUnitDisplay({ salePrice: 4_500_000_000, landAreaPyeong: 56.29, landUnitPrice: 79_050_000 });
  if (!a.mismatch || a.value !== Math.round(4_500_000_000 / 56.29) || a.sourceValue !== 79_050_000) fail(`comparable mismatch not flagged: ${JSON.stringify(a)}`);
  const b = rules.comparableUnitDisplay({ salePrice: 5_100_000_000, landAreaPyeong: 59.89, landUnitPrice: 85_160_000 });
  if (b.mismatch || b.value !== 85_160_000) fail(`consistent comparable changed: ${JSON.stringify(b)}`);
  const seed = readFileSync('src/services/bangbae81511DataSeedService.ts', 'utf8');
  const flagged = [...seed.matchAll(/label: '([^']+)'.*?salePrice: ([\d_]+), landAreaPyeong: ([\d.]+), landUnitPrice: ([\d_]+)/g)].filter((m) => rules.comparableUnitDisplay({ salePrice: Number(m[2].replace(/_/g, '')), landAreaPyeong: Number(m[3]), landUnitPrice: Number(m[4].replace(/_/g, '')) }).mismatch).map((m) => m[1]);
  eq(flagged.join(','), '방배동 811-20,방배동 811-19,유한빌딩 882-25', 'seed rows needing source check');
  if (!readFileSync('src/components/professionalReport/DaonDetail7PageMaster.tsx', 'utf8').includes('comparableUnitDisplay(row)')) fail('page 4 bars must use comparableUnitDisplay');
}
{
  const { execFileSync } = await import('node:child_process');
  const probe = "import('./scripts/lib/ts-module-loader.mjs').then(async ({ importTs }) => { const r = await importTs('src/domain/professionalReport/reportDisplayRules.ts'); console.log(r.koreaDateLabel('2026-11-10T15:00:00Z')); })";
  const dates = ['Asia/Seoul', 'America/Los_Angeles', 'UTC'].map((tz) => execFileSync(process.execPath, ['-e', probe], { env: { ...process.env, TZ: tz }, encoding: 'utf8' }).trim());
  if (new Set(dates).size !== 1 || dates[0] !== '2026. 11. 11') fail(`issue date depends on viewer time zone: ${dates.join(' / ')}`);
  for (const [file, needle] of [['src/components/professionalReport/DaonDetail7PageMaster.tsx', 'koreaDateLabel(snapshot.generatedAt)'], ['src/components/professionalReport/DaonReportOpeningPage.tsx', 'koreaDateLabel(model.generated.generatedAt)']]) if (!readFileSync(file, 'utf8').includes(needle)) fail(`${file} must print the KST snapshot date`);
  if (/managerName\.value \|\| '김은미/.test(readFileSync('src/components/professionalReport/DaonDetail7PageMaster.tsx', 'utf8'))) fail('detail pages must not fill a missing manager with a personal name');
}
{
  const { execFileSync } = await import('node:child_process');
  const probe = "import('./scripts/lib/ts-module-loader.mjs').then(async ({ importTs }) => { const r = await importTs('src/domain/professionalReport/reportDisplayRules.ts'); console.log([r.buildingAgeDisplay('1978-11-11', '2026-11-11T00:00:00Z'), r.buildingAgeDisplay('1978-11-11', '2026-11-10T14:59:59Z')].join('|')); })";
  const results = ['Asia/Seoul', 'America/Los_Angeles', 'UTC', 'Pacific/Kiritimati'].map((tz) => execFileSync(process.execPath, ['-e', probe], { env: { ...process.env, TZ: tz }, encoding: 'utf8' }).trim());
  if (new Set(results).size !== 1 || results[0] !== '약 48년 (1978년 사용승인)|약 47년 (1978년 사용승인)') fail(`building age depends on viewer time zone: ${results.join(' / ')}`);
}
eq(coverageDisplay(Number.NaN, '', 24.8, 50.85)?.calculated, true, 'NaN register treated as unrecorded');
eq(coverageDisplay(-3, '-3%', 10, 20)?.value, '약 50%', 'negative register treated as unrecorded');

// 3. Masters use the shared rules (no inline re-implementation).
const one = readFileSync('src/components/professionalReport/DaonOnePageMaster.tsx', 'utf8');
const seven = readFileSync('src/components/professionalReport/DaonDetail7PageMaster.tsx', 'utf8');
// Page 4 basis note: the estimate uses comparableCount deals while the API stores only the 8 most recent; the printed count must be the estimate count.
if (!seven.includes("후보 {estimateBasisCount}건") || /후보 \{estimateBasis\.length\}건/.test(seven)) fail("page 4 basis note must print the estimate comparableCount, not the stored deal list length");
// iPhone width: report toolbar buttons stay on one line.
if (!readFileSync("src/report-device-fit.css", "utf8").includes(".professional-report-toolbar .MuiButton-root,.preview-toolbar .MuiButton-root{white-space:nowrap")) fail("report toolbar buttons must not wrap at phone width");
for (const key of ['shortHeadline', 'shortOccupancyLabel', 'shortRoadLabel', 'shortUseLabel', 'shortDevelopmentLabel']) {
  if (!new RegExp(`shortOrFirstLine\\(p\\.${key}\\b`).test(one)) fail(`1P must print ${key} through shortOrFirstLine`);
}
if (!/shortOrFirstLine\(model\.identity\.shortHeadline/.test(seven)) fail('7P hero statement must use shortOrFirstLine');
if (!/coverageDisplay\(model\.building\.buildingCoverageRate\.value/.test(seven)) fail('7P coverage must use coverageDisplay');
if (!seven.includes('공부상 수치가 아닙니다')) fail('7P calculated coverage note missing');

// 4. Device fit (owner iPhone test 2026-11-07): iOS detection, phone screen scale, CSS print overrides present.
const fit = await importTs('src/utils/reportDeviceFit.ts');
eq(fit.isIosLike({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_6 like Mac OS X)', platform: 'iPhone', maxTouchPoints: 5 }), true, 'iPhone detected');
eq(fit.isIosLike({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 5 }), true, 'iPadOS (desktop UA + touch) detected');
eq(fit.isIosLike({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel', maxTouchPoints: 0 }), false, 'Mac desktop not iOS');
eq(fit.isIosLike({ userAgent: 'Mozilla/5.0 (Linux; Android 14)', platform: 'Linux armv8l', maxTouchPoints: 5 }), false, 'Android not iOS');
eq(fit.screenFit(390), (390 - 16) / 794, 'iPhone width scale');
eq(fit.screenFit(1440), 1, 'desktop not scaled');
eq(fit.screenFit(390, 16, fit.A4_LANDSCAPE_PX), (390 - 16) / 1123, 'A4 landscape (location briefing) iPhone scale');
eq(fit.screenFit(1440, 16, fit.A4_LANDSCAPE_PX), 1, 'A4 landscape desktop not scaled');
const fitCss = readFileSync('src/report-device-fit.css', 'utf8');
for (const needle of ['html.ios-print-fit .professional-report-document', 'html.ios-print-fit .professional-report-shell .daon-professional-report-master', 'padding:0 7mm!important;box-sizing:content-box!important', 'html.ios-print-fit .daon-closing-page{break-before:page!important', '.professional-report-shell{overflow:visible!important}', 'zoom:var(--report-screen-fit,1)']) if (!fitCss.includes(needle)) fail(`report-device-fit.css missing: ${needle}`);
{ const brief = readFileSync('src/pages/PropertyBriefingPage.tsx', 'utf8'); if (!brief.includes('useReportDeviceFit({ pageWidthPx: A4_LANDSCAPE_PX, iosPrintFit: false });') || !brief.includes("import '../report-device-fit.css';")) fail('location briefing (A4 landscape) must scale to the phone width and opt out of the portrait iOS print rule'); }
for (const page of ['src/pages/ProfessionalReportSnapshotPage.tsx', 'src/pages/DocumentPreview.tsx']) { const src = readFileSync(page, 'utf8'); if (!src.includes('useReportDeviceFit();') || !src.includes("import '../report-device-fit.css';")) fail(`${page} must use the device fit hook and CSS`); }

// 5. 1P blank handling (owner iPhone PDF 2026-11-07): no "- (36평)" placeholder, no empty 핵심 포인트 box.
// 2026-11-11 sample review: comparable rows must not overlap, notes merge into one line, no-photo scenarios stay readable.
const refineCss = readFileSync('src/daon-master-refinement.css', 'utf8');
for (const needle of ['.dd-comparables.has-bars>.dd-bars{grid-auto-rows:minmax(9.2mm,auto)}', '.dd-scenarios.no-photo article>p{min-height:22mm', '.dd-p1-facts{display:grid', '.dd-use-basis{margin-bottom:3.5mm}']) if (!refineCss.includes(needle)) fail(`daon-master-refinement.css missing: ${needle}`);
if ((seven.match(/className="dd-metric-note"/g) || []).length !== 1) fail('page 6 must render the calculated coverage/FAR note as one dd-metric-note');
for (const needle of ["{!hero && p1Facts.length > 1 && <div className=\"dd-p1-facts\">", "{!hasPhotos && useBasis.length > 1 &&", 'officialMultipleLine(model.pricing.salePrice.value']) if (!seven.includes(needle)) fail(`DaonDetail7PageMaster missing: ${needle}`);
// VWorld report map (2026-11-11): server-only key, centred on the property, image-only passthrough, 503 without a key.
{
  const proxy = await import('../api/_lib/providerProxy.mjs');
  const url = new URL(proxy.vworldStaticMapUrl(37.4913849, 126.9897284, 'TEST_KEY', 'example.test'));
  if (url.origin + url.pathname !== 'https://api.vworld.kr/req/image' || url.searchParams.get('center') !== '126.9897284,37.4913849' || url.searchParams.get('request') !== 'getmap' || url.searchParams.get('domain') !== 'example.test') fail(`VWorld static map URL shape: ${url}`);
  const saved = process.env.VWORLD_API_KEY; delete process.env.VWORLD_API_KEY;
  const res = { statusCode: 0, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(body) { this.body = body; } };
  await proxy.staticMap(new URLSearchParams({ provider: 'vworld', latitude: '37.49', longitude: '126.98' }), res, undefined);
  if (res.statusCode !== 503) fail(`VWorld static map without key must be 503, got ${res.statusCode}`);
  if (saved !== undefined) process.env.VWORLD_API_KEY = saved;
  const client = readFileSync('src/services/maps/vworldMapProvider.ts', 'utf8');
  if (!client.includes("VWORLD_ATTRIBUTION = '© 국토교통부 브이월드(VWorld)'") || !client.includes('fillText(VWORLD_ATTRIBUTION')) fail('VWorld map must carry the attribution on the image');
  if (!readFileSync('src/services/maps/mapService.ts', 'utf8').includes('[vworldMapProvider, naverMapProvider, kakaoMapProvider]')) fail('report static map must prefer VWorld');
  // Aerial (2026-11-12, no field photo; roadview capture/redistribution not permitted by Kakao/NAVER): only GRAPHIC or PHOTO.
  const aerial = new URL(proxy.vworldStaticMapUrl(37.49, 126.98, 'K', 'example.test', 'aerial'));
  eq(aerial.searchParams.get('basemap'), 'PHOTO', 'aerial layer requests the PHOTO base map');
  eq(new URL(proxy.vworldStaticMapUrl(37.49, 126.98, 'K', 'example.test', 'satellite<script>')).searchParams.get('basemap'), 'GRAPHIC', 'unknown layer falls back to the street map');
  if (!client.includes("VWORLD_AERIAL_LABEL = '항공사진 · 현장사진 아님'") || !client.includes("stampVworldMap(await response.blob(), VWORLD_AERIAL_LABEL)")) fail('aerial image must carry the 항공사진 · 현장사진 아님 label on the image');
  const preview = readFileSync('src/pages/DocumentPreview.tsx', 'utf8');
  if (!preview.includes("item.category !== 'aerial' && reportMediaCategoryAllowed(item.category, allowInternal))?.url || bundle.media.find(") || !preview.includes("item.category === 'aerial' && reportMediaCategoryAllowed")) fail('1P hero must prefer field photos over the aerial image');
  if (!readFileSync('src/components/professionalReport/DaonDetail7PageMaster.tsx', 'utf8').includes("visibleMedia.find((item) => item.category === 'aerial')?.url || null")) fail('7P hero falls back to the aerial image only after field photos');
}
const oneSrc = readFileSync('src/components/professionalReport/DaonOnePageMaster.tsx', 'utf8');
if (oneSrc.includes("'-'} (${py")) fail('1P area must not print "- (n평)" when ㎡ is missing');
if (!oneSrc.includes('{points.length > 0 && <section className="d1-points">')) fail('1P must hide the empty 핵심 포인트 section');
if (oneSrc.includes('· 기존값')) fail('1P parking wording "기존값" replaced by "(입력값)"');

// 6. iOS Korean glyphs (owner iPhone PDF 2026-11-07): every Georgia brand stack in the report CSS must be listed in the
//    iOS-only rule that inserts the bundled 'Noto Sans KR Variable' (system Hangul fallback printed blank on iOS).
{
  const iosRule = /html\.ios-print-fit :is\(([^)]*)\)\{font-family:Georgia,'Noto Sans KR Variable',serif\}/.exec(fitCss);
  if (!iosRule) fail('report-device-fit.css missing the iOS Korean font rule');
  const listed = new Set(iosRule[1].split(',').map((s) => s.trim()));
  for (const f of ['src/daon-report-frame.css', 'src/daon-detail-master.css', 'src/daon-detail-quality.css', 'src/daon-master-refinement.css', 'src/daon-one-page-master.css', 'src/daon-one-page-quality.css']) {
    const css = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of css.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
      const ff = /font-family:\s*([^;}]*)/.exec(m[2]);
      if (!ff || !/^Georgia/.test(ff[1].trim())) continue;
      for (const sel of m[1].split(',').map((s) => s.trim().replace(/\s+/g, ' '))) if (!/:(:|before|after)/.test(sel) && !listed.has(sel)) fail(`iOS Korean font rule missing Georgia selector ${sel} (${f})`);
    }
  }
  const frame = readFileSync('src/daon-report-frame.css', 'utf8');
  if (!/\.daon-professional-report-master\{[^}]*font-family:Pretendard,'Noto Sans KR Variable'/.test(frame)) fail('frame base font stack must include the bundled Noto Sans KR Variable');
}

console.log('Report display rules (short labels, calculated coverage, device fit): PASS');

// 루인 BLOCKING on #56 (2026-11-12): the district query keeps rows whose legal dong is blank, and the estimate does not drop them.
// The API must count them and the page-4 wording must never call them "same dong".
{
  const pv = await importTs('src/domain/professionalReport/priceLayerView.ts');
  const { estimateAchievablePrice } = await import('../api/_lib/priceLayers.mjs');
  const deal = (i, legalDong) => ({ dealDate: `2026-0${(i % 9) + 1}-10`, legalDong, jibun: `${800 + i}`, type: 'commercial', dealAmount: 3_000_000_000 + i * 10_000_000, landAreaSqm: 170, landPricePerPyeong: Math.round((3_000_000_000 + i * 10_000_000) / (170 / 3.305785)) });
  const rows = [...Array.from({ length: 8 }, (_, i) => deal(i, '방배동')), deal(8, ''), deal(9, '  ')];
  // Ruin review 2026-11-12 (78796b3): the count is trusted only when measured with the exact-name rule against a known lookup dong.
  const est = estimateAchievablePrice({ landAreaSqm: 168.1, rows, computedAt: '2026-11-12T00:00:00Z', subjectDong: '방배동' });
  eq(est.comparableCount, 10, 'blank-dong rows are still used (selection unchanged)');
  eq(est.legalDongUnconfirmedCount, 2, 'subject dong: blank-dong deals unconfirmed');
  eq(est.subjectLegalDong, '방배동', 'estimate stores the lookup dong it was measured against');
  eq(est.dongScopeRule, pv.DONG_SCOPE_RULE, 'estimate stores the rule id (API and view agree)');
  eq(pv.estimateScopeLabel(est), '같은 동 8건·동 미확인 2건', 'mixed scope is spelled out');
  const allSame = estimateAchievablePrice({ landAreaSqm: 168.1, rows: Array.from({ length: 6 }, (_, i) => deal(i, '방배동')), subjectDong: '방배동' });
  eq(pv.estimateScopeLabel(allSame), '모두 같은 동 확인', 'all confirmed under the current rule');
  // Legacy call (no subject dong) over five different dongs: nothing is confirmed, never "모두 같은 동 확인".
  const fiveDongs = ['방배동', '서초동', '반포동', '잠원동', '양재동'].map((name, i) => deal(i, name));
  const legacyCall = estimateAchievablePrice({ landAreaSqm: 168.1, rows: fiveDongs });
  eq(legacyCall.legalDongUnconfirmedCount, 5, 'no subject dong confirms no deal');
  eq(pv.estimateScopeLabel(legacyCall), '모두 동 미확인 5건', 'no subject dong → all unconfirmed');
  // Stored estimates from before the rule id: a count of 0 or a full deal list is not proof of "same dong".
  eq(pv.estimateScopeLabel({ comparableCount: 5, legalDongUnconfirmedCount: 0 }), '같은 동 또는 동 미확인 거래', 'old stored count 0 is not trusted');
  eq(pv.estimateScopeLabel({ comparableCount: 5, legalDongUnconfirmedCount: 0, deals: fiveDongs }), '같은 동 또는 동 미확인 거래', 'old full list of named dongs is not trusted');
  eq(pv.estimateScopeLabel({ comparableCount: 5, legalDongUnconfirmedCount: 0, dongScopeRule: pv.DONG_SCOPE_RULE, subjectLegalDong: '' }), '모두 동 미확인 5건', 'rule id without a lookup dong confirms nothing');
  eq(pv.estimateScopeLabel({ comparableCount: 2, deals: [{ legalDong: '' }, { legalDong: ' ' }] }), '모두 동 미확인 2건', 'old full list of blank dongs is stated as unconfirmed');
  eq(pv.estimateScopeLabel({ comparableCount: 10, deals: Array.from({ length: 8 }, () => ({ legalDong: '방배동' })) }), '같은 동 또는 동 미확인 거래', 'legacy truncated list does not claim same dong');
  const sevenSrc = readFileSync('src/components/professionalReport/DaonDetail7PageMaster.tsx', 'utf8');
  if (!sevenSrc.includes('{estimateScopeLabel(priceEstimate)}·최근 6개월') || /건\(같은 동·최근 6개월\)/.test(sevenSrc)) fail('page 4 basis note must print the verified dong scope');
  if (/같은 동·최근 6개월/.test(pv.PRICE_ESTIMATE_METHOD_NOTE)) fail('method note must not call every deal same-dong');
  eq(estimateAchievablePrice({ landAreaSqm: 168.1, rows, subjectDong: '' }).legalDongUnconfirmedCount, 10, 'blank subject dong confirms no deal');
  eq(estimateAchievablePrice({ landAreaSqm: 168.1, rows: [...Array.from({ length: 5 }, (_, i) => deal(i, '신정동'))], subjectDong: '정동' }).legalDongUnconfirmedCount, 5, 'substring dong is not confirmed');
  const disc = readFileSync('api/property-discovery.mjs', 'utf8');
  if (!disc.includes("const matchLevel=!masked && jibun===targetJibun && sameDong") || !disc.includes('const sameDong=sameLegalDong(legalDong,subjectDong);')) fail('exact_lot/same_dong need an exact, non-empty dong');
  if (!disc.includes('const inDongOrUnknown=r=>!subjectDong || !r.legalDong || sameLegalDong(r.legalDong,subjectDong);') || !disc.includes('rows:marketRows,subjectDong') || /\.includes\(subjectDong\)/.test(disc)) fail('discovery must use the exact dong rule everywhere');
  console.log('PASS estimate dong scope: blank legal dong counted and never printed as same dong');
}

// Page 05 scenario evidence (owner review 2026-11-12: cards showed only a name). Only stored facts, missing data omitted.
{
  const { scenarioEvidence } = rules;
  const facts = { floors: [{ floor: '3F', name: '주택', areaSqm: 81.98 }, { floor: '2F', name: '주택', areaSqm: 81.98 }, { floor: '1F', name: '점포', areaSqm: 40.99 }, { floor: '1F', name: '제2종근린생활시설', areaSqm: 40.99 }], totalFloorAreaSqm: 349.08, zoning: '제2종일반주거지역(7층 이하)', road: '양면 도로 코너', occupancy: '잔금일 기준 전체 명도 협의 가능' };
  const office = scenarioEvidence('사옥', facts);
  eq(office[0], '연면적 349.08㎡ · 공부상 3F·2F·1F', 'office: total floor area and floors');
  eq(office[1], '명도: 잔금일 기준 전체 명도 협의 가능', 'office: occupancy as stored');
  if (!/공부상 주택 163.96㎡\(3F·2F\) 업무 사용 시 용도변경 확인 필요/.test(office[2] || '')) fail('office: residential floors need a use-change check line');
  const mixed = scenarioEvidence('주거·업무 복합공간', facts);
  eq(mixed[0], '공부상 주택 3F·2F 163.96㎡(층별 합계)', 'mixed: residential sum is labelled');
  eq(mixed[1], '근생·점포 1F 81.98㎡(층별 합계)', 'mixed: commercial sum is labelled');
  const fb = scenarioEvidence('F&B 플래그십', facts);
  eq(fb[0], '도로: 양면 도로 코너', 'F&B: stored road text');
  eq(fb[1], '1층 공부상 점포 40.99㎡ · 제2종근린생활시설 40.99㎡', 'F&B: first-floor register uses');
  if (!/업종별 허용 여부 확인 필요$/.test(fb[2] || '')) fail('F&B: zoning check line');
  eq(scenarioEvidence('F&B 플래그십', { floors: [] }).join('|'), '용도지역 미확인 · 업종별 허용 여부 확인 필요', 'no zoning still keeps the permitted-use check');
  if (scenarioEvidence('사옥', { ...facts, occupancy: '일부 임대 중' }).some((line) => /일괄 사용/.test(line))) fail('office scenario must not assert whole-building use (part may be leased)');
  eq(scenarioEvidence('사옥', { floors: [], totalFloorAreaSqm: null, occupancy: '' }).length, 0, 'office without data → nothing');
  if (!readFileSync('src/components/professionalReport/DaonDetail7PageMaster.tsx', 'utf8').includes('scenarioEvidence(text, scenarioFacts)')) fail('page 05 cards must print scenario evidence');
  console.log('PASS page 05 scenario evidence: stored facts only, sums labelled, use-change checks, nothing invented');
}

// 1P hero preference executed on the real expression: exterior beats aerial, aerial only when nothing else, never foreign.
{
  const line = readFileSync('src/pages/DocumentPreview.tsx', 'utf8').split('\n').find((row) => row.includes('const dataRoomHero = bundle.media.find('));
  const select = new Function('bundle', 'id', 'allowInternal', 'reportMediaCategoryAllowed', `return ${line.trim().slice('const dataRoomHero = '.length).replace(/;$/, '')};`);
  const allowed = (category) => ['exterior', 'aerial', 'road'].includes(category);
  const m = (id, propertyId, category) => ({ id, propertyId, mediaType: 'image', category, url: `${id}.jpg` });
  eq(select({ media: [m('air', 'p', 'aerial'), m('ext', 'p', 'exterior')] }, 'p', false, allowed), 'ext.jpg', 'exterior photo wins over aerial');
  eq(select({ media: [m('air', 'p', 'aerial')] }, 'p', false, allowed), 'air.jpg', 'aerial fills the hero when no field photo');
  eq(select({ media: [m('foreign', 'q', 'aerial')] }, 'p', false, allowed), '', 'foreign aerial never used');
  console.log('PASS 1P hero: field photo > VWorld aerial > none, Property-scoped');
}

// Rehearsal 2026-12-24 B1: 7P numbered cards are numbered by what prints (empty '즉시 활용성' must not leave '02' first).
{
  const { numberVisible } = rules;
  const pts = numberVisible([{ title: '즉시 활용성', copy: '' }, { title: '도로·접근 조건', copy: '광대세각' }]);
  eq(pts.length, 1, 'empty card is dropped');
  eq(pts[0].index, 1, 'first visible card is numbered 01');
  eq(numberVisible([{ copy: 'a' }, { copy: '  ' }, { copy: 'c' }]).map((p) => p.index).join(','), '1,2', 'numbers stay consecutive');
  const src = readFileSync('src/components/professionalReport/DaonDetail7PageMaster.tsx', 'utf8');
  if (/<NumberedPoint[^>]*index=\{\d+\}/.test(src)) fail('7P NumberedPoint must not use a fixed index; number visible cards with numberVisible()');
  if (!src.includes('p1SidePoints.map(') || !src.includes('p5RoadmapPoints.map(')) fail('7P page 1 side / page 5 roadmap must render numberVisible() cards');
  console.log('PASS 7P numbered cards: visible cards only, 01 first');
}

// Rehearsal 2026-12-24 B3: page 2 footer cites '현장 확인' only when the Data Room records a field check.
{
  const { hasFieldCheckRecord, profileSourceLine } = rules;
  eq(hasFieldCheckRecord(undefined), false, 'no spatial data → no field check');
  eq(hasFieldCheckRecord({ floorPlans: [{ verificationStatus: 'source_provided' }], spaces: [{ verificationStatus: 'document_verified' }], media: [] }), false, 'document/source status is not a field check');
  eq(hasFieldCheckRecord({ spaces: [{ verificationStatus: 'field_checked' }] }), true, 'field_checked space counts');
  eq(profileSourceLine(false).includes('현장 확인'), false, 'no field check → footer must not claim 현장 확인');
  eq(profileSourceLine(true), '자료기준: 건축물대장·현장 확인', 'field check → original footer');
  const src = readFileSync('src/components/professionalReport/DaonDetail7PageMaster.tsx', 'utf8');
  if (src.includes('source="자료기준: 건축물대장·현장 확인"')) fail('7P page 2 footer must not print a fixed 현장 확인');
  if (!src.includes('const fieldChecked = hasFieldCheckRecord(model.spatial);') || !src.includes('source={profileSourceLine(fieldChecked, profileBasis)}')) fail('7P page 2 footer must use profileSourceLine(hasFieldCheckRecord(model.spatial))');
  const { locationSourceLine, hasLocationFieldCheckRecord } = rules;
  eq(hasLocationFieldCheckRecord({ floorPlans: [{ verificationStatus: 'field_checked' }], spaces: [{ verificationStatus: 'field_checked' }], media: [{ mediaType: 'photo', verificationStatus: 'field_checked' }] }), false, 'floor plan / space / plain photo field check is not a location check');
  eq(hasLocationFieldCheckRecord({ media: [{ mediaType: 'roadview_capture', verificationStatus: 'document_verified' }] }), false, 'location media without field_checked does not count');
  eq(hasLocationFieldCheckRecord({ media: [{ mediaType: 'roadview_capture', verificationStatus: 'field_checked' }] }), true, 'field_checked roadview counts');
  eq(locationSourceLine(false).includes('현장'), false, 'no field check → page 3 source must not cite 현장 확인');
  eq(locationSourceLine(true), '입지표현: 공개 지도·현장 확인 기준', 'field check → original page 3 source');
  for (const text of [profileSourceLine(false), locationSourceLine(false)]) if (/확인 필요/.test(text)) fail(`fallback must not use 확인 필요: ${text}`);
  if (src.includes('source="입지표현: 공개 지도·현장 확인 기준"')) fail('7P page 3 source must not print a fixed 현장 확인');
  if (!src.includes('source={locationSourceLine(hasLocationFieldCheckRecord(model.spatial))}')) fail('7P page 3 source must use the location field-check rule');
  console.log('PASS 7P page 2 footer + page 3 source: 현장 확인 only with a field_checked record');
}

// Owner decision 2026-12-28: '자료: 건축물대장' only for values confirmed from official data.
{
  const { officialReportFields } = await importTs('src/domain/propertyDataRoom/officialReportFields.ts');
  const { registerBasis, overviewSourceLine, overviewBasisCopy, judgementBasisTitle, buildingSourceLine, landUseCardMeta, buildingCardMeta, profileSourceLine } = rules;
  const address = '서울 종로구 숭인동 1-2';
  const property = { id: 'p', address, landAreaSqm: 100, totalFloorAreaSqm: 266, zoning: '제2종일반주거지역', completionDate: '1990-01-02', buildingCoverageRate: 0, roadCondition: '북측 6m 도로' };
  const row = (over) => ({ id: 'r', propertyId: 'p', sourceType: 'public_api', verificationStatus: 'confirmed', createdAt: '2026-12-01', sourceReference: 'a', metadata: {}, ...over });
  const register = row({ resourceType: 'building_register_title', metadata: { lookupAddress: { lotAddress: address }, building: { landAreaSqm: 100, totalFloorAreaSqm: 266, completionDate: '19900102', buildingCoverageRate: 0 }, landUseZones: [{ name: '제2종일반주거지역' }] } });
  const kinds = (p, b) => officialReportFields({ ...property, ...p }, { dataSources: [], verifications: [], verificationCandidates: [], spaces: [], ...b });
  const run = (p = {}, b = {}) => Object.keys(kinds(p, b)).join(',');
  eq(run(), '', 'typed-in values with no Data Room source → nothing official');
  eq(run({}, { dataSources: [register] }), 'landAreaSqm,landAreaPyeong,totalFloorAreaSqm,totalFloorAreaPyeong,zoning,completionDate,buildingCoverageRate:unrecorded,floorAreaRatio:unrecorded', 'public lookup values that still match are official; register blank ratio may say 미기재');
  eq(run({ totalFloorAreaSqm: 300 }, { dataSources: [register] }).includes('totalFloorAreaSqm'), false, 'a value changed by hand after the lookup is no longer official');
  eq(run({}, { dataSources: [{ ...register, verificationStatus: 'unverified' }] }), '', 'unconfirmed row is not official');
  eq(run({}, { dataSources: [{ ...register, verificationStatus: 'imported' }] }), run({}, { dataSources: [register] }), 'an automatic register lookup (imported) still cites the register for equal values');
  eq(run({}, { dataSources: [{ ...register, propertyId: 'other' }] }), '', 'another property\'s source never counts');
  eq(run({}, { dataSources: [{ ...register, resourceType: 'building_register_recap_title' }] }), '', '총괄표제부 fill-in needs a person\'s approval');
  const approved = (sourceType, candidateValue) => ({ dataSources: [row({ fieldKey: 'roadCondition', sourceType, verificationStatus: 'verified', metadata: { verificationCandidateId: 'c' } })], verifications: [{ id: 'v', propertyId: 'p', fieldKey: 'roadCondition', status: 'verified' }], verificationCandidates: [{ id: 'c', propertyId: 'p', fieldKey: 'roadCondition', candidateValue }] });
  eq(run({}, approved('official_document', '북측 6m 도로')), 'roadCondition', 'approved official document value counts');
  eq(run({}, approved('official_document', '남측 4m 도로')), '', 'approved value later overwritten by hand does not count');
  eq(run({}, approved('manual', '북측 6m 도로')), '', 'a typed-in value approved by a person is not official');
  const space = (id) => ({ id, propertyId: 'p', floor: '1F', name: '점포', areaSqm: 80 });
  const floorRow = (id, areaSqm = 80) => row({ fieldKey: `space:${id}`, sourceType: 'official_document', metadata: { areaSqm, officialUse: '점포' } });
  eq(run({}, { spaces: [space('a'), space('b')], dataSources: [floorRow('a'), floorRow('b')] }), 'floors', 'every floor from the register → official');
  eq(run({}, { spaces: [space('a'), space('b')], dataSources: [floorRow('a')] }), '', 'one floor without a register source → not official');
  eq(run({}, { spaces: [space('a')], dataSources: [floorRow('a', 70)] }), '', 'floor area changed by hand → not official');
  eq(run({}, { ...approved('official_document', '북측 6m 도로'), verificationCandidates: [] }), '', 'an approval that can no longer be compared is not used');
  eq(run({ totalFloorAreaPyeong: 100 }, { dataSources: [register] }).includes('totalFloorAreaPyeong'), false, 'a typed 평 that is not the register ㎡ converted is not official');
  eq(run({ totalFloorAreaPyeong: 80.46 }, { dataSources: [register] }).includes('totalFloorAreaPyeong'), true, '평 converted from the register ㎡ is official');
  const titles = row({ resourceType: 'building_register_title', metadata: { lookupAddress: { lotAddress: address }, building: { totalFloorAreaSqm: 266, structure: '벽돌구조' }, buildingTitles: [{ totalFloorAreaSqm: 266, structure: '벽돌구조' }, { totalFloorAreaSqm: 300, structure: '철근콘크리트구조' }] } });
  eq(run({ totalFloorAreaSqm: 300, structure: '철근콘크리트구조' }, { dataSources: [titles] }).includes('totalFloorAreaSqm,totalFloorAreaPyeong,structure'), true, 'the building the user chose on a multi-register lot counts');
  eq(run({ totalFloorAreaSqm: 300, structure: '벽돌구조', zoning: '' }, { dataSources: [titles] }).split(',').filter((key) => ['totalFloorAreaSqm', 'structure'].includes(key)).length, 1, 'values are never mixed from two register titles');
  eq(run({ totalFloorAreaSqm: 300, autoFillLog: { source: 'public_discovery', values: { totalFloorAreaSqm: 300 } } }, { dataSources: [register] }).includes('totalFloorAreaSqm'), false, 'a value left in the auto-fill log from another lot does not count');
  const at = (written, extra = {}) => run({ address: written, ...extra }, { dataSources: [register] }).includes('totalFloorAreaSqm');
  eq(at('서울특별시 종로구 숭인동 1-2 BYC 빌딩'), true, 'same lot written with 서울특별시 and a building name');
  for (const written of ['서울시 종로구 숭인동 1-2', '서울 종로구 숭인동 1-2번지', '서울 종로구 숭인동 1-2(BYC 빌딩)', '서울 종로구 숭인동 1-2 3층']) eq(at(written), true, `same lot: ${written}`);
  eq(at('서울 종로구 숭인동 1-2 11'), false, 'a second number is not the same lot');
  const typed = (written, query) => run({ address: written }, { dataSources: [{ ...register, metadata: { ...register.metadata, lookupAddress: { query, lotAddress: address } } }] }).includes('totalFloorAreaSqm');
  eq(typed('숭인동 1-2', '숭인동 1-2'), true, 'the short address typed for the lookup and kept in the form');
  eq(typed('숭인동 1-3', '숭인동 1-2'), false, 'short address changed after the lookup');
  eq(run({ address: '서울 종로구 숭인동 5' }, { dataSources: [{ ...register, metadata: { ...register.metadata, lookupAddress: { query: '서울 종로구 숭인동', lotAddress: '서울 종로구 숭인동' } } }] }), '', 'a dong without a number is not a lot');
  eq(at('서울 종로구 숭인동 1-20'), false, 'another lot number does not match by prefix');
  eq(at('서울 종로구 숭인동 900-1'), false, 'a register row left from the previous address does not count');
  const legacy = (when) => run({}, { dataSources: [{ ...register, collectedAt: 't1', metadata: { ...register.metadata, lookupAddress: undefined } }, row({ resourceType: 'address_resolution', sourceType: 'map_provider', collectedAt: when, metadata: { lotAddress: address } })] }).includes('totalFloorAreaSqm');
  eq(legacy('t1'), true, 'an older row is tied to the lot by the address row of the same lookup');
  eq(legacy('t2'), false, 'an older row from a different lookup does not count');
  const byDocument = (documentType, fieldKey, value) => kinds({ [fieldKey]: value }, { documents: [{ id: 'd', propertyId: 'p', documentType }], dataSources: [row({ fieldKey, sourceType: 'official_document', sourceReference: 'd', verificationStatus: 'verified', metadata: { verificationCandidateId: 'c' } })], verifications: [{ id: 'v', propertyId: 'p', fieldKey, status: 'verified' }], verificationCandidates: [{ id: 'c', propertyId: 'p', fieldKey, candidateValue: value }] })[fieldKey];
  eq(byDocument('land_register', 'landAreaSqm', 100), 'land_register', '대지면적 approved from 토지대장 names 토지대장');
  eq(byDocument('cadastral_map', 'landAreaSqm', 100), 'official_document', '지적도 is not called 건축물대장');
  eq(byDocument('building_register', 'totalFloorAreaSqm', 266), 'building', '건축물대장 document names 건축물대장');
  eq(profileSourceLine(false, registerBasis({ landAreaSqm: 'land_register' }, [['landAreaSqm', 100]])), '자료기준: 토지대장', 'printed document is the approving one');
  const landRow = row({ resourceType: 'official_land_profile', metadata: { lookupAddress: { lotAddress: address }, landProfile: { landCategory: '대', officialLandPricePerSqm: 9_000_000 } } });
  const landOnly = kinds({ landCategory: '대', officialLandPricePerSqm: 9_000_000 }, { dataSources: [landRow] });
  eq(JSON.stringify(landOnly), JSON.stringify({ landCategory: 'land_profile', officialLandPricePerSqm: 'land_profile' }), 'land profile values keep their own document');
  // Printed wording for every page and card: MASTER wording only when each named document backs a value.
  const lines = (basis) => [overviewSourceLine, overviewBasisCopy, (b) => profileSourceLine(false, b), judgementBasisTitle, buildingSourceLine, landUseCardMeta, buildingCardMeta].map((line) => line(basis));
  const both = registerBasis({ a: 'building', z: 'land_use', c: 'land_profile' }, [['a', 1], ['z', 'x'], ['c', '대'], ['empty', null]]);
  eq(both.state, 'official', 'only printed values count');
  eq(overviewSourceLine(both), '자료기준: 건축물대장·토지이용계획', 'MASTER wording kept (page 1)');
  eq(overviewBasisCopy(both), '건축물대장·토지이용계획 기준, 계약 전 재확인', 'MASTER wording kept (page 1 point)');
  eq(profileSourceLine(false, both), '자료기준: 건축물대장', 'MASTER wording kept (page 2)');
  eq(judgementBasisTitle(both), '활용 판단 기준 (건축물대장)', 'MASTER wording kept (page 5)');
  const buildingOnly = registerBasis({ a: 'building' }, [['a', 1]]);
  eq(buildingSourceLine(buildingOnly), '자료기준: 일반건축물대장', 'MASTER wording kept (page 6)');
  eq(buildingCardMeta(buildingOnly), '자료: 일반건축물대장 · 위반건축물 여부 확인', 'MASTER wording kept (page 7 building)');
  eq(landUseCardMeta(registerBasis({ z: 'land_use', road: 'land_profile' }, [['z', 'x'], ['road', 'y']])), '자료: 토지이용계획 · 계약 전 확인원 재발급', 'MASTER wording kept (page 7 land)');
  for (const text of lines(registerBasis({ a: 'building', z: 'land_use' }, [['a', 1], ['z', 2], ['typed', 3]]))) if (!text.includes('일부 입력값')) fail(`mixed wording must say 일부 입력값: ${text}`);
  for (const text of lines(registerBasis(landOnly, [['landCategory', '대'], ['zoning', '입력'], ['totalFloorAreaSqm', 1]]))) if (!text.includes('토지특성·일부 입력값') || /건축물대장(·| 기준)|토지이용계획(·| 기준)|자료: (일반건축물대장|토지이용계획)/.test(text.replace('건축물대장·위반', ''))) fail(`토지특성 values alone must not cite another register: ${text}`);
  for (const text of lines(registerBasis({}, [['a', 1]]))) if (!text.includes('입력값') || /자료(기준)?: ?(일반)?(건축물대장|토지)/.test(text)) fail(`typed-in wording must not cite a register: ${text}`);
  for (const text of [...lines(registerBasis(undefined, [['a', 1]])), ...lines(registerBasis({ a: 'building' }, [['a', null]]))]) if (/자료(기준)?:|\(건축물대장/.test(text)) fail(`older Snapshot / nothing printed must not cite a source: ${text}`);
  const src = readFileSync('src/components/professionalReport/DaonDetail7PageMaster.tsx', 'utf8');
  if (/(source|meta)="자료(기준)?: ?(일반)?(건축물대장|토지이용계획)/.test(src) || src.includes('(건축물대장)</SectionBar>')) fail('7P must not print a fixed register source');
  console.log('PASS 7P register source: official / mixed / typed-in / older Snapshot');
}

// Rehearsal 2026-12-24 item 5 (PROPOSAL): '전속매각 / EXCLUSIVE SALE' only when the purpose is set to exclusive_sale.
{
  const { reportWording, reportPurposeOf } = await importTs('src/domain/professionalReport/reportPurpose.ts');
  eq(reportPurposeOf(undefined), 'unset', 'empty purpose → unset (not exclusive)');
  eq(reportPurposeOf(''), 'unset', 'blank purpose → unset');
  eq(reportPurposeOf('exclusive_sale'), 'exclusive_sale', 'explicit exclusive_sale kept');
  const ex = reportWording('exclusive_sale');
  eq(`${ex.titlePrefix}|${ex.pageTag}|${ex.contactCta}|${ex.reportTitle}`, '전속매각|EXCLUSIVE SALE REPORT|전속매각 문의|부동산 전속매각 보고서', 'exclusive → original MASTER wording');
  for (const value of [undefined, null, '', 'unknown']) {
    const w = reportWording(value);
    for (const text of Object.values(w)) if (/전속|EXCLUSIVE/.test(text)) fail(`unset purpose must not print exclusive wording: ${text}`);
    if (/매물 정보가 아닙니다/.test(w.footerNote)) fail('unset purpose must not claim "not a listing" either');
    if (w.pageTag === reportWording('analysis').pageTag || w.heroTag === reportWording('analysis').heroTag) fail('unset purpose must not borrow the analysis type label');
  }
  const opening = readFileSync('src/components/professionalReport/DaonReportOpeningPage.tsx', 'utf8');
  if (opening.includes("'부동산 전속매각 보고서'")) fail('opening title must come from reportWording().reportTitle');
  if (!opening.includes('reportWording(model.identity.reportPurpose?.value).reportTitle')) fail('opening title must use reportWording().reportTitle');
  const form = readFileSync('src/pages/PropertyForm.tsx', 'utf8');
  if (form.includes("property.reportPurpose || 'exclusive_sale'")) fail('form must not show 전속매각 selected when the purpose is empty');
  console.log('PASS report purpose: 전속매각 only when chosen, neutral wording when empty');
}

// Rehearsal 2026-12-24 item 9 (PROPOSAL): page 4 says '확인된' / '입지 프리미엄' only with verified/confirmed comparables.
{
  const { comparablesVerified, comparableSourceLine, locationReasonTitle, priceBasisCopy, acquisitionFallbackCopy } = rules;
  eq(comparablesVerified([]), false, 'no comparables → not verified');
  eq(comparablesVerified(undefined), false, 'missing comparables → not verified');
  eq(comparablesVerified([{ verificationStatus: 'verified' }, { verificationStatus: 'verified' }]), true, 'verified rows count');
  eq(comparablesVerified([{ verificationStatus: 'confirmed' }]), false, 'confirmed (transcription only) is not verified');
  eq(comparablesVerified([{ verificationStatus: 'verified' }, { verificationStatus: 'confirmed' }]), false, 'one confirmed row → not verified');
  eq(comparablesVerified([{ verificationStatus: 'verified' }, { verificationStatus: 'imported' }]), false, 'one candidate row → not verified');
  for (const status of ['imported', 'unverified', 'estimated', 'calculated', 'ai_analysis', 'missing']) eq(comparablesVerified([{ verificationStatus: status }]), false, `${status} is a candidate`);
  eq(comparableSourceLine(true), '비교거래: 확인된 공개 실거래 기준', 'verified → original footer');
  eq(comparableSourceLine(false).includes('확인된'), false, 'candidates → footer must not say 확인된');
  eq(locationReasonTitle(true), '입지 프리미엄의 근거', 'verified → original card title');
  eq(locationReasonTitle(false).includes('프리미엄'), false, 'candidates → card title must not claim a premium');
  eq(priceBasisCopy(true), '도로조건, 명도·실사용 가능성, 기존 건물의 활용성과 같은 개별 조건을 확인된 비교사례와 함께 설명합니다.', 'verified → original price-position copy');
  eq(acquisitionFallbackCopy(true, '매입 판단 근거'), '확인된 토지·건물·입지·명도·권리 정보를 종합해 매입 판단 근거를 확정합니다.', 'verified → original acquisition fallback');
  for (const text of [comparableSourceLine(false), priceBasisCopy(false), acquisitionFallbackCopy(false, '매입 판단 근거')]) if (text.includes('확인된')) fail(`not verified → must not say 확인된: ${text}`);
  for (const text of [comparableSourceLine(false), locationReasonTitle(false), priceBasisCopy(false), acquisitionFallbackCopy(false, '판단 근거')]) if (/확인 필요/.test(text)) fail(`fallback must not use 확인 필요: ${text}`);
  const src = readFileSync('src/components/professionalReport/DaonDetail7PageMaster.tsx', 'utf8');
  if (src.includes('source="비교거래: 확인된 공개 실거래 기준"')) fail('7P page 4 footer must not print a fixed 확인된');
  if (src.includes('title="입지 프리미엄의 근거"')) fail('7P page 4 card title must not print a fixed 입지 프리미엄');
  if (!src.includes('const comparablesChecked = comparablesVerified(comparables);')) fail('7P must derive comparablesChecked from comparablesVerified(comparables)');
  for (const use of ['source={comparableSourceLine(comparablesChecked)}', 'title={locationReasonTitle(comparablesChecked)}', '<p>{priceBasisCopy(comparablesChecked)}</p>', 'display(model.investment.overallOpinion, acquisitionFallbackCopy(comparablesChecked, frame.decisionBasis))']) if (!src.includes(use)) fail(`7P must use ${use}`);
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  if (/['"“>][^'"<]*확인된[^'"<]*/.test(code)) fail('7P must not print a fixed 확인된 (use the comparablesVerified rules)');
  console.log('PASS 7P page 4 + page 7: 확인된 / 입지 프리미엄 only with verified comparables (not confirmed)');
}

// Rehearsal v04 2026-12-25 item 3 (PROPOSAL, MASTER copy — owner approval before merge): purchase wording ('매입 …',
// 'ACQUISITION CASE') only for exclusive_sale. 'analysis' and an empty purpose print neutral wording; exclusive_sale keeps
// the original MASTER copy exactly. Copy only: no layout/class/style change.
{
  const { reportFrameCopy, reportWording } = await importTs('src/domain/professionalReport/reportPurpose.ts');
  const { acquisitionFallbackCopy } = rules;
  const ORIGINAL = {
    coverNotice: '본 보고서는 수신인의 매입 검토를 위해 작성되었으며, 작성자의 동의 없이 복제·배포할 수 없습니다.',
    p1Subtitle: '매입 관점에서 보는 핵심 제안', p1PointsBar: '매입 검토 포인트', p1InsightTitle: '매입의 핵심은 “건물” 하나가 아니라 선택지입니다.',
    p3Subtitle: '입지와 생활권 수요를 매입 가치로 연결하는 방법', p4ReasonsBar: '가격을 매입 논리로 바꾸는 세 가지 포인트',
    p5Subtitle: '매입 후 바로 실행할 수 있는 세 가지 방향', p6DecisionBar: '매입 후 의사결정 포인트', p7Subtitle: '권리·공적자료·인허가 체크와 매입 결론',
    p7CaseLabel: 'ACQUISITION CASE', decisionBasis: '매입 판단 근거',
  };
  eq(JSON.stringify(reportFrameCopy('exclusive_sale')), JSON.stringify(ORIGINAL), 'exclusive_sale → original MASTER purchase copy, unchanged');
  eq(acquisitionFallbackCopy(true, reportFrameCopy('exclusive_sale').decisionBasis), '확인된 토지·건물·입지·명도·권리 정보를 종합해 매입 판단 근거를 확정합니다.', 'exclusive_sale verified fallback = original');
  eq(acquisitionFallbackCopy(false, reportFrameCopy('exclusive_sale').decisionBasis), '토지·건물·입지·명도·권리 정보를 종합해 매입 판단 근거를 검토합니다.', 'exclusive_sale candidate fallback = original');
  const PURCHASE = /매입|ACQUISITION|Acquisition/;
  for (const value of ['analysis', undefined, null, '', 'unknown']) {
    const copy = reportFrameCopy(value);
    eq(Object.keys(copy).join(','), Object.keys(ORIGINAL).join(','), `${String(value)} copy has every MASTER slot`);
    for (const [key, text] of Object.entries(copy)) {
      if (!text || PURCHASE.test(text)) fail(`${String(value)} purpose must not print purchase wording (${key}): ${text}`);
      // Keep each line about as long as the MASTER line so nothing wraps differently (copy-only change).
      if (text.length > ORIGINAL[key].length + 2) fail(`${String(value)} ${key} is longer than the MASTER line: ${text}`);
    }
    for (const verified of [true, false]) if (PURCHASE.test(acquisitionFallbackCopy(verified, copy.decisionBasis))) fail(`${String(value)} fallback must not say 매입`);
    for (const text of Object.values(reportWording(value))) if (PURCHASE.test(text)) fail(`${String(value)} reportWording must not print purchase wording: ${text}`);
  }
  eq(reportFrameCopy('analysis').p7CaseLabel, 'ANALYSIS CASE', 'analysis → ANALYSIS CASE');
  eq(reportFrameCopy(undefined).p7CaseLabel, 'REVIEW CASE', 'unset → neutral REVIEW CASE (not the analysis type label)');
  // Masters: no fixed purchase wording left in printed code; every slot is read from reportFrameCopy.
  const strip = (code) => code.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  for (const file of ['src/components/professionalReport/DaonDetail7PageMaster.tsx', 'src/components/professionalReport/DaonOnePageMaster.tsx', 'src/components/professionalReport/DaonReportOpeningPage.tsx', 'src/components/professionalReport/DaonReportClosingPage.tsx', 'src/domain/professionalReport/reportDisplayRules.ts']) {
    if (PURCHASE.test(strip(readFileSync(file, 'utf8')))) fail(`${file}: '매입'/'ACQUISITION' must come from reportFrameCopy (exclusive_sale only)`);
  }
  const d7 = readFileSync('src/components/professionalReport/DaonDetail7PageMaster.tsx', 'utf8');
  if (!d7.includes('const frame = reportFrameCopy(model.identity.reportPurpose?.value);')) fail('7P must derive frame copy from the report purpose');
  for (const use of ['subtitle={frame.p1Subtitle}', '{frame.p1PointsBar}</SectionBar>', 'title={frame.p1InsightTitle}', 'subtitle={frame.p3Subtitle}', '<SectionBar>{frame.p4ReasonsBar}</SectionBar>', 'subtitle={frame.p5Subtitle}', '<SectionBar>{frame.p6DecisionBar}</SectionBar>', 'subtitle={frame.p7Subtitle}', '<b>{frame.p7CaseLabel}</b>']) if (!d7.includes(use)) fail(`7P must use ${use}`);
  if (!readFileSync('src/components/professionalReport/DaonReportOpeningPage.tsx', 'utf8').includes('{reportFrameCopy(model.identity.reportPurpose?.value).coverNotice}')) fail('cover notice must come from reportFrameCopy');
  // Rehearsal v04 item 4: with 추천용도(C6) empty, page 2 must not list uses the data does not support (e.g. '주거' on a commercial lot).
  if (d7.includes("'사옥, 주거, 업무, 복합공간 등")) fail('7P page 2 default use line must not list fixed uses (주거 …) when 추천용도 is empty');
  if (!d7.includes("display(model.investment.recommendedUse, '활용 방향은 용도지역별 허용 용도 확인과 인허가·현장검토 후 확정합니다.')")) fail('7P page 2 default use line must be the neutral line');
  console.log('PASS 7P/cover: 매입·ACQUISITION copy only for exclusive_sale (analysis/empty → neutral); page 2 default lists no uses');
}

// 루치오 2026-11-27 (WhicNagi): '계산불가'·'계산 불가' 같은 부정어 금지, 시도하지 않은 값은 '미입력'. src·api 어디에도 남기지 않는다.
{
  const { readdirSync, statSync } = await import('node:fs');
  const banned = /계산\s*불가/;
  const hits = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = `${dir}/${name}`;
      if (statSync(path).isDirectory()) { if (name !== 'node_modules') walk(path); continue; }
      if (!/\.(ts|tsx|js|jsx|mjs|cjs|json|html|css)$/.test(name)) continue;
      readFileSync(path, 'utf8').split('\n').forEach((line, i) => { if (banned.test(line)) hits.push(`${path}:${i + 1}`); });
    }
  };
  for (const root of ['src', 'api']) walk(root);
  if (hits.length) fail(`'계산 불가'/'계산불가' 금지 (미입력 사용): ${hits.join(', ')}`);
  console.log('PASS no 계산 불가/계산불가 in src·api');
}
