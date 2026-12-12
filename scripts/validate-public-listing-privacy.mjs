// Public listing privacy contract (2026-11-16, 루인 #65 "public listing privacy and access").
// The buyer-facing listing is built only from buildPublicListingSnapshot (allowlist). This validator feeds it a property
// and Data Room evidence full of private canaries (lot number, detail address, owner / tenant / manager identity, phone,
// e-mail, internal id and name, notes, file-name source labels, signed photo URL, comparable deal rows) and fails if any
// canary survives anywhere in the snapshot, if the snapshot grows a field outside the allowlist, or if the pages read
// the Property row directly instead of the snapshot.
import { readFileSync } from 'node:fs';
import { importTs } from './lib/ts-module-loader.mjs';

const snap = await importTs('src/domain/platform/publicListingSnapshot.ts');
const ledger = await importTs('src/domain/platform/evidenceLedger.ts');
const fail = (message) => { throw new Error(message); };
let checks = 0;
const expect = (ok, message) => { checks += 1; if (!ok) fail(message); };

// 1. Free-text scrubbing.
const scrubCases = [
  ['방배동 815-11 앞 8m 도로', '방배동 앞 8m 도로'],
  ['동광로18길 7 접면, 도로 8m 접함', '동광로18길 접면, 도로 8m 접함'],
  ['산12-3 임야 인접', '임야 인접'],
  ['123번지 일대', '일대'],
  ['3층 301호 공실', '3층 공실'],
  ['문의 010-1234-5678 / broker@example.com', '문의 /'],
  ['2010-05-12 사용승인', '2010-05-12 사용승인'],
  ['도보 7분', '도보 7분'],
  ['지하 1층 · 지상 5층', '지하 1층 · 지상 5층'],
  ['제2종일반주거지역', '제2종일반주거지역'],
];
for (const [input, want] of scrubCases) expect(snap.scrubPublicText(input) === want, `공개 문구 정리 오류: "${input}" → "${snap.scrubPublicText(input)}" (기대 "${want}")`);

// 2. Source names: allowlisted document names only; file names / notes fall back to the source type.
expect(snap.publicSourceLabel('건축물대장', '공식 문서', '2026-11-10') === '건축물대장(2026-11-10 자료)', '허용 서류명은 그대로');
expect(snap.publicSourceLabel('방배동 815-11 등기부등본.pdf', '공식 문서', '') === '공식 문서', '파일명 출처는 출처 종류로만 표시');
expect(snap.publicSourceLabel('홍길동 소유자 메모', '사용자 입력', '2026-11-01') === '사용자 입력(2026-11-01 자료)', '메모 출처는 출처 종류로만 표시');

// 3. Photos: policy and signed links.
expect(snap.publicPhotoUrl({ id: 'x', mainImage: '/assets/front.jpg' }) === '/assets/front.jpg', '허용 사진은 공개');
expect(snap.publicPhotoUrl({ id: 'x', mainImage: 'https://x.supabase.co/storage/v1/object/sign/m/a.jpg?token=abc' }) === '', '서명(만료) 링크 사진은 공개하지 않음');
expect(snap.publicPhotoUrl({ id: 'x', mainImage: 'https://s3.example.com/a.jpg?X-Amz-Signature=1' }) === '', 'S3 서명 링크 사진은 공개하지 않음');
expect(snap.publicPhotoUrl({ id: 'x', mainImage: '/assets/front.jpg', internalPhotoAllowed: false }) === '', '사진 공개 금지 물건은 사진 없음');
expect(snap.publicPhotoUrl({ id: 'daon-bangbae-815-11', name: '방배동 815-11', address: '서울특별시 서초구 방배동 815-11', mainImage: '/assets/front.jpg', internalPhotoAllowed: true }) === '', '방배 815-11은 플래그와 무관하게 사진 없음');

