-- Issue #1166: one performance published by several official routes is kept
-- as one Event. events.source_key holds only one official identity, so the
-- other routes' source keys are kept here as aliases that resolve to the
-- merge target Event. Planning reads an alias only after no active Event owns
-- the source key itself.
--
-- A reviewer records an alias by confirming the merge target of an Event
-- candidate that is held for identity review. The confirmation does not
-- approve or apply that candidate: the next import run plans the source key
-- against the target through the alias, and that new candidate is reviewed
-- and applied through the existing guarded path.
--
-- Migration ordering: additive. A new table and a new RPC only; no existing
-- table, function, trigger, grant or reader changes.

create table public.event_source_key_aliases (
  source_key text primary key
    check (length(btrim(source_key)) > 0 and length(source_key) <= 512),
  event_id uuid not null references public.events (id) on delete cascade,
  source_id text,
  -- The candidate is history only; superseded candidates are deleted.
  candidate_id uuid,
  reviewer uuid references auth.users (id),
  created_at timestamptz not null default now()
);

create index event_source_key_aliases_event_id_idx
  on public.event_source_key_aliases (event_id);

alter table public.event_source_key_aliases enable row level security;
revoke all on public.event_source_key_aliases from public, anon, authenticated;
grant select, insert on public.event_source_key_aliases to service_role;

create function public.confirm_official_import_event_merge(
  p_candidate_id uuid,
  p_event_id uuid
) returns public.event_source_key_aliases
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_candidate public.official_import_candidates;
  v_source_key text;
  v_target public.events;
  v_alias public.event_source_key_aliases;
begin
  if v_actor is null or not exists (
    select 1 from public.catalog_creators where user_id = v_actor
  ) then
    raise exception 'review is restricted to designated catalog creators'
      using errcode = '42501';
  end if;

  -- Only an Event candidate held for identity review (it was not resolved
  -- by source_key or by the automatic venue + start-time rule) may be merged.
  select candidate.* into v_candidate
  from public.official_import_candidates as candidate
  join public.official_import_runs as run on run.id = candidate.run_id
  where candidate.id = p_candidate_id
    and candidate.candidate_kind = 'event'
    and candidate.review_status in ('pending', 'blocked_for_identity_review')
    and candidate.apply_status = 'not_started'
    and (
      candidate.deterministic_match_status = 'ambiguous'
      or candidate.semantic_match_status <> 'not_used'
    )
    and run.status = 'completed'
  for update of candidate;
  if found then
    v_source_key := nullif(btrim(v_candidate.proposal ->> 'sourceKey'), '');
  end if;
  if v_source_key is null then
    raise exception 'Event candidate is missing or not held for identity review'
      using errcode = '22023';
  end if;

  select event.* into v_target
  from public.events as event
  where event.id = p_event_id and event.canceled_at is null
  for key share;
  if not found then
    raise exception 'selected Event is unavailable'
      using errcode = '22023';
  end if;
  if v_target.owner_id is distinct from v_actor then
    raise exception 'selected Event is not owned by the reviewer'
      using errcode = '22023';
  end if;
  if v_target.source_key is not distinct from v_source_key then
    raise exception 'selected Event already owns this source key'
      using errcode = '22023';
  end if;
  -- An active Event that owns the source key itself is resolved first; an
  -- alias for the same key would never be read.
  if exists (
    select 1 from public.events as event
    where event.source_key = v_source_key and event.canceled_at is null
  ) then
    raise exception 'source key already belongs to an active Event'
      using errcode = '22023';
  end if;

  insert into public.event_source_key_aliases (
    source_key, event_id, source_id, candidate_id, reviewer
  ) values (
    v_source_key, p_event_id, v_candidate.source_id, p_candidate_id, v_actor
  ) on conflict (source_key) do nothing;

  select alias.* into v_alias
  from public.event_source_key_aliases as alias
  where alias.source_key = v_source_key
  for update;
  if v_alias.event_id is distinct from p_event_id then
    raise exception 'source key is already merged into another Event'
      using errcode = '22023';
  end if;
  return v_alias;
end;
$$;

revoke execute on function public.confirm_official_import_event_merge(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.confirm_official_import_event_merge(uuid, uuid)
  to authenticated;
