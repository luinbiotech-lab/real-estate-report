\set ON_ERROR_STOP 1
select cron.unschedule('daon-inquiry-retention');
drop function private.daon_purge_inquiry_contacts();
alter table public.public_listing_inquiries drop constraint public_listing_inquiries_contact_or_purged, drop column contact_purged_at;
drop index if exists public.public_listing_inquiries_created_idx; alter table public.public_listing_inquiries alter column contact set not null;
