-- "Effective cancellation" = Event.canceled_at OR Occurrence.canceled_at.
-- The participation guards that once used it were retired with
-- occurrence_participations (Issue #1146); the predicate itself remains.
\ir helpers/auth.psql

begin;
create extension if not exists pgtap with schema extensions;

select plan(4);

select pg_temp.create_test_user() as owner_id \gset

insert into events (owner_id, title, starts_on, ends_on)
values (:'owner_id', 'cancellation fixture', '2026-10-01', '2026-10-01')
returning id as event_id \gset

insert into event_occurrences (event_id, starts_at)
values (:'event_id', '2026-10-01T18:00:00+09:00')
returning id as occurrence_id \gset

call pg_temp.auth_as_admin();
select ok(
  not event_occurrence_is_effectively_canceled(:'occurrence_id'::uuid),
  'an active occurrence of an active event is not effectively canceled'
);

-- The event owner cancels the event (events_update_own governs
-- events.canceled_at, same owner-only write boundary as any other column).
call pg_temp.auth_as_user(:'owner_id');
update events set canceled_at = now() where id = :'event_id';

call pg_temp.auth_as_admin();
select ok(
  event_occurrence_is_effectively_canceled(:'occurrence_id'::uuid),
  'occurrence is effectively canceled once its parent event is canceled'
);

-- Un-canceling the Event does not touch any Occurrence-level cancellation
-- flag (there is none set here), so effective cancellation clears again.
call pg_temp.auth_as_user(:'owner_id');
update events set canceled_at = null where id = :'event_id';

call pg_temp.auth_as_admin();
select ok(
  not event_occurrence_is_effectively_canceled(:'occurrence_id'::uuid),
  'effective cancellation clears once the event is un-canceled'
);

call pg_temp.auth_as_user(:'owner_id');
update event_occurrences set canceled_at = now() where id = :'occurrence_id';

call pg_temp.auth_as_admin();
select ok(
  event_occurrence_is_effectively_canceled(:'occurrence_id'::uuid),
  'occurrence is effectively canceled once the occurrence itself is canceled'
);

select * from finish();
rollback;
