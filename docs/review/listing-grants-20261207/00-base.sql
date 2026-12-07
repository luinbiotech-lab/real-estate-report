-- Local stand-in (no production data). Supabase-like roles, auth.users, properties and RLS helpers are stubs.
create role anon nologin; create role authenticated nologin;
create schema auth; create schema private;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create function private.daon_is_active_user() returns boolean language sql as $$ select current_setting('test.staff', true) = 'on' $$;
create function private.daon_can_edit_data() returns boolean language sql as $$ select current_setting('test.staff', true) = 'on' $$;
create function private.daon_can_verify_data() returns boolean language sql as $$ select current_setting('test.staff', true) = 'on' $$;
grant usage on schema auth, private to anon, authenticated;
grant execute on all functions in schema auth, private to anon, authenticated;
create table public.properties(id text primary key);
create function public.daon_touch_updated_at() returns trigger language plpgsql as $$ begin new.updated_at = now(); return new; end $$;
insert into auth.users values ('00000000-0000-0000-0000-000000000001');
insert into public.properties values ('p1'), ('p2');
-- Supabase default privileges: new public tables get ALL for anon/authenticated (what production shows today).
alter default privileges in schema public grant all on tables to anon, authenticated;
