-- Issue #1142: catalog freshness signals.
--
-- pgTAP runs in one transaction, so the deferred freshness triggers are
-- flushed explicitly with SET CONSTRAINTS ... IMMEDIATE to model a commit.
\ir helpers/auth.psql

begin;
create extension if not exists pgtap with schema extensions;
select plan(24);

create procedure pg_temp.flush_freshness()
language plpgsql
as $$
begin
  set constraints
    public.events_refresh_freshness,
    public.event_occurrences_refresh_freshness,
    public.ticket_opportunities_refresh_freshness,
    public.ticket_opportunity_target_occurrences_refresh_freshness,
    public.ticket_opportunity_milestones_refresh_freshness
    immediate;
  set constraints
    public.events_refresh_freshness,
    public.event_occurrences_refresh_freshness,
    public.ticket_opportunities_refresh_freshness,
    public.ticket_opportunity_target_occurrences_refresh_freshness,
    public.ticket_opportunity_milestones_refresh_freshness
    deferred;
end;
$$;

select pg_temp.create_test_user() as owner_id \gset
select pg_temp.create_test_user() as reader_id \gset

-- Creation is the baseline: a new target is not marked 更新.
insert into public.events (owner_id, title, starts_on, ends_on)
values (:'owner_id', 'freshness fixture', '2027-03-01', '2027-03-02')
returning id as event_id \gset
insert into public.event_occurrences (event_id, starts_at)
values (:'event_id', '2027-03-01T18:00:00+09:00')
returning id as occurrence_id \gset
insert into public.ticket_opportunities (event_id, target_scope, display_name, source_key)
values (:'event_id', 'event_wide', 'freshness opportunity', 'freshness-fixture-1')
returning id as opportunity_id \gset
insert into public.ticket_opportunity_milestones
  (opportunity_id, milestone_type, temporal_precision, date_value)
values (:'opportunity_id', 'application_open', 'date', '2027-01-10');
call pg_temp.flush_freshness();

select ok(
  (select content_fingerprint is not null and content_changed_at is null
   from public.event_freshness where event_id = :'event_id'),
  'a created Event gets a baseline fingerprint without content_changed_at'
);
select ok(
  (select content_fingerprint is not null and content_changed_at is null
   from public.ticket_opportunity_freshness where opportunity_id = :'opportunity_id'),
  'a created TicketOpportunity gets a baseline fingerprint without content_changed_at'
);

-- Concurrent refreshes of one target are serialized by a per-target
-- transaction-scoped advisory lock taken before the fingerprint is computed.
-- pgTAP cannot run two sessions, so this checks that the refresh holds the
-- lock for each target it refreshed.
select ok(
  exists (
    select 1 from pg_catalog.pg_locks as lock
    where lock.locktype = 'advisory'
      and lock.pid = pg_catalog.pg_backend_pid()
      and lock.granted
      and lock.objsubid = 1
      and ((lock.classid::bigint << 32) | lock.objid::bigint)
        = pg_catalog.hashtextextended('catalog-freshness:event:' || :'event_id', 0)
  ),
  'the Event refresh holds its per-target freshness lock'
);
select ok(
  exists (
    select 1 from pg_catalog.pg_locks as lock
    where lock.locktype = 'advisory'
      and lock.pid = pg_catalog.pg_backend_pid()
      and lock.granted
      and lock.objsubid = 1
      and ((lock.classid::bigint << 32) | lock.objid::bigint)
        = pg_catalog.hashtextextended(
          'catalog-freshness:ticket-opportunity:' || :'opportunity_id',
          0
        )
  ),
  'the TicketOpportunity refresh holds its per-target freshness lock'
);

-- Outside the planner diff fields: cancellation is not 更新.
update public.events set canceled_at = now() where id = :'event_id';
call pg_temp.flush_freshness();
select ok(
  (select content_changed_at is null from public.event_freshness where event_id = :'event_id'),
  'Event cancellation is not a main-content change'
);
update public.events set canceled_at = null where id = :'event_id';

