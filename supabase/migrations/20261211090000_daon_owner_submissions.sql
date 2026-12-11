-- DA:ON platform: seller entrance ("건물 내놓기") on daon-platform. 2026-12-11, 목표 G1 / 플랫폼 ③ 소유주 자료 제출.
-- Same shape and rules as public_listing_inquiries (20261117075320):
--  * anon may INSERT only listed columns, always as status 'new' with consent; anon can never read rows back.
--  * active staff read; editors update status. No DELETE through the API.
--  * authenticated gets select/insert/update only (no TRUNCATE; see 20261207090000).
-- Retention purge (contact 90 days) is NOT scheduled by this migration; it follows the #73 purge pattern once approved.
-- Rollback: drop table public.owner_submissions; drop function private.daon_owner_submission_clock(); (no existing table changes).
create table public.owner_submissions (
  id uuid primary key default gen_random_uuid(),
  address text not null check (char_length(btrim(address)) between 5 and 200),
  relation text not null check (relation in ('owner', 'family', 'agent', 'other')),
  name text not null check (char_length(btrim(name)) between 1 and 40),
  contact text not null check (char_length(btrim(contact)) between 5 and 80),
  asking_price text not null default '' check (char_length(asking_price) <= 40),
  message text not null default '' check (char_length(message) <= 1000),
  consent_at timestamptz not null default now(),
  status text not null default 'new' check (status in ('new', 'reviewing', 'accepted', 'declined', 'closed')),
  created_at timestamptz not null default now()
);
-- Server owns the clock: browsers and signed-in accounts cannot backdate or future-date a row (keeps the 90-day purge honest).
create or replace function private.daon_owner_submission_clock() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.consent_at := now();
  else
    new.created_at := old.created_at;
    new.consent_at := old.consent_at;
    new.id := old.id;
  end if;
  return new;
end $$;
revoke all on function private.daon_owner_submission_clock() from public, anon, authenticated;
create trigger owner_submissions_clock before insert or update on public.owner_submissions
  for each row execute function private.daon_owner_submission_clock();

create index owner_submissions_created_idx on public.owner_submissions (created_at desc);

alter table public.owner_submissions enable row level security;

create policy owner_submissions_public_insert on public.owner_submissions
  for insert to anon, authenticated
  with check (status = 'new' and consent_at is not null);
create policy owner_submissions_staff_read on public.owner_submissions
  for select to authenticated using ((select private.daon_is_active_user()));
create policy owner_submissions_staff_update on public.owner_submissions
  for update to authenticated using ((select private.daon_can_edit_data())) with check ((select private.daon_can_edit_data()));

revoke all on public.owner_submissions from anon;
grant insert (address, relation, name, contact, asking_price, message, consent_at) on public.owner_submissions to anon;
revoke all on public.owner_submissions from authenticated;
grant select, insert, update on public.owner_submissions to authenticated;
