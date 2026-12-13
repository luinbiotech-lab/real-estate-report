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
need(!/status = 'published' or office_id/.test(sql), '로그인 직원은 다른 사무소 매물(내부 열 포함)을 보면 안 됩니다. 구매자는 anon으로 읽습니다.');
need(!/inquiries_office_insert/.test(sql), '문의 보내기(insert)는 사무소 제한을 걸면 안 됩니다.');
need(!/set default private\.daon_current_office/.test(sql), 'office_id 기본값으로 private 함수를 쓰면 anon·service_role 입력이 깨집니다(트리거가 채움).');
need(sql.includes("alter column office_id drop default"), '채움은 상수 기본값으로만 하고 바로 기본값을 지워야 합니다(updated_at 보존).');
need(!/update public\.%I set office_id/.test(sql), 'UPDATE로 채우면 updated_at 트리거가 돌아 감사 시각이 바뀝니다.');
need(sql.includes("raise exception 'office isolation: table public.% is missing"), '없는 표는 조용히 건너뛰지 말고 멈춰야 합니다.');
need(sql.includes('tables with property_id but no office_id'), 'property_id가 있는 모든 표가 분리됐는지 검사해야 합니다.');
need(sql.includes("contype = 'f'") && sql.includes('references rows of two offices'), '모든 상위 외래키(경로·장면·미디어 등)로 사무소를 확인해야 합니다.');
need(sql.includes('cannot point at another office'), '수정으로 다른 사무소 매물에 옮겨 붙이면 막아야 합니다.');
need(sql.includes('daon_is_platform_office'), '매도인 접수함은 플랫폼 사무소만 읽어야 합니다.');
need(sql.includes('new.office_id := old.office_id'), '행이 API로 다른 사무소로 옮겨지면 안 됩니다.');
const rollbackDeactivatesFirst = back.indexOf('set is_active = false') > -1 && back.indexOf('set is_active = false') < back.indexOf('drop policy');
need(rollbackDeactivatesFirst, '되돌리기는 다른 사무소 계정을 먼저 비활성화해야 합니다(전체 권한 방지).');
need(!/delete from public\.company_settings/.test(back), '되돌리기에서 사무소 설정 행을 지우면 안 됩니다.');
need(sql.includes('daon_storage_path_in_office'), '사진 저장소 경로도 사무소로 제한해야 합니다.');
need(sql.includes('add primary key (office_id, id)'), 'company_settings는 사무소별 1행이어야 합니다.');
need(!/\bto anon\b/.test(sql.replace(/--.*$/gm, '')), '이 migration은 anon 권한을 넓히면 안 됩니다.');
need(!/\bdelete from public\.(properties|property_objects|report_snapshots)\b/i.test(sql), '이 migration은 매물 데이터를 지우면 안 됩니다.');
need(back.includes('drop table if exists public.offices') && back.includes("'_office_scope'"), '되돌리기 SQL이 정책·표를 제거해야 합니다.');
console.log('office isolation migration: PASS');
