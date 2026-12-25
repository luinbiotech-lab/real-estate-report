// Stage timing logger for DA:ON report runs (대표 1호 BYC 숭인동, 12/29–31 실제 작성용) — 2026-12-25.
//
// Appends one JSON line per event to <runDir>/timing.jsonl. Nothing else is written; no network, no DB.
// The run dir must be outside this git repository (same rule as scripts/rehearsal-report1.mjs).
// Times are the machine clock at the moment the command runs (source: "measured"). A time typed in later
// with --at is kept but marked source: "entered" so measured and after-the-fact times stay distinguishable.
//
// Usage:
//   node scripts/report-timing.mjs start   <runDir> <stage> [--actor agent|human] [--note "..."] [--at ISO]
//   node scripts/report-timing.mjs end     <runDir> <stage> [--status PASS|FAIL|BLOCKED|SKIPPED] [--note "..."] [--at ISO]
//   node scripts/report-timing.mjs run     <runDir> <stage> -- <command> [args...]   (start → run → end with exit status)
//   node scripts/report-timing.mjs summary <runDir> [--json]
//   node scripts/report-timing.mjs stages
// Stage ids follow 보고서-초안-에이전트-설계-v0.2 (S1–S10) plus the human steps of report #1.
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const STAGES = [
  ['S1-address', '주소 정규화(juso)', 'agent'],
  ['S2-public-10', '공공 조회 10종', 'agent'],
  ['S3-classify', '후보 분류(exact_lot/masked/same_dong/regional)', 'agent'],
  ['S4-calc', '계산값', 'agent'],
  ['S6-fill-sheet', '입력표(53칸) 작성', 'agent'],
  ['S5-drafts', '서술 초안(AI 초안 라벨)', 'agent'],
  ['H1-owner-input', '대표 입력(가격·임대·위임·사진·연락처)', 'human'],
  ['H2-site-check', '현장 확인', 'human'],
  ['S8-rehearsal', '리허설 렌더·자동검사', 'agent'],
  ['S9-human-verify', '사람 검증(후보 승인/거절)', 'human'],
  ['S10-publish', '발행(발행 전 게이트 포함)', 'human'],
];
const STAGE_IDS = new Set(STAGES.map(([id]) => id));
const STATUSES = new Set(['PASS', 'FAIL', 'BLOCKED', 'SKIPPED']);

function die(msg, code = 2) { console.error(msg); process.exit(code); }
function opt(args, name) { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; }

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
function logFile(runDir) {
  if (!runDir) die('runDir가 필요합니다.');
  const dir = path.resolve(runDir);
  if (dir === repoRoot || dir.startsWith(`${repoRoot}${path.sep}`)) die(`실행 폴더가 저장소 안입니다(${dir}). 저장소 밖 폴더를 주세요.`);
  mkdirSync(dir, { recursive: true });
  return path.join(dir, 'timing.jsonl');
}

function readEvents(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l, n) => {
    try { return JSON.parse(l); } catch { die(`timing.jsonl ${n + 1}번째 줄을 읽을 수 없습니다.`); }
  });
}

function append(file, event) { appendFileSync(file, `${JSON.stringify(event)}\n`); console.log(`${event.event.padEnd(5)} ${event.stage} ${event.at}${event.status ? ` ${event.status}` : ''}`); }

function makeEvent(kind, stage, args) {
  if (!STAGE_IDS.has(stage)) die(`모르는 단계: ${stage}. 'stages'로 목록을 보세요.`);
  const at = opt(args, '--at');
  if (at && Number.isNaN(Date.parse(at))) die(`--at 시각을 읽을 수 없습니다: ${at}`);
  const ev = { event: kind, stage, at: at ? new Date(at).toISOString() : new Date().toISOString(), source: at ? 'entered' : 'measured' };
  const def = STAGES.find(([id]) => id === stage);
  ev.actor = opt(args, '--actor') || def[2];
  const note = opt(args, '--note'); if (note) ev.note = note;
  if (kind === 'end') {
    const status = (opt(args, '--status') || 'PASS').toUpperCase();
    if (!STATUSES.has(status)) die(`--status는 ${[...STATUSES].join('|')} 중 하나입니다.`);
    ev.status = status;
  }
  return ev;
}

// Pair each start with the next end of the same stage (a stage may run more than once).
function summarize(events) {
  const open = new Map(); const rows = [];
  for (const ev of events) {
    if (ev.event === 'start') { open.set(ev.stage, ev); continue; }
    if (ev.event !== 'end') continue;
    const s = open.get(ev.stage); open.delete(ev.stage);
    rows.push({ stage: ev.stage, start: s?.at ?? null, end: ev.at, seconds: s ? (Date.parse(ev.at) - Date.parse(s.at)) / 1000 : null,
      status: ev.status, actor: ev.actor, source: s && s.source === 'measured' && ev.source === 'measured' ? 'measured' : 'entered' });
  }
  for (const s of open.values()) rows.push({ stage: s.stage, start: s.at, end: null, seconds: null, status: 'OPEN', actor: s.actor, source: s.source });
  return rows;
}

const [cmd, runDir, stage, ...rest] = process.argv.slice(2);
if (cmd === 'stages') { for (const [id, name, actor] of STAGES) console.log(`${id.padEnd(16)} ${actor.padEnd(5)} ${name}`); process.exit(0); }
if (cmd === 'start' || cmd === 'end') { append(logFile(runDir), makeEvent(cmd, stage, rest)); process.exit(0); }
if (cmd === 'run') {
  const sep = rest.indexOf('--'); if (sep < 0 || !rest[sep + 1]) die('run: "-- <command>"가 필요합니다.');
  const file = logFile(runDir); const head = rest.slice(0, sep); const [bin, ...binArgs] = rest.slice(sep + 1);
  if (head.includes('--at')) die('run은 실제 시각만 기록합니다(--at 불가).');
  append(file, makeEvent('start', stage, head));
  const r = spawnSync(bin, binArgs, { stdio: 'inherit' });
  const code = r.status ?? 1;
  append(file, { ...makeEvent('end', stage, []), status: code === 0 ? 'PASS' : 'FAIL', exitCode: code, command: [bin, ...binArgs].join(' ') });
  process.exit(code);
}
if (cmd === 'summary') {
  const rows = summarize(readEvents(logFile(runDir)));
  if ([stage, ...rest].includes('--json')) { console.log(JSON.stringify(rows, null, 2)); process.exit(0); }
  for (const r of rows) console.log(`${r.stage.padEnd(16)} ${String(r.start ?? '-').padEnd(24)} ${String(r.end ?? '-').padEnd(24)} ${r.seconds == null ? '-' : `${r.seconds.toFixed(1)}s`} ${r.status} ${r.actor} ${r.source}`);
  process.exit(0);
}
die('사용법: report-timing.mjs start|end|run|summary <runDir> <stage> … · stages');
