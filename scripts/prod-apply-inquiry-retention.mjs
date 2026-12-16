// DA:ON 운영 DB: 문의 연락처 보관 기간 migration(20261212070000) 1회 적용.
// 승인: 루치오 결정 카드 2026-12-15 "켜기 (토큰 갱신 후 적용)". 이 파일 하나만 적용한다(다른 migration 없음).
// 이미 적용돼 있으면(contact_purged_at 열 존재) 아무것도 하지 않는다. 개인정보는 읽지 않는다.
import { readFileSync } from 'node:fs';
const ref = process.env.SUPABASE_PROJECT_REF || 'neeqcfxjwotyiodrlzvq';
const token = process.env.SUPABASE_MANAGEMENT_TOKEN;
if (!token) { console.error('SUPABASE_MANAGEMENT_TOKEN 없음'); process.exit(2); }
const FILE = 'supabase/migrations/20261212070000_daon_inquiry_contact_retention.sql';
async function q(query) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }),
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`HTTP ${r.status} ${t.slice(0, 300)}`);
  return JSON.parse(t);
}
const STATE = `select
  (select count(*)::int from information_schema.columns where table_schema='public' and table_name='public_listing_inquiries' and column_name='contact_purged_at') as purged_col,
  (select is_nullable from information_schema.columns where table_schema='public' and table_name='public_listing_inquiries' and column_name='contact') as contact_nullable,
  (select count(*)::int from pg_extension where extname='pg_cron') as pg_cron,
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='daon_purge_inquiry_contacts') as purge_fn,
  (select count(*)::int from public.public_listing_inquiries) as inquiry_rows`;
const out = { file: FILE, before: (await q(STATE))[0] };
try {
  if (out.before.purged_col > 0) out.action = 'SKIP (이미 적용됨)';
  else { await q(readFileSync(FILE, 'utf8')); out.action = 'APPLIED'; }
} catch (e) { out.action = 'ERROR'; out.error = String(e).slice(0, 400); }
out.after = (await q(STATE))[0];
out.cron = await q(`select jobname, schedule, active from cron.job where jobname='daon-inquiry-retention'`).catch((e) => String(e).slice(0, 200));
const ok = out.after.purged_col === 1 && out.after.contact_nullable === 'YES' && out.after.purge_fn === 1 && Array.isArray(out.cron) && out.cron.length === 1 && out.after.inquiry_rows === out.before.inquiry_rows;
out.verdict = ok ? 'PASS' : 'FAIL';
console.log('DAON_APPLY_JSON ' + JSON.stringify(out));
process.exit(ok ? 0 : 1);
