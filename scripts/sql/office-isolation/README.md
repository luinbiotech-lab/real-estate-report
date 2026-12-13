# 사무소별 분리 로컬 권한 시험 (PostgreSQL 16)

1. 빈 DB에 `stub.sql`(Supabase auth·storage·역할 흉내) → 기존 migration 순서대로 적용
   (20261212070000은 pg_cron이 없어 로컬에서 실패, 이 시험과 무관).
2. `seed.sql` → `20261214090000_daon_office_isolation.sql` → `post.sql` → `test.sql`.
3. 결과표 23줄이 전부 `t`이고, 막혀야 하는 5건(다른 사무소 매물에 붙이기·사무소 위조·다른 사무소 경로 업로드·수정으로 옮겨 붙이기·다른 사무소 경로(route)에 단계 추가)이 오류로 나오면 PASS. 시험 전에 post.sql이 service_role 권한을 Supabase처럼 줌.
4. 되돌리기 후 `rollback-test.sql` 5줄 전부 `t`(다른 사무소 OWNER 비활성, 설정 행 보존). 되돌리기: `supabase/rollbacks/20261214090000_daon_office_isolation.rollback.sql` 적용 후 매물 행 유지 확인.