-- Rewriting identical values is not a change.
update public.events set title = 'freshness fixture' where id = :'event_id';
call pg_temp.flush_freshness();
select ok(
  (select content_changed_at is null from public.event_freshness where event_id = :'event_id'),
  'rewriting an identical Event title is not a change'
);

-- Main-content changes mark the target.
update public.events set title = 'freshness fixture (changed)' where id = :'event_id';
call pg_temp.flush_freshness();
select ok(
  (select content_changed_at is not null from public.event_freshness where event_id = :'event_id'),
  'an Event title change records content_changed_at'
);

select pg_temp.create_test_user() as other_owner_id \gset
insert into public.events (owner_id, title, starts_on, ends_on)
values (:'other_owner_id', 'occurrence fixture', '2027-04-01', '2027-04-02')
returning id as second_event_id \gset
call pg_temp.flush_freshness();
insert into public.event_occurrences (event_id, starts_at)
values (:'second_event_id', '2027-04-01T13:00:00+09:00');
call pg_temp.flush_freshness();
select ok(
  (select content_changed_at is not null from public.event_freshness where event_id = :'second_event_id'),
  'a later added occurrence marks its Event as changed'
);

insert into public.events (owner_id, title, starts_on, ends_on)
values (:'other_owner_id', 'doors fixture', '2027-05-01', '2027-05-01')
returning id as third_event_id \gset
insert into public.event_occurrences (event_id, starts_at)
values (:'third_event_id', '2027-05-01T18:00:00+09:00')
returning id as third_occurrence_id \gset
call pg_temp.flush_freshness();
update public.event_occurrences
set ends_at = '2027-05-01T21:00:00+09:00'
where id = :'third_occurrence_id';
call pg_temp.flush_freshness();
select ok(
  (select content_changed_at is not null from public.event_freshness where event_id = :'third_event_id'),
  'an occurrence end-time fix marks its Event as changed'
);

-- The import RPC replaces children wholesale. An identical replacement is
-- not a change; a different milestone is.
delete from public.ticket_opportunity_milestones where opportunity_id = :'opportunity_id';
insert into public.ticket_opportunity_milestones
  (opportunity_id, milestone_type, temporal_precision, date_value)
values (:'opportunity_id', 'application_open', 'date', '2027-01-10');
update public.ticket_opportunities
set display_name = 'freshness opportunity'
where id = :'opportunity_id';
call pg_temp.flush_freshness();
select ok(
  (select content_changed_at is null
   from public.ticket_opportunity_freshness where opportunity_id = :'opportunity_id'),
  'an identical delete-and-reinsert of milestones is not a change'
);

delete from public.ticket_opportunity_milestones where opportunity_id = :'opportunity_id';
insert into public.ticket_opportunity_milestones
  (opportunity_id, milestone_type, temporal_precision, date_value)
values (:'opportunity_id', 'application_open', 'date', '2027-01-11');
call pg_temp.flush_freshness();
select ok(
  (select content_changed_at is not null
   from public.ticket_opportunity_freshness where opportunity_id = :'opportunity_id'),
  'a changed milestone date marks the TicketOpportunity as changed'
);

insert into public.ticket_opportunities (event_id, target_scope, display_name, source_key)
values (:'event_id', 'selected_occurrences', 'target fixture', 'freshness-fixture-2')
returning id as target_opportunity_id \gset
insert into public.ticket_opportunity_target_occurrences (opportunity_id, occurrence_id)
values (:'target_opportunity_id', :'occurrence_id');
call pg_temp.flush_freshness();
select ok(
  (select content_changed_at is null
   from public.ticket_opportunity_freshness where opportunity_id = :'target_opportunity_id'),
  'targets inserted with their opportunity are part of the baseline'
);
update public.ticket_opportunities
set memo = 'changed memo'
where id = :'target_opportunity_id';
call pg_temp.flush_freshness();
select ok(
  (select content_changed_at is not null
   from public.ticket_opportunity_freshness where opportunity_id = :'target_opportunity_id'),
  'a TicketOpportunity memo change records content_changed_at'
);

