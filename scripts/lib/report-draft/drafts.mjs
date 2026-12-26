// DA:ON report-draft agent — P1 S5 narrative drafts from rule templates (설계 v0.2 §3.5). No model call.
// Every sentence is checked before it may stay: ① numbers match fact/calc cells (display form, character for character)
// ①-2 proper nouns / use terms come from fact cells or the official raw rows the slot cites ② no forbidden term (derived
// from reportPurpose + verified comparables) ③ activity evidence only as '흔적' ④ length over the limit → warning only,
// never cut ⑤ a source cell that is not an OK fact/calc → the sentence is not written ⑥ a failed sentence is dropped;
// a cell with no surviving sentence stays blank. Every draft is labelled 초안(사람 확인 필요), draftKind 'template'.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LABELS, deepEqual, getPath, sha256 } from './core.mjs';
import { forbiddenHits, forbiddenTerms, loadForbiddenConfig } from './forbidden.mjs';

export const TEMPLATES_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../agents/da-real-estate/report-draft/draft-templates.v1.json');
export const DRAFT_CELL_IDS = Object.freeze(['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C11', 'C12']);
let cachedTemplates = null;
export function loadTemplates() {
  if (!cachedTemplates) {
    const text = readFileSync(TEMPLATES_PATH, 'utf8');
    cachedTemplates = { ...JSON.parse(text), sha256: sha256(text) };
  }
  return cachedTemplates;
}

const fmtNum = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
const eok = (won) => fmtNum(Math.round((won / 1e8) * 100) / 100);
const nonBlank = (v) => typeof v === 'string' && v.trim() !== '';
const SLOT_RE = /\{(\$?[A-Za-z0-9]+(?:\.[A-Za-z]+)?)\}/g;
// Official raw prefixes a derived slot may cite. market.* only for the held C12 (candidates, never facts).
const OFFICIAL_RAW = ['building.', 'landProfile.', 'floors[', 'landUseZones'];
const CANDIDATE_RAW = ['market.'];
// Connector words a derived slot may add between raw terms (not facts, not proper nouns).
const SLOT_VOCAB = {
  $groundUses: ['일부', '층'], $primaryUseFloors: ['층'], $comparableRows: ['억', '대지', '토지'], $cancelSiblings: ['억', '행에', '취소'],
};
export const numericTokens = (text) => String(text ?? '').match(/\d+(?:[,.]\d+)*/g) || [];
export const wordTokens = (text) => String(text ?? '').match(/[가-힣A-Za-z]+/g) || [];
const reEscape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------- slots ----------
const factCell = (cells, id) => {
  const c = cells[id];
  return c && [LABELS.fact, LABELS.calc].includes(c.label) && c.connection === 'OK' && c.value != null ? c : null;
};
function cellSlot(name, ctx) {
  const [id, key] = name.split('.');
  const c = factCell(ctx.cells, id);
  if (!c) return { missing: `${id} 칸이 공식 사실·계산값(연결 OK)이 아님(${ctx.cells[id]?.label || '없음'}/${ctx.cells[id]?.connection || '—'})` };
  if (!key) return { text: c.display, cell: id };
  const v = c.value?.[key];
  if (v == null || v === '') return { missing: `${id}.${key} 값 없음` };
  return { text: typeof v === 'number' ? fmtNum(v) : String(v).trim(), cell: id };
}

