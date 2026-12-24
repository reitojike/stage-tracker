-- Issue #1166 (stage 4, unit U2): operator-only merge of existing duplicate
-- Events. plan_catalog_event_merge checks and plans without writing;
-- apply_catalog_event_merge re-runs the same checks in one transaction, cancels
-- and marks the sources, adds their source keys as aliases of the target,
-- unions groups and copies only the missing occurrence start instants.
\ir helpers/auth.psql

begin;
create extension if not exists pgtap with schema extensions;
select plan(75);

-- ---------------------------------------------------------------------------
-- 1-8. Privilege boundary and function shape.
select ok(
  not has_function_privilege('anon', 'public.plan_catalog_event_merge(uuid, uuid[], jsonb)', 'EXECUTE'),
  'anon cannot plan a merge'
);
select ok(
  not has_function_privilege('anon', 'public.apply_catalog_event_merge(uuid, uuid[], jsonb, uuid)', 'EXECUTE'),
  'anon cannot apply a merge'
);
select ok(
  not has_function_privilege('authenticated', 'public.plan_catalog_event_merge(uuid, uuid[], jsonb)', 'EXECUTE'),
  'authenticated cannot plan a merge'
);
select ok(
  not has_function_privilege('authenticated', 'public.apply_catalog_event_merge(uuid, uuid[], jsonb, uuid)', 'EXECUTE'),
  'authenticated cannot apply a merge'
);
select ok(
  has_function_privilege('service_role', 'public.plan_catalog_event_merge(uuid, uuid[], jsonb)', 'EXECUTE')
    and has_function_privilege('service_role', 'public.apply_catalog_event_merge(uuid, uuid[], jsonb, uuid)', 'EXECUTE'),
  'service_role may plan and apply a merge'
);
select ok(
  not has_function_privilege('authenticated', 'private.catalog_event_merge_plan(uuid, uuid[], jsonb)', 'EXECUTE')
    and not has_function_privilege('anon', 'private.catalog_event_merge_plan(uuid, uuid[], jsonb)', 'EXECUTE'),
  'the shared plan helper is not executable by client roles'
);
select is(
  (select provolatile::text || prosecdef::text
   from pg_proc where oid = 'public.plan_catalog_event_merge(uuid, uuid[], jsonb)'::regprocedure),
  'strue', 'plan is a stable security definer function'
);
select ok(
  (select prosecdef and provolatile = 'v' and proconfig @> array['search_path=""']
   from pg_proc where oid = 'public.apply_catalog_event_merge(uuid, uuid[], jsonb, uuid)'::regprocedure),
  'apply is a volatile security definer function with an empty search_path'
);

-- 9-10. Every FK into events / event_occurrences is pinned so a new
-- downstream table must be reviewed against the downstream check.
select is(
  (select array_agg(format('%s.%s.%s', n.nspname, c.relname, a.attname)
                    order by format('%s.%s.%s', n.nspname, c.relname, a.attname))
   from pg_constraint k
   join pg_class c on c.oid = k.conrelid
   join pg_namespace n on n.oid = c.relnamespace
   join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
   where k.contype = 'f' and k.confrelid = 'public.events'::regclass),
  array[
    'public.event_freshness.event_id',
    'public.event_groups.event_id',
    'public.event_occurrences.event_id',
    'public.event_source_key_aliases.event_id',
    'public.events.merged_into_event_id',
    'public.official_import_candidates.resolved_event_id',
    'public.official_import_ticket_event_bindings.event_id',
    'public.ticket_opportunities.event_id'
  ],
  'FKs into events are the reviewed set (downstream: ticket_opportunities, ticket Event bindings)'
);
select is(
  (select array_agg(format('%s.%s.%s', n.nspname, c.relname, a.attname)
                    order by format('%s.%s.%s', n.nspname, c.relname, a.attname))
   from pg_constraint k
   join pg_class c on c.oid = k.conrelid
   join pg_namespace n on n.oid = c.relnamespace
   join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
   where k.contype = 'f' and k.confrelid = 'public.event_occurrences'::regclass),
  array['public.ticket_opportunity_target_occurrences.occurrence_id'],
  'FKs into event_occurrences are the reviewed set (downstream: ticket target occurrences)'
);