// 4. Full snapshot with private canaries.
const CANARY = {
  id: 'prop-internal-7f3a9c',
  name: '홍길동빌딩(815-11)',
  lot: '815-11',
  detail: '비밀상세주소-B동',
  owner: '소유자김철수',
  tenant: '임차인박영희',
  manager: '담당자이몽룡',
  phone: '010-9876-5432',
  email: 'private.broker@example.com',
  company: '비밀중개법인',
  note: '내부메모-매도인급매',
  risk: '근저당-채권최고액-비공개',
  file: '방배동815-11_등기부등본_원본.pdf',
  photo: 'https://x.supabase.co/storage/v1/object/sign/media/a.jpg?token=SIGNEDTOKEN123',
  deal: '비교거래-역삼동123-4',
  rationale: '협상가근거-비공개',
};
const property = {
  id: CANARY.id, propertyNumber: 'P-0001', name: CANARY.name, buildingName: CANARY.name, tradeType: '매매',
  salePrice: 4_150_000_000, deposit: 300_000_000, monthlyRent: 12_000_000, negotiable: true, occupancyStatus: `${CANARY.tenant} 영업 중`,
  listingStatus: 'on_market', listingStatusSource: CANARY.manager, listingStatusCheckedAt: '2026-11-01', listingStatusNote: CANARY.note,
  address: `서울특별시 서초구 방배동 ${CANARY.lot}`, detailAddress: CANARY.detail, latitude: 37.481234, longitude: 126.991234,
  nearbyStation: '방배역', stationDistance: '도보 7분', roadCondition: `방배동 ${CANARY.lot} 앞 8m 도로, 문의 ${CANARY.phone}`,
  landAreaPyeong: 92.4, landAreaSqm: 305.5, totalFloorAreaPyeong: 300, totalFloorAreaSqm: 991.7, buildingAreaPyeong: 55,
  brokerAchievablePrice: 3_900_000_000, brokerAchievablePriceRationale: CANARY.rationale,
  zoning: '제2종일반주거지역', mainUse: '근린생활시설', structure: '철근콘크리트구조', basementFloors: 1, groundFloors: 5, completionDate: '2010-05-12',
  buildingCoverageRate: 59, floorAreaRatio: 199, elevator: '있음', parkingSpaces: 5,
  features: CANARY.note, investmentPoints: CANARY.note, locationAnalysis: CANARY.note, developmentPlan: CANARY.note, recommendedUse: '',
  risks: CANARY.risk, overallOpinion: CANARY.note, nearbyTransactions: CANARY.deal,
  managerName: CANARY.manager, managerPhone: CANARY.phone, managerEmail: CANARY.email, companyName: CANARY.company,
  mainImage: CANARY.photo, additionalImages: [CANARY.photo], mapImage: '', locationAnalysisImage: '',
  briefingItems: [{ id: 'b', title: CANARY.owner, body: CANARY.owner }], briefingUpdatedAt: '', recordClass: 'operational',
  createdAt: '2026-11-01', updatedAt: '2026-11-15',
};
const ver = { id: 'v', propertyId: CANARY.id, fieldKey: 'zoning', status: 'verified', note: CANARY.note, verifiedAt: '2026-11-10T01:00:00Z', verifiedBy: CANARY.manager, createdAt: '', updatedAt: '2026-11-10' };
const sources = [
  { id: 's1', propertyId: CANARY.id, fieldKey: 'zoning', sourceType: 'official_document', sourceName: CANARY.file, collectedAt: '2026-11-09T00:00:00Z', verificationStatus: 'verified', metadata: { owner: CANARY.owner }, createdAt: '' },
  { id: 's2', propertyId: CANARY.id, fieldKey: 'zoning', sourceType: 'official_document', sourceName: '토지이용계획확인서', collectedAt: '2026-11-08T00:00:00Z', verificationStatus: 'verified', metadata: {}, createdAt: '' },
];
const proof = ledger.factEvidence('zoning', CANARY.id, [ver], sources);
expect(proof?.publicSources?.length === 2 && proof.publicSources.includes('공식 문서(2026-11-09 자료)') && proof.publicSources.includes('토지이용계획확인서(2026-11-08 자료)'), `공개 근거 라벨 (${JSON.stringify(proof?.publicSources)})`);
const detail = {
  grade: { grade: 'B', label: 'B', hint: '원본 대부분 확보', criteria: [{ key: 'official', label: '필수 공적서류', value: '1/4', met: false }] },
  verifiedFieldKeys: new Set(['zoning']),
  evidence: new Map([['zoning', proof]]),
  checklist: [{ key: 'risk', label: '규제·리스크 점검', state: 'open', detail: `확인 필요 1건 (${CANARY.lot} 위반건축물)` }],
  market: { points: [{ tradeDate: '2026-10-01', unitPrice: 1, label: CANARY.deal, address: CANARY.deal }], count: 1, min: 1, max: 2, median: 1, latestTradeDate: '2026-10-01', subjectUnitPrice: 1, deltaPct: 0, band: 'within', headline: '대상 4,491만 원/평', basis: ['비교거래는 후보 사례입니다.'] },
  readyReport: { version: 3, generatedAt: '2026-11-12' },
};

