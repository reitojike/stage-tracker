-- Issue #1142: catalog freshness signals for Events and TicketOpportunities.
--
-- Three signals share one read surface per target:
-- 1. 新着 (new): derived from the target's own `created_at` only. No schema
--    change is needed for it; it is listed here so the read surface is
--    complete.
-- 2. 更新 (updated): `content_changed_at`, the commit time of the last
--    transaction that changed the target's main content after it was
--    created. "Main content" mirrors the official-import diff judgment
--    (`event-candidate-planner.ts` / `ticket-opportunity-candidate-planner.ts`
--    `planFor`): for an Event its title, venue, source URL, memo, range and
--    the start/end/doors instants of its occurrences; for a TicketOpportunity
--    its display name, target scope, source URL, memo, parent Event, target
--    occurrence set and milestones. Cancellation and classification
--    (genre/groups) are deliberately outside it, exactly like the planner's
--    `action`. A content fingerprint is compared once per transaction, at
--    commit, by deferred constraint triggers, so the import RPC's
--    delete-and-reinsert of an identical child set is not a change.
-- 3. 出典・最終確認日 (source / last checked): `source_url` and
--    `last_checked_at`, written only by the service-role-only
--    `record_official_import_source_checks` RPC after a completed official
--    import run deterministically matched the target and found no planned
--    change. It therefore advances even when nothing changed (unchanged
--    candidates are not stored, see 20260923000500), and it means "the day
--    the catalog was compared with the official page", not "the day the
--    content changed".
--
-- Migration ordering: additive. Only new tables, functions, and triggers are
-- created; existing rows are not updated or deleted. The one-time baseline
-- below inserts a content fingerprint row per existing target, without
-- `content_changed_at`, so no existing target is marked 更新 by this
-- migration. Runtime code that reads the new tables must deploy after this
-- migration is applied.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;

create table public.event_freshness (
  event_id uuid primary key references public.events (id) on delete cascade,
  content_fingerprint text
    check (content_fingerprint is null or content_fingerprint ~ '^[0-9a-f]{32}$'),
  content_changed_at timestamptz,
  source_id text
    check (source_id is null or char_length(btrim(source_id)) between 1 and 128),
  source_url text
    check (
      source_url is null
      or (char_length(source_url) <= 2048 and source_url ~ '^https?://')
    ),
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (source_id is null and source_url is null and last_checked_at is null)
    or (source_id is not null and source_url is not null and last_checked_at is not null)
  )
);

create table public.ticket_opportunity_freshness (
  opportunity_id uuid primary key
    references public.ticket_opportunities (id) on delete cascade,
  content_fingerprint text
    check (content_fingerprint is null or content_fingerprint ~ '^[0-9a-f]{32}$'),
  content_changed_at timestamptz,
  source_id text
    check (source_id is null or char_length(btrim(source_id)) between 1 and 128),
  source_url text
    check (
      source_url is null
      or (char_length(source_url) <= 2048 and source_url ~ '^https?://')
    ),
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (source_id is null and source_url is null and last_checked_at is null)
    or (source_id is not null and source_url is not null and last_checked_at is not null)
  )
);

create function private.set_catalog_freshness_updated_at() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function private.set_catalog_freshness_updated_at()
  from public, anon, authenticated;

create trigger event_freshness_set_updated_at
  before update on public.event_freshness
  for each row
  execute function private.set_catalog_freshness_updated_at();

create trigger ticket_opportunity_freshness_set_updated_at
  before update on public.ticket_opportunity_freshness
  for each row
  execute function private.set_catalog_freshness_updated_at();

-- Fingerprints are session-independent: instants are epoch seconds and dates
-- use an explicit format, so TimeZone/DateStyle never change the value.
create function private.event_content_fingerprint(p_event_id uuid) returns text
language sql
stable
set search_path = ''
as $$
  select pg_catalog.md5(
    pg_catalog.jsonb_build_array(
      event.title,
      event.venue,
      event.source_url,
      event.memo,
      pg_catalog.to_char(event.starts_on, 'YYYY-MM-DD'),
      pg_catalog.to_char(event.ends_on, 'YYYY-MM-DD'),
      coalesce(
        (
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_array(
              extract(epoch from occurrence.starts_at),
              extract(epoch from occurrence.ends_at),
              extract(epoch from occurrence.doors_at)
            )
            order by occurrence.starts_at
          )
          from public.event_occurrences as occurrence
          where occurrence.event_id = event.id
        ),
        '[]'::jsonb
      )
    )::text
  )
  from public.events as event
  where event.id = p_event_id
$$;

