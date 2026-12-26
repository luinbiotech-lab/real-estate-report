// 2026-12-16 owner order: rent roll + yield on the detail report (office PPT comparison), and a designed cover.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { transformSync } from 'esbuild';

const source = readFileSync(new URL('../src/domain/lease/leaseRoll.ts', import.meta.url), 'utf8');
const dir = mkdtempSync(path.join(tmpdir(), 'lease-'));
const file = path.join(dir, 'leaseRoll.mjs');
writeFileSync(file, transformSync(source, { loader: 'ts', format: 'esm' }).code);
const { summarizeLeases, normalizeLeaseRows, formatManwon } = await import(file);

// Rent-only yield: 관리비 never counted as income (office PPT counted it).
const rows = [{ floor: '1F', use: '카페', deposit: 240000000, monthlyRent: 2800000, maintenanceFee: 200000 }];
const s = summarizeLeases(rows, {}, 2830000000);
assert.equal(s.basis, 'rows');
assert.equal(s.deposit, 240000000);
assert.equal(s.yieldPercent, Math.round(2800000 * 12 / (2830000000 - 240000000) * 10000) / 100);
assert.match(s.yieldFormula, /관리비 제외/);
// No rows: property totals; nothing at all: none (section omitted, nothing invented).
assert.equal(summarizeLeases([], { deposit: 1e8, monthlyRent: 1e6 }, 2e9).basis, 'property');
assert.equal(summarizeLeases([], {}, 2e9).basis, 'none');
assert.equal(summarizeLeases([], {}, 2e9).yieldPercent, null);
// Yield is null when price ≤ deposit or no rent (never divides by zero/negative).
assert.equal(summarizeLeases([{ floor: '1F', use: '', deposit: 3e9, monthlyRent: 1e6 }], {}, 2e9).yieldPercent, null);
assert.equal(summarizeLeases([{ floor: '1F', use: '', deposit: 1e8 }], {}, 2e9).yieldPercent, null);
// Junk rows are dropped; negative/NaN money ignored.
assert.equal(normalizeLeaseRows([null, {}, { floor: ' ', use: '' }, { floor: '2F', monthlyRent: -5 }]).length, 1);
assert.equal(formatManwon(240000000), '2억 4,000만');
assert.equal(formatManwon(2800000), '280만');
assert.equal(formatManwon(0), '-');

const master = readFileSync(new URL('../src/components/professionalReport/DaonDetail7PageMaster.tsx', import.meta.url), 'utf8');
assert.match(master, /층별 금액은 중개사 입력값이며 합계·수익률은 전체/, 'input vs calculated labelled');
assert.match(master, /showLease = Boolean\(leases && leases\.basis === 'rows'\)/, 'asking deposit/rent alone never prints as a lease');
const editor = readFileSync(new URL('../src/components/LeaseRowsEditor.tsx', import.meta.url), 'utf8');
assert.match(editor, /key=\{rowKeys\[index\]\}/, 'stable row keys');
assert.doesNotMatch(editor, /defaultValue/, 'no uncontrolled inputs');
assert.match(master, /hasPhotos && !showLease && <div className=\{`dd-photo-three/, 'page-2 photo row yields to the rent roll (no overflow)');
const cover = readFileSync(new URL('../src/components/professionalReport/DaonReportOpeningPage.tsx', import.meta.url), 'utf8');
assert.match(cover, /\.filter\(\(\[, value\]\) => value && value\.trim\(\)\);[\s\S]*dcs-figures/, 'cover key figures omit blanks');
// PR #144 (owner-approved 2026-12-26) moved the cover notice into reportFrameCopy(): the cover must print it from there,
// and every purpose's notice must keep the confidentiality line.
assert.match(cover, /reportFrameCopy\([^)]*\)\.coverNotice/, 'cover prints the purpose-aware notice');
const purposeSrc = readFileSync(new URL('../src/domain/professionalReport/reportPurpose.ts', import.meta.url), 'utf8');
const notices = [...purposeSrc.matchAll(/coverNotice: '([^']*)'/g)].map((m) => m[1]);
assert.equal(notices.length, (purposeSrc.match(/coverNotice\s*:/g) || []).length - 1, 'every coverNotice value is a checkable single-quoted string (minus the interface field)');
assert.ok(notices.length >= 2 && notices.every((n) => /복제·배포할 수 없습니다/.test(n)), 'cover confidentiality line');
assert.doesNotMatch(cover, /mainImage|<img/, 'cover stays photo-free (2026-11-05 decision)');
console.log('PASS rent roll + cover: rent-only yield excludes 관리비, blank/none paths, guards, labels, cover figures');
