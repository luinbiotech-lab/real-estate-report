// 매도인 접수(owner_submissions) 권한 계약. 로컬 PG16 실행 결과(2026-12-11): anon INSERT만, 읽기·삭제·상태지정 거부, 직원만 읽기, TRUNCATE 거부.
import { readFileSync } from 'node:fs';
const sql = readFileSync('supabase/migrations/20261211090000_daon_owner_submissions.sql', 'utf8');
const must = [
  'alter table public.owner_submissions enable row level security;',
  "with check (status = 'new' and consent_at is not null);",
  'revoke all on public.owner_submissions from anon;',
  'grant insert (address, relation, name, contact, asking_price, message, consent_at) on public.owner_submissions to anon;',
  'revoke all on public.owner_submissions from authenticated;',
  'grant select, insert, update on public.owner_submissions to authenticated;',
  'for select to authenticated using ((select private.daon_is_active_user()));',
  '-- Rollback: drop table public.owner_submissions;',
  'new.consent_at := now();',
  'new.created_at := old.created_at;',
  'for each row execute function private.daon_owner_submission_clock();',
];
for (const m of must) if (!sql.includes(m)) throw new Error(`owner_submissions 계약 누락: ${m}`);
for (const bad of [/grant\s+select[^;]*to\s+anon/i, /grant\s+(all|delete|truncate)/i, /drop\s+table\s+public\.(?!owner_submissions)/i, /alter\s+table\s+public\.(?!owner_submissions)/i, /create\s+or\s+replace\s+function\s+(?!private\.daon_owner_submission_clock)/i]) {
  if (bad.test(sql.replace(/^--.*$/gm, ''))) throw new Error(`owner_submissions 금지 패턴: ${bad}`);
}
console.log(`owner_submissions migration contract: PASS ${must.length + 4}/${must.length + 4}`);
