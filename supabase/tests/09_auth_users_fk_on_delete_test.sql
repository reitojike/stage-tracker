-- Current FK behavior is defined by the applied migrations. The historical
-- policy was made for Issue #375 In Scope #1. Verifies the ON DELETE policy
-- expand/validate/swap migration set (supabase/migrations/20260908000000
-- through 20260908000025):
-- shared catalog data (events.owner_id) is kept - deleting its owner is
-- refused while the Event still references them - and personal data
-- (google_calendar_targets / catalog_creators / occurrence_
-- participations / occurrence_invitations / user_ticket_opportunity_states)
-- is deleted alongside the user it belongs to.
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

select plan(11);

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

-- 4. occurrence_participations.user_id: ON DELETE CASCADE.
-- --------------------------------------------------------------------
select pg_temp.create_test_user() as occ_owner_id \gset
select pg_temp.create_test_user() as participant_id \gset

insert into events (owner_id, title, starts_on, ends_on)
values (:'occ_owner_id', 'fk fixture: participation event', '2026-11-04', '2026-11-04')
returning id as participation_event_id \gset

insert into event_occurrences (event_id, starts_at)
values (:'participation_event_id', '2026-11-04T18:00:00+09:00')
returning id as participation_occurrence_id \gset

insert into occurrence_participations (occurrence_id, user_id, status)
values (:'participation_occurrence_id', :'participant_id', 'considering')
returning id as participation_id \gset

delete from auth.users where id = :'participant_id';

select is(
  (select count(*) from occurrence_participations where id = :'participation_id'),
  0::bigint,
  'deleting a participant cascades to their occurrence_participations row'
);

-- --------------------------------------------------------------------
-- 5. occurrence_invitations.{inviter_id,invitee_id}: ON DELETE CASCADE on
--    both sides independently.
-- --------------------------------------------------------------------
select pg_temp.create_test_user() as invitation_occ_owner_id \gset
select pg_temp.create_test_user() as inviter_a_id \gset
select pg_temp.create_test_user() as invitee_a_id \gset
select pg_temp.create_test_user() as inviter_b_id \gset
select pg_temp.create_test_user() as invitee_b_id \gset

insert into events (owner_id, title, starts_on, ends_on)
values (:'invitation_occ_owner_id', 'fk fixture: invitation event', '2026-11-05', '2026-11-05')
returning id as invitation_event_id \gset

insert into event_occurrences (event_id, starts_at)
values (:'invitation_event_id', '2026-11-05T18:00:00+09:00')
returning id as invitation_occurrence_id \gset

-- Inserted directly (bypassing invite_to_occurrence's eligibility checks,
-- as the superuser test role): this is a structural FK test, not a
-- behavioral test of the RPC's own invariants.
insert into occurrence_invitations (occurrence_id, inviter_id, invitee_id)
values (:'invitation_occurrence_id', :'inviter_a_id', :'invitee_a_id')
returning id as invitation_a_id \gset

insert into occurrence_invitations (occurrence_id, inviter_id, invitee_id)
values (:'invitation_occurrence_id', :'inviter_b_id', :'invitee_b_id')
returning id as invitation_b_id \gset

-- 5a. Deleting the inviter cascades.
delete from auth.users where id = :'inviter_a_id';

select is(
  (select count(*) from occurrence_invitations where id = :'invitation_a_id'),
  0::bigint,
  'deleting an inviter cascades to the occurrence_invitations row they created'
);

-- 5b. Deleting the invitee (a different invitation, independent of 5a)
-- cascades too.
delete from auth.users where id = :'invitee_b_id';

select is(
  (select count(*) from occurrence_invitations where id = :'invitation_b_id'),
  0::bigint,
  'deleting an invitee cascades to the occurrence_invitations row addressed to them'
);

-- --------------------------------------------------------------------
-- 6. user_ticket_opportunity_states.user_id: ON DELETE CASCADE (the shared
--    ticket_opportunities row itself is untouched - only the personal
--    planning state is removed).
-- --------------------------------------------------------------------
select pg_temp.create_test_user() as ticket_event_owner_id \gset
select pg_temp.create_test_user() as ticket_state_user_id \gset

insert into events (owner_id, title, starts_on, ends_on)
values (:'ticket_event_owner_id', 'fk fixture: ticket opportunity event', '2026-11-06', '2026-11-06')
returning id as ticket_event_id \gset

insert into ticket_opportunities (event_id, target_scope, display_name, source_key)
values (:'ticket_event_id', 'event_wide', 'fk fixture opportunity', 'fk-fixture-opportunity-1')
returning id as ticket_opportunity_id \gset

insert into user_ticket_opportunity_states (user_id, opportunity_id, status)
values (:'ticket_state_user_id', :'ticket_opportunity_id', 'planned')
returning id as ticket_state_id \gset

delete from auth.users where id = :'ticket_state_user_id';

select is(
  (select count(*) from user_ticket_opportunity_states where id = :'ticket_state_id'),
  0::bigint,
  'deleting the user cascades to their user_ticket_opportunity_states row'
);

select is(
  (select count(*) from ticket_opportunities where id = :'ticket_opportunity_id'),
  1::bigint,
  'the shared ticket_opportunities row itself survives - it is not personal data'
);

select * from finish();
rollback;