-- Source checks: service-role only, completed run only, never backwards.
insert into public.official_import_runs (source_id)
values ('freshness-source') returning id as running_run \gset

set local role service_role;
select throws_ok(
  format(
    $$ select public.record_official_import_source_checks(%L, 'freshness-source', '[]'::jsonb) $$,
    :'running_run'
  ),
  '22023',
  'official import run is not completed',
  'source checks require a completed run'
);
select is(
  public.commit_official_import_candidate_batch(:'running_run', 'freshness-source', '[]'::jsonb),
  0,
  'an unchanged scan completes with no staged candidate'
);
select throws_ok(
  format(
    $$ select public.record_official_import_source_checks(%L, 'other-source', '[]'::jsonb) $$,
    :'running_run'
  ),
  '22023',
  'official import run source does not match',
  'source checks require the run source'
);
select throws_ok(
  format(
    $$ select public.record_official_import_source_checks(%L, 'freshness-source',
       '[{"candidate_kind":"event","target_id":"%s","canonical_url":"javascript:alert(1)"}]'::jsonb) $$,
    :'running_run', :'event_id'
  ),
  '22023',
  'official import source check is invalid',
  'source checks reject a non-HTTP source URL'
);
select is(
  public.record_official_import_source_checks(
    :'running_run',
    'freshness-source',
    jsonb_build_array(
      jsonb_build_object(
        'candidate_kind', 'event',
        'target_id', :'event_id',
        'canonical_url', 'https://official.example/event/1'
      ),
      jsonb_build_object(
        'candidate_kind', 'ticket_opportunity',
        'target_id', :'opportunity_id',
        'canonical_url', 'https://official.example/ticket/1'
      ),
      jsonb_build_object(
        'candidate_kind', 'event',
        'target_id', gen_random_uuid(),
        'canonical_url', 'https://official.example/event/missing'
      )
    )
  ),
  2,
  'existing matched targets record their check; a missing target is skipped'
);
call pg_temp.auth_as_admin();

select ok(
  (select freshness.last_checked_at = run.finished_at
     and freshness.source_url = 'https://official.example/event/1'
     and freshness.source_id = 'freshness-source'
   from public.event_freshness as freshness
   cross join public.official_import_runs as run
   where freshness.event_id = :'event_id' and run.id = :'running_run'),
  'the Event last check is the completed run finish time with its official URL'
);
select ok(
  (select content_changed_at is not null
   from public.event_freshness where event_id = :'event_id'),
  'recording a check keeps the content change time'
);

-- An older run recorded late never moves the check backwards.
update public.event_freshness
set last_checked_at = (select finished_at from public.official_import_runs where id = :'running_run')
  + interval '1 day'
where event_id = :'event_id';
set local role service_role;
select is(
  public.record_official_import_source_checks(
    :'running_run',
    'freshness-source',
    jsonb_build_array(jsonb_build_object(
      'candidate_kind', 'event',
      'target_id', :'event_id',
      'canonical_url', 'https://official.example/event/older'
    ))
  ),
  0,
  'an older run does not overwrite a newer check'
);
call pg_temp.auth_as_admin();

-- Read boundary: authenticated reads the shared catalog surface; anon and
-- authenticated cannot call the writer RPC.
call pg_temp.auth_as_user(:'reader_id');
select is(
  (select count(*) from public.event_freshness where event_id = :'event_id'),
  1::bigint,
  'authenticated users read Event freshness'
);
select throws_ok(
  format(
    $$ select public.record_official_import_source_checks(%L, 'freshness-source', '[]'::jsonb) $$,
    :'running_run'
  ),
  '42501',
  null,
  'authenticated users cannot record source checks'
);
call pg_temp.auth_as_anon();
select throws_ok(
  $$ select 1 from public.ticket_opportunity_freshness limit 1 $$,
  '42501',
  null,
  'anon cannot read TicketOpportunity freshness'
);
call pg_temp.auth_as_admin();

select * from finish();
rollback;
