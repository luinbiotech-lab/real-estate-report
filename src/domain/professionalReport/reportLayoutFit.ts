/*
 * Text-overflow guard and auto-fit for the printed 1P and detail MASTER (루인 review 2026-12-05, #86 7427905191).
 *
 * Every MASTER page is a fixed A4 box whose cards and body clip overflow. A long stored sentence (for example an 11-line
 * risk note) used to disappear silently inside a card. This module:
 *   1. finds every text fragment cut by any clipping box on its page (horizontal or vertical), with no "…" to show it,
 *   2. shrinks a detail page's body content in small steps (zoom 0.98 only) until nothing is cut,
 *   3. reports what is still cut, with the page and section, so PDF save and browser print can be blocked.
 * The same code runs in the preview, before browser print, and in the fixed PDF engine (render.html), so the three
 * output paths cannot disagree. It never edits or shortens report text.
 */

/** field: the data-room input whose text overflows the page (the cut text is often a neighbour pushed out by it). */
export type ReportLayoutIssue = { page: number; pageTitle: string; section: string; text: string; field?: string; fieldInferred?: boolean };

export const REPORT_PAGE_SELECTOR = '.d1-sheet, .daon-frame-page, .daon-detail-page';
/**
 * Body scale steps. 루치오 decision 2026-12-06 (card, after the A4 100% 1.00/0.98/0.96 comparison): shrink to 0.98 only
 * (7.6px card text → about 7.45px, 5.6pt). 5.5pt (0.96) was not approved by 루인 (#86 7457137785). Anything that still
 * does not fit is blocked with where to fix it.
 */
export const REPORT_FIT_STEPS = [0.98] as const;
const FIT_TARGET = ':scope > .dd-body > *';

const visible = (style: CSSStyleDeclaration) => style.display !== 'none' && style.visibility !== 'hidden';
const clean = (value: string | null | undefined) => (value || '').replace(/\s+/g, ' ').trim();

function pageTitle(page: Element): string {
  const h1 = page.querySelector('.dd-head h1');
  if (h1 && h1.getAttribute('lang') === 'en') return clean(page.querySelector('.dd-head small')?.textContent);
  return clean(h1?.textContent) || clean(page.querySelector('h1')?.textContent) || clean(page.getAttribute('data-master-page'));
}

/** Nearest card or section heading for a cut text, so the message says where to fix it. */
function sectionOf(el: Element, page: Element): string {
  if (/^(B|H2|H3|H4|STRONG)$/.test(el.tagName)) return clean(el.textContent);
  for (let a: Element | null = el.parentElement; a && a !== page; a = a.parentElement) {
    const heading = [...a.children].find((child) => child !== el && !child.contains(el) && /^(B|H2|H3|H4|STRONG)$/.test(child.tagName) && clean(child.textContent));
    if (heading) return clean(heading.textContent);
  }
  return '';
}

/** The number printed on the page (detail header "04"), else its position in the document. */
function pageNumber(page: Element, index: number): number {
  const printed = Number(page.querySelector('.dd-head[data-page-number]')?.getAttribute('data-page-number'));
  return Number.isFinite(printed) && printed > 0 ? printed : index + 1;
}

/**
 * Values that must never print shortened, not even with a visible "…": prices (루인 review 2026-12-05 7437654274).
 */
export const REPORT_ESSENTIAL_SELECTOR = [
  '.d1-price-band strong', '.dd-price-card strong', '.dd-price-position strong', '.dd-metrics strong',
  // 루인 review 2026-12-06 7448110418: meaning must not be cut, not even with "…".
  '.dd-price-layers-note', '.dd-estimate-basis', '.dd-metric-note', '.dd-acquisition p', '.dd-checklist li',
  '.dd-card-meta', '.dd-scenario-evidence li', '.dd-foot span', '.dd-image.map figcaption',
].join(', ');
const TOLERANCE = 1.5; // px; card borders are 0.25–0.35mm and the border box is compared
const INK_BAND = 0.35; // half-height of the ink band, as a share of the text rect height

type Clipper = { el: Element; box: DOMRect; ellipsis: boolean; clamp: boolean };

/**
 * Checks every visible text fragment (Range client rects of each text node, so text inside a parent that also has child
 * elements is checked too) against every clipping box between it and the page, both horizontally and vertically.
 * Allowed only: a designed one-line "…" (text-overflow: ellipsis) or a designed line clamp, both of which show "…",
 * and never for REPORT_ESSENTIAL_SELECTOR values.
 */
