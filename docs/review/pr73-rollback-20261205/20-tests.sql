\set ON_ERROR_STOP 0
insert into public.public_listings(public_id,status) values ('00000000-0000-0000-0000-000000000001','published');
insert into public.public_listing_inquiries(public_listing_id,kind,name,contact,message,consent_at,created_at) values
 ('00000000-0000-0000-0000-000000000001','inquiry','A-89일','010-0000-0001','m',now(),now()-interval '89 days'),
 ('00000000-0000-0000-0000-000000000001','inquiry','B-91일','010-0000-0002','m',now(),now()-interval '91 days'),
 ('00000000-0000-0000-0000-000000000001','inquiry','C-3년+1일','010-0000-0003','m',now(),now()-interval '3 years 1 day');
select 'T1 purge' t, private.daon_purge_inquiry_contacts() - 'ran_at' r;
select 'T1 rows' t, name, contact is null as contact_erased, contact_purged_at is not null as marked from public.public_listing_inquiries order by name;
select 'T2 2nd run idempotent' t, private.daon_purge_inquiry_contacts() - 'ran_at' r;
set role anon;
select 'T3 anon execute purge (expect ERROR)' t; select private.daon_purge_inquiry_contacts();
select 'T4 anon insert w/o contact (expect ERROR)' t; insert into public.public_listing_inquiries(public_listing_id,kind,name,message,consent_at) values ('00000000-0000-0000-0000-000000000001','inquiry','X','m',now());
select 'T5 anon set contact_purged_at (expect ERROR)' t; insert into public.public_listing_inquiries(public_listing_id,kind,name,contact,consent_at,contact_purged_at) values ('00000000-0000-0000-0000-000000000001','inquiry','X','010-1111-2222',now(),now());
select 'T6 anon normal insert (expect OK)' t; insert into public.public_listing_inquiries(public_listing_id,kind,name,contact,message,consent_at) values ('00000000-0000-0000-0000-000000000001','inquiry','D-new','010-0000-0004','m',now());
reset role;
set role authenticated; set test.staff='on';
select 'T7 staff clears contact w/o purged mark (expect ERROR)' t; update public.public_listing_inquiries set contact=null where name='A-89일';
reset role;
select 'T8 cron job' t, jobname, schedule, command from cron.job;