function groundFloorUses(ctx) {
  if (ctx.providers.buildingFloors?.connection !== 'OK' || !Array.isArray(ctx.raw.floors)) return null;
  const byFloor = new Map();
  const paths = [];
  ctx.raw.floors.forEach((f, i) => {
    const m = String(f?.floor || '').trim().match(/^(\d+)층$/);
    if (f?.floorType !== '지상' || !m || !nonBlank(f?.mainUse)) return;
    const n = Number(m[1]);
    if (!byFloor.has(n)) byFloor.set(n, []);
    if (!byFloor.get(n).includes(f.mainUse.trim())) byFloor.get(n).push(f.mainUse.trim());
    paths.push(`floors[${i}].floor`, `floors[${i}].mainUse`);
  });
  if (!byFloor.size) return null;
  const order = [];
  for (const uses of byFloor.values()) for (const u of uses) if (!order.includes(u)) order.push(u);
  const floorsWith = (u) => [...byFloor.keys()].filter((n) => byFloor.get(n).includes(u)).sort((a, b) => a - b);
  const primary = order.reduce((best, u) => (floorsWith(u).length > floorsWith(best).length ? u : best), order[0]);
  const pf = floorsWith(primary);
  const contiguous = pf.every((n, i) => i === 0 || n === pf[i - 1] + 1);
  const floorsText = pf.length === 1 ? `${pf[0]}층` : contiguous ? `${pf[0]}~${pf.at(-1)}층` : `${pf.join('·')}층`;
  const extras = [...byFloor.keys()].sort((a, b) => a - b).flatMap((n) => byFloor.get(n).filter((u) => u !== primary)
    .map((u) => `${n}층 ${byFloor.get(n).includes(primary) ? '일부 ' : ''}${u}`));
  return { primary, floorsText, extras, paths };
}

