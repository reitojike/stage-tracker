-- Issue #1166: a reviewer confirms the merge target of an Event candidate held
-- for identity review; the candidate's source key becomes an alias of the
-- target Event. Client roles cannot read or write aliases directly.
\ir helpers/auth.psql

begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

-- 1-4. Privilege boundary.
select ok(
  not has_table_privilege('anon', 'public.event_source_key_aliases', 'SELECT'),
  'anon cannot read aliases'
);
select ok(
  not has_table_privilege('authenticated', 'public.event_source_key_aliases', 'INSERT'),
  'authenticated cannot write aliases directly'
);
select ok(
  not has_function_privilege('anon', 'public.confirm_official_import_event_merge(uuid, uuid)', 'EXECUTE'),
  'anon cannot confirm a merge'
);
select ok(
  has_function_privilege('authenticated', 'public.confirm_official_import_event_merge(uuid, uuid)', 'EXECUTE'),
  'authenticated may call the guarded merge RPC'
);

select pg_temp.create_test_user() as creator_id \gset
select pg_temp.create_test_user() as outsider_id \gset
select pg_temp.create_test_user() as other_creator_id \gset
insert into public.catalog_creators (user_id) values (:'creator_id'), (:'other_creator_id');

create function pg_temp.event_candidate(
  p_source_key text,
  p_deterministic text,
  p_semantic text,
  p_review text
) returns jsonb
language sql
as $$
  select jsonb_build_array(jsonb_build_object(
    'candidate_kind', 'event',
    'canonical_url', 'https://official.example/news/' || p_source_key,
    'official_external_id', p_source_key,
    'observed_at', '2026-12-22T00:00:00Z',
    'content_hash', repeat('c', 64),
    'proposal_version', 'event.v1',
    'proposal', jsonb_build_object('sourceKey', p_source_key, 'title', 'fixture'),
    'evidence_locator', '{}'::jsonb,
    'deterministic_match_status', p_deterministic,
    'semantic_match_status', p_semantic,
    'plan_summary', jsonb_build_object('action', 'create'),
    'plan_fingerprint', 'plan-' || p_source_key,
    'review_status', p_review
  ));
$$;

set local role service_role;
insert into public.events (owner_id, source_key, title, venue, starts_on, ends_on)
values (:'creator_id', 'bitfan:sayostay:legend', '良イ音シヲ！LEGEND SONGS 2026',
        'KANDA SQUARE HALL', '2026-12-29', '2026-12-29')
returning id as target_id \gset
insert into public.events (owner_id, source_key, title, venue, starts_on, ends_on)
values (:'creator_id', 'tribe:other:1', '別公演', 'KANDA SQUARE HALL', '2026-12-29', '2026-12-29')
returning id as other_id \gset
insert into public.events (owner_id, source_key, title, starts_on, ends_on, canceled_at)
values (:'creator_id', 'tribe:other:2', '中止公演', '2026-12-29', '2026-12-29', now())
returning id as canceled_id \gset

insert into public.official_import_runs (source_id)
values ('event.meme-tokyo.calendar') returning id as held_run \gset
select is(
  public.commit_official_import_candidate_batch(
    :'held_run', 'event.meme-tokyo.calendar',
    pg_temp.event_candidate('skiyaki:meme:legend', 'unresolved', 'low_confidence',
                            'blocked_for_identity_review')
  ), 1, 'identity-held Event candidate is staged'
);
select id as held_id from public.official_import_candidates where run_id = :'held_run' \gset

insert into public.official_import_runs (source_id)
values ('event.cynhn.calendar') returning id as resolved_run \gset
select is(
  public.commit_official_import_candidate_batch(
    :'resolved_run', 'event.cynhn.calendar',
    pg_temp.event_candidate('skiyaki:cynhn:new', 'unmatched', 'not_used', 'pending')
  ), 1, 'deterministically planned Event candidate is staged'
);
select id as resolved_id from public.official_import_candidates where run_id = :'resolved_run' \gset

-- 7. Only designated catalog creators may confirm.
call pg_temp.auth_as_user(:'outsider_id');
select throws_ok(
  format('select public.confirm_official_import_event_merge(%L, %L)', :'held_id', :'target_id'),
  '42501', null, 'non-creator cannot confirm a merge'
);

-- 8-9. A creator records the alias; the candidate review state is untouched.
call pg_temp.auth_as_user(:'creator_id');
select is(
  (select event_id from public.confirm_official_import_event_merge(:'held_id', :'target_id')),
  :'target_id'::uuid, 'creator confirms the merge target'
);
select lives_ok(
  format('select public.confirm_official_import_event_merge(%L, %L)', :'held_id', :'target_id'),
  'repeating the same confirmation is idempotent'
);

-- 10. One source key never points at two Events.
select throws_ok(
  format('select public.confirm_official_import_event_merge(%L, %L)', :'held_id', :'other_id'),
  '22023', null, 'an alias cannot be moved to another Event'
);

-- 11. A deterministically planned candidate is not a merge subject.
select throws_ok(
  format('select public.confirm_official_import_event_merge(%L, %L)', :'resolved_id', :'target_id'),
  '22023', null, 'a candidate outside identity review cannot be merged'
);

-- 12. A canceled Event is not a merge target.
call pg_temp.auth_as_admin();
insert into public.official_import_runs (source_id)
values ('event.arcana-project.calendar') returning id as second_run \gset
select public.commit_official_import_candidate_batch(
  :'second_run', 'event.arcana-project.calendar',
  pg_temp.event_candidate('skiyaki:arcana:legend', 'ambiguous', 'low_confidence',
                          'blocked_for_identity_review')
);
select id as second_id from public.official_import_candidates where run_id = :'second_run' \gset
call pg_temp.auth_as_user(:'creator_id');
select throws_ok(
  format('select public.confirm_official_import_event_merge(%L, %L)', :'second_id', :'canceled_id'),
  '22023', null, 'a canceled Event cannot be a merge target'
);

-- 13-15. Another designated catalog creator passes the catalog_creators gate
-- but cannot merge into an active Event owned by someone else. The candidate
-- is still held, the target is active, does not own the candidate's source
-- key, and no alias exists yet, so only the owner check rejects the call.
call pg_temp.auth_as_admin();
select ok(
  exists (select 1 from public.catalog_creators where user_id = :'other_creator_id'),
  'the other reviewer is a designated catalog creator'
);
call pg_temp.auth_as_user(:'other_creator_id');
select throws_ok(
  format('select public.confirm_official_import_event_merge(%L, %L)', :'second_id', :'target_id'),
  '22023', 'selected Event is not owned by the reviewer',
  'a creator cannot merge into an Event owned by another creator'
);
call pg_temp.auth_as_admin();
select is(
  (select count(*) from public.event_source_key_aliases where source_key = 'skiyaki:arcana:legend'),
  0::bigint, 'a rejected merge into another creator''s Event records no alias'
);

select is(
  (select event_id from public.event_source_key_aliases where source_key = 'skiyaki:meme:legend'),
  :'target_id'::uuid, 'alias resolves the merge source key to the target'
);
select is(
  (select review_status from public.official_import_candidates where id = :'held_id'),
  'blocked_for_identity_review', 'confirmation does not approve the held candidate'
);

select * from finish();
rollback;
