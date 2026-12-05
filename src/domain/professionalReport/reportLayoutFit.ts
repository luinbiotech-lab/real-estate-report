/*
 * Text-overflow guard and auto-fit for the printed 1P and detail MASTER (루인 review 2026-12-05, #86 7427905191).
 *
 * Every MASTER page is a fixed A4 box whose cards and body clip overflow. A long stored sentence (for example an 11-line
 * risk note) used to disappear silently inside a card. This module:
 *   1. finds every text that is cut by any clipping box on its page (vertical), with no "…" to show it,
 *   2. shrinks a detail page's body content in small steps (zoom 0.96 → 0.92 → 0.88) until nothing is cut,
 *   3. reports what is still cut, with the page and section, so PDF save and browser print can be blocked.
 * The same code runs in the preview, before browser print, and in the fixed PDF engine (render.html), so the three
 * output paths cannot disagree. It never edits or shortens report text.
 */

export type ReportLayoutIssue = { page: number; pageTitle: string; section: string; text: string };

export const REPORT_PAGE_SELECTOR = '.d1-sheet, .daon-frame-page, .daon-detail-page';
/** Smallest body scale: 7.6px card text stays at or above about 6.7px (about 5pt) when printed. */
export const REPORT_FIT_STEPS = [0.96, 0.92, 0.88] as const;
const FIT_TARGET = ':scope > .dd-body > *';

const visible = (style: CSSStyleDeclaration) => style.display !== 'none' && style.visibility !== 'hidden';
const clips = (style: CSSStyleDeclaration) => /hidden|clip/.test(`${style.overflow} ${style.overflowY}`);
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

function pageIssues(page: Element, index: number): ReportLayoutIssue[] {
  const issues: ReportLayoutIssue[] = [];
  const title = pageTitle(page);
  const number = pageNumber(page, index);
  for (const el of page.querySelectorAll('*')) {
    if (el.children.length || !clean(el.textContent)) continue;
    const style = getComputedStyle(el);
    if (!visible(style)) continue;
    const r = el.getBoundingClientRect();
    if (!r.height) continue;
    // Silent cut only: a clipping box hides part of the text with no mark. A line clamp ends with a visible "…" and is the
    // MASTER's designed shortening (the 1P already warns about it and offers short labels), so it is not counted here.
    let cut = false;
    // Any clipping ancestor on the page, up to and including the page itself.
    for (let a: Element | null = el.parentElement; !cut && a; a = a.parentElement) {
      if (clips(getComputedStyle(a))) {
        const ar = a.getBoundingClientRect();
        if (r.bottom > ar.bottom + 1 || r.top < ar.top - 1) cut = true;
      }
      if (a === page) break;
    }
    if (cut) issues.push({ page: number, pageTitle: title, section: sectionOf(el, page), text: clean(el.textContent).slice(0, 40) });
  }
  return issues;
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
  const places = [...new Map(issues.map((issue) => [`${issue.page}|${issue.section}`, issue])).values()].slice(0, 3)
    .map((issue) => `${issue.page}쪽${issue.pageTitle ? `(${issue.pageTitle})` : ''}${issue.section ? ` '${issue.section}' 칸` : ''}: "${issue.text}…"`);
  return `글이 칸을 넘쳐 일부가 인쇄되지 않아 저장을 멈췄습니다. 고칠 곳: ${places.join(' / ')}. 데이터룸에서 해당 문구를 줄이거나 나눈 뒤 다시 저장해 주세요.`;
}
