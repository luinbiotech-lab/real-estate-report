-- Local stand-in for production (schema read 2026-12-05 via information_schema; no data copied). pg_cron is stubbed.
create role anon nologin; create role authenticated nologin;
create schema private; create schema cron;
create table cron.job(jobname text primary key, schedule text, command text);
create function cron.schedule(n text, s text, c text) returns bigint language sql as $$ insert into cron.job values (n,s,c) on conflict (jobname) do update set schedule=excluded.schedule, command=excluded.command; select 1::bigint $$;
create function cron.unschedule(n text) returns boolean language sql as $$ delete from cron.job where jobname=n returning true $$;
create function private.daon_is_active_user() returns boolean language sql as $$ select current_setting('test.staff', true) = 'on' $$;
create function private.daon_can_edit_data() returns boolean language sql as $$ select current_setting('test.staff', true) = 'on' $$;
grant usage on schema private to anon, authenticated;
grant execute on function private.daon_is_active_user(), private.daon_can_edit_data() to anon, authenticated;
create table public.public_listings(public_id uuid primary key default gen_random_uuid(), status text not null);
grant select on public.public_listings to anon, authenticated;
create table public.public_listing_inquiries(
  id uuid primary key default gen_random_uuid(),
  public_listing_id uuid not null references public.public_listings(public_id) on delete cascade,
  kind text not null check (kind = any (array['inquiry','report_request'])),
  name text not null check (char_length(name) >= 1 and char_length(name) <= 40),
  contact text not null check (char_length(contact) >= 5 and char_length(contact) <= 80),
  message text not null default '' check (char_length(message) <= 1000),
  consent_at timestamptz not null,
  status text not null default 'new' check (status = any (array['new','answered','closed'])),
  created_at timestamptz not null default now());
alter table public.public_listing_inquiries enable row level security;
create policy inquiries_public_insert on public.public_listing_inquiries for insert to anon, authenticated with check (status='new' and consent_at is not null and exists (select 1 from public.public_listings l where l.public_id = public_listing_inquiries.public_listing_id and l.status='published'));
create policy inquiries_staff_read on public.public_listing_inquiries for select to authenticated using ((select private.daon_is_active_user()));
create policy inquiries_staff_update on public.public_listing_inquiries for update to authenticated using ((select private.daon_can_edit_data())) with check ((select private.daon_can_edit_data()));
grant insert (public_listing_id, kind, name, contact, message, consent_at) on public.public_listing_inquiries to anon;
grant select, insert, update, references on public.public_listing_inquiries to authenticated;
