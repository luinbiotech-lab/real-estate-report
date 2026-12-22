// DA:ON 운영 DB 읽기 전용 점검 (GitHub Actions에서 실행).
// - 저장소 Secret SUPABASE_MANAGEMENT_TOKEN으로 Supabase Management API의 SQL 조회를 호출한다.
// - 아래에 고정한 SELECT 문만 실행한다(입력값으로 SQL을 받지 않음). 쓰기·삭제·스키마 변경 없음.
// - 개인정보(이름·연락처·이메일·문의 내용)는 읽지 않고 개수·상태·시각만 출력한다.
const ref = process.env.SUPABASE_PROJECT_REF || 'neeqcfxjwotyiodrlzvq';
const token = process.env.SUPABASE_MANAGEMENT_TOKEN;

export const QUERIES = {
  tables: `select relname as table, n_live_tup as rows from pg_stat_user_tables where schemaname = 'public' order by relname`,
  public_listings: `select status, count(*)::int as n, max(published_at) as last_published from public.public_listings group by status order by status`,
  inquiries: `select kind, count(*)::int as n, max(created_at) as last_at from public.public_listing_inquiries group by kind order by kind`,
  auth_users: `select count(*)::int as users, max(last_sign_in_at) as last_sign_in from auth.users`,
  properties: `select id, updated_at from public.properties order by updated_at desc nulls last`,
  account_logins: `select created_at, last_sign_in_at, updated_at from auth.users order by created_at`,
  // 2026-12-20 루치오 "대표가 입력한 내용을 토대로 검토": 매물 입력값 검토용. 담당자 이름·전화·이메일과 이미지 원문은 빼고, 긴 글은 300자로 자름.
  property_review: `select p.id, p.created_at, p.updated_at, (p.created_by = (select u.id from auth.users u where u.created_at >= '2026-12-11' and u.created_at < '2026-12-12' order by u.created_at limit 1)) as by_invited_editor, (select jsonb_object_agg(e.key, case when jsonb_typeof(e.value) = 'string' and length(e.value #>> '{}') > 300 then to_jsonb(left(e.value #>> '{}', 300) || '…') else e.value end) from jsonb_each(p.payload) e where e.key not in ('managerName','managerPhone','managerEmail','listingStatusSource','listingStatusNote','mainImage','additionalImages','mapImage','locationAnalysisImage')) as fields, (select jsonb_object_agg(x.object_type, x.n) from (select o.object_type, count(*)::int as n from public.property_objects o where o.property_id = p.id group by o.object_type) x) as objects from public.properties p order by p.updated_at desc`,
  // 2026-12-22 정부지원 PSST 숫자: 후보·사람 수정·보고서 스냅샷 집계(개수·시각만).
  psst_candidates: `select c.decision_status, c.source_type, count(*)::int as n, count(c.decided_by)::int as human_decided, count(*) filter (where c.decision_status = 'approved' and (p.payload -> c.field_key) is distinct from c.candidate_value)::int as approved_value_differs, count(*) filter (where c.created_by = (select u.id from auth.users u where u.created_at >= '2026-12-11' and u.created_at < '2026-12-12' order by u.created_at limit 1))::int as by_invited_editor from public.property_verification_candidates c join public.properties p on p.id = c.property_id group by 1, 2 order by 1, 2`,
  psst_snapshots: `select s.status, count(*)::int as n, count(distinct s.property_id)::int as properties, count(*) filter (where s.created_by = (select u.id from auth.users u where u.created_at >= '2026-12-11' and u.created_at < '2026-12-12' order by u.created_at limit 1))::int as by_invited_editor, min(s.created_at) as first_at, max(s.created_at) as last_at from public.report_snapshots s group by 1 order by 1`,
  psst_draft_minutes: `select s.property_id, (s.created_by = (select u.id from auth.users u where u.created_at >= '2026-12-11' and u.created_at < '2026-12-12' order by u.created_at limit 1)) as by_invited_editor, round(extract(epoch from (min(s.created_at) - p.created_at)) / 60)::int as minutes_property_to_first_snapshot, count(*)::int as snapshots from public.report_snapshots s join public.properties p on p.id = s.property_id group by s.property_id, p.created_at, s.created_by order by 1`,
  // PR #134 이후 저장된 매물: 공공자료 자동 입력 칸 수와, 최종 저장값이 그와 다른(사람이 고친) 칸 수. 근사 비교(숫자는 수치, 날짜는 숫자만).
  psst_human_edits: `select count(*)::int as properties_with_log, coalesce(sum(x.filled), 0)::int as auto_filled, coalesce(sum(x.edited), 0)::int as human_edited from public.properties p cross join lateral (select count(*)::int as filled, count(*) filter (where case when jsonb_typeof(v.value) = 'number' then coalesce(nullif(p.payload ->> v.key, '')::numeric, 0) <> (v.value #>> '{}')::numeric when v.key = 'completionDate' then regexp_replace(coalesce(p.payload ->> v.key, ''), '[^0-9]', '', 'g') <> regexp_replace(v.value #>> '{}', '[^0-9]', '', 'g') else btrim(coalesce(p.payload ->> v.key, '')) <> btrim(v.value #>> '{}') end)::int as edited from jsonb_each(p.payload -> 'autoFillLog' -> 'values') v) x where p.payload ? 'autoFillLog'`,
  anon_grants: `select table_name, string_agg(privilege_type, ',' order by privilege_type) as privileges from information_schema.role_table_grants where grantee = 'anon' and table_schema = 'public' group by table_name order by table_name`,
};

