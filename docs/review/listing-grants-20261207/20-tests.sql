\set ON_ERROR_STOP 0
\echo == grants after migration
select table_name, grantee, string_agg(privilege_type, ',' order by privilege_type) from information_schema.role_table_grants where table_schema='public' and table_name like 'public_listing%' and grantee in ('anon','authenticated') group by 1,2 order by 1,2;
set test.uid = '00000000-0000-0000-0000-000000000001'; set test.staff = 'on';
set role authenticated;
\echo == S1 staff insert draft (expect 1)
insert into public.public_listings(property_id, created_by, updated_by) values ('p1', auth.uid(), auth.uid());
\echo == S2 staff publish (expect UPDATE 1)
update public.public_listings set status='published', published_at=now(), snapshot='{"t":1}', updated_by=auth.uid() where property_id='p1';
\echo == S3 staff select (expect 1 row)
select count(*) from public.public_listings;
\echo == S4 staff truncate (expect permission denied)
truncate public.public_listings;
\echo == S5 staff delete (expect permission denied)
delete from public.public_listings;
reset role;
set test.staff = 'off'; set role authenticated;
\echo == S6 inactive signed-in user truncate inquiries (expect permission denied)
truncate public.public_listing_inquiries;
reset role;
set role anon;
\echo == A1 anon read published (expect 1 row)
select count(*) from public.public_listings where status='published';
\echo == A2 anon inquiry (expect INSERT 0 1)
insert into public.public_listing_inquiries(public_listing_id, kind, name, contact, message, consent_at) select public_id, 'inquiry', '홍길동', '010-0000-0000', '문의', now() from public.public_listings where status='published';
reset role;
set test.staff = 'on'; set role authenticated;
\echo == S7 staff reads and answers inquiry (expect 1, UPDATE 1)
select count(*) from public.public_listing_inquiries;
update public.public_listing_inquiries set status='answered';
\echo == S8 staff inquiry via buyer form (expect INSERT 0 1)
insert into public.public_listing_inquiries(public_listing_id, kind, name, contact, message, consent_at) select public_id, 'inquiry', '직원', '010-1111-1111', '', now() from public.public_listings where status='published';
reset role;
