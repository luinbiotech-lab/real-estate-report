// DA:ON report-draft agent — P1 forbidden terms, derived from conditions (설계 v0.2 §3.5 ②, §3.8 ④).
// One source (agents/da-real-estate/report-draft/forbidden-terms.v1.json) for both the S5 draft gate and the S8 render
// checks. The conditions mirror the merged MASTER copy rules: purchase / exclusive wording only for reportPurpose
// 'exclusive_sale' (#143, #144), '확인된' only when every comparable is 'verified' (#143 comparablesVerified).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const FORBIDDEN_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../agents/da-real-estate/report-draft/forbidden-terms.v1.json');
let cached = null;
export function loadForbiddenConfig() {
  if (!cached) cached = JSON.parse(readFileSync(FORBIDDEN_PATH, 'utf8'));
  return cached;
}

/** Same rule as reportPurpose.ts reportPurposeOf: anything other than the two explicit values is 'unset'. */
export const purposeOf = (value) => (value === 'analysis' ? 'analysis' : value === 'exclusive_sale' ? 'exclusive_sale' : 'unset');
/** Same rule as reportDisplayRules.ts comparablesVerified: at least one row and every row 'verified'. */
export const comparablesVerified = (rows) => Array.isArray(rows) && rows.length > 0 && rows.every((r) => String(r?.verificationStatus ?? '') === 'verified');

/**
 * scope: 'draft' (S5 sentence gate) | 'render' (S8 PDF / DOM text).
 * Returns [{term, why, rule}] — rule says which condition put the term on the list.
 */
export function forbiddenTerms(scope, { reportPurpose, verifiedComparables = false, verificationRecords = false, config = loadForbiddenConfig() } = {}) {
  const c = config[scope];
  if (!c) throw new Error(`unknown forbidden scope ${scope}`);
  const out = c.always.map((t) => ({ ...t, rule: 'always' }));
  if (purposeOf(reportPurpose) !== 'exclusive_sale') out.push(...c.whenNotExclusiveSale.map((t) => ({ ...t, rule: `reportPurpose=${purposeOf(reportPurpose)}` })));
  if (!verifiedComparables) out.push(...c.whenNoVerifiedComparables.map((t) => ({ ...t, rule: 'verifiedComparables=0' })));
  // The agent and the rehearsal never read Data Room verification records, so this stays on for them.
  if (!verificationRecords) out.push(...(c.whenNoVerificationRecords || []).map((t) => ({ ...t, rule: 'verificationRecords=0' })));
  return out;
}

export const squash = (s) => String(s ?? '').replace(/\s+/g, '');
/** Terms of `list` found in `text` (whitespace-insensitive, like the P0 rehearsal). */
export function forbiddenHits(text, list) {
  const t = squash(text);
  return list.filter(({ term }) => t.includes(squash(term))).map((x) => x.term);
}
