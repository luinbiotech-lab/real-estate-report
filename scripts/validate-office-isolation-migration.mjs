// 2026-12-14 사무소별 분리 migration 정적 검사 (운영 DB 연결 없음).
import { readFileSync, existsSync } from 'node:fs';

const migration = 'supabase/migrations/20261214090000_daon_office_isolation.sql';
const rollback = 'supabase/rollbacks/20261214090000_daon_office_isolation.rollback.sql';
for (const f of [migration, rollback, 'scripts/sql/office-isolation/test.sql']) {
  if (!existsSync(f)) throw new Error(`사무소 분리 필수 파일 누락: ${f}`);
}
const sql = readFileSync(migration, 'utf8');
const back = readFileSync(rollback, 'utf8');
const need = (cond, msg) => { if (!cond) throw new Error(msg); };

const tables = ['properties', 'property_objects', 'property_verification_candidates', 'property_verifications', 'report_snapshots',
  'property_assets', 'company_settings', 'media_assets', 'public_listings', 'public_listing_inquiries'];
for (const t of tables) need(sql.includes(`'${t}'`), `office_id 대상 표 누락: ${t}`);
need(/as restrictive for all to authenticated using \(office_id = \(select private\.daon_current_office\(\)\)\) with check/.test(sql), '작업 표는 RESTRICTIVE 사무소 정책이어야 합니다(기존 역할 정책과 AND).');
need(sql.includes("status = 'published' or office_id"), '공개된 매물은 다른 사무소 로그인 사용자도 /p에서 봐야 합니다.');
need(!/inquiries_office_insert/.test(sql), '문의 보내기(insert)는 사무소 제한을 걸면 안 됩니다.');
need(sql.includes('alter table public.public_listing_inquiries alter column office_id drop default'), 'anon 문의는 private 함수 기본값을 쓰면 안 됩니다.');
need(sql.includes('daon_is_platform_office'), '매도인 접수함은 플랫폼 사무소만 읽어야 합니다.');
need(sql.includes('new.office_id := old.office_id'), '행이 API로 다른 사무소로 옮겨지면 안 됩니다.');
need(sql.includes('daon_storage_path_in_office'), '사진 저장소 경로도 사무소로 제한해야 합니다.');
need(sql.includes('add primary key (office_id, id)'), 'company_settings는 사무소별 1행이어야 합니다.');
need(!/\bto anon\b/.test(sql.replace(/--.*$/gm, '')), '이 migration은 anon 권한을 넓히면 안 됩니다.');
need(!/\bdelete from public\.(properties|property_objects|report_snapshots)\b/i.test(sql), '이 migration은 매물 데이터를 지우면 안 됩니다.');
need(back.includes('drop table if exists public.offices') && back.includes("'_office_scope'"), '되돌리기 SQL이 정책·표를 제거해야 합니다.');
console.log('office isolation migration: PASS');