const ALLOWED_KEYS = ['place', 'title', 'mainUse', 'tradeType', 'priceText', 'salePrice', 'landAreaPyeong', 'recordClass', 'photo', 'photoNote', 'facts', 'pending', 'grade', 'checklist', 'market', 'readyReport'].sort();
const FORBIDDEN = Object.entries(CANARY).map(([key, value]) => [key, value]).concat([['token', 'SIGNEDTOKEN'], ['lotDigits', '815'], ['latitude', '37.481234'], ['deposit', '300000000'], ['achievable', '3900000000']]);
for (const level of ['gu', 'dong']) {
  const snapshot = snap.buildPublicListingSnapshot(property, detail, level);
  const json = JSON.stringify(snapshot);
  expect(JSON.stringify(Object.keys(snapshot).sort()) === JSON.stringify(ALLOWED_KEYS), `공개 스냅샷 필드가 허용 목록과 다름 (${Object.keys(snapshot).join(',')})`);
  for (const [key, value] of FORBIDDEN) expect(!json.includes(value), `[${level}] 공개 스냅샷에 비공개 값(${key}) 노출: ${value}`);
  expect(!snapshot.market || !('points' in snapshot.market), `[${level}] 비교거래 원본 행은 공개하지 않음`);
  expect(snapshot.photo === '' && snapshot.photoNote.length > 0, `[${level}] 서명 링크 사진은 빼고 이유 표시`);
  expect(snapshot.facts.every((fact) => ['key', 'label', 'value', 'badge', 'proof'].includes(Object.keys(fact)[0])), `[${level}] 사실 항목 형식`);
}
const dong = snap.buildPublicListingSnapshot(property, detail, 'dong');
expect(dong.title === '서울특별시 서초구 방배동 근린생활시설', `공개 제목 (${dong.title})`);
expect(dong.facts.find((fact) => fact.key === 'roadCondition')?.value === '방배동 앞 8m 도로, 문의', `도로 조건 정리 (${dong.facts.find((fact) => fact.key === 'roadCondition')?.value})`);
expect(dong.facts.find((fact) => fact.key === 'completionDate')?.value === '2010-05-12', '사용승인일은 날짜 그대로');
// The 'full' level is the broker's explicit choice; it may show the lot but still nothing else private.
const full = JSON.stringify(snap.buildPublicListingSnapshot(property, detail, 'full'));
for (const [key, value] of FORBIDDEN.filter(([key]) => !['lot', 'lotDigits'].includes(key))) expect(!full.includes(value), `[full] 전체 주소 공개여도 비공개 값(${key}) 노출 금지: ${value}`);

// 5. Pages render only from the snapshot.
const strip = (source) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const preview = strip(readFileSync('src/pages/PublicListingPreviewPage.tsx', 'utf8'));
const explore = strip(readFileSync('src/pages/ExplorePage.tsx', 'utf8'));
expect(preview.includes('buildPublicListingSnapshot(property, trust, level)'), '공개 미리보기는 스냅샷으로 렌더');
const previewRowReads = [...preview.matchAll(/property\.(\w+)/g)].map((match) => match[1]);
expect(previewRowReads.length === 0, `공개 미리보기가 Property 행을 직접 읽음: ${previewRowReads.join(', ')}`);
expect(!/trust\??\.(evidence|market|checklist|grade|readyReport)/.test(preview), '공개 미리보기가 자료실 결과를 직접 읽음(스냅샷 우회)');
expect(explore.includes('buildPublicListingSnapshot(property, row)') && /card\.photo/.test(explore) && /card\.title/.test(explore), '탐색 카드는 스냅샷으로 렌더');
const cardBlock = explore.slice(explore.indexOf('<ul className="explore-cards">'), explore.indexOf('</ul>', explore.indexOf('<ul className="explore-cards">')));
const cardRowReads = [...cardBlock.matchAll(/property\.(\w+)/g)].map((match) => match[1]).filter((field) => field !== 'id');
expect(cardRowReads.length === 0, `탐색 카드가 Property 행을 직접 읽음: ${cardRowReads.join(', ')}`);

