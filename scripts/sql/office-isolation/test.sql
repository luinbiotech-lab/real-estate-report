select id as platform from public.offices where is_platform \gset
\set ON_ERROR_STOP 0
-- B owner
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000b1',true);
insert into public.t_result select 'B sees 0 of A properties', count(*)=0 from public.properties;
insert into public.t_result select 'B sees 0 A property_objects', count(*)=0 from public.property_objects;
insert into public.t_result select 'B sees 0 A company_settings', count(*)=0 from public.company_settings;
insert into public.t_result select 'B sees 0 A listings (buyers use anon)', count(*)=0 from public.public_listings;
insert into public.t_result select 'B sees 0 A storage objects', count(*)=0 from storage.objects where bucket_id='daon-property-assets';
insert into public.t_result select 'B sees only own-office profiles (+self)', count(*)=2 from public.profiles;
insert into public.t_result select 'B reads own office', count(*)=1 from public.offices;
insert into public.properties (id,payload,created_by,updated_by) values ('pB','{}','00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000b1');
insert into public.t_result select 'B insert own property gets office B', office_id='00000000-0000-0000-0000-00000000000b' from public.properties where id='pB';
insert into public.company_settings (id,payload,updated_by) values ('main','{"companyName":"B"}','00000000-0000-0000-0000-0000000000b1');
insert into public.t_result select 'B own company_settings main row', count(*)=1 from public.company_settings where id='main';
commit;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000b1',true);
savepoint s1;
insert into public.property_objects (object_type,id,property_id,payload,created_by,updated_by) values ('x','o2','pA','{}','00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000b1');
insert into public.t_result values ('B attach object to A property BLOCKED', false);
rollback to s1;
update public.properties set payload='{"hack":1}' where id='pA';
savepoint s2;
insert into public.properties (id,payload,created_by,updated_by,office_id) values ('pX','{}','00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000b1',:'platform');
insert into public.t_result values ('B forging platform office_id BLOCKED', false);
rollback to s2;
savepoint s3;
insert into storage.objects (bucket_id,name) values ('daon-property-assets','pA/photo/2/b.jpg');
insert into public.t_result values ('B upload into A property path BLOCKED', false);
rollback to s3;
insert into storage.objects (bucket_id,name) values ('daon-property-assets','pB/photo/1/b.jpg');
insert into public.t_result values ('B upload into own property path', true);
commit;
-- A editor (platform)
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a2',true);
insert into public.t_result select 'A sees only pA', array_agg(id)=array['pA'] from public.properties;
insert into public.t_result select 'A company_settings is A', (select payload->>'companyName' from public.company_settings)='A';
insert into public.t_result select 'A sees 1 storage object', count(*)=1 from storage.objects where bucket_id='daon-property-assets';
commit;
-- no-office user
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000c1',true);
insert into public.t_result select 'no-office sees 0 properties', count(*)=0 from public.properties;
commit;
-- anon inquiry to A listing
select public_id as pid from public.public_listings where property_id='pA' \gset
begin; set local role anon;
insert into public.public_listing_inquiries (public_listing_id,kind,name,contact,consent_at) values (:'pid','inquiry','n','010-0000-0000',now());
commit;
select 'anon inquiry stored with office A', office_id=(select id from public.offices where is_platform) from public.public_listing_inquiries;
-- B cannot read the inquiry, A can
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000b1',true);
insert into public.t_result select 'B sees 0 A inquiries', count(*)=0 from public.public_listing_inquiries;
insert into public.t_result select 'B sees 0 owner_submissions rights (platform only)', not private.daon_is_platform_office();
commit;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000a1',true);
insert into public.t_result select 'A sees 1 inquiry', count(*)=1 from public.public_listing_inquiries;
commit;

-- 2nd review cases
select 'B update did not change A property', payload->>'hack' is null from public.properties where id='pA';
select 'backfill kept updated_at', updated_at = '2026-01-01T00:00:00Z' from public.properties where id='pA';
-- service_role insert without office_id inherits the property's office
begin; set local role service_role;
insert into public.external_share_sessions (property_id,snapshot_id,snapshot_payload,token_hash) values ('pA','s1','{}',repeat('a',64));
commit;
select 'service_role share insert gets office A', office_id=:'platform' from public.external_share_sessions where token_hash=repeat('a',64);
-- B creates own object then tries to move it onto A's property
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000b1',true);
insert into public.properties (id,payload,created_by,updated_by) values ('pB2','{}','00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000b1');
insert into public.property_objects (object_type,id,property_id,payload,created_by,updated_by) values ('propertyDataSources','oB','pB2','{}','00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000b1');
commit;
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000b1',true);
update public.property_objects set property_id='pA' where id='oB';
commit;
select 'B object still on pB2 (move blocked)', property_id='pB2' from public.property_objects where id='oB';
-- B attaches a step with NULL property_id to A's route
begin; set local role authenticated; select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-0000000000b1',true);
insert into public.walkthrough_steps (id,route_id,sequence_order,title,created_by,updated_by) values ('sB','rA',1,'x','00000000-0000-0000-0000-0000000000b1','00000000-0000-0000-0000-0000000000b1');
commit;
select 'B step on A route blocked', not exists (select 1 from public.walkthrough_steps where id='sB');
select name, ok from public.t_result order by ctid;