function derivedSlot(name, ctx) {
  const ev = (paths) => paths.map((p) => ({ path: p, raw: getPath(ctx.raw, p) }));
  switch (name) {
    case '$roadSide': {
      if (!factCell(ctx.cells, 'A16') || !nonBlank(ctx.raw.landProfile?.roadSide)) return { missing: 'A16 도로접면 없음' };
      return { text: ctx.raw.landProfile.roadSide.trim(), evidence: ev(['landProfile.roadSide']) };
    }
    case '$groundUses': case '$primaryGroundUse': case '$primaryUseFloors': case '$officePrimaryUse': {
      const g = groundFloorUses(ctx);
      if (!g) return { missing: '층별개요(지상층) 없음 또는 미연결' };
      const evidence = ev(g.paths);
      if (name === '$groundUses') return { text: `${g.floorsText} ${g.primary}${g.extras.length ? `(${g.extras.join(', ')})` : ''}`, evidence };
      if (name === '$primaryGroundUse') return { text: g.primary, evidence };
      if (name === '$primaryUseFloors') return { text: g.floorsText, evidence };
      return new RegExp(ctx.templates.officeUsePattern).test(g.primary) ? { text: '', evidence, flag: true } : { missing: `지상층 주된 용도 '${g.primary}'가 업무 용도 아님` };
    }
    case '$devPlanRows': {
      const c10 = ctx.cells.C10;
      if (!c10 || c10.label !== LABELS.fact || c10.connection !== 'OK' || !Array.isArray(c10.value)) return { missing: 'C10 토지이용계획 행 없음 또는 미연결' };
      const rows = c10.value.filter((l) => l.kind === 'land_use_plan' && !l.reviewFlag && ctx.templates.devPlanTerms.some((t) => l.name.includes(t)));
      if (!rows.length) return { missing: '개발 검토 대상 행(지구단위계획·건축선·고도 등) 없음' };
      return { text: [...new Set(rows.map((l) => l.name))].join('·'), evidence: ev(rows.flatMap((l) => l.paths.map((p) => `${p}.prposAreaDstrcCodeNm`))) };
    }
    case '$completionYear': {
      const a9 = factCell(ctx.cells, 'A9');
      const y = a9 && String(a9.value).match(/^(\d{4})-/);
      return y ? { text: y[1], evidence: ev(['building.completionDate']) } : { missing: 'A9 사용승인일 없음' };
    }
    default: break;
  }
  // C12 (held) — classification rows are candidates; the API matchLevel is used as given.
  const c = ctx.classification;
  if (!c || c.connection !== 'OK' || !c.rows.length) return { missing: `실거래 ${c?.connection || '없음'} — 후보 요약을 쓰지 않음` };
  const rowPaths = (r, keys) => keys.map((k) => `${r.path}.${k}`);
  switch (name) {
    case '$tradeDong': {
      const dongs = [...new Set(c.rows.map((r) => r.legalDong).filter(nonBlank))];
      return dongs.length === 1 ? { text: dongs[0], evidence: ev(c.rows.flatMap((r) => rowPaths(r, ['legalDong']))) } : { missing: `법정동이 ${dongs.length}개` };
    }
    case '$tradeDateRange': {
      const dates = c.rows.map((r) => r.dealDate).filter(nonBlank).sort();
      return dates.length ? { text: dates[0] === dates.at(-1) ? dates[0] : `${dates[0]}~${dates.at(-1)}`, evidence: ev(c.rows.flatMap((r) => rowPaths(r, ['dealDate']))) } : { missing: '계약일 없음' };
    }
    case '$tradeTotal': {
      // Date range and 동 come from the shown rows (≤ 40 per type), so the total is written only when it is the same set.
      const total = ctx.raw.market?.summary?.totalCandidates;
      if (!Number.isInteger(total)) return { missing: 'market.summary 없음' };
      return total === c.rows.length && !c.dropped.length ? { text: String(total), evidence: ev(['market.summary.totalCandidates']) } : { missing: `API 전체 후보 ${total} ≠ 표시 행 ${c.rows.length}(뺀 행 ${c.dropped.length}) — 기간·동과 같은 집합이 아님` };
    }
    case '$tradeExactLot':
      return Number.isInteger(ctx.raw.market?.summary?.exactLotCount) ? { text: String(ctx.raw.market.summary.exactLotCount), evidence: ev(['market.summary.exactLotCount']) } : { missing: 'market.summary 없음' };
    case '$comparableCount': case '$comparableRows': {
      const rows = c.rows.filter((r) => !r.comparableExclusion);
      if (!rows.length) return { missing: '제외 빼고 남는 후보 0' };
      // The count must be a raw value, not one the agent counted: the API summary, and only when it equals the shown rows.
      if (name === '$comparableCount') {
        const api = ctx.raw.market?.summary?.comparableCount;
        return api === rows.length ? { text: String(api), evidence: ev(['market.summary.comparableCount']) } : { missing: `API comparableCount(${api ?? '없음'}) ≠ 표시 행 후보 ${rows.length}` };
      }
      // 토지 only for land rows; a blank use or a non-positive area (the API's num('') = 0) is left out, never written as 0.
      const use = (r) => (r.type === 'land' ? '토지' : nonBlank(r.buildingUse) ? r.buildingUse.trim() : '');
      const detail = (r) => [r.landAreaSqm > 0 ? `대지 ${fmtNum(r.landAreaSqm)}㎡` : '', nonBlank(r.dealingGbn) ? r.dealingGbn.trim() : ''].filter(Boolean).join(', ');
      const text = rows.map((r) => [r.dealDate, use(r), `${eok(r.dealAmount)}억${detail(r) ? `(${detail(r)})` : ''}`].filter(Boolean).join(' ')).join(', ');
      return { text, evidence: ev(rows.flatMap((r) => rowPaths(r, ['dealDate', 'dealAmount', ...(r.type === 'land' ? [] : nonBlank(r.buildingUse) ? ['buildingUse'] : []), ...(r.landAreaSqm > 0 ? ['landAreaSqm'] : []), ...(nonBlank(r.dealingGbn) ? ['raw.dealingGbn'] : [])]))) };
    }
    case '$cancelSiblings': {
      const rows = c.rows.filter((r) => !r.comparableExclusion && r.cancelSiblings.length);
      if (!rows.length) return { missing: '취소 기록이 붙은 후보 없음' };
      const sib = (s) => c.rows.find((x) => x.path === s.path);
      const text = rows.map((r) => `${eok(r.dealAmount)}억(${r.dealDate}) 행에 취소 ${r.cancelSiblings.map((s) => `${s.dealDate} ${eok(sib(s).dealAmount)}억`).join('·')}`).join(', ');
      return { text, evidence: ev(rows.flatMap((r) => [...rowPaths(r, ['dealDate', 'dealAmount']), ...r.cancelSiblings.flatMap((s) => [`${s.path}.dealDate`, `${s.path}.dealAmount`])])) };
    }
    default: return { missing: `알 수 없는 슬롯 ${name}` };
  }
}
const slotValue = (name, ctx) => (name.startsWith('$') ? derivedSlot(name, ctx) : cellSlot(name, ctx));

