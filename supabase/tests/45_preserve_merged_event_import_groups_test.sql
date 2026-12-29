-- #1166: alias creation can leave all previously reviewed Event facts intact.
\ir helpers/auth.psql

begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

select ok(not has_function_privilege('authenticated',
  'public.apply_import_event_plan'::regproc, 'EXECUTE'),
  'the service-only import boundary remains');
select pg_temp.create_test_user() as creator_id \gset
insert into public.catalog_creators (user_id) values (:'creator_id');
set local role service_role;

select (public.apply_import_event_plan(
  'create', :'creator_id', null, 'skiyaki:fixture:representative', 'Clean title',
  '2026-12-29', '2026-12-29',
  '[{"startsAt":"2026-12-29T04:00:00Z","doorsAt":null,"endsAt":null}]', '[]',
  'Hall', null, null, false, null, true,
  '[{"key":"fixture-a","displayName":"A"},{"key":"fixture-b","displayName":"B"},
    {"key":"fixture-c","displayName":"C"},{"key":"fixture-d","displayName":"D"}]'
)).id as event_id \gset

-- Without aliases, the ordinary same-route replacement remains possible.
select lives_ok(format($sql$
  select public.apply_import_event_plan(
    'unchanged', %L, %L, 'skiyaki:fixture:representative', 'Clean title',
    '2026-12-29', '2026-12-29', '[]', '[]', 'Hall', null, null,
    false, null, true, '[{"key":"fixture-a","displayName":"A"}]'
  )
$sql$, :'creator_id', :'event_id'), 'unmerged classification may remove groups');
select is((select count(*) from public.event_groups where event_id = :'event_id'),
  1::bigint, 'ordinary replacement succeeded');

-- Restore the four-route shape before review, then record an alias without
-- modifying any Event snapshot data, like a merge confirmation.
select public.apply_import_event_plan(
  'unchanged', :'creator_id', :'event_id', 'skiyaki:fixture:representative', 'Clean title',
  '2026-12-29', '2026-12-29', '[]', '[]', 'Hall', null, null, false, null, true,
  '[{"key":"fixture-a","displayName":"A"},{"key":"fixture-b","displayName":"B"},
    {"key":"fixture-c","displayName":"C"},{"key":"fixture-d","displayName":"D"}]'
);
select jsonb_build_object(
  'event', to_jsonb(e), 'genreKey', null,
  'occurrences', (select jsonb_agg(to_jsonb(eo)) from public.event_occurrences eo
                  where eo.event_id = e.id),
  'groups', (select jsonb_agg(jsonb_build_object('key', g.key, 'displayName', g.display_name))
             from public.event_groups eg join public.groups g on g.id = eg.group_id
             where eg.event_id = e.id)
)::text as pre_alias_snapshot
from public.events e where e.id = :'event_id' \gset

insert into public.event_source_key_aliases (source_key,event_id) values
  ('skiyaki:fixture:alias-b', :'event_id'),
  ('skiyaki:fixture:alias-c', :'event_id'),
  ('skiyaki:fixture:alias-d', :'event_id');

select throws_ok(format($sql$
  select public.apply_reviewed_import_event_plan(
    'update', %L, %L, 'skiyaki:fixture:representative', 'Old title proposal',
    '2026-12-29', '2026-12-29', '[]', '[]', 'Hall', null, null,
    false, null, true, '[{"key":"fixture-a","displayName":"A"}]',
    %L::jsonb, '[{"key":"fixture-a","displayName":"A"}]'
  )
$sql$, :'creator_id', :'event_id', :'pre_alias_snapshot'), '40001',
  'merged Event groups changed before apply',
  'a reviewed plan whose snapshot predates the aliases cannot remove groups');

select throws_ok(format($sql$
  select public.apply_import_event_plan(
    'update', %L, %L, 'skiyaki:fixture:representative', 'Old title proposal',
    '2026-12-29', '2026-12-29', '[]', '[]', 'Hall', null, null,
    false, null, true, '[{"key":"fixture-a","displayName":"A"}]'
  )
$sql$, :'creator_id', :'event_id'), '40001', 'merged Event groups changed before apply',
  'the direct import path has the same protection');

select is((select title from public.events where id = :'event_id'),
  'Clean title', 'failed plans leave Event details unchanged');
select is((select count(*) from public.event_groups where event_id = :'event_id'),
  4::bigint, 'failed plans leave the complete group union');

select lives_ok(format($sql$
  select public.apply_reviewed_import_event_plan(
    'update', %L, %L, 'skiyaki:fixture:representative', 'Clean title',
    '2026-12-29', '2026-12-29', '[]', '[]', 'Corrected Hall', null, null,
    false, null, true,
    '[{"key":"fixture-a","displayName":"A"},{"key":"fixture-b","displayName":"B"},
      {"key":"fixture-c","displayName":"C"},{"key":"fixture-d","displayName":"D"}]',
    %L::jsonb,
    '[{"key":"fixture-a","displayName":"A"},{"key":"fixture-b","displayName":"B"},
      {"key":"fixture-c","displayName":"C"},{"key":"fixture-d","displayName":"D"}]'
  )
$sql$, :'creator_id', :'event_id', :'pre_alias_snapshot'),
  'a reviewed own-route correction retaining the group union is allowed');
select is((select venue from public.events where id = :'event_id'),
  'Corrected Hall', 'other valid Event corrections are not blocked');

select * from finish();
rollback;