// 6. Phase 2 publish (2026-11-18): the buyer page and the shared view read only the published snapshot.
const listingView = strip(readFileSync('src/components/platform/PublicListingView.tsx', 'utf8'));
const publicPage = strip(readFileSync('src/pages/PublicListingPage.tsx', 'utf8'));
const store = strip(readFileSync('src/services/publicListingStore.ts', 'utf8'));
const app = strip(readFileSync('src/App.tsx', 'utf8'));
for (const [name, source] of [['공유 매물 화면', listingView], ['공개 매물 페이지', publicPage]]) {
  expect(![...source.matchAll(/property\.(\w+)/g)].length, `${name}이 Property 행을 읽음`);
  expect(!/propertyRepository|propertyDataRoomRepository|remoteDataGateway|platformListingService/.test(source), `${name}이 업무 자료 저장소를 읽음`);
}
expect(publicPage.includes('publicListingStore.getPublished(publicId)') && publicPage.includes('view={record.snapshot}'), '공개 페이지는 게시된 스냅샷만 렌더');
expect(publicPage.includes('<PublicListingBody key={publicId}') && publicPage.includes('loaded.publicId === publicId'), '공개 번호가 바뀌면 화면·문의창을 새로 시작하고, 이전 번호의 응답은 버림(루인 #71)');
const buyerRead = store.slice(store.indexOf('async getPublished(publicId)'), store.indexOf('async submitInquiry(publicId, input)'));
expect(buyerRead.includes('headers: anonHeaders') && !buyerRead.includes('staffHeaders') && buyerRead.includes('status=eq.published'), '구매자 조회는 anon 키로 게시 상태만');
expect(!/BUYER_COLUMNS = '[^']*property_id/.test(store), '구매자 조회 열에 내부 물건 번호 없음');
expect(store.includes("status: 'draft', address_level: level") && store.includes("status: 'published', address_level: level"), '새 행은 draft로 넣고 게시는 별도 갱신(RLS: 대표·관리자만)');
// 2026-12-11: the public market /p joins /p/<id>; nothing else may skip the login.
expect(/function isPublicPath\(pathname: string\) \{\s*return pathname === '\/p' \|\| pathname\.startsWith\('\/p\/'\);\s*\}/.test(app) && /if \(isPublicPath\(pathname\)\)/.test(app) && app.indexOf('if (isPublicPath(pathname))') < app.indexOf('<ProductionAuthGate>'), '/p(공개 매물 목록)와 /p/ 공개 주소만 로그인 밖에서 열림');
// 2026-11-21 retention: the consent text and the DB job must say the same periods (연락처 90일, 이름·내용 3년).
{
  const retention = readFileSync('supabase/migrations/20261121030000_daon_inquiry_contact_retention.sql', 'utf8');
  expect(publicPage.includes('연락처는 접수일로부터 90일 뒤 삭제') && publicPage.includes('3년 보관 뒤 삭제'), '문의 동의 문구에 연락처 90일·이력 3년 보관 기간 표시');
  expect(retention.includes("interval '90 days'") && retention.includes('set contact = null') && retention.includes("interval '3 years'") && retention.includes('cron.schedule('), '보관 작업: 90일 뒤 연락처 삭제, 3년 뒤 행 삭제, 매일 예약');
  expect(retention.includes('contact is not null or contact_purged_at is not null'), '새 문의는 연락처 없이 넣을 수 없음');
}
const pub = await importTs('src/domain/platform/publicInquiry.ts');
{
  const base = { kind: 'inquiry', name: '김매수', contact: '010-1111-2222', message: '', consent: true };
  expect(pub.inquiryProblems(base).length === 0, '정상 문의는 통과');
  expect(pub.inquiryProblems({ ...base, consent: false }).some((m) => m.includes('동의')), '동의 없으면 문의 불가');
  expect(pub.inquiryProblems({ ...base, contact: '010' }).length === 1, '연락처 5자 미만 거부(DB 제약과 같음)');
  expect(pub.inquiryProblems({ ...base, message: 'x'.repeat(1001) }).length === 1, '내용 1000자 초과 거부(DB 제약과 같음)');
}
// Publish guard: blocks the full address, samples (remote), and anything private that slipped into the snapshot.
const opProperty = { ...property, recordClass: 'operational' };
const opSnap = snap.buildPublicListingSnapshot(opProperty, detail, 'dong');
expect(snap.publishBlockers(opProperty, opSnap, 'dong').length === 0 || snap.publishBlockers(opProperty, opSnap, 'dong').every((r) => !r.includes('들어 있습니다')), `정상 스냅샷에서 개인정보 차단 오탐 없음 (${snap.publishBlockers(opProperty, opSnap, 'dong').join(' / ')})`);
expect(snap.publishBlockers(opProperty, snap.buildPublicListingSnapshot(opProperty, detail, 'full'), 'full').some((r) => r.includes('전체 주소')), '전체 주소 게시 차단');
const leaked = { ...opSnap, facts: [...opSnap.facts, { key: 'x', label: 'x', value: `연락 ${property.managerPhone}`, badge: 'input' }] };
expect(snap.publishBlockers(opProperty, leaked, 'dong').some((r) => r.includes('담당자 전화')), '스냅샷에 섞인 담당자 전화 차단');
const lotLeak = { ...opSnap, title: `${opSnap.title} ${property.address.match(/\d+-\d+/)?.[0] ?? ''}` };
expect(snap.publishBlockers(opProperty, lotLeak, 'dong').some((r) => r.includes('지번')), '스냅샷에 섞인 지번 차단');
expect(snap.publishBlockers({ ...property, recordClass: 'sample' }, { ...opSnap, recordClass: 'sample' }, 'dong').some((r) => r.includes('샘플')), '샘플 물건 게시 차단(운영)');
// 중개사무소 표시사항 (2026-11-26): required to publish; the office block itself is not a leak.
expect(snap.publishBlockers(opProperty, opSnap, 'dong').some((r) => r.includes('중개사무소 정보')), '중개사무소 정보 없으면 게시 차단');
const office = { name: `${property.companyName || '테스트'} 공인중개사사무소`, address: '서울 테스트구 테스트로 1', phone: property.managerPhone || '02-000-0000', registrationNumber: '11650-2026-00000', representative: property.managerName || '홍길동', registrationCheckSource: '국가공간정보포털 부동산중개업 조회', registrationCheckedAt: '2026-11-27' };
// 2026-11-27 루인 #86 RB-5a07a4d: office values need an official registration check (source + date) before publishing.
expect(snap.publishBlockers(opProperty, { ...opSnap, office: { ...office, registrationCheckSource: '' } }, 'dong').some((r) => r.includes('등록정보 확인')), '등록정보 확인 방법 없으면 게시 차단');
expect(snap.publishBlockers(opProperty, { ...opSnap, office: { ...office, registrationCheckSource: '지인 확인' } }, 'dong').some((r) => r.includes('등록정보 확인')), '공식 확인 방법이 아니면 게시 차단');
{ // independent review 2026-12-07: anon reads the whole snapshot jsonb, so only the five 표시사항 may be published.
  const pub = snap.publicSnapshot({ ...opSnap, office });
  expect(Object.keys(pub.office).sort().join(',') === 'address,name,phone,registrationNumber,representative', `게시 snapshot에는 표시사항 5개만: ${Object.keys(pub.office)}`);
  expect(!JSON.stringify(pub).includes('registrationCheck'), '등록정보 확인 방법·확인일은 공개 snapshot에 없음');
  expect(snap.publicSnapshot(opSnap) === opSnap, 'office 없으면 그대로');
  const panel = readFileSync('src/components/platform/PublishPanel.tsx', 'utf8');
  expect(panel.includes('publicListingStore.publish(property.id, publicSnapshot(snapshot), level)'), '게시 경로가 publicSnapshot을 사용');
}
expect(snap.publishBlockers(opProperty, { ...opSnap, office: { ...office, registrationCheckedAt: '어제' } }, 'dong').some((r) => r.includes('등록정보 확인')), '확인일 형식이 아니면 게시 차단');
const viewSource = readFileSync('src/components/platform/PublicListingView.tsx', 'utf8');
expect(!viewSource.includes('registrationCheck'), '등록정보 확인 방법·확인일은 공개 화면에 표시하지 않습니다.');
const withOffice = { ...opSnap, office };
expect(!snap.publishBlockers(opProperty, withOffice, 'dong').some((r) => r.includes('중개사무소 정보') || r.includes('들어 있습니다')), `중개사무소 정보는 의도된 표시라 차단하지 않음 (${snap.publishBlockers(opProperty, withOffice, 'dong').join(' / ')})`);
expect(snap.publishBlockers(opProperty, { ...opSnap, office: { ...office, registrationNumber: ' ' } }, 'dong').some((r) => r.includes('등록번호')), '등록번호 빈칸이면 게시 차단');
const officeLeak = { ...withOffice, facts: [...opSnap.facts, { key: 'y', label: 'y', value: `연락 ${property.managerPhone}`, badge: 'input' }] };
expect(snap.publishBlockers(opProperty, officeLeak, 'dong').some((r) => r.includes('담당자 전화')), '사무소 정보가 있어도 본문에 섞인 담당자 전화는 차단');

console.log(`Public listing privacy validation passed (${checks} checks).`);