function pageIssues(page: Element, index: number): ReportLayoutIssue[] {
  const issues: (ReportLayoutIssue & { host?: Element })[] = [];
  const title = pageTitle(page);
  const number = pageNumber(page, index);
  const doc = page.ownerDocument;
  const clippers = new Map<Element, Clipper[]>();
  const clippersOf = (el: Element): Clipper[] => {
    const hit = clippers.get(el);
    if (hit) return hit;
    const parent = el === page ? [] : (el.parentElement ? clippersOf(el.parentElement) : []);
    const style = getComputedStyle(el);
    const own: Clipper[] = /hidden|clip/.test(`${style.overflow} ${style.overflowX} ${style.overflowY}`)
      ? [{ el, box: el.getBoundingClientRect(), ellipsis: style.textOverflow === 'ellipsis', clamp: !!style.getPropertyValue('-webkit-line-clamp') && style.getPropertyValue('-webkit-line-clamp') !== 'none' }]
      : [];
    const list = [...own, ...parent];
    clippers.set(el, list);
    return list;
  };
  const walker = doc.createTreeWalker(page, NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  const seen = new Set<Element>();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const host = node.parentElement;
    if (!host || !node.textContent?.trim() || /^(STYLE|SCRIPT|TITLE)$/.test(host.tagName)) continue;
    const style = getComputedStyle(host);
    if (!visible(style)) continue;
    range.selectNodeContents(node);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
    if (!rects.length) continue;
    const essential = !!host.closest(REPORT_ESSENTIAL_SELECTOR);
    let cut = false;
    let parts = rects.map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom }));
    for (const clip of clippersOf(host)) {
      const b = clip.box;
      const horizontal = parts.some((r) => r.right > b.right + TOLERANCE || r.left < b.left - TOLERANCE);
      // A text rect is the font's whole content area (ascent + descent, about 1.2–1.45em), taller than the ink and than a
      // tight line box; glyph ink sits within about the middle 70% of it, so that band is compared vertically.
      const vertical = parts.some((r) => { const c = (r.top + r.bottom) / 2; const h = (r.bottom - r.top) * INK_BAND; return c + h > b.bottom + TOLERANCE || c - h < b.top - TOLERANCE; });
      if ((horizontal && !(clip.ellipsis && !essential)) || (vertical && !(clip.clamp && !essential))) { cut = true; break; }
      // A designed "…" (ellipsis or line clamp) hides the rest on purpose: only what it shows is checked further out.
      if (horizontal || vertical) {
        parts = parts
          .filter((r) => (r.top + r.bottom) / 2 < b.bottom && (r.top + r.bottom) / 2 > b.top && r.left < b.right && r.right > b.left)
          .map((r) => ({ left: Math.max(r.left, b.left), right: Math.min(r.right, b.right), top: r.top, bottom: r.bottom }));
      }
    }
    if (cut && !seen.has(host)) {
      seen.add(host);
      issues.push({ page: number, pageTitle: title, section: sectionOf(host, page), text: clean(host.textContent).slice(0, 40), host });
    }
  }
  range.detach();
  if (issues.length) {
    // Where to fix: the cut text's own input if it has one, else the longest data-room input printed on this page
    // (a long 종합의견 pushes the checklist below it out of the page; the checklist itself is fixed MASTER text).
    const fields = [...page.querySelectorAll<HTMLElement>('[data-report-field]')].filter((el) => clean(el.textContent));
    const longest = fields.sort((a, b) => clean(b.textContent).length - clean(a.textContent).length)[0];
    for (const issue of issues) {
      const own = issue.host?.closest<HTMLElement>('[data-report-field]');
      issue.field = (own || longest)?.dataset.reportField;
      // 루인 review 2026-12-06 7457137785: a field guessed from the page (not the cut text's own input) is a candidate only.
      if (!own && issue.field) issue.fieldInferred = true;
    }
  }
  return issues.map((issue) => { const { host, ...rest } = issue; void host; return rest; });
}

export function findReportLayoutIssues(root: ParentNode): ReportLayoutIssue[] {
  return [...root.querySelectorAll(REPORT_PAGE_SELECTOR)].flatMap((page, index) => pageIssues(page, index));
}

function setScale(page: Element, scale: number) {
  for (const target of page.querySelectorAll<HTMLElement>(FIT_TARGET)) {
    if (scale === 1) target.style.removeProperty('zoom'); else target.style.setProperty('zoom', String(scale));
  }
  if (scale === 1) page.removeAttribute('data-fit-scale'); else page.setAttribute('data-fit-scale', String(scale));
}

/**
 * Re-fits every page from scale 1 and returns what is still cut. Only detail pages with a .dd-body are scaled; the 1P
 * and the opening/closing pages are checked but never scaled (their MASTER layout has no free body to shrink).
 */
export function fitReportLayout(root: ParentNode): ReportLayoutIssue[] {
  const pages = [...root.querySelectorAll(REPORT_PAGE_SELECTOR)];
  pages.forEach((page, index) => {
    setScale(page, 1);
    if (!page.querySelector(FIT_TARGET) || !pageIssues(page, index).length) return;
    for (const scale of REPORT_FIT_STEPS) {
      setScale(page, scale);
      if (!pageIssues(page, index).length) return;
    }
  });
  return findReportLayoutIssues(root);
}

/** One message for the person saving the report: which page, which card, which sentence, and what to do. */
export function describeReportLayoutIssues(issues: ReportLayoutIssue[]): string {
  const places = [...new Map(issues.map((issue) => [`${issue.page}|${issue.field || issue.section}`, issue])).values()].slice(0, 3)
    .map((issue) => {
      const where = `${issue.page}쪽${issue.pageTitle ? `(${issue.pageTitle})` : ''}`;
      const box = issue.section ? ` '${issue.section}' 칸` : '';
      if (issue.field && !issue.fieldInferred) return `${where} 데이터룸 '${issue.field}' 문구가 길어${box} 글이 잘림: "${issue.text}…"`;
      const cause = issue.field ? ` (원인 후보: 이 쪽에서 가장 긴 데이터룸 '${issue.field}' 문구, 확인 필요)` : '';
      return `${where}${box || ' 글'}이 밀려 잘림: "${issue.text}…"${cause}`;
    });
  return `글이 칸을 넘쳐 일부가 인쇄되지 않아 저장을 멈췄습니다. 고칠 곳: ${places.join(' / ')}. 데이터룸에서 해당 문구를 줄이거나 나눈 뒤 다시 저장해 주세요.`;
}
