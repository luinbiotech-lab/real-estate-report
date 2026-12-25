// DA:ON report-draft agent — P0 package checker (K3 one label, K4 evidence re-found in raw, no fabricated human values,
// candidates never confirmed) and K11 replay comparison against report #1 fill sheet v0.3.
import { CONNECTIONS, DRAFT_KINDS, LABELS, LABEL_LIST, PACKAGE_SCHEMA, addressKeys, buildPackage, deepEqual, getPath, pyeongOf } from './core.mjs';

/** Returns a list of failure strings (empty = PASS). `rebuild` = args to rebuild the package from raw for K4. */
export function checkPackage(pkg, raw, registry, rebuild = null) {
  const f = [];
  if (pkg?.packageSchema !== PACKAGE_SCHEMA) f.push(`schema: packageSchema ≠ ${PACKAGE_SCHEMA}`);
  if (!String(pkg?._meta?.status || '').match(/^(SAMPLE\/REPLAY|LIVE_READ\/UNVERIFIED)$/)) f.push('meta: _meta.status 표시 없음');
  const cells = Array.isArray(pkg?.cells) ? pkg.cells : [];
  const ids = cells.map((c) => c.id);
  const want = registry.fields.map((d) => d.id);
  if (ids.length !== 53 || !deepEqual(ids, want)) f.push(`structure: 칸 ${ids.length}개, 등록부 순서와 ${deepEqual(ids, want) ? '같음' : '다름'}`);
  const byId = Object.fromEntries(cells.map((c) => [c.id, c]));
  for (const c of cells) {
    const where = `cell ${c.id}`;
    // K3: exactly one label from the five
    if (typeof c.label !== 'string' || !LABEL_LIST.includes(c.label)) f.push(`K3 ${where}: 라벨이 5개 중 정확히 하나가 아님 (${JSON.stringify(c.label)})`);
    for (const extra of ['labels', 'label2', 'secondaryLabel']) if (extra in c) f.push(`K3 ${where}: 라벨 칸이 둘 이상(${extra})`);
    if (c.label === LABELS.draft && !DRAFT_KINDS.includes(c.draftKind)) f.push(`${where}: 초안 칸에 draftKind 없음`);
    if (c.label !== LABELS.draft && c.draftKind !== undefined) f.push(`${where}: 초안이 아닌데 draftKind 있음`);
    if (!CONNECTIONS.includes(c.connection)) f.push(`${where}: connection '${c.connection}' 알 수 없음`);
    // never promoted
    if (c.humanVerified !== false) f.push(`${where}: humanVerified가 false가 아님(자동 승격 금지)`);
    if (/verified|confirmed/i.test(`${c.connection} ${c.origin} ${c.label}`)) f.push(`${where}: verified/confirmed 표기`);
    // owner / field cells: never filled by the agent
    if ([LABELS.owner, LABELS.field].includes(c.label) && (c.value != null || c.display)) f.push(`${where}: ${c.label} 칸에 값이 있음(지어낸 값)`);
    // blank cells carry no evidence-less value; non-blank need evidence (K4)
    if (c.value == null) { if (c.origin !== 'blank') f.push(`${where}: 값이 없는데 origin=${c.origin}`); continue; }
    if (c.origin === 'blank') f.push(`${where}: 값이 있는데 origin=blank`);
    if (c.origin === 'public_raw' || c.draftKind === 'external_unverified' || c.draftKind === 'recap_candidate') {
      if (!c.evidence?.length) f.push(`K4 ${where}: 근거(evidenceRef) 없음`);
    }
    for (const e of c.evidence || []) {
      const found = getPath(raw, e.path);
      if (found === undefined) f.push(`K4 ${where}: 원본에 경로 없음 ${e.path}`);
      else if (!deepEqual(found, e.raw)) f.push(`K4 ${where}: 원본 값과 다름 ${e.path}`);
    }
    if (c.origin === 'calculated') {
      if (!c.formula || !c.inputs?.length) f.push(`K4 ${where}: 계산값에 식·입력 칸 없음`);
      const ins = (c.inputs || []).map((id) => byId[id]);
      if (ins.some((x) => !x || x.label !== LABELS.fact || x.connection !== 'OK')) f.push(`K4 ${where}: 계산 입력이 공식 사실(OK)이 아님`);
      else if (c.id === 'A11' && c.value !== Math.round(ins[0].value * ins[1].value)) f.push(`K4 ${where}: 계산 재현 실패`);
      else if (['A4p', 'A5p'].includes(c.id) && c.value !== pyeongOf(ins[0].value)) f.push(`K4 ${where}: 계산 재현 실패`);
    }
  }
  // label table recomputed
  for (const l of LABEL_LIST) {
    const got = cells.filter((c) => c.label === l).map((c) => c.id);
    if (!deepEqual(got, pkg.labelCounts?.[l] || [])) f.push(`labelCounts '${l}' 표가 칸과 다름`);
  }
  // candidates never confirmed (S3 ③)
  for (const r of pkg?.classification?.rows || []) {
    if (r.candidate !== true || r.confirmed !== false) f.push(`S3 ${r.path}: 후보가 확정으로 바뀜`);
    if (r.dealAmount !== r.sourceDealAmountTenThousandWon * 10000 || r.dealAmountSourceUnit !== '만원') f.push(`S3 ${r.path}: 만원→원 단위 불일치`);
  }
  // K4 strong form: rebuild from raw and compare every cell
  if (rebuild) {
    const again = buildPackage(rebuild);
    for (const c of again.cells) if (!deepEqual(c, byId[c.id])) f.push(`K4 cell ${c.id}: 원본에서 다시 만든 값과 다름`);
  }
  return f;
}

