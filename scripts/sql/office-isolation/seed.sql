insert into auth.users (id,email) values
 ('00000000-0000-0000-0000-0000000000a1','a1@x'),('00000000-0000-0000-0000-0000000000a2','a2@x'),
 ('00000000-0000-0000-0000-0000000000b1','b1@x'),('00000000-0000-0000-0000-0000000000b2','b2@x'),
 ('00000000-0000-0000-0000-0000000000c1','c1@x');
update public.profiles set role='owner', is_active=true where user_id='00000000-0000-0000-0000-0000000000a1';
update public.profiles set role='editor', is_active=true where user_id='00000000-0000-0000-0000-0000000000a2';
insert into public.properties (id,payload,created_by,updated_by,updated_at) values ('pA','{}','00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000a1','2026-01-01T00:00:00Z');
insert into public.walkthrough_routes (id,property_id,title,created_by,updated_by) values ('rA','pA','A route','00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000a1');
insert into public.property_objects (object_type,id,property_id,payload,created_by,updated_by) values ('propertyDataSources','o1','pA','{}','00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000a1');
insert into public.company_settings (id,payload,updated_by) values ('main','{"companyName":"A"}','00000000-0000-0000-0000-0000000000a1');
insert into public.public_listings (property_id,status,snapshot,published_at,created_by,updated_by) values ('pA','published','{"x":1}',now(),'00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000a1');
insert into storage.objects (bucket_id,name) values ('daon-property-assets','pA/photo/1/a.jpg');
