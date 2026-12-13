-- After test.sql: apply supabase/rollbacks/...rollback.sql, then run this.
select 'rollback: external office owner deactivated', not is_active from public.profiles where user_id='00000000-0000-0000-0000-0000000000b1';
select 'rollback: platform owner still active', is_active from public.profiles where user_id='00000000-0000-0000-0000-0000000000a1';
select 'rollback: B company_settings kept (renamed)', count(*)>=1 from public.company_settings where id like 'office:%';
select 'rollback: all properties kept', count(*)>=3 from public.properties;
select 'rollback: offices table removed', to_regclass('public.offices') is null;
