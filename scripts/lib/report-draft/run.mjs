// DA:ON report-draft agent — orchestration: S2 (replay, or --live GET) → S1 gate → S3 → S4 → S5 (P1 template drafts)
// → S6 → checker (K3·K4·K5) → S7 warnings (P1) → S8 rehearsal render (P1, optional) → files in <RUN>.
// Writes ONLY inside the run directory, which must be outside the repository. No DB / IndexedDB / Data Room / model calls.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addressGate, buildPackage, canonicalJson, classifyResponse, providerConnections, sanitizeRaw, sha256 } from './core.mjs';
import { checkK11, checkPackage, scanSecrets } from './check.mjs';
import { renderFillSheet } from './sheet.mjs';
import { fetchDiscoveryLive } from './live.mjs';
import { checkDrafts } from './drafts.mjs';
import { rehearsalFixture } from './fixtures.mjs';
import { buildWarnings, renderWarningsMd } from './warnings.mjs';

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const AGENT_DIR = path.join(REPO_ROOT, 'agents/da-real-estate/report-draft');
export const REGISTRY_PATH = path.join(AGENT_DIR, 'field-registry.v1.json');
export const K11_EXPECTED_PATH = path.join(AGENT_DIR, 'k11-report1-expected.json');
export const BLOCKED_STATES = Object.freeze(['NOT_FOUND', 'NEEDS_HUMAN_CHOICE', 'CONTRACT_MISMATCH', 'BLOCKED_CORE', 'ABORTED']);
// Final states that count as PASS: SHEET_READY (P0 shape), WARNINGS_READY (P1 without render), RENDER_CHECKED (P1 with render).
export const PASS_STATES = Object.freeze(['SHEET_READY', 'WARNINGS_READY', 'RENDER_CHECKED']);
export const REHEARSAL_SCRIPT = path.join(REPO_ROOT, 'scripts/rehearsal-report.mjs');

export class UsageError extends Error {}

