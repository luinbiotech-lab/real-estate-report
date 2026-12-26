// Representative report #1 rehearsal (BYC 숭인동 빌딩, 서울 종로구 난계로 233) — thin wrapper since report-draft P1.
// The rehearsal itself is scripts/rehearsal-report.mjs (generalized, 설계 v0.2 §3.8): forbidden terms now come from the
// fixture's reportPurpose and whether verified comparables exist, instead of the four hard-coded terms of 2026-12-25.
// SAMPLE/REHEARSAL ONLY. Arguments are the same as before; outputs changed: <outDir>/<fixture variant>/SAMPLE-1P.pdf,
// SAMPLE-7P.pdf, page PNGs, extracted text, and <outDir>/run-log.json (was report1-*.pdf / report1-run-log.json; the
// screen and dialog screenshots are no longer written). The 7P page count is recorded unless --expect-7p is given.
// Usage:
//   node scripts/rehearsal-report1.mjs [outDir] [--fixture tests/fixtures/report1-byc.json] [--port 4197] [--build] [--expect-7p 8]
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

const argv = process.argv.slice(2);
const option = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback; };
const positional = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && ['--fixture', '--port', '--expect-7p'].includes(argv[i - 1])));
const out = path.resolve(positional[0] || process.env.REHEARSAL_OUT || path.join(os.tmpdir(), 'daon-rehearsal-report1'));
const args = ['scripts/rehearsal-report.mjs', '--out', out, '--fixture', option('--fixture', 'tests/fixtures/report1-byc.json'), '--port', option('--port', '4197')];
if (argv.includes('--build')) args.push('--build');
if (option('--expect-7p', '')) args.push('--expect-7p-total', option('--expect-7p', ''));
const r = spawnSync(process.execPath, args, { stdio: 'inherit' });
process.exit(r.status ?? 1);