// ---------- independent sentence check (K5) ----------
/** Allowed text of a derived slot = the raw values at its evidence paths (re-read from raw, not from the generator). */
function evidencePool(evidence, raw) {
  const strings = [];
  for (const e of evidence || []) {
    const v = getPath(raw, e.path);
    if (typeof v === 'number') { strings.push(String(v), fmtNum(v)); if (/dealAmount$/.test(e.path)) strings.push(eok(v)); } else if (v != null) strings.push(String(v));
  }
  return strings.join(' ');
}
/**
 * Re-checks one sentence against the template it claims, the package cells and the raw response.
 * Returns failure reasons ([] = pass). Does not trust the generator's own slot texts.
 */
export function checkSentence(sentence, { cells, raw, forbidden, activity, held = false, providers = null, classification = null, templates = loadTemplates() }) {
  const reasons = [];
  const tpl = sentence.template;
  const literals = tpl.split(SLOT_RE).filter((_, i) => i % 2 === 0);
  const names = [...tpl.matchAll(SLOT_RE)].map((m) => m[1]);
  if (literals.some((l) => /\d/.test(l))) reasons.push('literal_number: 템플릿 고정 낱말에 숫자');
  const m = String(sentence.text).match(new RegExp(`^${literals.map(reEscape).join('(.+?)')}$`, 's'));
  if (!m) return [...reasons, 'template_mismatch: 문장이 템플릿 모양과 다름'];
  const allowedNumbers = new Set();
  names.forEach((name, i) => {
    const fill = m[i + 1];
    const slot = (sentence.slots || []).find((s) => s.slot === name) || {};
    if (!name.startsWith('$')) {
      const [id, key] = name.split('.');
      const c = cells[id];
      if (!c || ![LABELS.fact, LABELS.calc].includes(c.label) || c.connection !== 'OK' || c.value == null) { reasons.push(`source_not_fact: ${id}가 공식 사실·계산값(OK)이 아님`); return; }
      const want = key ? (typeof c.value?.[key] === 'number' ? fmtNum(c.value[key]) : String(c.value?.[key] ?? '').trim()) : c.display;
      if (fill !== want) reasons.push(`${/\d/.test(fill) || /\d/.test(want) ? 'number_mismatch' : 'proper_noun_mismatch'}: {${name}} '${fill}' ≠ 칸 값 '${want}'`);
      numericTokens(c.display).forEach((t) => allowedNumbers.add(t));
      if (key && typeof c.value?.[key] === 'number') allowedNumbers.add(fmtNum(c.value[key]));
      return;
    }
    const ev = slot.evidence || [];
    const prefixes = held ? [...OFFICIAL_RAW, ...CANDIDATE_RAW] : OFFICIAL_RAW;
    if (!ev.length) { reasons.push(`no_evidence: {${name}} 근거 경로 없음`); return; }
    for (const e of ev) {
      if (!prefixes.some((p) => e.path.startsWith(p))) reasons.push(`evidence_not_official: {${name}} ${e.path}`);
      if (!deepEqual(getPath(raw, e.path), e.raw)) reasons.push(`evidence_mismatch: {${name}} ${e.path} 원본과 다름`);
    }
    const pool = evidencePool(ev, raw);
    const poolNums = new Set(numericTokens(pool));
    poolNums.forEach((t) => allowedNumbers.add(t));
    for (const t of numericTokens(fill)) if (!poolNums.has(t)) reasons.push(`number_mismatch: {${name}}의 숫자 '${t}'가 근거 원문에 없음`);
    const vocab = SLOT_VOCAB[name] || [];
    const poolWords = new Set(wordTokens(pool));
    for (const w of wordTokens(fill)) if (!poolWords.has(w) && !vocab.includes(w)) reasons.push(`proper_noun_mismatch: {${name}}의 낱말 '${w}'가 근거 원문에 없음`);
    // Exact value: the slot is derived again from raw + package providers/classification (catches values that are in the
    // pool but in the wrong place, e.g. 1~5층 for 1~6층, swapped amounts, and a provider that is not connected).
    if (providers) {
      const again = derivedSlot(name, { cells, raw, providers, classification, templates });
      if (again.missing) reasons.push(`slot_not_derivable: {${name}} ${again.missing}`);
      else if (again.text !== fill) reasons.push(`${/\d/.test(fill) ? 'number_mismatch' : 'proper_noun_mismatch'}: {${name}} '${fill}' ≠ 원문에서 다시 만든 '${again.text}'`);
    }
  });
  for (const t of numericTokens(sentence.text)) if (!allowedNumbers.has(t)) reasons.push(`number_mismatch: 문장의 숫자 '${t}'가 사실·계산 칸에 없음`);
  for (const term of forbiddenHits(sentence.text, forbidden)) reasons.push(`forbidden: '${term}'`);
  // ③ activity evidence: only as '흔적', never asserting occupancy / trading
  const usesActivity = (sentence.slots || []).some((s) => (s.evidence || []).some((e) => activity.sourcePrefixes.some((p) => e.path.startsWith(p))))
    || activity.mentionTerms.some((t) => String(sentence.text).includes(t));
  if (usesActivity && !String(sentence.text).includes(activity.mustContain)) reasons.push(`activity: 활동 자료를 쓰는 문장에 '${activity.mustContain}' 없음`);
  // Occupancy / trading assertions are refused in every draft sentence, with or without activity data (whitespace-insensitive).
  const flat = String(sentence.text).replace(/\s+/g, '');
  for (const t of activity.assertTerms) if (flat.includes(t.replace(/\s+/g, ''))) reasons.push(`activity: 점유·영업 확정 표현 '${t}'`);
  return reasons;
}

