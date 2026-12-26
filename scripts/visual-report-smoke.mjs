import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { waitForSeed as waitForReferenceSeed } from './lib/report-qa-fixtures.mjs';
import { annotateFailure } from './lib/qa-annotate.mjs';

const BASE_URL = process.env.REPORT_QA_BASE_URL || 'http://127.0.0.1:4174';
const OUT_DIR = process.env.REPORT_QA_OUT_DIR || 'artifacts/report-qa';
const QA_MAIN_IMAGE = '/__qa__/bangbae-main.svg';
const QA_MAP_IMAGE = '/__qa__/bangbae-map.svg';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function qaSvg(kind) {
  if (kind === 'map') {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900" viewBox="0 0 1200 900"><rect width="1200" height="900" fill="#f6f1e7"/><path d="M0 210H1200M0 560H1200M260 0V900M820 0V900" stroke="#d6c59e" stroke-width="38"/><path d="M0 410H1200M520 0V900" stroke="#9fb5c8" stroke-width="24"/><circle cx="670" cy="430" r="42" fill="#c69237" stroke="#073a69" stroke-width="14"/><text x="730" y="445" font-family="Arial,sans-serif" font-size="44" font-weight="700" fill="#073a69">PROPERTY</text><text x="60" y="830" font-family="Arial,sans-serif" font-size="34" fill="#5a6a78">LOCATION QA MAP</text></svg>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1100" viewBox="0 0 1600 1100"><defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b8d0df"/><stop offset="1" stop-color="#eef1ed"/></linearGradient></defs><rect width="1600" height="1100" fill="url(#sky)"/><rect x="340" y="190" width="900" height="700" fill="#ddd8cf" stroke="#073a69" stroke-width="18"/><rect x="430" y="300" width="180" height="170" fill="#6b859c"/><rect x="720" y="300" width="180" height="170" fill="#6b859c"/><rect x="1010" y="300" width="140" height="170" fill="#6b859c"/><rect x="430" y="570" width="180" height="170" fill="#6b859c"/><rect x="720" y="570" width="180" height="170" fill="#6b859c"/><rect x="1010" y="570" width="140" height="170" fill="#6b859c"/><rect x="690" y="700" width="230" height="190" fill="#8e765c"/><path d="M0 940H1600" stroke="#9b8d78" stroke-width="120"/><text x="70" y="1030" font-family="Arial,sans-serif" font-size="42" font-weight="700" fill="#073a69">EXTERIOR QA IMAGE</text></svg>`;
}

async function waitForQaImages(page, selector, minimumImages) {
  await page.waitForFunction(({ selector, minimumImages }) => {
    const root = document.querySelector(selector);
    if (!root) return false;
    // Bundled brand logo (.daon-logo-img, 2026-11-05) is a build asset, not property media: exclude it from the QA-media check.
    const images = [...root.querySelectorAll('img:not(.daon-logo-img)')];
    return images.length >= minimumImages
      && images.every((image) => (image.getAttribute('src') || '').startsWith('/__qa__/'))
      && images.every((image) => image.complete && image.naturalWidth > 0 && image.naturalHeight > 0);
  }, { selector, minimumImages }, { timeout: 30_000 });
}

await mkdir(OUT_DIR, { recursive: true });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1200 }, deviceScaleFactor: 1 });

await page.route(`**${QA_MAIN_IMAGE}`, (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: qaSvg('hero') }));
await page.route(`**${QA_MAP_IMAGE}`, (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: qaSvg('map') }));