const kstStamp = (d) => new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
const slugOf = (q) => String(q).replace(/[^0-9A-Za-z가-힣]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'address';
const insideRepo = (p, root) => p === root || p.startsWith(`${root}${path.sep}`);
/** realpath of the nearest existing ancestor + the rest, so a symlink into the repo is caught too. */
function realish(p) {
  let head = p;
  const tail = [];
  while (!existsSync(head) && path.dirname(head) !== head) { tail.unshift(path.basename(head)); head = path.dirname(head); }
  return path.join(realpathSync(head), ...tail);
}

/** Tail line, same shape as the consult skill (`CONSULT-AGENT [다온] DAON mode=… verdict=… code=<sha>`). */
export function tailLine({ mode, verdict, commit }) {
  return `REPORT-AGENT [다온] DAON mode=${mode} verdict=${verdict} code=${String(commit || 'unknown').slice(0, 7)}`;
}
export function verdictOf({ state, checkerFailures = [], secretStatus = 'PASS', k11Status = 'NOT_RUN' }) {
  if (checkerFailures.length || secretStatus !== 'PASS' || k11Status === 'FAIL') return 'FAIL';
  if (BLOCKED_STATES.includes(state)) return 'BLOCKED';
  return PASS_STATES.includes(state) ? 'PASS' : 'FAIL';
}

let appModules = null;
async function loadAppRules() {
  if (appModules) return appModules;
  const { importTs } = await import('../ts-module-loader.mjs');
  const patch = await importTs(path.join(REPO_ROOT, 'src/domain/propertyDiscovery/discoveryPatch.ts'));
  const access = await importTs(path.join(REPO_ROOT, 'src/domain/professionalReport/reportAccessPolicy.ts'));
  // P1 S7: the app's own blank / price-band / 7P page rules (not restated).
  const blank = await importTs(path.join(REPO_ROOT, 'src/domain/professionalReport/reportBlankFields.ts'));
  const price = await importTs(path.join(REPO_ROOT, 'src/domain/professionalReport/priceLayerView.ts'));
  const fill = await importTs(path.join(REPO_ROOT, 'src/domain/professionalReport/reportLayoutFill.ts'));
  appModules = { discoveryPatchFrom: patch.discoveryPatchFrom, isBangbae81511: access.isBangbae81511, access, blank, price, fill };
  return appModules;
}

export function resolveRunDir({ out, runRoot, query, now }) {
  const base = out || (runRoot ? path.join(runRoot, `${kstStamp(now)}-${slugOf(query)}`) : '');
  if (!base) throw new UsageError('실행 폴더가 없습니다: --out <RUN> 또는 환경변수 DAON_RUN_ROOT를 주세요(저장소 밖).');
  const dir = path.resolve(base);
  if (insideRepo(dir, REPO_ROOT) || insideRepo(realish(dir), realpathSync(REPO_ROOT))) throw new UsageError(`실행 폴더가 저장소 안입니다(${dir}). 저장소 밖 폴더를 주세요.`);
  if (existsSync(dir) && readdirSync(dir).length) throw new UsageError(`실행 폴더가 비어 있지 않습니다(${dir}). 옛 결과를 덮어쓰지 않습니다. 새 폴더를 주세요.`);
  return dir;
}

/**
 * render: run the S8 rehearsal (local vite + Chromium) on the two fixtures + negative control. Off by default for
 * programmatic use (the guards); the CLI turns it on unless --no-render.
 */
export async function runAgent({ query, replay, live = false, out, runRoot = process.env.DAON_RUN_ROOT, fetchImpl, now = () => new Date(), commit, sentinels, render = false, renderPort = 4352 } = {}) {
  if (!String(query || '').trim()) throw new UsageError('주소 1줄을 주세요.');
  if (Boolean(replay) === Boolean(live)) throw new UsageError('모드를 하나만 고르세요: --replay <json> 또는 --live (네트워크는 --live일 때만).');
  const startedAt = now();
  const dir = resolveRunDir({ out, runRoot, query, now: startedAt });
  mkdirSync(dir, { recursive: true });
  const mode = live ? 'live' : 'replay';
  const transitions = [];
  const at = () => now().toISOString();
  const go = (state, detail = '') => transitions.push({ state, at: at(), ...(detail ? { detail } : {}) });
  const files = {};
  const extraScan = [];
  const write = (name, text) => { const p = path.join(dir, name); mkdirSync(path.dirname(p), { recursive: true }); writeFileSync(p, text); files[name] = sha256(text); };
  const registryText = readFileSync(REGISTRY_PATH, 'utf8');
  const registry = JSON.parse(registryText);
  const registrySha256 = sha256(registryText);
  const codeCommit = commit ?? (() => { try { return execFileSync('git', ['-C', REPO_ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return 'unknown'; } })();
  // A dirty tree means the code= SHA alone does not reproduce this run (the tail-line format stays as in P0; the flag is in the log).
  const codeTreeDirty = commit ? null : (() => { try { return execFileSync('git', ['-C', REPO_ROOT, 'status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' }).trim() !== ''; } catch { return null; } })();
  const log = { tool: 'report-draft-agent', phase: 'P1', mode, query, startedAt: startedAt.toISOString(), commit: codeCommit, codeTreeDirty, registry: { version: registry.version, sha256: registrySha256 }, transitions, network: { requests: 0 } };
  go('CREATED');

  const finish = (state, extra = {}) => {
    go(state, extra.reason || '');
    log.result = { state, ...(extra.reason ? { reason: extra.reason } : {}) };
    log.finishedAt = at();
    write('state.json', `${JSON.stringify({ state, transitions }, null, 2)}\n`);
    log.outputs = { ...files };
    log.verdict = verdictOf({ state, checkerFailures: extra.failures || [], secretStatus: 'PASS', k11Status: log.k11?.status });
    log.tailLine = tailLine({ mode, verdict: log.verdict, commit: codeCommit });
    // secret scan covers every written file AND the run log itself (scanned before it is written)
    const scanTargets = [...Object.keys(files).map((name) => [name, readFileSync(path.join(dir, name), 'utf8')]), ...extraScan, ['run-log.json', JSON.stringify(log)]];
    const secretHits = scanTargets.flatMap(([name, text]) => scanSecrets(text, sentinels).map((hit) => `${name}:${hit}`));
    log.secretScan = secretHits.length ? { status: 'FAIL', hits: secretHits, note: '파일은 지우지 않고 격리 표시' } : { status: 'PASS', files: scanTargets.length };
    if (secretHits.length) {
      writeFileSync(path.join(dir, 'QUARANTINE'), `secret pattern found: ${secretHits.join(', ')}\n`);
      log.verdict = 'FAIL';
      log.tailLine = tailLine({ mode, verdict: log.verdict, commit: codeCommit });
    }
    writeFileSync(path.join(dir, 'run-log.json'), `${JSON.stringify(log, null, 2)}\n`);
    return { dir, state, log, verdict: log.verdict, tailLine: log.tailLine, ...extra };
  };

  // S2 collect
  let rawIn;
  let receivedAt = null;
  if (live) {
    try {
      const result = await fetchDiscoveryLive(query, { fetchImpl });
      log.network = { requests: result.attempts, host: 'real-estate-report-lime.vercel.app', path: '/api/property-discovery', httpStatus: result.httpStatus, queryHash: sha256(query).slice(0, 16) };
      rawIn = result.raw; receivedAt = result.receivedAt;
    } catch (error) {
      log.network = { requests: 'failed', host: 'real-estate-report-lime.vercel.app', path: '/api/property-discovery', error: String(error?.message || error).slice(0, 200) };
      return finish('ABORTED', { reason: `운영 공공조회 실패 → 데이터 미연결(NOT_CONNECTED): ${String(error?.message || error).slice(0, 120)}` });
    }
  } else {
    const replayPath = path.resolve(replay);
    rawIn = JSON.parse(readFileSync(replayPath, 'utf8'));
    log.replay = { file: path.basename(replayPath), fileSha256: sha256(readFileSync(replayPath)), fixtureMeta: rawIn?._fixture?.status || null };
  }
  const raw = sanitizeRaw(rawIn);
  const rawSha256 = sha256(canonicalJson(raw));
  write('raw/discovery.json', `${JSON.stringify(raw, null, 2)}\n`);
  log.raw = { sha256: rawSha256, receivedAt, collectedAt: raw?.collectedAt || null, sanitized: 'kakaoPoiEvidence·operatingBusinessEvidence 항목 삭제(개수만)' };
  const shape = classifyResponse(raw);
  log.responseShape = shape;
  if (shape.kind === 'invalid') return finish('CONTRACT_MISMATCH', { reason: `응답 스키마 불일치: ${shape.missing.join(', ')}` });
  if (shape.kind === 'not_found') return finish('NOT_FOUND', { reason: '주소 해석 결과 없음(status:not_found)' });
  go('COLLECTED', shape.kind === 'unconfigured' ? 'publicDataConfigured:false — 건축HUB·실거래·에너지·업소 NOT_CONNECTED' : '');

  // S1 gate (P0–P2: exact match against Kakao + 표제부; never guesses)
  const gate = addressGate(query, raw, providerConnections(raw, shape.kind));
  log.address = gate;
  if (gate.status !== 'ADDRESS_RESOLVED') return finish('NEEDS_HUMAN_CHOICE', { reason: gate.reason });
  go('ADDRESS_RESOLVED', `${gate.by}: ${gate.key}`);

  // S3 + S4 + S6
  const app = await loadAppRules();
  const appPatch = raw.address ? app.discoveryPatchFrom(raw) : null;
  const bangbae = app.isBangbae81511({ address: `${raw.address?.lotAddress || ''} ${raw.address?.roadAddress || ''} ${raw.building?.lotAddress || ''} ${raw.building?.roadAddress || ''}`, detailAddress: '' });
  const args = { registry, raw, input: query, mode, rawSha256, registrySha256, responseKind: shape.kind, bangbae, appPatch, receivedAt, addressCheck: gate, drafts: true };
  const pkg = buildPackage(args);
  go('CLASSIFIED', `후보 ${pkg.classification.displayedRows}행, 뺀 행 ${pkg.classification.dropped.length}`);
  go('CALCULATED');
  const draftCounts = Object.values(pkg.drafts.cells).reduce((a, c) => ({ kept: a.kept + c.kept, rejected: a.rejected + c.rejected, skipped: a.skipped + c.skipped }), { kept: 0, rejected: 0, skipped: 0 });
  go('DRAFTED', `규칙 템플릿 문장 남음 ${draftCounts.kept} · 버림 ${draftCounts.rejected} · 조건 미충족 ${draftCounts.skipped}`);
  const failures = [...checkPackage(pkg, raw, registry, args), ...checkDrafts(pkg, raw)];
  let k11 = null;
  if (existsSync(K11_EXPECTED_PATH)) {
    const expected = JSON.parse(readFileSync(K11_EXPECTED_PATH, 'utf8'));
    if (expected.rawSha256 === rawSha256) k11 = checkK11(pkg, expected);
  }
  const packageText = `${JSON.stringify(pkg, null, 2)}\n`;
  write('package.json', packageText);
  write('classification.json', `${JSON.stringify(pkg.classification, null, 2)}\n`);
  write('입력표.md', renderFillSheet(pkg, { registry, runInfo: { commit: codeCommit.slice(0, 7) } }));
  write('drafts.json', `${JSON.stringify({ _meta: { status: pkg._meta.status, label: '초안(사람 확인 필요)', note: '규칙 템플릿 문장. 사실 아님. 사람이 고치거나 지움' }, summary: pkg.drafts, cells: pkg.cells.filter((c) => c.sentences).map(({ id, field, label, draftKind, templateId, templateVersion, value, heldDraft, connection, sentences, lengthWarnings }) => ({ id, field, label, draftKind, templateId, templateVersion, connection, value, ...(heldDraft !== undefined ? { heldDraft } : {}), lengthWarnings, sentences })) }, null, 2)}\n`);
  log.packageSha256 = sha256(packageText);
  log.checker = { status: failures.length ? 'FAIL' : 'PASS', failures };
  log.k11 = k11 ? { status: k11.pass ? 'PASS' : 'FAIL', compared: k11.compared, passed: k11.passed, intended: k11.intended, failures: k11.failures } : { status: 'NOT_RUN', reason: 'K11 기대값의 rawSha256과 다른 원본' };
  log.labelCounts = Object.fromEntries(Object.entries(pkg.labelCounts).map(([k, v]) => [k, v.length]));
  log.drafts = { ...draftCounts, byCell: pkg.drafts.cells, templates: pkg.drafts.templates, forbidden: pkg.drafts.forbidden };
  log.notDone = ['S9 큐·S10 점검표·감사 해시 체인·stale·하루 상한(P2)', '렌더 PNG 사본의 리허설 도장(§3.6, 미구현)'];
  if (pkg.state === 'BLOCKED_CORE') return finish(pkg.state, { pkg, failures, k11, reason: '건축물대장 표제부·VWorld 토지 둘 다 실패' });
  go('SHEET_READY');

  // S7 warnings (app rules) + fixtures carrying the 7P prediction for S8 ⑥
  const fixtures = { facts: rehearsalFixture(pkg, { variant: 'facts' }), drafts: rehearsalFixture(pkg, { variant: 'drafts' }) };
  const warnings = buildWarnings(pkg, raw, fixtures, app, { bangbae });
  for (const [k, f] of Object.entries(fixtures)) f._meta.expect7p = { source: 'S7 detailPagePlan', ...warnings.byFixture[k].plan7p };
  write('SAMPLE-fixture-facts.json', `${JSON.stringify(fixtures.facts, null, 2)}\n`);
  write('SAMPLE-fixture-with-drafts.json', `${JSON.stringify(fixtures.drafts, null, 2)}\n`);
  write('warnings.json', `${JSON.stringify(warnings, null, 2)}\n`);
  write('경고.md', renderWarningsMd(warnings, pkg));
  log.warnings = { conflicts: warnings.conflicts.length, byFixture: Object.fromEntries(Object.entries(warnings.byFixture).map(([k, w]) => [k, { requiredBlank: w.requiredBlank.map((f) => f.key), priceWarning: Boolean(w.onePagePriceWarning), detailPages: w.plan7p.detailPages, onePageLength: w.onePageLength.length }])) };
  if (!render) { log.render = { status: 'NOT_RUN', reason: 'render:false (--no-render 또는 검사기)' }; return finish('WARNINGS_READY', { pkg, failures, k11, warnings }); }
  go('WARNINGS_READY', `충돌·주의 ${warnings.conflicts.length}건`);

  // S8 rehearsal render: local vite + fixed PDF engine, external requests 0, negative control on
  const renderDir = path.join(dir, 'render');
  const r = spawnSync(process.execPath, [REHEARSAL_SCRIPT, '--out', renderDir, '--fixture', path.join(dir, 'SAMPLE-fixture-facts.json'), '--fixture', path.join(dir, 'SAMPLE-fixture-with-drafts.json'), '--negative-control', '--require-prediction', '--build', '--port', String(renderPort)], { cwd: REPO_ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 15 * 60_000 });
  writeFileSync(path.join(dir, 'render-stdout.txt'), `${r.stdout || ''}${r.stderr ? `\n--- stderr ---\n${r.stderr}` : ''}`);
  extraScan.push(['render-stdout.txt', readFileSync(path.join(dir, 'render-stdout.txt'), 'utf8')]);
  let renderLog = null;
  try { renderLog = JSON.parse(readFileSync(path.join(renderDir, 'run-log.json'), 'utf8')); extraScan.push(['render/run-log.json', JSON.stringify(renderLog)]); } catch { /* missing → FAIL below */ }
  log.render = renderLog ? { status: r.status === 0 && renderLog.summary.fail === 0 ? 'PASS' : 'FAIL', exit: r.status, summary: renderLog.summary, commit: renderLog.commit, treeDirty: renderLog.treeDirty, dist: renderLog.dist, results: renderLog.results.map(({ fixture, step, status, detail }) => ({ fixture, step, status, detail })) } : { status: 'FAIL', exit: r.status, error: String(r.error || r.stderr || '').slice(0, 400) };
  if (log.render.status !== 'PASS') return finish('RENDER_FAILED', { pkg, failures: [...failures, `S8 리허설 FAIL ${log.render.summary?.fail ?? '?'}건`], k11, warnings, reason: 'S8 리허설 렌더 검사 FAIL' });
  return finish('RENDER_CHECKED', { pkg, failures, k11, warnings });
}
