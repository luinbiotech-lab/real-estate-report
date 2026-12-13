-- after migration: create office B, put b1 (owner) b2 (viewer) there; c1 stays without office (null)
insert into public.offices (id,name) values ('00000000-0000-0000-0000-00000000000b','B 사무소');
update public.profiles set office_id='00000000-0000-0000-0000-00000000000b', role='owner', is_active=true where user_id='00000000-0000-0000-0000-0000000000b1';
update public.profiles set office_id=null, role='viewer', is_active=true where user_id='00000000-0000-0000-0000-0000000000c1';
update public.profiles set office_id='00000000-0000-0000-0000-00000000000b', role='viewer', is_active=true where user_id='00000000-0000-0000-0000-0000000000b2';
create table public.t_result (name text, ok boolean);
grant insert on public.t_result to authenticated, anon;
grant usage on schema public to service_role; grant all on all tables in schema public to service_role;
