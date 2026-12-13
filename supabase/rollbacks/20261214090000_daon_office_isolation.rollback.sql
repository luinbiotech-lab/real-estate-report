-- Rollback for 20261214090000_daon_office_isolation.sql. Restores the single-workspace behaviour.
-- Row data is kept; only office columns, policies, triggers and functions are removed.
-- company_settings: if more than one office saved a 'main' row, keep only the platform office row first (check before running).
begin;
drop policy if exists daon_property_assets_storage_office on storage.objects;
drop function if exists private.daon_storage_path_in_office(text);
drop policy if exists owner_submissions_platform_read on public.owner_submissions;
drop policy if exists owner_submissions_platform_update on public.owner_submissions;
drop policy if exists inquiries_office_read on public.public_listing_inquiries;
drop policy if exists inquiries_office_update on public.public_listing_inquiries;
drop policy if exists inquiries_office_delete on public.public_listing_inquiries;
drop policy if exists public_listings_office_read on public.public_listings;
drop policy if exists public_listings_office_insert on public.public_listings;
drop policy if exists public_listings_office_update on public.public_listings;
drop policy if exists public_listings_office_delete on public.public_listings;
delete from public.company_settings c using public.offices o where c.office_id = o.id and not o.is_platform;
alter table public.company_settings drop constraint company_settings_pkey;
alter table public.company_settings add primary key (id);
do $$
declare t text;
begin
  foreach t in array array[
    'properties','property_objects','property_verification_candidates','property_verifications','report_snapshots',
    'property_assets','property_media_policies','floor_plans','property_spaces_spatial','media_assets',
    'media_space_links','viewer_scenes','viewer_nodes','viewer_edges','walkthrough_routes','walkthrough_steps',
    'verification_events','external_share_sessions','external_share_review_notes','company_settings',
    'public_listings','public_listing_inquiries'] loop
    continue when to_regclass('public.' || t) is null;
    execute format('drop policy if exists %I on public.%I', t || '_office_scope', t);
    execute format('drop trigger if exists %I on public.%I', t || '_office', t);
    execute format('alter table public.%I drop column if exists office_id', t);
  end loop;
end $$;
drop function if exists private.daon_inherit_office();
drop policy if exists profiles_office_scope on public.profiles;
drop policy if exists offices_read_own on public.offices;
alter table public.profiles drop column if exists office_id;
drop function if exists private.daon_is_platform_office();
drop function if exists private.daon_current_office();
drop table if exists public.offices;
commit;
