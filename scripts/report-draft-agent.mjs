// DA:ON report-draft agent — P0 CLI (설계 v0.2 §8, §10 P0).
//   node scripts/report-draft-agent.mjs "<주소>" --replay <discovery.json> [--out <RUN>]
//   node scripts/report-draft-agent.mjs "<주소>" --live [--out <RUN>]     (one GET to production /api/property-discovery)
// <RUN> defaults to $DAON_RUN_ROOT/<YYYYMMDD-HHmm>-<slug>/ and must be outside the repository.
// P0 makes: raw/discovery.json (Kakao POI items removed), package.json, classification.json, 입력표.md,
// SAMPLE-fixture-facts.json, state.json, run-log.json. No drafts (S5), warnings (S7), render (S8), queue (S9) yet.
// Never: DB / IndexedDB / Data Room writes, verification decisions, snapshot ready, publish, model calls.
// Exit: 0 PASS · 1 FAIL (checker/K11/secret scan) · 2 usage · 3 BLOCKED (NOT_FOUND / NEEDS_HUMAN_CHOICE / CONTRACT_MISMATCH / BLOCKED_CORE).
// Last stdout line: REPORT-AGENT [다온] DAON mode=<replay|live> verdict=<PASS|FAIL|BLOCKED> code=<sha>
import { UsageError, runAgent } from './lib/report-draft/run.mjs';

const argv = process.argv.slice(2);
const valueOf = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const takesValue = new Set(['--replay', '--out']);
const known = new Set(['--replay', '--out', '--live']);
const unknown = argv.filter((a) => a.startsWith('--') && !known.has(a));
const positional = argv.filter((a, i) => !a.startsWith('--') && !takesValue.has(argv[i - 1]));

try {
  if (unknown.length) throw new UsageError(`알 수 없는 옵션: ${unknown.join(' ')} (P0: --replay, --live, --out)`);
  if (positional.length !== 1) throw new UsageError('사용법: node scripts/report-draft-agent.mjs "<주소>" (--replay <json> | --live) [--out <RUN>]');
  if (argv.includes('--replay') && !valueOf('--replay')) throw new UsageError('--replay 뒤에 JSON 경로가 필요합니다.');
  const result = await runAgent({ query: positional[0], replay: valueOf('--replay'), live: argv.includes('--live'), out: valueOf('--out'), sentinels: [process.env.DATA_GO_KR_SERVICE_KEY, process.env.VWORLD_API_KEY, process.env.KAKAO_REST_API_KEY, process.env.SUPABASE_SERVICE_ROLE_KEY] });
  const { log } = result;
  console.log(`실행 폴더: ${result.dir}`);
  console.log(`상태: ${result.state}${log.result?.reason ? ` — ${log.result.reason}` : ''}`);
  if (log.labelCounts) console.log(`라벨: ${Object.entries(log.labelCounts).map(([k, v]) => `${k} ${v}`).join(' · ')}`);
  if (log.checker) console.log(`검사기(K3·K4·후보·대표칸): ${log.checker.status}${log.checker.failures.length ? `\n  ${log.checker.failures.join('\n  ')}` : ''}`);
  if (log.k11) console.log(`K11(1호 재생): ${log.k11.status}${log.k11.compared ? ` ${log.k11.passed}/${log.k11.compared} + 의도된 차이 ${log.k11.intended.filter((d) => d.ok).length}/${log.k11.intended.length}` : ''}`);
  console.log(`비밀값 패턴 검사: ${log.secretScan.status}`);
  console.log(result.tailLine);
  process.exitCode = result.verdict === 'PASS' ? 0 : result.verdict === 'BLOCKED' ? 3 : 1;
} catch (error) {
  console.error(error instanceof UsageError ? `사용 오류: ${error.message}` : error);
  process.exitCode = error instanceof UsageError ? 2 : 1;
}