-- ---------------------------------------------------------------------------
-- Fixtures (as the test session's admin role).
select pg_temp.create_test_user() as owner_id \gset
select pg_temp.create_test_user() as other_owner_id \gset
select pg_temp.create_test_user() as actor_id \gset
insert into public.catalog_creators (user_id) values (:'owner_id');

insert into public.groups (key, display_name) values
  ('merge-a', 'Merge A'), ('merge-b', 'Merge B'), ('merge-c', 'Merge C');

create function pg_temp.new_event(
  p_owner uuid, p_source_key text, p_title text, p_starts_on date, p_ends_on date,
  p_groups text[], p_starts timestamptz[]
) returns uuid
language plpgsql
as $$
declare
  v_id uuid;
begin
  insert into public.events (owner_id, source_key, title, venue, starts_on, ends_on)
  values (p_owner, p_source_key, p_title, 'KANDA SQUARE HALL', p_starts_on, p_ends_on)
  returning id into v_id;
  insert into public.event_groups (event_id, group_id)
  select v_id, g.id from public.groups g where g.key = any(p_groups);
  insert into public.event_occurrences (event_id, starts_at)
  select v_id, s from unnest(p_starts) s;
  return v_id;
end;
$$;

-- Builds p_expected from the current rows (what an operator re-verifies).
create function pg_temp.expect_of(p_event uuid) returns jsonb
language sql
as $$
  select jsonb_build_object(
    'sourceKey', e.source_key,
    'title', e.title,
    'startsOn', to_char(e.starts_on, 'YYYY-MM-DD'),
    'endsOn', to_char(e.ends_on, 'YYYY-MM-DD'),
    'groups', coalesce((
      select jsonb_agg(g.key order by g.key)
      from public.event_groups eg join public.groups g on g.id = eg.group_id
      where eg.event_id = e.id), '[]'::jsonb),
    'occurrenceStarts', coalesce((
      select jsonb_agg(to_char(o.starts_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                       order by o.starts_at)
      from public.event_occurrences o
      where o.event_id = e.id and o.canceled_at is null), '[]'::jsonb)
  )
  from public.events e where e.id = p_event
$$;

create function pg_temp.expected(p_target uuid, p_sources uuid[]) returns jsonb
language sql
as $$
  select jsonb_build_object(
    'target', pg_temp.expect_of(p_target),
    'sources', (
      select jsonb_agg(pg_temp.expect_of(s) || jsonb_build_object('eventId', s) order by s)
      from unnest(p_sources) s
    )
  )
$$;

-- Everything a merge may write, for "no write" / "no partial write" checks.
create function pg_temp.merge_state() returns jsonb
language sql
as $$
  select jsonb_build_object(
    'events', (select jsonb_agg(jsonb_build_object(
                 'id', id, 'canceled', canceled_at is not null,
                 'merged', merged_into_event_id, 'startsOn', starts_on,
                 'endsOn', ends_on, 'sourceKey', source_key, 'title', title)
               order by id) from public.events),
    'groups', (select jsonb_agg(jsonb_build_array(event_id, group_id)
               order by event_id, group_id) from public.event_groups),
    'occurrences', (select jsonb_agg(jsonb_build_array(id, event_id, starts_at, canceled_at)
                    order by id) from public.event_occurrences),
    'aliases', (select jsonb_agg(jsonb_build_array(source_key, event_id, reviewer)
                order by source_key) from public.event_source_key_aliases)
  )
$$;

-- Cluster 1 (normal path). The target has one occurrence and group A. Source
-- S1a (schedule route) has no occurrence and group B. Source S1b (range
-- 2026-12-29..31) shares the target's start, adds 2026-12-30 (outside the
-- target range), has a canceled occurrence on 2026-12-31 that must not be
-- copied, and groups A and C. The merged range is the union of the Event
-- ranges, so it reaches 2026-12-31 although no active occurrence is there.
select pg_temp.new_event(:'owner_id', 'skiyaki:merge.example:t1', 'T1 告知',
  '2026-12-29', '2026-12-29', array['merge-a'],
  array['2026-12-29T15:00:00+09:00']::timestamptz[]) as t1 \gset
select pg_temp.new_event(:'owner_id', 'bitfan:merge:s1a', 'T1 公演名',
  '2026-12-29', '2026-12-29', array['merge-b'], '{}'::timestamptz[]) as s1a \gset
select pg_temp.new_event(:'owner_id', 'skiyaki:merge.example:s1b', 'S1b 告知',
  '2026-12-29', '2026-12-31', array['merge-a', 'merge-c'],
  array['2026-12-29T15:00:00+09:00', '2026-12-30T15:00:00+09:00',
        '2026-12-31T15:00:00+09:00']::timestamptz[]) as s1b \gset
update public.event_occurrences
set doors_at = '2026-12-30T14:00:00+09:00', ends_at = '2026-12-30T17:00:00+09:00'
where event_id = :'s1b' and starts_at = '2026-12-30T15:00:00+09:00';
update public.event_occurrences set canceled_at = now()
where event_id = :'s1b' and starts_at = '2026-12-31T15:00:00+09:00';
-- A chain: an alias and an earlier merge that point at source S1b.
select pg_temp.new_event(:'owner_id', 'tribe:merge:old', 'old merge source',
  '2026-12-29', '2026-12-29', '{}'::text[], '{}'::timestamptz[]) as chained \gset
update public.events set canceled_at = now(), merged_into_event_id = :'s1b'
where id = :'chained';
insert into public.event_source_key_aliases (source_key, event_id)
values ('tribe:merge:old', :'s1b');

select pg_temp.expected(:'t1', array[:'s1a', :'s1b']::uuid[])::text as c1_expected \gset
select jsonb_set(:'c1_expected'::jsonb, '{target,title}', '"T1 古い title"')::text
  as c1_stale \gset
select pg_temp.merge_state()::text as state_before \gset

-- 11. A catalog creator (authenticated) is refused by the grant.
call pg_temp.auth_as_user(:'owner_id');
select throws_ok(
  format('select public.plan_catalog_event_merge(%L, %L, %L)',
         :'t1', array[:'s1a', :'s1b']::uuid[], :'c1_expected'),
  '42501', null, 'a catalog creator cannot call the operator merge RPC'
);

-- ---------------------------------------------------------------------------
-- Plan (service_role).
set local role service_role;
select public.plan_catalog_event_merge(:'t1', array[:'s1a', :'s1b']::uuid[], :'c1_expected')::text
  as c1_plan \gset

-- 12-19. The plan describes the merge.
select is(:'c1_plan'::jsonb ->> 'status', 'planned', 'plan reports a fresh cluster');
select is(:'c1_plan'::jsonb -> 'addedGroups', '["merge-b", "merge-c"]'::jsonb,
  'plan adds the source groups the target lacks');
select is(:'c1_plan'::jsonb -> 'resultGroups', '["merge-a", "merge-b", "merge-c"]'::jsonb,
  'plan result groups are the union');
select is(jsonb_array_length(:'c1_plan'::jsonb -> 'addedOccurrences'), 1,
  'plan copies only the one missing active start instant');
select is((:'c1_plan'::jsonb #>> '{addedOccurrences,0,startsAt}')::timestamptz,
  '2026-12-30T15:00:00+09:00'::timestamptz, 'plan copies the 2026-12-30 start');
select is(:'c1_plan'::jsonb #> '{range,after}',
  '{"startsOn": "2026-12-29", "endsOn": "2026-12-31"}'::jsonb,
  'plan widens the target range to the source range (beyond the copied occurrence)');
select is((:'c1_plan'::jsonb ->> 'occurrenceCount')::integer, 2,
  'plan counts the target occurrences after the merge');
select is(:'c1_plan'::jsonb -> 'repointedAliases',
  jsonb_build_array(jsonb_build_object('sourceKey', 'tribe:merge:old', 'fromEventId', :'s1b')),
  'plan re-points the alias chain that pointed at a source');

-- 20. Plan wrote nothing.
select is(pg_temp.merge_state(), :'state_before'::jsonb, 'plan does not write');

-- 21-22. A stale expectation stops plan and apply, and apply writes nothing.
select throws_ok(
  format('select public.plan_catalog_event_merge(%L, %L, %L)',
         :'t1', array[:'s1a', :'s1b']::uuid[], :'c1_stale'),
  '22023', 'catalog Event merge expectation does not match the current Event',
  'plan stops when p_expected does not match the target'
);
select throws_ok(
  format('select public.apply_catalog_event_merge(%L, %L, %L, %L)',
         :'t1', array[:'s1a', :'s1b']::uuid[], :'c1_stale', :'actor_id'),
  '22023', 'catalog Event merge expectation does not match the current Event',
  'apply stops when p_expected does not match the target'
);
select is(pg_temp.merge_state(), :'state_before'::jsonb,
  'a stopped apply leaves no partial write');

-- 24. A source expectation that no longer matches also stops apply.
select throws_ok(
  format('select public.apply_catalog_event_merge(%L, %L, %L, %L)',
         :'t1', array[:'s1a', :'s1b']::uuid[],
         jsonb_set(:'c1_expected'::jsonb, '{sources,0,groups}', '[]'), :'actor_id'),
  '22023', 'catalog Event merge expectation does not match the current Event',
  'apply stops when a source expectation does not match'
);

-- 25-27. Input, expectation shape and actor are validated.
select throws_ok(
  format('select public.apply_catalog_event_merge(%L, %L, %L, %L)',
         :'t1', array[:'t1', :'s1a']::uuid[], :'c1_expected', :'actor_id'),
  '22023', 'catalog Event merge input is invalid',
  'the target cannot also be a source'
);
select throws_ok(
  format('select public.apply_catalog_event_merge(%L, %L, %L, %L)',
         :'t1', array[:'s1a']::uuid[], :'c1_expected', :'actor_id'),
  '22023', 'catalog Event merge expectation is invalid',
  'p_expected must cover exactly the given sources'
);
select throws_ok(
  format('select public.apply_catalog_event_merge(%L, %L, %L, %L)',
         :'t1', array[:'s1a', :'s1b']::uuid[], :'c1_expected', gen_random_uuid()),
  '22023', 'merge actor is unknown',
  'apply requires a known actor'
);

-- 28. Atomicity: a failure in the last write step (aliases) after the range,
-- occurrence, group and cancel writes rolls every one of them back.
call pg_temp.auth_as_admin();
create function public.test_42_fail_alias() returns trigger
language plpgsql
as $$
begin
  if new.source_key = 'skiyaki:merge.example:s1b' then
    raise exception 'test_42 injected alias failure' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger test_42_fail_alias before insert on public.event_source_key_aliases
  for each row execute function public.test_42_fail_alias();
set local role service_role;
select throws_ok(
  format('select public.apply_catalog_event_merge(%L, %L, %L, %L)',
         :'t1', array[:'s1a', :'s1b']::uuid[], :'c1_expected', :'actor_id'),
  'P0001', 'test_42 injected alias failure',
  'a failure while writing aliases aborts the merge'
);
select is(pg_temp.merge_state(), :'state_before'::jsonb,
  'the aborted merge leaves no partial write (range, occurrences, groups, cancel)');
call pg_temp.auth_as_admin();
drop trigger test_42_fail_alias on public.event_source_key_aliases;
drop function public.test_42_fail_alias();

-- ---------------------------------------------------------------------------
-- Apply (service_role).
set local role service_role;
select public.apply_catalog_event_merge(:'t1', array[:'s1a', :'s1b']::uuid[], :'c1_expected', :'actor_id')::text
  as c1_apply \gset
call pg_temp.auth_as_admin();

-- 30-45. Normal path.
select is(:'c1_apply'::jsonb ->> 'status', 'applied', 'apply reports the merge');
select is(
  (select count(*) from public.events
   where id in (:'s1a', :'s1b') and canceled_at is not null and merged_into_event_id = :'t1'),
  2::bigint, 'both sources are canceled and marked with the target'
);
select ok(
  (select canceled_at is null and merged_into_event_id is null from public.events where id = :'t1'),
  'the target stays active and unmarked'
);
select is(
  (select array_agg(source_key order by source_key) from public.events where id in (:'s1a', :'s1b')),
  array['bitfan:merge:s1a', 'skiyaki:merge.example:s1b'],
  'sources keep their source_key'
);
select is(
  (select array_agg(source_key || '>' || (event_id = :'t1')::text || '>' || (reviewer = :'actor_id')::text
                    order by source_key)
   from public.event_source_key_aliases
   where source_key in ('bitfan:merge:s1a', 'skiyaki:merge.example:s1b')),
  array['bitfan:merge:s1a>true>true', 'skiyaki:merge.example:s1b>true>true'],
  'each source key is an alias of the target, reviewed by the actor'
);
select ok(
  (select source_id is null and candidate_id is null
   from public.event_source_key_aliases where source_key = 'bitfan:merge:s1a'),
  'a merge alias carries no import candidate'
);
select is(
  (select event_id from public.event_source_key_aliases where source_key = 'tribe:merge:old'),
  :'t1'::uuid, 'the alias chain is re-pointed to the target'
);
select is(
  (select merged_into_event_id from public.events where id = :'chained'),
  :'t1'::uuid, 'an Event merged into a source is re-pointed to the target'
);
select is(
  (select array_agg(g.key order by g.key)
   from public.event_groups eg join public.groups g on g.id = eg.group_id
   where eg.event_id = :'t1'),
  array['merge-a', 'merge-b', 'merge-c'], 'target groups are the union'
);
select is(
  (select array_agg(starts_at order by starts_at) from public.event_occurrences
   where event_id = :'t1' and canceled_at is null),
  array['2026-12-29T15:00:00+09:00', '2026-12-30T15:00:00+09:00']::timestamptz[],
  'occurrences are deduplicated by start instant and the missing one is added'
);
select ok(
  (select doors_at = '2026-12-30T14:00:00+09:00' and ends_at = '2026-12-30T17:00:00+09:00'
   from public.event_occurrences
   where event_id = :'t1' and starts_at = '2026-12-30T15:00:00+09:00'),
  'the copied occurrence keeps doors and end'
);
select is(
  (select count(*) from public.event_occurrences where event_id = :'t1'
     and starts_at = '2026-12-31T15:00:00+09:00'),
  0::bigint, 'a canceled source occurrence is not copied'
);
select is(
  (select count(*) from public.event_occurrences where event_id = :'s1b'),
  3::bigint, 'source occurrences are not moved (EV-011)'
);
select is(
  (select array[starts_on, ends_on] from public.events where id = :'t1'),
  array['2026-12-29', '2026-12-31']::date[],
  'the target range covers the source range and the copied occurrence'
);
select is(
  (select array_agg(key order by key) from public.event_groups eg
   join public.groups g on g.id = eg.group_id where eg.event_id = :'s1b'),
  array['merge-a', 'merge-c'], 'sources keep their own groups'
);
select ok(
  :'c1_apply'::jsonb #> '{rollback,deleteOccurrenceIds}' =
    (select jsonb_agg(id) from public.event_occurrences
     where event_id = :'t1' and starts_at = '2026-12-30T15:00:00+09:00')
  and :'c1_apply'::jsonb #> '{rollback,deleteAliases}'
    = '["bitfan:merge:s1a", "skiyaki:merge.example:s1b"]'::jsonb
  and :'c1_apply'::jsonb #> '{rollback,targetRange}'
    = '{"startsOn": "2026-12-29", "endsOn": "2026-12-29"}'::jsonb
  and :'c1_apply'::jsonb #> '{rollback,deleteTargetGroups}' = '["merge-b", "merge-c"]'::jsonb
  and :'c1_apply'::jsonb #> '{rollback,restoreAliases}'
    = jsonb_build_array(jsonb_build_object('sourceKey', 'tribe:merge:old', 'fromEventId', :'s1b')),
  'apply returns the rollback record of every write'
);

-- 46-49. Idempotency: the same definition again is a no-op.
select pg_temp.merge_state()::text as state_merged \gset
set local role service_role;
select is(
  public.apply_catalog_event_merge(:'t1', array[:'s1a', :'s1b']::uuid[], :'c1_expected', :'actor_id') ->> 'status',
  'already_merged', 're-applying the same merge reports already_merged'
);
select is(
  public.plan_catalog_event_merge(:'t1', array[:'s1a', :'s1b']::uuid[], :'c1_expected') ->> 'status',
  'already_merged', 'planning an applied merge reports already_merged'
);
select is(pg_temp.merge_state(), :'state_merged'::jsonb, 're-applying writes nothing');
call pg_temp.auth_as_admin();
-- If the target lost a merged group afterwards, the cluster is no longer
-- "already merged" and is not repaired automatically.
delete from public.event_groups
where event_id = :'t1' and group_id = (select id from public.groups where key = 'merge-b');
set local role service_role;
select throws_ok(
  format('select public.apply_catalog_event_merge(%L, %L, %L, %L)',
         :'t1', array[:'s1a', :'s1b']::uuid[], :'c1_expected', :'actor_id'),
  '22023', 'catalog Event merge is partially applied',
  'a merged cluster whose target changed is not repaired automatically'
);

-- ---------------------------------------------------------------------------
-- 50-64. Stop conditions. Each cluster is otherwise valid.
call pg_temp.auth_as_admin();
select pg_temp.new_event(:'owner_id', 'skiyaki:stop:t', 'T', '2026-12-26', '2026-12-26',
  array['merge-a'], array['2026-12-26T11:00:00+09:00']::timestamptz[]) as st \gset
create function pg_temp.source(p_key text) returns uuid
language sql
as $$
  select pg_temp.new_event(
    (select owner_id from public.events where source_key = 'skiyaki:stop:t'),
    p_key, 'S ' || p_key, '2026-12-26', '2026-12-26',
    array['merge-b'], array['2026-12-26T11:00:00+09:00']::timestamptz[])
$$;

-- Partial state: one source already merged, the other untouched.
select pg_temp.source('stop:partial:done') as sp1 \gset
select pg_temp.source('stop:partial:fresh') as sp2 \gset
select pg_temp.expected(:'st', array[:'sp1', :'sp2']::uuid[])::text as partial_expected \gset
update public.events set canceled_at = now(), merged_into_event_id = :'st' where id = :'sp1';
insert into public.event_source_key_aliases (source_key, event_id) values ('stop:partial:done', :'st');
-- A source that was canceled as a real cancellation (no merge mark).
select pg_temp.source('stop:canceled') as sc \gset
select pg_temp.expected(:'st', array[:'sc']::uuid[])::text as canceled_expected \gset
update public.events set canceled_at = now() where id = :'sc';
-- A canceled target.
select pg_temp.new_event(:'owner_id', 'skiyaki:stop:canceled-target', 'T canceled',
  '2026-12-26', '2026-12-26', array['merge-a'], '{}'::timestamptz[]) as sct \gset
select pg_temp.source('stop:for-canceled-target') as sfct \gset
select pg_temp.expected(:'sct', array[:'sfct']::uuid[])::text as canceled_target_expected \gset
update public.events set canceled_at = now() where id = :'sct';
-- A manually registered source (no source_key).
select pg_temp.new_event(:'owner_id', null, 'S manual', '2026-12-26', '2026-12-26',
  array['merge-b'], array['2026-12-26T11:00:00+09:00']::timestamptz[]) as sm \gset
select pg_temp.expected(:'st', array[:'sm']::uuid[])::text as manual_expected \gset
-- A source owned by someone else.
select pg_temp.new_event(:'other_owner_id', 'stop:owner', 'S owner', '2026-12-26', '2026-12-26',
  array['merge-b'], array['2026-12-26T11:00:00+09:00']::timestamptz[]) as so \gset
select pg_temp.expected(:'st', array[:'so']::uuid[])::text as owner_expected \gset
-- A control source that passes every check (merged at the end).
select pg_temp.source('stop:control') as sctl \gset
select pg_temp.expected(:'st', array[:'sctl']::uuid[])::text as control_expected \gset
-- Downstream: a ticket opportunity, and a reviewed ticket Event binding.
select pg_temp.source('stop:ticket') as stk \gset
insert into public.ticket_opportunities (event_id, target_scope, display_name, source_key)
values (:'stk', 'event_wide', 'ticket fixture', 'ticket:stop:1');
select pg_temp.expected(:'st', array[:'stk']::uuid[])::text as ticket_expected \gset
select pg_temp.source('stop:binding') as sb \gset
insert into public.official_import_ticket_event_bindings
  (source_id, ticket_source_key, event_id, event_source_key, candidate_id, reviewer)
values ('ticket.stop', 'ticket:stop:2', :'sb', 'stop:binding', gen_random_uuid(), :'owner_id');
select pg_temp.expected(:'st', array[:'sb']::uuid[])::text as binding_expected \gset
-- A source key that is already an alias of another Event.
select pg_temp.source('stop:aliased') as sa \gset
select pg_temp.new_event(:'owner_id', 'skiyaki:stop:elsewhere', 'elsewhere',
  '2026-12-26', '2026-12-26', '{}'::text[], '{}'::timestamptz[]) as elsewhere \gset
insert into public.event_source_key_aliases (source_key, event_id) values ('stop:aliased', :'elsewhere');
select pg_temp.expected(:'st', array[:'sa']::uuid[])::text as aliased_expected \gset
-- A source start that equals a canceled target occurrence.
select pg_temp.new_event(:'owner_id', 'skiyaki:stop:collide-target', 'T collide',
  '2026-12-26', '2026-12-26', array['merge-a'],
  array['2026-12-26T11:00:00+09:00']::timestamptz[]) as sxt \gset
update public.event_occurrences set canceled_at = now() where event_id = :'sxt';
select pg_temp.source('stop:collide') as sx \gset
select pg_temp.expected(:'sxt', array[:'sx']::uuid[])::text as collide_expected \gset

select pg_temp.merge_state()::text as state_stops \gset
set local role service_role;

select throws_ok(
  format('select public.apply_catalog_event_merge(%L, %L, %L, %L)',
         :'st', array[:'sp1', :'sp2']::uuid[], :'partial_expected', :'actor_id'),
  '22023', 'catalog Event merge is partially applied',
  'a cluster with one merged and one untouched source stops'
);
select throws_ok(
  format('select public.plan_catalog_event_merge(%L, %L, %L)',
         :'st', array[:'sp1', :'sp2']::uuid[], :'partial_expected'),
  '22023', 'catalog Event merge is partially applied',
  'plan reports the same partial state'
);
select throws_ok(
  format('select public.apply_catalog_event_merge(%L, %L, %L, %L)',
         :'st', array[:'sc']::uuid[], :'canceled_expected', :'actor_id'),
  '22023', 'catalog Event merge is partially applied',
  'a source canceled without the merge mark stops'
);
select throws_ok(
  format('select public.apply_catalog_event_merge(%L, %L, %L, %L)',
         :'sct', array[:'sfct']::uuid[], :'canceled_target_expected', :'actor_id'),
  '22023', 'merge target is canceled or already merged',
  'a canceled target stops'
);
select throws_ok(
  format('select public.apply_catalog_event_merge(%L, %L, %L, %L)',
         :'st', array[:'sm']::uuid[], :'manual_expected', :'actor_id'),
  '22023', 'manually registered Events cannot be merged',
  'a manually registered Event stops'
);
select throws_ok(
  format('select public.apply_catalog_event_merge(%L, %L, %L, %L)',
         :'st', array[:'so']::uuid[], :'owner_expected', :'actor_id'),
  '22023', 'merged Events must share one owner',
  'an owner mismatch stops'
);
select throws_ok(
  format('select public.apply_catalog_event_merge(%L, %L, %L, %L)',
         :'st', array[:'stk']::uuid[], :'ticket_expected', :'actor_id'),
  '22023', 'merge source has downstream references',
  'a source with a ticket opportunity stops'
);
select throws_ok(
  format('select public.plan_catalog_event_merge(%L, %L, %L)',
         :'st', array[:'stk']::uuid[], :'ticket_expected'),
  '22023', 'merge source has downstream references',
  'plan reports the same downstream reference'
);
select throws_ok(
  format('select public.apply_catalog_event_merge(%L, %L, %L, %L)',
         :'st', array[:'sb']::uuid[], :'binding_expected', :'actor_id'),
  '22023', 'merge source has downstream references',
  'a source with a reviewed ticket Event binding stops'
);
select throws_ok(
  format('select public.apply_catalog_event_merge(%L, %L, %L, %L)',
         :'st', array[:'sa']::uuid[], :'aliased_expected', :'actor_id'),
  '22023', 'merge source key is an alias of another Event',
  'a source key aliased to another Event stops'
);
select throws_ok(
  format('select public.apply_catalog_event_merge(%L, %L, %L, %L)',
         :'sxt', array[:'sx']::uuid[], :'collide_expected', :'actor_id'),
  '22023', 'merge source occurrence collides with a canceled target occurrence',
  'a source start equal to a canceled target occurrence stops'
);
select throws_ok(
  format('select public.apply_catalog_event_merge(%L, %L, %L, %L)',
         :'st', array[gen_random_uuid()]::uuid[],
         jsonb_build_object('target', '{}'::jsonb, 'sources', '[]'::jsonb), :'actor_id'),
  '22023', 'catalog Event merge expectation is invalid',
  'an expectation without the source stops'
);
select is(pg_temp.merge_state(), :'state_stops'::jsonb,
  'no stopped merge wrote anything');

-- 63-64. A source built like the stop fixtures but without their condition
-- merges into the same target, so each stop above is caused by its condition.
select is(
  public.apply_catalog_event_merge(
    :'st', array[:'sctl']::uuid[], :'control_expected', :'actor_id') ->> 'status',
  'applied', 'the control source merges into the same target'
);
select is(
  public.plan_catalog_event_merge(
    :'st', array[:'sctl']::uuid[], :'control_expected') ->> 'status',
  'already_merged', 'the control merge is idempotent with its original expectation'
);

-- ---------------------------------------------------------------------------
-- 65-70. Range from Event ranges (EV-006, EV-027): sources without any
-- occurrence still widen the target range. S3a covers 2026-12-29..31, S3b
-- 2026-12-27, and the target only 2026-12-29 with one occurrence.
call pg_temp.auth_as_admin();
select pg_temp.new_event(:'owner_id', 'skiyaki:range:t', 'T range', '2026-12-29', '2026-12-29',
  array['merge-a'], array['2026-12-29T18:00:00+09:00']::timestamptz[]) as rt \gset
select pg_temp.new_event(:'owner_id', 'bitfan:range:s3a', 'S3a', '2026-12-29', '2026-12-31',
  array['merge-a'], '{}'::timestamptz[]) as rs3a \gset
select pg_temp.new_event(:'owner_id', 'tribe:range:s3b', 'S3b', '2026-12-27', '2026-12-27',
  array['merge-a'], '{}'::timestamptz[]) as rs3b \gset
select pg_temp.expected(:'rt', array[:'rs3a', :'rs3b']::uuid[])::text as range_expected \gset
set local role service_role;
select public.plan_catalog_event_merge(:'rt', array[:'rs3a', :'rs3b']::uuid[], :'range_expected')::text
  as range_plan \gset
select is(jsonb_array_length(:'range_plan'::jsonb -> 'addedOccurrences'), 0,
  'sources without occurrences copy no occurrence');
select is(:'range_plan'::jsonb #> '{range,after}',
  '{"startsOn": "2026-12-27", "endsOn": "2026-12-31"}'::jsonb,
  'plan range covers every source range without occurrences');
select public.apply_catalog_event_merge(:'rt', array[:'rs3a', :'rs3b']::uuid[], :'range_expected', :'actor_id')::text
  as range_apply \gset
select is(:'range_apply'::jsonb #> '{rollback,targetRange}',
  '{"startsOn": "2026-12-29", "endsOn": "2026-12-29"}'::jsonb,
  'the rollback record keeps the target range before the merge');
call pg_temp.auth_as_admin();
select is(
  (select array[starts_on, ends_on] from public.events where id = :'rt'),
  array['2026-12-27', '2026-12-31']::date[],
  'apply widens the target range to every source range');
select is(
  (select array_agg(starts_at order by starts_at) from public.event_occurrences where event_id = :'rt'),
  array['2026-12-29T18:00:00+09:00']::timestamptz[],
  'the target keeps only its own occurrence');
set local role service_role;
select is(
  public.apply_catalog_event_merge(:'rt', array[:'rs3a', :'rs3b']::uuid[], :'range_expected', :'actor_id') ->> 'status',
  'already_merged', 'the widened merge is idempotent with its original expectation');

-- ---------------------------------------------------------------------------
-- 71-75. Occurrence row locks (atomicity, design 3.3). delete_event_occurrence
-- and the cancel path lock only the occurrence row, so apply must lock every
-- occurrence of the cluster before it plans and keep the locks until the copy
-- has run; otherwise a source occurrence deleted in between is skipped by the
-- copy while the merge still succeeds. A second session cannot run inside this
-- single test transaction, so the lock itself is pinned instead: a row this
-- transaction locked FOR UPDATE (and did not modify) carries its xid in xmax.
-- The cluster is fresh so no failed (rolled back) apply touched its rows.
call pg_temp.auth_as_admin();
select pg_temp.new_event(:'owner_id', 'skiyaki:lock:t', 'T lock', '2026-12-29', '2026-12-29',
  array['merge-a'], array['2026-12-29T19:00:00+09:00']::timestamptz[]) as lt \gset
select pg_temp.new_event(:'owner_id', 'bitfan:lock:s', 'S lock', '2026-12-30', '2026-12-31',
  array['merge-a'], array['2026-12-30T19:00:00+09:00']::timestamptz[]) as ls \gset
-- Inserted already canceled: an UPDATE here would itself leave this
-- transaction's xid in the row's xmax and blur the check below.
insert into public.event_occurrences (event_id, starts_at, canceled_at)
values (:'ls', '2026-12-31T19:00:00+09:00', now());
select array_agg(id order by id)::text as lock_occurrences
from public.event_occurrences where event_id in (:'lt', :'ls') \gset
select pg_temp.expected(:'lt', array[:'ls']::uuid[])::text as lock_expected \gset

create function pg_temp.lock_held(p_ids uuid[]) returns bigint
language sql
as $$
  select count(*) from public.event_occurrences
  where id = any(p_ids) and xmax = xid(pg_current_xact_id())
$$;

select is(pg_temp.lock_held(:'lock_occurrences'::uuid[]), 0::bigint,
  'no occurrence of the lock cluster is locked before plan or apply');

set local role service_role;
select public.plan_catalog_event_merge(:'lt', array[:'ls']::uuid[], :'lock_expected')::text
  as lock_plan \gset
call pg_temp.auth_as_admin();
select is(pg_temp.lock_held(:'lock_occurrences'::uuid[]), 0::bigint,
  'plan stays a read: it locks no occurrence');

set local role service_role;
select public.apply_catalog_event_merge(:'lt', array[:'ls']::uuid[], :'lock_expected', :'actor_id')::text
  as lock_apply \gset
call pg_temp.auth_as_admin();
select is(pg_temp.lock_held(:'lock_occurrences'::uuid[]), 3::bigint,
  'apply locks every target and source occurrence, active and canceled, until commit');
select is(
  jsonb_array_length(:'lock_apply'::jsonb -> 'addedOccurrenceIds'),
  jsonb_array_length(:'lock_plan'::jsonb -> 'addedOccurrences'),
  'apply copies exactly the occurrences the plan reported');
select is(
  (select array[count(*), (:'lock_apply'::jsonb ->> 'occurrenceCount')::bigint]
   from public.event_occurrences where event_id = :'lt' and canceled_at is null),
  array[2, 2]::bigint[],
  'the reported occurrence count matches the target active occurrences');

select * from finish();
rollback;
