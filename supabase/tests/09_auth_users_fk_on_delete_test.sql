-- Current FK behavior is defined by the applied migrations. The historical
-- policy was made for Issue #375 In Scope #1. Verifies the ON DELETE policy
-- expand/validate/swap migration set (supabase/migrations/20260908000000
-- through 20260908000025):
-- shared catalog data (events.owner_id) is kept - deleting its owner is
-- refused while the Event still references them - and personal data
-- (google_calendar_targets / catalog_creators) is deleted alongside the user
-- it belongs to. The retired personal state tables were dropped (Issue #1146).
--
-- These are structural FK/CASCADE assertions, not RLS assertions: fixtures
-- are created and auth.users rows are deleted directly as the test
-- session's own `postgres` role (superuser, BYPASSRLS), the same way
-- pg_temp.create_test_user() already writes auth.users. auth_as_admin()
-- resets to that role between steps for clarity even though no
-- auth_as_user() switch happens before it in this file.
\ir helpers/auth.psql

begin;
create extension if not exists pgtap with schema extensions;

select plan(6);

-- --------------------------------------------------------------------
-- 1. events.owner_id: ON DELETE NO ACTION (shared catalog data is kept).
-- --------------------------------------------------------------------
select pg_temp.create_test_user() as event_owner_id \gset

insert into events (owner_id, title, starts_on, ends_on)
values (:'event_owner_id', 'fk fixture: kept event', '2026-11-01', '2026-11-01')
returning id as kept_event_id \gset

select throws_ok(
  format($$ delete from auth.users where id = %L $$, :'event_owner_id'),
  '23503',
  null,
  'deleting an auth.users row that owns an Event is refused (shared catalog data is kept)'
);

select is(
  (select count(*) from events where id = :'kept_event_id'),
  1::bigint,
  'the Event survives the refused delete attempt, unchanged'
);

-- Deleting the Event first removes the FK reference, so the same
-- auth.users row can now be deleted - NO ACTION blocks the delete only
-- while it would orphan an Event, not permanently.
delete from events where id = :'kept_event_id';

with deleted as (
  delete from auth.users where id = :'event_owner_id' returning id
)
select is(
  (select count(*) from deleted),
  1::bigint,
  'once the owned Event is gone, the same auth.users row can be deleted'
);

-- --------------------------------------------------------------------
-- 2-3. Account deletion clears both personal settings and creator membership
-- without disturbing another user's mapping.
select pg_temp.create_test_user() as target_owner \gset
select pg_temp.create_test_user() as other_owner \gset
insert into public.google_calendar_targets (user_id, calendar_id)
values (:'target_owner', 'first@example.test'), (:'other_owner', 'second@example.test');
insert into public.catalog_creators (user_id) values (:'target_owner');
delete from auth.users where id = :'target_owner';
select is((select count(*) from public.google_calendar_targets where user_id = :'target_owner'),
  0::bigint, 'account deletion cascades to its calendar target');
select is((select count(*) from public.catalog_creators where user_id = :'target_owner'),
  0::bigint, 'account deletion cascades to creator membership');
select is((select calendar_id from public.google_calendar_targets where user_id = :'other_owner'),
  'second@example.test', 'another account retains its calendar target');

select * from finish();
rollback;
