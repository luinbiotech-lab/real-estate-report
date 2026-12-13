# Public listing minimum grants — local test (2026-12-07, non-production)

Production was only read: `information_schema.role_table_grants` shows authenticated has
DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE on `public_listings` and `public_listing_inquiries`.

Local PostgreSQL 16 with stub roles/helpers (`00-base.sql`), the production phase-2 migration (`10-phase2.sql`, identical
to production `schema_migrations` text by whitespace-normalized md5), then
`supabase/migrations/20261207090000_daon_public_listing_min_grants.sql`.

| Check | Result |
|---|---|
| Before fix (same base without role lines + phase 2 only): signed-in inactive account `truncate` inquiries (`before.out`) | TRUNCATE TABLE succeeds (the defect) |
| After fix: grants for authenticated = INSERT, SELECT, UPDATE | PASS |
| Staff draft insert, publish update, select | PASS |
| Staff truncate / delete listings | PASS (permission denied) |
| Inactive signed-in account truncate inquiries | PASS (permission denied) |
| anon read published, anon inquiry insert | PASS |
| Staff read/answer inquiry, staff inquiry through buyer form | PASS |

NOT TESTED: applying to production (needs 루치오's card).
