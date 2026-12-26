// DA:ON report-draft agent — P1 S8 render text checks (pure; used by scripts/rehearsal-report.mjs and unit-tested with
// mutations in scripts/validate-report-agent-p1.mjs). Input `rendered` = [[kind, {text, dom:[{text}]}], …].
import { loadForbiddenConfig, squash } from './forbidden.mjs';

/** Forbidden-term hits over PDF text and per-page DOM text: [{term, where}]. Whitespace-insensitive. */
export function forbiddenScan(rendered, list) {
  const hits = [];
  for (const { term } of list) {
    for (const [kind, r] of rendered) {
      if (squash(r.text).includes(squash(term))) hits.push({ term, where: `${kind} PDF` });
      (r.dom || []).forEach((p, i) => { const t = squash(p.text); const at = t.indexOf(squash(term)); if (at >= 0) hits.push({ term, where: `${kind} ${i + 1}쪽「${t.slice(Math.max(0, at - 12), at + term.length + 12)}」` }); });
    }
  }
  return hits;
}

/**
 * Lines that are nothing but a placeholder phrase (REPORT_PLACEHOLDER_PATTERN wording) — a placeholder is forbidden only
 * when it is the whole value. App copy like scenarioEvidence '… 확인 필요' inside a longer line is allowed.
 */
export function placeholderLines(rendered, cfg = loadForbiddenConfig().render.placeholderWholeValue) {
  const re = /^(확인 필요|검토 필요|분석 필요)[.。]?$/;
  const out = [];
  for (const [kind, r] of rendered) for (const p of r.dom || []) for (const line of String(p.text).split('\n').map((l) => l.trim()).filter(Boolean)) {
    if (re.test(line) && !cfg.allowLinePatterns.some((a) => line.includes(a))) out.push(`${kind}: ${line}`);
  }
  return out;
}

/** S8 ⑥: rendered 7P detail page count must equal the S7 prediction. */
export function planMatches(expect, renderedDetailCount) {
  if (!expect || !Number.isInteger(expect.detailPageCount)) return { status: 'RECORD', detail: `${renderedDetailCount}쪽 (S7 예측 없음)` };
  const ok = renderedDetailCount === expect.detailPageCount;
  return { status: ok ? 'PASS' : 'FAIL', detail: `렌더 ${renderedDetailCount}쪽 / 예측 ${expect.detailPageCount}쪽(${(expect.detailPages || []).join(',')})${ok ? '' : ' — 예측과 다름: 쪽 생략 규칙을 잘못 읽었거나 adapter가 틀림'}` };
}
