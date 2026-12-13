-- DA:ON office isolation (사무소별 분리). 2026-12-14, 목표 G1 / 외부 중개사 8주 시범.
-- Before this migration every active account reads every property (policies check only daon_is_active_user()).
-- External brokers must not see each other's listings, so every workspace row now belongs to one office.
--
-- Design
--  * public.offices; profiles.office_id. All existing accounts and rows go to one platform office (is_platform = true).
--  * private.daon_current_office(): the signed-in account's office (null for anon / accounts without an office).
--  * Each workspace table gets office_id (default = current office, NOT NULL) and a RESTRICTIVE policy for
--    authenticated: office_id = current office. Restrictive policies AND with the existing permissive policies,
--    so existing role rules (viewer/editor/admin/owner) stay as they are; they now apply inside one office only.
--  * Child rows take office_id from their parent (property / listing / share session) in a trigger, so a row can
--    never point at another office's property; the restrictive check then rejects it.
--  * Fail closed: an account with no office sees nothing.
--  * Exceptions: anon is untouched (published listings, inquiry/seller inserts keep working);
--    published listings stay readable by signed-in users of any office; inquiries can be sent to any office;
--    owner_submissions (platform seller inbox) is readable only by the platform office.
--  * company_settings becomes one row per office: primary key (office_id, id).
--  * Storage bucket daon-property-assets: path <propertyId>/... must belong to the caller's office.
-- New offices are created by the platform operator (SQL); invited users join the inviter's office (edge function).
-- Rollback: supabase/rollbacks/20261214090000_daon_office_isolation.rollback.sql (drops policies, triggers, columns, table; no row data lost).

begin;

create table public.offices (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  is_platform boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index offices_one_platform on public.offices (is_platform) where is_platform;
alter table public.offices enable row level security;
revoke all on public.offices from anon, authenticated;
grant select on public.offices to authenticated;

insert into public.offices (name, is_platform) values ('LUIN 운영', true);

alter table public.profiles add column office_id uuid references public.offices(id);
update public.profiles set office_id = (select id from public.offices where is_platform);
create index profiles_office_idx on public.profiles (office_id);

create or replace function private.daon_current_office()
returns uuid language sql stable security definer set search_path = '' as $$
  select p.office_id from public.profiles p where p.user_id = auth.uid() and p.is_active
$$;
revoke all on function private.daon_current_office() from public, anon;
grant execute on function private.daon_current_office() to authenticated;

create or replace function private.daon_is_platform_office()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select o.is_platform from public.offices o where o.id = private.daon_current_office()), false)
$$;
revoke all on function private.daon_is_platform_office() from public, anon;
grant execute on function private.daon_is_platform_office() to authenticated;

create policy offices_read_own on public.offices for select to authenticated
  using (id = (select private.daon_current_office()));

-- Profiles: an office owner manages only accounts of the same office.
create policy profiles_office_scope on public.profiles as restrictive for all to authenticated
  using (user_id = auth.uid() or office_id = (select private.daon_current_office()))
  with check (office_id = (select private.daon_current_office()));

-- Child rows inherit office_id from their parent row.
create or replace function private.daon_inherit_office()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  row_json jsonb := to_jsonb(new);
  parent uuid;
begin
  if row_json ? 'property_id' and tg_table_name <> 'properties' then
    select p.office_id into parent from public.properties p where p.id = row_json->>'property_id';
  elsif tg_table_name = 'public_listing_inquiries' then
    select l.office_id into parent from public.public_listings l where l.public_id = (row_json->>'public_listing_id')::uuid;
  elsif tg_table_name = 'external_share_review_notes' then
    select s.office_id into parent from public.external_share_sessions s where s.id::text = row_json->>'share_session_id';
  end if;
  if parent is not null then
    new.office_id := parent;
  end if;
  if tg_op = 'UPDATE' then
    new.office_id := old.office_id; -- rows never move between offices through the API
  end if;
  return new;
end $$;
revoke all on function private.daon_inherit_office() from public, anon, authenticated;

do $$
declare
  t text;
  platform uuid := (select id from public.offices where is_platform);
  scoped text[] := array[
    'properties','property_objects','property_verification_candidates','property_verifications','report_snapshots',
    'property_assets','property_media_policies','floor_plans','property_spaces_spatial','media_assets',
    'media_space_links','viewer_scenes','viewer_nodes','viewer_edges','walkthrough_routes','walkthrough_steps',
    'verification_events','external_share_sessions','external_share_review_notes','company_settings',
    'public_listings','public_listing_inquiries'];