create function private.ticket_opportunity_content_fingerprint(
  p_opportunity_id uuid
) returns text
language sql
stable
set search_path = ''
as $$
  select pg_catalog.md5(
    pg_catalog.jsonb_build_array(
      opportunity.display_name,
      opportunity.target_scope,
      opportunity.source_url,
      opportunity.memo,
      opportunity.event_id,
      coalesce(
        (
          select pg_catalog.jsonb_agg(target.occurrence_id order by target.occurrence_id)
          from public.ticket_opportunity_target_occurrences as target
          where target.opportunity_id = opportunity.id
        ),
        '[]'::jsonb
      ),
      coalesce(
        (
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_array(
              milestone.milestone_type,
              milestone.temporal_precision,
              pg_catalog.to_char(milestone.date_value, 'YYYY-MM-DD'),
              extract(epoch from milestone.at),
              extract(epoch from milestone.starts_at),
              extract(epoch from milestone.ends_at)
            )
            order by
              milestone.milestone_type,
              milestone.temporal_precision,
              milestone.date_value,
              milestone.at,
              milestone.starts_at,
              milestone.ends_at
          )
          from public.ticket_opportunity_milestones as milestone
          where milestone.opportunity_id = opportunity.id
        ),
        '[]'::jsonb
      )
    )::text
  )
  from public.ticket_opportunities as opportunity
  where opportunity.id = p_opportunity_id
$$;

revoke all on function private.event_content_fingerprint(uuid)
  from public, anon, authenticated;
revoke all on function private.ticket_opportunity_content_fingerprint(uuid)
  from public, anon, authenticated;

-- The first fingerprint of a target is its baseline (creation, or the
-- one-time backfill below) and never marks it 更新. A later commit whose
-- fingerprint differs records that commit's time as content_changed_at.
--
-- Concurrency: two transactions that change the same target (e.g. two
-- different occurrences of one Event) must not both compute a fingerprint
-- that misses the other's uncommitted change; the later committer would
-- then store a fingerprint that differs from the final content, and the
-- next no-op write would advance content_changed_at. The parent row locks
-- these writes already hold cannot serialize them (the occurrence
-- containment trigger's FOR SHARE on events and the FK checks' FOR KEY
-- SHARE on ticket_opportunities do not conflict with each other), and
-- upgrading them to a row lock here would deadlock two such transactions
-- (each waits for the other's FOR SHARE). So each refresh first takes a
-- transaction-scoped advisory lock per target. No other code path takes it,
-- it is acquired only here (normally at commit, by the deferred triggers),
-- and while waiting for it a transaction holds only the row locks its own
-- writes took; the holder then only reads and upserts that target's
-- freshness row, which no catalog write locks. A cycle remains possible only
-- among freshness locks themselves (two transactions refreshing several
-- targets in opposite orders), exactly as the upsert alone already allowed,
-- and PostgreSQL's deadlock detection aborts one of them. A waiter
-- computes the fingerprint in a statement that starts after the lock is
-- granted, so under READ COMMITTED it reads the holder's committed final
-- state (under REPEATABLE READ / SERIALIZABLE the upsert of a row the
-- holder changed fails with a serialization error instead of storing a
-- stale value). The advisory lock needs no target row, so a target that
-- was deleted (fingerprint is null) is locked and then skipped the same way.
create function private.refresh_event_freshness(p_event_id uuid) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fingerprint text;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('catalog-freshness:event:' || p_event_id::text, 0)
  );

  -- Computed only after the lock is granted (a new statement snapshot).
  v_fingerprint := private.event_content_fingerprint(p_event_id);
  if v_fingerprint is null then
    -- The Event no longer exists (deleted in this transaction, or by a
    -- transaction that committed while this one waited); its freshness row
    -- cascades away, so there is nothing to record.
    return;
  end if;

  insert into public.event_freshness as freshness (event_id, content_fingerprint)
  values (p_event_id, v_fingerprint)
  on conflict (event_id) do update
    set content_fingerprint = excluded.content_fingerprint,
        content_changed_at = case
          when freshness.content_fingerprint is null then freshness.content_changed_at
          else clock_timestamp()
        end
    where freshness.content_fingerprint is distinct from excluded.content_fingerprint;
end;
$$;