export function assertReadOnly(sql) {
  const s = sql.trim().toLowerCase();
  if (!/^(select|with)\s/.test(s) || s.includes(';') || /\b(insert|update|delete|drop|alter|truncate|grant|revoke|create|copy|call|do)\b/.test(s)) {
    throw new Error(`읽기 전용이 아닌 조회는 실행하지 않음: ${sql.slice(0, 60)}`);
  }
  return sql;
}

async function run(name, sql) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${encodeURIComponent(ref)}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: assertReadOnly(sql) }),
  });
  const text = await r.text();
  if (!r.ok) return { name, ok: false, status: r.status, error: text.slice(0, 300) };
  try { return { name, ok: true, rows: JSON.parse(text) }; } catch { return { name, ok: false, status: r.status, error: 'JSON 아님' }; }
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  if (!token) { console.error('SUPABASE_MANAGEMENT_TOKEN 없음'); process.exit(2); }
  const health = await fetch(`https://api.supabase.com/v1/projects/${encodeURIComponent(ref)}`, { headers: { Authorization: `Bearer ${token}` } })
    .then(async (r) => (r.ok ? (await r.json()) : { status: `HTTP ${r.status}` }))
    .then((p) => ({ status: p.status, organization_id: p.organization_id, region: p.region }));
  const results = [];
  for (const [name, sql] of Object.entries(QUERIES)) results.push(await run(name, sql));
  const out = { checkedAt: new Date().toISOString(), ref, project: health, results };
  console.log('DAON_DB_CHECK_JSON ' + JSON.stringify(out));
  const md = [`### DA:ON 운영 DB 읽기 전용 점검 ${out.checkedAt}`, `- 프로젝트: ${ref} · 상태 ${health.status} · 조직 ${health.organization_id}`];
  for (const r of results) md.push(`- ${r.name}: ${r.ok ? 'PASS' : `FAIL ${r.status}`}`, '```json', JSON.stringify(r.ok ? r.rows : r.error, null, 1), '```');
  if (process.env.GITHUB_STEP_SUMMARY) (await import('node:fs')).appendFileSync(process.env.GITHUB_STEP_SUMMARY, md.join('\n') + '\n');
  if (results.some((r) => !r.ok) || health.status !== 'ACTIVE_HEALTHY') process.exit(1);
}