try {
  // Production seed intentionally carries no fake/static Bangbae media. Wait for App's canonical seed to finish,
  // then inject QA-only, policy-valid Data Room exterior media.
  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await page.waitForSelector('body', { timeout: 30_000 });
  // DAON-059: async waitForFunction returned before the seed existed; poll with the shared helper.
  await waitForReferenceSeed(page, 30_000);

  await page.evaluate(async ({ mainImage, mapImage }) => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('real-estate-report');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const property = await new Promise((resolve, reject) => {
        const tx = db.transaction('properties', 'readonly');
        const request = tx.objectStore('properties').get('daon-bangbae-815-11');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      if (!property) throw new Error('Bangbae QA property missing after canonical seed wait');
      property.mainImage = mainImage;
      property.mapImage = mapImage;
      const now = new Date().toISOString();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(['properties', 'propertyMedia'], 'readwrite');
        tx.objectStore('properties').put(property);
        tx.objectStore('propertyMedia').put({
          id: 'qa-bangbae-exterior',
          propertyId: 'daon-bangbae-815-11',
          mediaType: 'image',
          category: 'exterior',
          storagePath: 'qa/bangbae-main.svg',
          url: mainImage,
          fileName: 'bangbae-main.svg',
          mimeType: 'image/svg+xml',
          caption: 'QA 대표 외관',
          aiTags: [],
          verificationStatus: 'confirmed',
          sortOrder: 0,
          isPrimary: true,
          createdAt: now,
          updatedAt: now,
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }, { mainImage: QA_MAIN_IMAGE, mapImage: QA_MAP_IMAGE });

  await page.goto(`${BASE_URL}/document/proposal/daon-bangbae-815-11`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.d1-sheet', { timeout: 30_000 });
  // 2026-12-04 (#83, 루인 option A): the 1P prints no map, so only the exterior photo is expected here.
  await waitForQaImages(page, '.d1-sheet', 1);
  const onePage = await page.evaluate(() => {
    const sheet = document.querySelector('.d1-sheet');
    if (!(sheet instanceof HTMLElement)) throw new Error('1P sheet missing');
    const root = document.querySelector('.daon-one-page-master');
    const facts = [...document.querySelectorAll('.d1-fact')].map((item) => item.textContent?.trim() || '');
    const logos = [...sheet.querySelectorAll('img.daon-logo-img')].map((image) => image.complete && image.naturalWidth > 0);
    const images = [...sheet.querySelectorAll('img:not(.daon-logo-img)')].map((image) => ({ src: image.getAttribute('src') || '', width: image.naturalWidth, height: image.naturalHeight }));
    const rect = sheet.getBoundingClientRect();
    const title = sheet.querySelector('.d1-head-copy h1');
    const titleContainer = sheet.querySelector('.d1-head-copy');
    const titleRect = title?.getBoundingClientRect();
    const containerRect = titleContainer?.getBoundingClientRect();
    const titleStyle = title ? getComputedStyle(title) : null;
    return {
      width: rect.width,
      height: rect.height,
      scrollWidth: sheet.scrollWidth,
      scrollHeight: sheet.scrollHeight,
      clientWidth: sheet.clientWidth,
      clientHeight: sheet.clientHeight,
      facts,
      images,
      logos,
      templateId: root?.getAttribute('data-template-id'),
      templateVersion: root?.getAttribute('data-template-version'),
      text: sheet.textContent || '',
      titleText: title?.textContent?.trim() || '',
      titleTextOverflow: titleStyle?.textOverflow || '',
      titleWithinContainer: Boolean(titleRect && containerRect && titleRect.left >= containerRect.left - 1 && titleRect.right <= containerRect.right + 1 && titleRect.top >= containerRect.top - 1 && titleRect.bottom <= containerRect.bottom + 1),
    };
  });

  assert(onePage.templateId === 'DAON_1P_MASTER', `1P template id mismatch: ${onePage.templateId}`);
  assert(onePage.templateVersion === 'daon-1p-v2', `1P template version mismatch: ${onePage.templateVersion}`);
  assert(onePage.facts.length > 0 && onePage.facts.length <= 12, `1P visible facts expected 1..12 after empty-value omission, got ${onePage.facts.length}`);
  assert(!onePage.facts.some((value) => value.includes('확인 필요')), '1P empty-value placeholder should be omitted');
  // #110 (12/12): the canonical seed records no official parking count, and an untouched 0 is "not entered";
  // the 1P must omit the fact rather than print a fabricated '0대 (입력값)'.
  assert(!onePage.facts.some((value) => value.includes('공부상 주차')), '1P prints 공부상 주차 although the seed records none');
  assert(!onePage.facts.some((value) => /(^|[^0-9])0대 \(입력값\)/.test(value)), '1P prints an unentered parking 0 as a value');
  assert(onePage.facts.some((value) => value.includes('현장 주차')), '1P 현장 주차 fact missing');
  assert(!onePage.text.includes('용적률 참고 계산'), '1P deprecated FAR calculated fact is visible');
  // #143 (owner-approved 2026-12-25): the 1P title prefix follows reportPurpose; this fixture sets none → '부동산 보고서'.
  assert(onePage.titleText === '부동산 보고서 | 방배동 815-11 코너빌딩', `1P header title mismatch: ${onePage.titleText}`);
  assert(!/전속매각/.test(onePage.titleText), '1P header prints 전속매각 without an exclusive-sale purpose');
  assert(onePage.titleTextOverflow !== 'ellipsis', '1P header title uses ellipsis');
  assert(onePage.titleWithinContainer, '1P header title is clipped outside its header cell');
  assert(onePage.logos.length > 0 && onePage.logos.every(Boolean), '1P brand logo image missing or failed to load');
  assert(onePage.images.length >= 1 && onePage.images.every((image) => image.width > 0 && image.height > 0), '1P QA fixture images failed to render');
  assert(!onePage.images.some((image) => image.src.includes('map')), '1P must not print the map image (NAVER logo/copyright crop, DAON-058)');
  assert(onePage.images.every((image) => image.src.startsWith('/__qa__/')), '1P unexpected production media dependency in rendered QA');
  assert(onePage.scrollHeight <= onePage.clientHeight + 2, `1P vertical overflow: ${onePage.scrollHeight}/${onePage.clientHeight}`);
  assert(onePage.scrollWidth <= onePage.clientWidth + 2, `1P horizontal overflow: ${onePage.scrollWidth}/${onePage.clientWidth}`);
  await page.screenshot({ path: `${OUT_DIR}/daon-1p.png`, fullPage: true });

  await page.goto(`${BASE_URL}/document/report/daon-bangbae-815-11`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.daon-professional-report-master', { timeout: 30_000 });
  await waitForQaImages(page, '.daon-professional-report-master', 2);
  const professional = await page.evaluate(() => {
    const master = document.querySelector('.daon-professional-report-master');
    const logos = [...master.querySelectorAll('img.daon-logo-img')].map((image) => image.complete && image.naturalWidth > 0);
    const images = [...master.querySelectorAll('img:not(.daon-logo-img)')].map((image) => ({ src: image.getAttribute('src') || '', width: image.naturalWidth, height: image.naturalHeight }));
    const pages = [...master.querySelectorAll('.daon-frame-page, .daon-detail-page')].map((node) => {
      const el = node;
      return {
        masterPage: el.getAttribute('data-master-page') || [...el.classList].find((name) => /^daon-detail-page-[1-7]$/.test(name))?.replace('daon-detail-page-', 'detail-') || '',
        className: el.className,
        scrollWidth: el.scrollWidth,
        scrollHeight: el.scrollHeight,
        clientWidth: el.clientWidth,
        clientHeight: el.clientHeight,
        text: el.textContent || '',
      };
    });
    return {
      templateId: master?.getAttribute('data-template-id'),
      templateVersion: master?.getAttribute('data-template-version'),
      visualMaster: master?.getAttribute('data-visual-master'),
      pages,
      images,
      logos,
      text: master?.textContent || '',
      // A '확인 필요' placeholder is a value cell that holds only that phrase. A sentence such as
      // '업무 사용 시 용도변경 확인 필요' (page 05 scenario caution, b5a1500) is real advice, not a blank value.
      placeholders: [...master.querySelectorAll('*')].filter((el) => !el.children.length && /^\s*(확인 필요|확인필요|-?\s*확인 필요\s*-?)\s*$/.test(el.textContent || '')).map((el) => el.className || el.tagName),
    };
  });

  assert(professional.templateId === 'DAON_DETAIL_7P_MASTER', `Professional template id mismatch: ${professional.templateId}`);
  assert(professional.templateVersion === 'daon-professional-master-v3', `Professional template version mismatch: ${professional.templateVersion}`);
  assert(professional.visualMaster === 'DAON_VISUAL_MASTER_2026_09_22', `Visual master mismatch: ${professional.visualMaster}`);
  const pageNames = professional.pages.map((item) => item.masterPage);
  // The locked MASTER is Opening + seven numbered detail pages + Closing.
  // Legacy core-page markers no longer exist; testing them hid a real report QA failure.
  assert(pageNames.length === 9, `MASTER must render exactly 9 pages: ${pageNames.join(',')}`);
  assert(pageNames[0] === 'opening', `Opening page missing: ${pageNames.join(',')}`);
  for (let pageNumber = 1; pageNumber <= 7; pageNumber += 1) {
    assert(pageNames[pageNumber] === `detail-${pageNumber}`, `MASTER detail page ${pageNumber} missing or out of order: ${pageNames.join(',')}`);
  }
  assert(pageNames.at(-1) === 'closing', `Closing page missing: ${pageNames.join(',')}`);
  for (const [index, item] of professional.pages.entries()) {
    assert(item.scrollHeight <= item.clientHeight + 2, `Professional page ${index + 1} vertical overflow: ${item.scrollHeight}/${item.clientHeight}`);
    assert(item.scrollWidth <= item.clientWidth + 2, `Professional page ${index + 1} horizontal overflow: ${item.scrollWidth}/${item.clientWidth}`);
  }
  assert(professional.logos.length > 0 && professional.logos.every(Boolean), 'Professional MASTER brand logo image missing or failed to load');
  assert(professional.images.length > 0 && professional.images.every((image) => image.width > 0 && image.height > 0), 'Professional MASTER contains broken images');
  assert(professional.images.every((image) => image.src.startsWith('/__qa__/')), 'Professional MASTER has unexpected production media dependency in rendered QA');
  assert(professional.text.includes('DA:ON 소개'), 'Professional MASTER closing content missing');
  assert(!professional.placeholders.length, `Professional MASTER must omit empty-value placeholders: ${professional.placeholders.slice(0, 5).join(', ')}`);
  await page.screenshot({ path: `${OUT_DIR}/daon-professional-master.png`, fullPage: true });

  console.log('Rendered DA:ON professional report smoke QA: PASS');
} catch (error) {
  // Preserve the rendered failure before closing Chromium, including missing-data
  // context. Do not hide a failing MASTER assertion by altering the fixture.
  await page.screenshot({ path: `${OUT_DIR}/report-failure.png`, fullPage: true }).catch(() => {});
  const evidence = await page.evaluate(() => ({
    url: location.href,
    missingValueContexts: [...document.querySelectorAll('.daon-frame-page, .daon-detail-page')]
      .map((el, index) => ({ page: index + 1, text: el.textContent || '' }))
      .filter((item) => item.text.includes('확인 필요'))
      .map((item) => ({ page: item.page, contexts: [...item.text.matchAll(/.{0,70}확인 필요.{0,70}/g)].map((match) => match[0]) })),
  })).catch(() => ({ evidenceUnavailable: true }));
  await writeFile(`${OUT_DIR}/report-failure.json`, JSON.stringify(evidence, null, 2));
  console.error('Rendered report failure evidence:', JSON.stringify(evidence));
  console.error('Rendered DA:ON report smoke QA: FAIL');
  console.error(error);
  annotateFailure('Rendered report smoke QA (design advisory)', error);
  throw error;
} finally {
  await browser.close();
}
