-- Minimum grants for the phase-2 public listing tables (independent review 2026-12-07 of PR #68).
-- Production check (read-only, information_schema.role_table_grants, 2026-12-07): authenticated holds
-- DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on both tables. TRUNCATE bypasses RLS, so any signed-in
-- account (even an inactive one) could empty them. Same pattern as 20261006_spatial_media_walkthrough_contract.sql.
-- App use (src/services/publicListingStore.ts): staff select/insert/update listings, select/update inquiries, and
-- insert inquiries through the same buyer form; nothing deletes rows through the API. The 3-year inquiry purge
-- (PR #73) runs as a security definer function and is not affected.
-- anon grants are unchanged (column-level select on listings, column-level insert on inquiries).
-- Rollback: grant all on public.public_listings, public.public_listing_inquiries to authenticated;
revoke all on public.public_listings from authenticated;
revoke all on public.public_listing_inquiries from authenticated;
grant select, insert, update on public.public_listings to authenticated;
grant select, insert, update on public.public_listing_inquiries to authenticated;
