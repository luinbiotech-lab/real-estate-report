// DA:ON report-draft agent — CLI (설계 v0.2 §8, §10 P0·P1).
//   node scripts/report-draft-agent.mjs "<주소>" --replay <discovery.json> [--out <RUN>] [--no-render] [--render-port 4352]
//   node scripts/report-draft-agent.mjs "<주소>" --live [--out <RUN>]     (one GET to production /api/property-discovery)
// <RUN> defaults to $DAON_RUN_ROOT/<YYYYMMDD-HHmm>-<slug>/ and must be outside the repository.
// Makes: raw/discovery.json (Kakao POI items removed), package.json, classification.json, drafts.json (S5 template
// drafts, 초안), 입력표.md, warnings.json + 경고.md (S7), SAMPLE-fixture-facts.json, SAMPLE-fixture-with-drafts.json,
// render/ (S8 rehearsal: facts, drafts, negative control) unless --no-render, state.json, run-log.json. Queue (S9) is P2.
// Never: DB / IndexedDB / Data Room writes, verification decisions, snapshot ready, publish, model calls.
// Exit: 0 PASS · 1 FAIL (checker/K11/secret scan) · 2 usage · 3 BLOCKED (NOT_FOUND / NEEDS_HUMAN_CHOICE / CONTRACT_MISMATCH / BLOCKED_CORE).
// Last stdout line: REPORT-AGENT [다온] DAON mode=<replay|live> verdict=<PASS|FAIL|BLOCKED> code=<sha>
import { UsageError, runAgent } from './lib/report-draft/run.mjs';

const argv = process.argv.slice(2);
const valueOf = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const takesValue = new Set(['--replay', '--out', '--render-port']);
const known = new Set(['--replay', '--out', '--live', '--no-render', '--render-port']);
const unknown = argv.filter((a) => a.startsWith('--') && !known.has(a));
const positional = argv.filter((a, i) => !a.startsWith('--') && !takesValue.has(argv[i - 1]));

try {
  if (unknown.length) throw new UsageError(`알 수 없는 옵션: ${unknown.join(' ')} (--replay, --live, --out, --no-render, --render-port)`);
  if (positional.length !== 1) throw new UsageError('사용법: node scripts/report-draft-agent.mjs "<주소>" (--replay <json> | --live) [--out <RUN>]');
  if (argv.includes('--replay') && !valueOf('--replay')) throw new UsageError('--replay 뒤에 JSON 경로가 필요합니다.');
  const result = await runAgent({ query: positional[0], replay: valueOf('--replay'), live: argv.includes('--live'), out: valueOf('--out'), render: !argv.includes('--no-render'), renderPort: Number(valueOf('--render-port') || 4352), sentinels: [process.env.DATA_GO_KR_SERVICE_KEY, process.env.VWORLD_API_KEY, process.env.KAKAO_REST_API_KEY, process.env.SUPABASE_SERVICE_ROLE_KEY] });
  const { log } = result;
  console.log(`실행 폴더: ${result.dir}`);
  console.log(`상태: ${result.state}${log.result?.reason ? ` — ${log.result.reason}` : ''}`);
  if (log.labelCounts) console.log(`라벨: ${Object.entries(log.labelCounts).map(([k, v]) => `${k} ${v}`).join(' · ')}`);
  if (log.checker) console.log(`검사기(K3·K4·후보·대표칸): ${log.checker.status}${log.checker.failures.length ? `\n  ${log.checker.failures.join('\n  ')}` : ''}`);
  if (log.k11) console.log(`K11(1호 재생): ${log.k11.status}${log.k11.compared ? ` ${log.k11.passed}/${log.k11.compared} + 의도된 차이 ${log.k11.intended.filter((d) => d.ok).length}/${log.k11.intended.length}` : ''}`);
  if (log.drafts) console.log(`초안(S5, 규칙 템플릿): 남은 문장 ${log.drafts.kept} · 버린 문장 ${log.drafts.rejected} · 조건 미충족 ${log.drafts.skipped}`);
  if (log.warnings) console.log(`경고(S7): 충돌·주의 ${log.warnings.conflicts}건 · 7P 예상 상세 쪽 facts ${log.warnings.byFixture.facts.detailPages.join(',')} / drafts ${log.warnings.byFixture.drafts.detailPages.join(',')}`);
  if (log.render) console.log(`리허설(S8): ${log.render.status}${log.render.summary ? ` PASS ${log.render.summary.pass} / FAIL ${log.render.summary.fail} / WARN ${log.render.summary.warn}` : ''}`);
  console.log(`비밀값 패턴 검사: ${log.secretScan.status}`);
  if (log.codeTreeDirty) console.log('주의: 작업 트리에 커밋 안 된 변경이 있어 code= SHA만으로 이 실행을 재현할 수 없습니다(run-log codeTreeDirty:true).');
  console.log(result.tailLine);
  process.exitCode = result.verdict === 'PASS' ? 0 : result.verdict === 'BLOCKED' ? 3 : 1;
} catch (error) {
  console.error(error instanceof UsageError ? `사용 오류: ${error.message}` : error);
  process.exitCode = error instanceof UsageError ? 2 : 1;
}