create function private.refresh_ticket_opportunity_freshness(
  p_opportunity_id uuid
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_fingerprint text;
begin
  -- Same per-target serialization as refresh_event_freshness (own key space).
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(
      'catalog-freshness:ticket-opportunity:' || p_opportunity_id::text,
      0
    )
  );

  -- Computed only after the lock is granted (a new statement snapshot).
  v_fingerprint := private.ticket_opportunity_content_fingerprint(p_opportunity_id);
  if v_fingerprint is null then
    -- The TicketOpportunity no longer exists; its freshness row cascades away.
    return;
  end if;

  insert into public.ticket_opportunity_freshness as freshness (
    opportunity_id,
    content_fingerprint
  )
  values (p_opportunity_id, v_fingerprint)
  on conflict (opportunity_id) do update
    set content_fingerprint = excluded.content_fingerprint,
        content_changed_at = case
          when freshness.content_fingerprint is null then freshness.content_changed_at
          else clock_timestamp()
        end
    where freshness.content_fingerprint is distinct from excluded.content_fingerprint;
end;
$$;

revoke all on function private.refresh_event_freshness(uuid)
  from public, anon, authenticated;
revoke all on function private.refresh_ticket_opportunity_freshness(uuid)
  from public, anon, authenticated;

create function private.refresh_event_freshness_from_event() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.refresh_event_freshness(new.id);
  return null;
end;
$$;

create function private.refresh_event_freshness_from_occurrence() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform private.refresh_event_freshness(old.event_id);
  else
    perform private.refresh_event_freshness(new.event_id);
  end if;
  return null;
end;
$$;

create function private.refresh_ticket_opportunity_freshness_from_opportunity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.refresh_ticket_opportunity_freshness(new.id);
  return null;
end;
$$;

create function private.refresh_ticket_opportunity_freshness_from_child()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform private.refresh_ticket_opportunity_freshness(old.opportunity_id);
  else
    perform private.refresh_ticket_opportunity_freshness(new.opportunity_id);
  end if;
  return null;
end;
$$;

revoke all on function private.refresh_event_freshness_from_event()
  from public, anon, authenticated;
revoke all on function private.refresh_event_freshness_from_occurrence()
  from public, anon, authenticated;
revoke all on function private.refresh_ticket_opportunity_freshness_from_opportunity()
  from public, anon, authenticated;
revoke all on function private.refresh_ticket_opportunity_freshness_from_child()
  from public, anon, authenticated;

-- Deferred to commit so a multi-statement write (import RPC, reschedule,
-- delete-and-reinsert of children) is judged once on its final state.
create constraint trigger events_refresh_freshness
  after insert or update of title, venue, source_url, memo, starts_on, ends_on
  on public.events
  deferrable initially deferred
  for each row
  execute function private.refresh_event_freshness_from_event();

create constraint trigger event_occurrences_refresh_freshness
  after insert or delete or update of starts_at, ends_at, doors_at
  on public.event_occurrences
  deferrable initially deferred
  for each row
  execute function private.refresh_event_freshness_from_occurrence();

create constraint trigger ticket_opportunities_refresh_freshness
  after insert or update of display_name, target_scope, source_url, memo, event_id
  on public.ticket_opportunities
  deferrable initially deferred
  for each row
  execute function private.refresh_ticket_opportunity_freshness_from_opportunity();

create constraint trigger ticket_opportunity_target_occurrences_refresh_freshness
  after insert or delete or update
  on public.ticket_opportunity_target_occurrences
  deferrable initially deferred
  for each row
  execute function private.refresh_ticket_opportunity_freshness_from_child();

create constraint trigger ticket_opportunity_milestones_refresh_freshness
  after insert or delete or update
  on public.ticket_opportunity_milestones
  deferrable initially deferred
  for each row
  execute function private.refresh_ticket_opportunity_freshness_from_child();

-- One-time baseline for existing targets (insert only; no existing row is
-- modified and no target is marked 更新).
insert into public.event_freshness (event_id, content_fingerprint)
select event.id, private.event_content_fingerprint(event.id)
from public.events as event;

insert into public.ticket_opportunity_freshness (opportunity_id, content_fingerprint)
select opportunity.id, private.ticket_opportunity_content_fingerprint(opportunity.id)
from public.ticket_opportunities as opportunity;