const norm = (s) => String(s ?? '').replace(/[\s:()（）,·]/g, '');
/** K11: 19 cells vs v0.3 + intended diffs. Returns {pass, results, failures}. */
export function checkK11(pkg, expected) {
  const byId = Object.fromEntries(pkg.cells.map((c) => [c.id, c]));
  const results = [];
  for (const e of expected.compare) {
    const c = byId[e.id];
    let ok = false;
    let got;
    if (!c || c.label !== e.label || c.connection !== 'OK') {
      got = c ? `${c.label}/${c.connection}` : 'missing';
    } else if (e.mode === 'number') { got = c.value; ok = c.value === e.value; }
    else if (e.mode === 'exact') { got = c.display; ok = c.display === e.value; }
    else if (e.mode === 'address_keys') {
      got = c.value;
      const a = addressKeys(c.value.roadAddress); const b = addressKeys(c.value.lotAddress);
      ok = a.road === e.value.road && b.lot === e.value.lot;
    } else if (e.mode === 'risk_subset') {
      const lines = c.value || [];
      const mine = new Map(lines.map((l) => [l.kind === 'register_unrecorded' ? `unrec:${[...l.fields].sort().join(',')}` : `${norm(l.name)}|${l.relation}`, l]));
      const missing = e.value.sheetRows.filter((r) => !mine.has(r.kind === 'register_unrecorded' ? `unrec:${[...r.fields].sort().join(',')}` : `${norm(r.name)}|${r.relation}`));
      const sheetKeys = new Set(e.value.sheetRows.map((r) => (r.kind === 'register_unrecorded' ? `unrec:${[...r.fields].sort().join(',')}` : `${norm(r.name)}|${r.relation}`)));
      const extra = [...mine.entries()].filter(([k]) => !sheetKeys.has(k));
      const unflaggedExtra = extra.filter(([, l]) => !l.reviewFlag);
      const countOk = e.value.sheetRows.every((r) => !r.count || mine.get(`${norm(r.name)}|${r.relation}`)?.count === r.count);
      got = { missing: missing.length, extra: extra.map(([k, l]) => `${k}${l.reviewFlag ? `[${l.reviewFlag}]` : ''}`), countOk };
      ok = !missing.length && !unflaggedExtra.length && countOk;
    }
    results.push({ id: e.id, mode: e.mode, ok, got });
  }
  const intended = [];
  for (const d of expected.intendedDiffs) {
    const c = byId[d.id];
    let ok = false;
    if (d.id === 'A18') ok = c?.label === LABELS.draft && c?.draftKind === 'external_unverified' && c?.value === d.agentValue;
    else if (d.id === 'B7') ok = c?.label === LABELS.calc && c?.value == null && c?.connection === 'AWAITING_INPUT';
    else if (d.id === 'C10') ok = results.find((r) => r.id === 'C10')?.ok === true && (c?.value || []).some((l) => l.reviewFlag);
    intended.push({ id: d.id, ok, why: d.why });
  }
  const failures = [...results.filter((r) => !r.ok).map((r) => `K11 ${r.id}: ${JSON.stringify(r.got)}`), ...intended.filter((r) => !r.ok).map((r) => `K11 intended ${r.id}: 설명과 다름`)];
  return { pass: !failures.length, compared: results.length, passed: results.filter((r) => r.ok).length, results, intended, failures };
}

/** 53-cell structure of a fill-sheet markdown: [{id, section, field, label}] from §2 tables. */
export function parseSheetStructure(md) {
  const part = String(md).split(/^## 2\. 입력 시트/m)[1]?.split(/^## 3\./m)[0] || '';
  const rows = [];
  let section = null;
  for (const line of part.split('\n')) {
    const s = line.match(/^### ([A-F])\. /);
    if (s) { section = s[1]; continue; }
    if (!/^\| (A\d+p?|B\d+|C\d+|D\d+|E\d+|F\d+) \|/.test(line)) continue;
    const cols = line.slice(1, -1).split(' | ').map((x) => x.trim());
    rows.push({ id: cols[0], section, field: cols[1].replace(/\*\*/g, ''), label: cols.at(-1).replace(/\*/g, '') });
  }
  return rows;
}

const SECRET_PATTERNS = [/serviceKey=/i, /confmKey=/i, /KakaoAK\s/, /sb_secret_[A-Za-z0-9_-]{8,}/, /SUPABASE_SERVICE_ROLE/];
export function scanSecrets(text, sentinels = []) {
  const hits = SECRET_PATTERNS.filter((re) => re.test(text)).map((re) => re.source);
  for (const s of sentinels) if (s && s.length >= 12 && text.includes(s)) hits.push('ENV_SENTINEL');
  return hits;
}
