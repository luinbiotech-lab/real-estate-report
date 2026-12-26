// DA:ON report-draft agent — P1 S8 render decisions as pure functions (used by scripts/rehearsal-report.mjs and each
// mutated in scripts/validate-report-agent-p1.mjs). `rendered` = [[kind, {text, pages, layout, dom:[{kind, detailPage,
// pageNumber, text}]}], …] for '1P' and '7P'.
import { squash } from './forbidden.mjs';

/** Forbidden-term hits over PDF text and per-page DOM text: [{term, kind, source:'PDF'|'DOM', where}]. Whitespace-insensitive. */
export function forbiddenScan(rendered, list) {
  const hits = [];
  for (const { term } of list) {
    for (const [kind, r] of rendered) {
      if (squash(r.text).includes(squash(term))) hits.push({ term, kind, source: 'PDF', where: `${kind} PDF` });
      (r.dom || []).forEach((p, i) => { const t = squash(p.text); const at = t.indexOf(squash(term)); if (at >= 0) hits.push({ term, kind, source: 'DOM', where: `${kind} ${i + 1}쪽「${t.slice(Math.max(0, at - 12), at + term.length + 12)}」` }); });
    }
  }
  return hits;
}

/**
 * Lines that are nothing but placeholder wording. `pattern` is the app's REPORT_PLACEHOLDER_PATTERN; a line is flagged
 * only when removing every match (and punctuation / spaces) leaves nothing, so longer app copy such as scenarioEvidence
 * '… 업종별 허용 여부 확인 필요' is not flagged.
 */
export function placeholderLines(rendered, pattern) {
  const re = new RegExp(pattern.source, 'g');
  const out = [];
  for (const [kind, r] of rendered) for (const p of r.dom || []) for (const line of String(p.text).split('\n').map((l) => l.trim()).filter(Boolean)) {
    if (new RegExp(pattern.source).test(line) && line.replace(re, '').replace(/[\s.,·:;!?()\-–—。]/g, '') === '') out.push(`${kind}: ${line}`);
  }
  return out;
}

/** ① 1P is one page ② every PDF page box is A4 (794×1123 CSS px ±1) and no broken image. */
export function layoutChecks(one, seven) {
  const a4 = (r) => r.layout.pageBoxes.length > 0 && r.layout.pageBoxes.every((b) => Math.abs(b.width - 794) <= 1 && Math.abs(b.height - 1123) <= 1);
  return {
    onePage: { ok: one.pages === 1, detail: `${one.pages}쪽` },
    a4: { ok: a4(one) && a4(seven) && one.layout.brokenImages === 0 && seven.layout.brokenImages === 0, detail: `1P ${one.layout.pageBoxes.length}상자 · 7P ${seven.layout.pageBoxes.length}상자 · 깨진 사진 ${one.layout.brokenImages + seven.layout.brokenImages}` },
  };
}

/** ⑤ 7P detail page numbers run 01, 02, … with no gap. */
export function sequentialPageNumbers(numbers) {
  return numbers.length > 0 && numbers.every((n, i) => /^\d{2}$/.test(String(n)) && Number(n) === i + 1);
}

/**
 * ⑥ rendered 7P detail pages must be the S7 prediction: same count AND same page ids (data-detail-page), in order.
 * required=true (agent fixtures): a missing prediction is a FAIL, not a record.
 */
export function planMatches(expect, renderedPageIds, { required = false } = {}) {
  if (!expect || !Array.isArray(expect.detailPages)) return { status: required ? 'FAIL' : 'RECORD', detail: `렌더 ${renderedPageIds.join(',') || '없음'} (S7 예측 없음)` };
  const ok = renderedPageIds.length === expect.detailPageCount && renderedPageIds.join(',') === expect.detailPages.join(',');
  return { status: ok ? 'PASS' : 'FAIL', detail: `렌더 ${renderedPageIds.join(',')} / 예측 ${expect.detailPages.join(',')}${ok ? '' : ' — 예측과 다름: 쪽 생략 규칙을 잘못 읽었거나 adapter가 틀림'}` };
}

/**
 * ⑦ negative control: the base fixture's purpose-conditional terms, scanned on an exclusive_sale render, must ALL be found,
 * and found in both 1P and 7P and in both PDF text and DOM text — otherwise a broken extractor or term list would pass.
 */
export function negativeControlVerdict(hits, purposeTerms) {
  const found = new Set(hits.map((h) => h.term));
  const missingTerms = purposeTerms.map((t) => t.term).filter((t) => !found.has(t));
  const coverage = ['1P', '7P'].flatMap((k) => ['PDF', 'DOM'].map((s) => [`${k} ${s}`, hits.some((h) => h.kind === k && h.source === s)]));
  const missingCoverage = coverage.filter(([, ok]) => !ok).map(([n]) => n);
  return { ok: purposeTerms.length > 0 && !missingTerms.length && !missingCoverage.length, missingTerms, missingCoverage, count: hits.length };
}

/**
 * ③ no request left the machine. App /api calls other than the in-process PDF engine are aborted by the rehearsal (so a
 * local dev proxy can never pass them on) and only recorded; they are not part of the rendered report.
 */
export function networkChecks(log) {
  const blocked = log.blockedApi || [];
  return {
    external: { ok: log.externalRequests.length === 0, detail: `${log.externalRequests.length}건${log.externalRequests.length ? `: ${log.externalRequests.slice(0, 3).join(' ')}` : ''}` },
    api: { detail: `앱 /api 호출 ${blocked.length}건 막음${blocked.length ? `: ${[...new Set(blocked)].slice(0, 3).join(' ')}` : ''}` },
  };
}
