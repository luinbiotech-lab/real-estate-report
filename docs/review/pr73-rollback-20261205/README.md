# PR #73 rollback test (2026-12-05, non-production)

Where: local PostgreSQL 16 in the agent container. Production was only read (column, constraint, policy and grant
definitions via information_schema / pg_catalog; production had 0 inquiry rows). pg_cron is not installed locally,
so `cron.schedule` / `cron.unschedule` are stubs that record jobs in `cron.job`; production has pg_cron 1.6.4 available
but not installed, so `create extension if not exists pg_cron` in the migration installs it there (not tested here).

| Step | Result |
|---|---|
| Apply migration on production-shaped table (`00-base.sql`) | PASS |
| T1 purge: 89-day row kept, 91-day contact erased + marked, 3y+1d row deleted | PASS |
| T2 second run changes nothing | PASS |
| T3 anon cannot run purge | PASS (permission denied) |
| T4 anon insert without contact | PASS (check constraint blocks) |
| T5 anon cannot set contact_purged_at | PASS (permission denied) |
| T6 anon normal inquiry still works | PASS |
| T7 staff cannot null contact without purge mark | PASS (check constraint blocks) |
| T8 daily job 18:10 UTC (03:10 KST) registered | PASS |
| Rollback after a purge (`30-rollback.sql`) | PASS; contact stays nullable and NOT NULL cannot return (as documented) |
| Full rollback before any purge (`31-rollback-full.sql`) | PASS: schema dump identical to before |

NOT TESTED: real pg_cron scheduling and the 03:10 KST run in Supabase; applying to production needs 루치오's card.