-- Record the official comparison result of a completed run. The worker sends
-- only deterministically matched targets whose plan was `unchanged`; the
-- database owns the timestamp (the run's finish time) and never moves a
-- target's last check backwards.
create function public.record_official_import_source_checks(
  p_run_id uuid,
  p_source_id text,
  p_checks jsonb
) returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_run public.official_import_runs;
  v_rows integer;
  v_count integer := 0;
begin
  if p_checks is null or jsonb_typeof(p_checks) <> 'array' then
    raise exception 'official import source checks must be a JSON array'
      using errcode = '22023';
  end if;

  select * into v_run
  from public.official_import_runs as run
  where run.id = p_run_id;

  if not found then
    raise exception 'official import run is missing'
      using errcode = '22023';
  end if;

  if v_run.source_id is distinct from p_source_id then
    raise exception 'official import run source does not match'
      using errcode = '22023';
  end if;

  if v_run.status <> 'completed' or v_run.finished_at is null then
    raise exception 'official import run is not completed'
      using errcode = '22023';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_checks) as element
    where jsonb_typeof(element) <> 'object'
      or element ->> 'candidate_kind' is null
      or element ->> 'candidate_kind' not in ('event', 'ticket_opportunity')
      or element ->> 'target_id' is null
      or element ->> 'canonical_url' is null
      or char_length(element ->> 'canonical_url') > 2048
      or element ->> 'canonical_url' !~ '^https?://'
  ) then
    raise exception 'official import source check is invalid'
      using errcode = '22023';
  end if;

  insert into public.event_freshness as freshness (
    event_id,
    source_id,
    source_url,
    last_checked_at
  )
  select distinct on (check_row.target_id)
    check_row.target_id,
    p_source_id,
    check_row.canonical_url,
    v_run.finished_at
  from jsonb_to_recordset(p_checks) as check_row(
    candidate_kind text,
    target_id uuid,
    canonical_url text
  )
  join public.events as event on event.id = check_row.target_id
  where check_row.candidate_kind = 'event'
  order by check_row.target_id, check_row.canonical_url
  on conflict (event_id) do update
    set source_id = excluded.source_id,
        source_url = excluded.source_url,
        last_checked_at = excluded.last_checked_at
    where freshness.last_checked_at is null
      or freshness.last_checked_at <= excluded.last_checked_at;

  get diagnostics v_rows = row_count;
  v_count := v_count + v_rows;

  insert into public.ticket_opportunity_freshness as freshness (
    opportunity_id,
    source_id,
    source_url,
    last_checked_at
  )
  select distinct on (check_row.target_id)
    check_row.target_id,
    p_source_id,
    check_row.canonical_url,
    v_run.finished_at
  from jsonb_to_recordset(p_checks) as check_row(
    candidate_kind text,
    target_id uuid,
    canonical_url text
  )
  join public.ticket_opportunities as opportunity
    on opportunity.id = check_row.target_id
  where check_row.candidate_kind = 'ticket_opportunity'
  order by check_row.target_id, check_row.canonical_url
  on conflict (opportunity_id) do update
    set source_id = excluded.source_id,
        source_url = excluded.source_url,
        last_checked_at = excluded.last_checked_at
    where freshness.last_checked_at is null
      or freshness.last_checked_at <= excluded.last_checked_at;

  get diagnostics v_rows = row_count;
  v_count := v_count + v_rows;

  return v_count;
end;
$$;

revoke execute on function public.record_official_import_source_checks(uuid, text, jsonb)
  from public, anon, authenticated;
grant execute on function public.record_official_import_source_checks(uuid, text, jsonb)
  to service_role;

-- Shared catalog read surface, mirroring events / ticket_opportunities:
-- authenticated users read every row, anon has no grant, and only
-- service_role (and the definer-owned triggers) write.
alter table public.event_freshness enable row level security;
alter table public.ticket_opportunity_freshness enable row level security;

revoke all on public.event_freshness from public, anon, authenticated;
revoke all on public.ticket_opportunity_freshness from public, anon, authenticated;

grant select, insert, update, delete on public.event_freshness to service_role;
grant select, insert, update, delete on public.ticket_opportunity_freshness to service_role;

grant select on public.event_freshness to authenticated;
grant select on public.ticket_opportunity_freshness to authenticated;

create policy event_freshness_select_authenticated
  on public.event_freshness
  for select
  to authenticated
  using (true);

create policy ticket_opportunity_freshness_select_authenticated
  on public.ticket_opportunity_freshness
  for select
  to authenticated
  using (true);

comment on column public.event_freshness.content_changed_at is
  'Commit time of the last post-creation change to the Event main content (planner diff fields). NULL means unchanged since creation or since the 2026-12-20 baseline.';
comment on column public.event_freshness.last_checked_at is
  'Finish time of the latest completed official import run that compared this Event with its official page. Advances even when nothing changed; it is not a content change time.';
comment on column public.ticket_opportunity_freshness.content_changed_at is
  'Commit time of the last post-creation change to the TicketOpportunity main content (planner diff fields). NULL means unchanged since creation or since the 2026-12-20 baseline.';
comment on column public.ticket_opportunity_freshness.last_checked_at is
  'Finish time of the latest completed official import run that compared this TicketOpportunity with its official page. Advances even when nothing changed; it is not a content change time.';