begin
  foreach t in array scoped loop
    if to_regclass('public.' || t) is null then
      raise notice 'office isolation: % missing, skipped', t;
      continue;
    end if;
    execute format('alter table public.%I add column office_id uuid references public.offices(id)', t);
    execute format('update public.%I set office_id = %L', t, platform);
    execute format('alter table public.%I alter column office_id set default private.daon_current_office()', t);
    execute format('alter table public.%I alter column office_id set not null', t);
    execute format('create index %I on public.%I (office_id)', t || '_office_idx', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function private.daon_inherit_office()', t || '_office', t);
  end loop;
end $$;

-- anon inserts inquiries and cannot run private functions: no default there, the trigger copies the listing's office
-- (NOT NULL is checked after BEFORE triggers).
alter table public.public_listing_inquiries alter column office_id drop default;

-- Restrictive office scope for signed-in accounts on plain workspace tables.
do $$
declare
  t text;
  plain text[] := array[
    'properties','property_objects','property_verification_candidates','property_verifications','report_snapshots',
    'property_assets','property_media_policies','floor_plans','property_spaces_spatial','media_assets',
    'media_space_links','viewer_scenes','viewer_nodes','viewer_edges','walkthrough_routes','walkthrough_steps',
    'verification_events','external_share_sessions','external_share_review_notes','company_settings'];
begin
  foreach t in array plain loop
    continue when to_regclass('public.' || t) is null;
    execute format(
      'create policy %I on public.%I as restrictive for all to authenticated using (office_id = (select private.daon_current_office())) with check (office_id = (select private.daon_current_office()))',
      t || '_office_scope', t);
  end loop;
end $$;

-- Published listings stay visible to every signed-in account (the /p market page); drafts and writes stay in-office.
create policy public_listings_office_read on public.public_listings as restrictive for select to authenticated
  using (status = 'published' or office_id = (select private.daon_current_office()));
create policy public_listings_office_insert on public.public_listings as restrictive for insert to authenticated
  with check (office_id = (select private.daon_current_office()));
create policy public_listings_office_update on public.public_listings as restrictive for update to authenticated
  using (office_id = (select private.daon_current_office()))
  with check (office_id = (select private.daon_current_office()));
create policy public_listings_office_delete on public.public_listings as restrictive for delete to authenticated
  using (office_id = (select private.daon_current_office()));

-- Inquiries: anyone may send one to any office (insert unrestricted); only the listing's office reads/handles them.
create policy inquiries_office_read on public.public_listing_inquiries as restrictive for select to authenticated
  using (office_id = (select private.daon_current_office()));
create policy inquiries_office_update on public.public_listing_inquiries as restrictive for update to authenticated
  using (office_id = (select private.daon_current_office()))
  with check (office_id = (select private.daon_current_office()));
create policy inquiries_office_delete on public.public_listing_inquiries as restrictive for delete to authenticated
  using (office_id = (select private.daon_current_office()));

-- Seller submissions are a platform inbox: only the platform office reads or handles them. Inserts unchanged.
create policy owner_submissions_platform_read on public.owner_submissions as restrictive for select to authenticated
  using ((select private.daon_is_platform_office()));
create policy owner_submissions_platform_update on public.owner_submissions as restrictive for update to authenticated
  using ((select private.daon_is_platform_office()))
  with check ((select private.daon_is_platform_office()));

-- company_settings: one 'main' row per office.
alter table public.company_settings drop constraint company_settings_pkey;
alter table public.company_settings add primary key (office_id, id);

-- Storage: the first path segment is the property id; it must belong to the caller's office.
create or replace function private.daon_storage_path_in_office(object_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.properties p
    where p.id = split_part(object_name, '/', 1)
      and p.office_id = private.daon_current_office()
  )
$$;
revoke all on function private.daon_storage_path_in_office(text) from public, anon;
grant execute on function private.daon_storage_path_in_office(text) to authenticated;

create policy daon_property_assets_storage_office on storage.objects as restrictive for all to authenticated
  using (bucket_id <> 'daon-property-assets' or private.daon_storage_path_in_office(name))
  with check (bucket_id <> 'daon-property-assets' or private.daon_storage_path_in_office(name));

commit;