/** Length limits from the field registry (warnings only — the draft is never cut). */
export function lengthWarnings(text, limit) {
  if (!limit || !text) return [];
  const lines = String(text).split('\n');
  const out = [];
  if (limit.perLine) lines.forEach((l, i) => { if (l.length > limit.perLine) out.push(`${i + 1}번째 줄 ${l.length}자 > ${limit.perLine}자(${limit.where})`); });
  const total = lines.join('').length;
  if (limit.total && total > limit.total) out.push(`합계 ${total}자 > ${limit.total}자(${limit.where})`);
  if (limit.total7p && total > limit.total7p) out.push(`합계 ${total}자 > ${limit.total7p}자(7P 3쪽 카드)`);
  return out;
}

// ---------- S5 generator ----------
/**
 * Fills the draft cells (C1–C9, C11; C12 held) in place. ctx: {cells (by id), raw, providers, classification, registry,
 * reportPurpose, verifiedComparables}. Returns a summary for the run log.
 */
export function applyDrafts(cellList, ctx) {
  const templates = loadTemplates();
  const forbidden = forbiddenTerms('draft', { reportPurpose: ctx.reportPurpose, verifiedComparables: ctx.verifiedComparables });
  const activity = loadForbiddenConfig().activity;
  const full = { ...ctx, templates };
  const defs = Object.fromEntries(ctx.registry.fields.map((d) => [d.id, d]));
  const summary = { templates: { id: templates.registryId, version: templates.version, sha256: templates.sha256 }, forbidden: forbidden.map((f) => f.term), cells: {} };
  const ptype = ctx.raw.propertyType?.type || '';
  for (const id of DRAFT_CELL_IDS) {
    const spec = templates.cells[id];
    const cell = ctx.cells[id];
    if (!spec || !cell) continue;
    const sentences = [];
    const keptLine = (lineId) => sentences.some((s) => s.lineId === lineId && s.status === 'kept');
    for (const line of spec.lines) {
      const base = { lineId: line.id, templateId: spec.templateId, templateVersion: templates.version };
      const unconfirmed = (line.requiresHumanConfirmed || []).filter((cid) => ctx.cells[cid]?.humanVerified !== true);
      if (unconfirmed.length) { sentences.push({ ...base, status: 'skipped', reasons: [`condition: ${unconfirmed.join('·')} 사람 확인 전(1호 v0.3 규칙: 확정 뒤에만 씀)`] }); continue; }
      let chosen = null;
      const misses = [];
      for (const [vi, variant] of line.variants.entries()) {
        if (variant.propertyTypes && !variant.propertyTypes.includes(ptype)) { misses.push(`v${vi}: propertyType '${ptype || '없음'}' 밖`); continue; }
        const needCells = (variant.requiresCells || []).filter((r) => (r.startsWith('@') ? !keptLine(r.slice(1)) : ctx.cells[r]?.value == null));
        if (needCells.length) { misses.push(`v${vi}: ${needCells.join('·')} 없음`); continue; }
        const names = [...new Set([...(variant.requires || []), ...[...variant.text.matchAll(SLOT_RE)].map((mm) => mm[1])])];
        const slots = names.map((name) => ({ slot: name, ...slotValue(name, full) }));
        const missing = slots.filter((s) => s.missing);
        if (missing.length) { misses.push(`v${vi}: ${missing.map((s) => s.missing).join(' / ')}`); continue; }
        const text = variant.text.replace(SLOT_RE, (_, name) => slots.find((s) => s.slot === name).text);
        chosen = { ...base, variant: vi, template: variant.text, text, uses: [...new Set(slots.filter((s) => s.cell).map((s) => s.cell))], slots: slots.filter((s) => !s.flag).map(({ slot, text: t, evidence, cell: c }) => ({ slot, text: t, ...(c ? { cell: c } : {}), ...(evidence ? { evidence } : {}) })) };
        break;
      }
      if (!chosen) { sentences.push({ ...base, status: 'skipped', reasons: misses.length ? misses : ['맞는 변형 없음'] }); continue; }
      const reasons = checkSentence(chosen, { cells: ctx.cells, raw: ctx.raw, forbidden, activity, held: Boolean(spec.held), providers: ctx.providers, classification: ctx.classification, templates });
      sentences.push({ ...chosen, status: reasons.length ? 'rejected' : 'kept', reasons });
    }
    const kept = sentences.filter((s) => s.status === 'kept');
    const text = kept.map((s) => s.text).join('\n');
    const evidence = kept.flatMap((s) => s.slots.flatMap((sl) => sl.evidence || []));
    const uniqueEvidence = evidence.filter((e, i) => evidence.findIndex((x) => x.path === e.path) === i);
    const warnings = lengthWarnings(text, defs[id]?.lengthLimit);
    const rejected = sentences.filter((s) => s.status === 'rejected');
    const noteList = [
      '규칙 템플릿 초안(모델 호출 0). 사람이 고치거나 지움. 승인 없이 앱에 넣지 않음',
      ...rejected.map((s) => `버린 문장 ${s.lineId}: ${s.reasons.join('; ')}`),
      ...sentences.filter((s) => s.status === 'skipped').map((s) => `쓰지 않은 줄 ${s.lineId}: ${s.reasons.join('; ')}`),
      ...warnings.map((w) => `길이 경고(자르지 않음): ${w}`),
    ];
    const common = { label: LABELS.draft, draftKind: 'template', templateId: spec.templateId, templateVersion: templates.version, sentences, draftUses: [...new Set(kept.flatMap((s) => s.uses))], lengthWarnings: warnings };
    if (spec.held) {
      Object.assign(cell, common, { value: null, display: '', origin: 'blank', connection: 'DRAFT_HELD', evidence: [], heldDraft: text || null, heldEvidence: uniqueEvidence, sourceName: '국토부 실거래(후보) — 표시 행 기준', notes: [`${cell.recommendation || '넣지 않음 권고'}. 보류 초안은 heldDraft에만 두고 칸 값·fixture에 넣지 않음`, ...noteList] });
    } else if (text) {
      Object.assign(cell, common, { value: text, display: text, origin: 'draft', connection: 'OK', evidence: uniqueEvidence, sourceName: `규칙 템플릿 ${spec.templateId} · 사실·계산 칸 ${common.draftUses.join('·') || '없음'}`, notes: noteList });
    } else {
      Object.assign(cell, common, { value: null, display: '', origin: 'blank', connection: rejected.length ? 'DRAFT_REJECTED' : 'NO_PUBLIC_RECORD', evidence: [], sourceName: '', notes: noteList });
    }
    summary.cells[id] = { kept: kept.length, rejected: rejected.length, skipped: sentences.filter((s) => s.status === 'skipped').length, held: Boolean(spec.held), lengthWarnings: warnings.length };
  }
  return summary;
}

