-- Page version changes cannot erase a prior decision on a known Shochiku sale.
-- Use canonical proposal JSON and the actual source identifier.
\ir helpers/auth.psql
begin;
create extension if not exists pgtap with schema extensions;
select plan(14);
select pg_temp.create_test_user() as creator_id \gset
insert into public.catalog_creators (user_id) values (:'creator_id');

create function pg_temp.payload(p_id text, p_hash text, p_plan text, p_milestones jsonb)
returns jsonb language sql as $$
  select jsonb_build_array(jsonb_build_object(
    'candidate_kind', 'ticket_opportunity',
    'canonical_url', 'https://official.example/ticket',
    'official_external_id', p_id,
    'observed_at', clock_timestamp(),
    'content_hash', repeat(p_hash, 64),
    'etag', p_hash,
    'last_modified', 'synthetic-version-' || p_hash,
    'proposal_version', 'ticket_opportunity.v1',
    'proposal', jsonb_build_object(
      'eventSourceKey', 'unresolved:synthetic', 'sourceKey', 'shochiku:' || p_id,
      'displayName', 'Synthetic sale', 'sourceUrl', 'https://official.example/ticket',
      'memo', '', 'targetScope', 'event_wide', 'targetOccurrences', '[]'::jsonb,
      'milestones', p_milestones),
    'evidence_locator', '{}'::jsonb,
    'deterministic_match_status', 'unresolved',
    'semantic_match_status', 'low_confidence',
    'plan_summary', jsonb_build_object('action', 'create'),
    'plan_fingerprint', p_plan,
    'review_status', 'blocked_for_identity_review'
  ));
$$;

set local role service_role;
insert into public.official_import_runs (source_id)
values ('ticket.shochiku.schedule') returning id as first_run \gset
select is(public.commit_official_import_candidate_batch(
  :'first_run', 'ticket.shochiku.schedule', pg_temp.payload('synthetic-sale', 'a', 'plan-a',
    '[{"type":"sale_start","precision":"date","date":"2027-03-01"}]')), 1, 'known sale is staged');
select ok((select status = 'completed' and finished_at is not null
  from public.official_import_runs where id = :'first_run'),
  'batch commit completes the known sale run before review');
select id as rejected_id from public.official_import_candidates where run_id = :'first_run' \gset
call pg_temp.auth_as_user(:'creator_id');
select is((select review_status from public.review_official_import_candidate(:'rejected_id', 'rejected')),
  'rejected', 'creator rejects unresolved sale');
call pg_temp.auth_as_admin();
set local role service_role;

insert into public.official_import_runs (source_id)
values ('ticket.shochiku.schedule') returning id as refresh_run \gset
select is(public.commit_official_import_candidate_batch(
  :'refresh_run', 'ticket.shochiku.schedule', pg_temp.payload('synthetic-sale', 'b', 'plan-a',
    '[{"type":"sale_start","precision":"date","date":"2027-03-01"}]')), 0,
  'page hash refresh preserves the existing rejection');
select is((select review_status from public.official_import_candidates where id = :'rejected_id'),
  'rejected', 'original rejection still exists');

insert into public.official_import_runs (source_id)
values ('ticket.shochiku.schedule') returning id as date_run \gset
select is(public.commit_official_import_candidate_batch(
  :'date_run', 'ticket.shochiku.schedule', pg_temp.payload('synthetic-sale', 'c', 'plan-a',
    '[{"type":"sale_start","precision":"date","date":"2027-03-02"}]')), 1,
  'changed sale date reappears even with equal plan fingerprint');
select is((select review_status from public.official_import_candidates where run_id = :'date_run'),
  'blocked_for_identity_review', 'changed sale is still unbound');

insert into public.official_import_runs (source_id)
values ('ticket.shochiku.schedule') returning id as time_run \gset
select is(public.commit_official_import_candidate_batch(
  :'time_run', 'ticket.shochiku.schedule', pg_temp.payload('synthetic-sale', 'd', 'plan-a',
    '[{"type":"sale_start","precision":"datetime","at":"2027-03-01T10:00:00+09:00"}]')), 1,
  'date-to-time change reappears');

insert into public.official_import_runs (source_id)
values ('ticket.shochiku.schedule') returning id as plan_run \gset
select is(public.commit_official_import_candidate_batch(
  :'plan_run', 'ticket.shochiku.schedule', pg_temp.payload('synthetic-sale', 'e', 'plan-b',
    '[{"type":"sale_start","precision":"date","date":"2027-03-01"}]')), 1,
  'changed plan reappears even with same release proposal');

insert into public.official_import_runs (source_id)
values ('ticket.shochiku.schedule') returning id as unknown_run \gset
select is(public.commit_official_import_candidate_batch(
  :'unknown_run', 'ticket.shochiku.schedule', pg_temp.payload('unknown-sale', 'a', 'plan-unknown', '[]')), 1,
  'unknown sale can be staged');
select ok((select status = 'completed' and finished_at is not null
  from public.official_import_runs where id = :'unknown_run'),
  'batch commit completes the unknown sale run before review');
select id as unknown_id from public.official_import_candidates where run_id = :'unknown_run' \gset
call pg_temp.auth_as_user(:'creator_id');
select is((select review_status from public.review_official_import_candidate(:'unknown_id', 'rejected')),
  'rejected', 'creator may reject unknown sale');
call pg_temp.auth_as_admin();
set local role service_role;
insert into public.official_import_runs (source_id)
values ('ticket.shochiku.schedule') returning id as unknown_refresh \gset
select is(public.commit_official_import_candidate_batch(
  :'unknown_refresh', 'ticket.shochiku.schedule', pg_temp.payload('unknown-sale', 'b', 'plan-unknown', '[]')), 1,
  'absence of structured release facts fails open on page refresh');

insert into public.official_import_runs (source_id)
values ('different-source') returning id as other_source \gset
select is(public.commit_official_import_candidate_batch(
  :'other_source', 'different-source', pg_temp.payload('synthetic-sale', 'b', 'plan-a',
    '[{"type":"sale_start","precision":"date","date":"2027-03-01"}]')), 1,
  'rejection does not cross sources');

select * from finish();
rollback;
