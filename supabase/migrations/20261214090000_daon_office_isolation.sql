-- DA:ON office isolation (사무소별 분리). 2026-12-14, 목표 G1 / 외부 중개사 8주 시범.
-- Before this migration every active account reads every property (policies check only daon_is_active_user()).
-- External brokers must not see each other's listings, so every workspace row now belongs to one office.
--
-- Design
--  * public.offices; profiles.office_id. All existing accounts and rows go to one platform office (is_platform = true).
--  * private.daon_current_office(): the signed-in account's office (null for anon / accounts without an office).
--  * Each workspace table gets office_id (NOT NULL, set by trigger) and a RESTRICTIVE policy for
--    authenticated: office_id = current office. Restrictive policies AND with the existing permissive policies,
--    so existing role rules (viewer/editor/admin/owner) stay as they are; they now apply inside one office only.
--  * Child rows take office_id from their parent (property / listing / share session) in a trigger, so a row can
--    never point at another office's property; the restrictive check then rejects it.
--  * Fail closed: an account with no office sees nothing.
--  * Exceptions: anon is untouched (published listings, inquiry/seller inserts keep working; buyers always use anon);
--    anon inquiries can be sent to any office (the app always sends them with the anon key);
--    owner_submissions (platform seller inbox) is readable only by the platform office.
--  * company_settings becomes one row per office: primary key (office_id, id).
--  * Storage bucket daon-property-assets: path <propertyId>/... must belong to the caller's office.
-- New offices are created by the platform operator (SQL); invited users join the inviter's office (edge function).
-- Rollback: supabase/rollbacks/20261214090000_daon_office_isolation.rollback.sql (deactivates non-platform accounts first,
-- keeps every row; other offices' company_settings rows are renamed, not deleted).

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

-- Office of a row = office of its parents. Every single-column foreign key to a table that has office_id counts
-- (property_id, route_id, scene_id, node ids, media ids, listing id, share session id, ...), plus property_id even
-- where it has no foreign key. Parents in two different offices -> rejected. Rows never change office.
create or replace function private.daon_inherit_office()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  row_json jsonb := to_jsonb(new);
  fk record;
  val text;
  ref_office uuid;
  parent uuid;
begin
  for fk in
    select a.attname::text as col, rn.nspname::text as ref_schema, rc.relname::text as ref_table, ra.attname::text as ref_col,
      format_type(ra.atttypid, ra.atttypmod) as ref_type
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    join pg_class rc on rc.oid = c.confrelid
    join pg_namespace rn on rn.oid = rc.relnamespace
    join pg_attribute ra on ra.attrelid = c.confrelid and ra.attnum = c.confkey[1]
    where c.conrelid = tg_relid and c.contype = 'f' and cardinality(c.conkey) = 1
      and rn.nspname = 'public' and rc.relname <> 'offices'
      and exists (select 1 from pg_attribute oa where oa.attrelid = c.confrelid and oa.attname = 'office_id' and not oa.attisdropped)
    union
    select 'property_id', 'public', 'properties', 'id', 'text'
    where tg_table_name <> 'properties' and row_json ? 'property_id'
  loop
    val := row_json->>fk.col;
    continue when val is null;
    -- compare in the key's own type so the parent's primary-key index is used (uuid keys included)
    execute format('select office_id from %I.%I where %I = $1::%s', fk.ref_schema, fk.ref_table, fk.ref_col, fk.ref_type)
      into ref_office using val;
    continue when ref_office is null; -- missing parent: the foreign key itself rejects the row
    if parent is null then
      parent := ref_office;
    elsif parent <> ref_office then
      raise exception 'office isolation: % references rows of two offices', tg_table_name using errcode = '42501';
    end if;
  end loop;

  if tg_op = 'INSERT' then
    if parent is not null then
      if new.office_id is not null and new.office_id <> parent then
        raise exception 'office isolation: office_id does not match the parent row' using errcode = '42501';
      end if;
      new.office_id := parent;
    elsif new.office_id is null then
      new.office_id := private.daon_current_office();
    end if;
  else
    new.office_id := old.office_id; -- rows never move between offices
    if parent is not null and parent <> old.office_id then
      raise exception 'office isolation: % cannot point at another office', tg_table_name using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.daon_inherit_office() from public, anon, authenticated;

-- Backfill with a constant default: no table rewrite and no updated_at triggers fire, so audit times stay intact.
-- After that there is no default; the trigger fills office_id (anon and service_role need no extra function rights).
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
      raise exception 'office isolation: table public.% is missing; stop instead of leaving it unscoped', t;
    end if;
    execute format('alter table public.%I add column office_id uuid not null default %L references public.offices(id)', t, platform);
    execute format('alter table public.%I alter column office_id drop default', t);
    execute format('create index %I on public.%I (office_id)', t || '_office_idx', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function private.daon_inherit_office()', t || '_office', t);
  end loop;
end $$;

-- Every public table with property_id must be scoped (fails if a new table was added without office_id).
do $$
declare missing text;
begin
  select string_agg(c.table_name, ', ') into missing
  from information_schema.columns c
  join information_schema.tables bt on bt.table_schema = c.table_schema and bt.table_name = c.table_name and bt.table_type = 'BASE TABLE'
  where c.table_schema = 'public' and c.column_name = 'property_id'
    and not exists (select 1 from information_schema.columns o where o.table_schema = 'public' and o.table_name = c.table_name and o.column_name = 'office_id');
  if missing is not null then
    raise exception 'office isolation: tables with property_id but no office_id: %', missing;
  end if;
end $$;

-- Restrictive office scope for signed-in accounts. Buyers read published listings with the anon key (unchanged),
-- so signed-in staff see only their own office's listings and no internal columns of other offices.
do $$
declare
  t text;
  plain text[] := array[
    'properties','property_objects','property_verification_candidates','property_verifications','report_snapshots',
    'property_assets','property_media_policies','floor_plans','property_spaces_spatial','media_assets',
    'media_space_links','viewer_scenes','viewer_nodes','viewer_edges','walkthrough_routes','walkthrough_steps',
    'verification_events','external_share_sessions','external_share_review_notes','company_settings','public_listings'];
begin
  foreach t in array plain loop
    execute format(
      'create policy %I on public.%I as restrictive for all to authenticated using (office_id = (select private.daon_current_office())) with check (office_id = (select private.daon_current_office()))',
      t || '_office_scope', t);
  end loop;
end $$;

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