/** K5 checker over a whole package: every kept sentence re-passes the gate and the cell value is exactly the kept lines. */
export function checkDrafts(pkg, raw) {
  const f = [];
  const cells = Object.fromEntries(pkg.cells.map((c) => [c.id, c]));
  const forbidden = forbiddenTerms('draft', { reportPurpose: cells.B6?.value, verifiedComparables: false });
  const activity = loadForbiddenConfig().activity;
  const templates = loadTemplates();
  for (const id of DRAFT_CELL_IDS) {
    const c = cells[id];
    if (!c || !Array.isArray(c.sentences)) { f.push(`K5 ${id}: 초안 문장 기록 없음`); continue; }
    if (c.label !== LABELS.draft || c.draftKind !== 'template') f.push(`K5 ${id}: 초안 라벨/draftKind template 아님`);
    const spec = templates.cells[id];
    const kept = c.sentences.filter((s) => s.status === 'kept');
    for (const s of kept) {
      // The sentence's template must be the registered one (cell → line → variant), not whatever the sentence claims.
      const line = spec?.lines.find((l) => l.id === s.lineId);
      const variant = line?.variants[s.variant];
      if (!variant || variant.text !== s.template || s.templateId !== spec.templateId || s.templateVersion !== templates.version) {
        f.push(`K5 ${id} ${s.lineId}: 등록된 템플릿(${spec?.templateId}@${templates.version})과 다른 템플릿`); continue;
      }
      if (line.requiresHumanConfirmed?.some((cid) => cells[cid]?.humanVerified !== true)) f.push(`K5 ${id} ${s.lineId}: 사람 확인 전 조건 줄이 남음`);
      const r = checkSentence(s, { cells, raw, forbidden, activity, held: id === 'C12', providers: pkg.providers, classification: pkg.classification, templates });
      if (r.length) f.push(`K5 ${id} ${s.lineId}: ${r.join('; ')}`);
    }
    for (const s of c.sentences.filter((x) => x.status !== 'kept')) if (!s.reasons?.length) f.push(`K5 ${id} ${s.lineId}: 버리거나 쓰지 않은 이유 없음`);
    const joined = kept.map((s) => s.text).join('\n');
    if (id === 'C12') {
      if (c.value != null) f.push('K5 C12: 보류 칸에 값이 들어감');
      if ((c.heldDraft || '') !== joined) f.push('K5 C12: heldDraft가 남은 문장과 다름');
    } else if ((c.value ?? '') !== joined) f.push(`K5 ${id}: 칸 값이 남은 문장을 이은 것과 다름`);
    if (c.value != null && forbiddenHits(c.value, forbidden).length) f.push(`K5 ${id}: 칸 값에 금지어`);
  }
  return f;
}
