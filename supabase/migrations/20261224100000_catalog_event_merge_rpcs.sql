-- Issue #1166 (stage 4, unit U2): dedicated operator-only merge of existing
-- duplicate Events.
--
-- One performance can exist as several active Events created by different
-- official routes. The existing review path (confirm_official_import_event_merge)
-- only records an alias for an Event candidate held for identity review, so it
-- cannot merge two Events that already exist. These RPCs merge the sources of
-- one cluster into its target in one call = one transaction:
--
-- - plan_catalog_event_merge (stable, read-only) runs every check and returns
--   the plan without writing.
-- - apply_catalog_event_merge locks the Events and their occurrences, re-runs
--   the same checks with the same code (private.catalog_event_merge_plan) in the same transaction,
--   applies the plan, and returns the result together with a rollback record.
--
-- Merge shape (Spec 005 EV-027, EV-011, EV-015):
-- - The target keeps its rows. Source occurrences are not moved (EV-011): only
--   active source occurrences whose start instant the target does not have are
--   copied to the target as new rows, and the target range is widened to cover
--   every source range and the copied starts (EV-006: a range is product data
--   of its own, so source dates without an occurrence are kept).
-- - Source groups are added to the target (union). genre stays the target's.
-- - Each source is canceled and marked with merged_into_event_id = target
--   (20261224030000_events_merged_into_event_id.sql). Its source_key, title and
--   child rows are kept.
-- - Each source's source_key becomes an alias of the target in
--   event_source_key_aliases, so the import planner resolves it to the target
--   once the source is canceled. Aliases that pointed at a source (a chain),
--   and Events that were merged into a source, are re-pointed to the target.
--
-- Checks (any violation raises and rolls the whole call back): every Event
-- exists; the target is active and not merged; every Event has a source_key
-- (manually registered Events are not merged); every Event has the same owner;
-- p_expected matches the current source_key, title, range, group keys and
-- active occurrence start instants of every Event; no source key is an alias
-- of another Event; sources have no ticket opportunities, ticket Event bindings
-- or ticket target occurrences (fail-closed). A cluster that is already fully
-- merged into the target returns status `already_merged` and writes nothing;
-- a partially merged or otherwise changed cluster raises instead of repairing.
--
-- p_expected shape (unknown keys are rejected):
--   {
--     "target":  { "sourceKey", "title", "startsOn", "endsOn",
--                  "groups": [group key, ...],
--                  "occurrenceStarts": [ISO 8601 instant with offset, ...] },
--     "sources": [ { "eventId", <same keys as target> }, ... ]
--   }
-- `sources` lists every element of p_sources exactly once.
--
-- Privileges: service_role only. anon / authenticated (including catalog
-- creators and Event owners) cannot execute either RPC. The role boundary is
-- the EXECUTE grant, as for record_official_import_source_checks; the actor is
-- checked explicitly and recorded as the alias reviewer.
--
-- Migration ordering: additive. New functions only; no existing table,
-- function, trigger, grant, view or reader changes.

begin;
set local lock_timeout = '10s';

create function private.catalog_event_merge_group_keys(p_event_id uuid)
returns text[]
language sql
stable
set search_path = ''
as $$
  select coalesce(array_agg(grp.key order by grp.key), '{}'::text[])
  from public.event_groups as event_group
  join public.groups as grp on grp.id = event_group.group_id
  where event_group.event_id = p_event_id
$$;

create function private.catalog_event_merge_active_starts(p_event_id uuid)
returns timestamptz[]
language sql
stable
set search_path = ''
as $$
  select coalesce(
    array_agg(occurrence.starts_at order by occurrence.starts_at),
    '{}'::timestamptz[]
  )
  from public.event_occurrences as occurrence
  where occurrence.event_id = p_event_id
    and occurrence.canceled_at is null
$$;

-- Returns the first field of p_expect that does not match p_event, or null.
-- p_extra_keys lists keys allowed besides the compared ones (eventId).
create function private.catalog_event_merge_expect_mismatch(
  p_event public.events,
  p_expect jsonb,
  p_extra_keys text[]
) returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_instant_pattern constant text :=
    '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]+)?)?(Z|[+-][0-9]{2}:[0-9]{2})$';
begin
  if jsonb_typeof(p_expect) is distinct from 'object' then
    return 'expect';
  end if;
  if (
    select array_agg(key order by key) from jsonb_object_keys(p_expect) as key
  ) is distinct from (
    select array_agg(key order by key)
    from unnest(
      array['endsOn', 'groups', 'occurrenceStarts', 'sourceKey', 'startsOn', 'title']
        || p_extra_keys
    ) as key
  ) then
    return 'keys';
  end if;

  if jsonb_typeof(p_expect -> 'sourceKey') is distinct from 'string'
    or (p_expect ->> 'sourceKey') is distinct from p_event.source_key then
    return 'sourceKey';
  end if;
  if jsonb_typeof(p_expect -> 'title') is distinct from 'string'
    or (p_expect ->> 'title') is distinct from p_event.title then
    return 'title';
  end if;
  if jsonb_typeof(p_expect -> 'startsOn') is distinct from 'string'
    or (p_expect ->> 'startsOn')
      is distinct from pg_catalog.to_char(p_event.starts_on, 'YYYY-MM-DD') then
    return 'startsOn';
  end if;
  if jsonb_typeof(p_expect -> 'endsOn') is distinct from 'string'
    or (p_expect ->> 'endsOn')
      is distinct from pg_catalog.to_char(p_event.ends_on, 'YYYY-MM-DD') then
    return 'endsOn';
  end if;

  -- Shape checks are separate IFs so a later expression never runs on a value
  -- of the wrong JSON type.
  if jsonb_typeof(p_expect -> 'groups') is distinct from 'array' then
    return 'groups';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_expect -> 'groups') as element
    where jsonb_typeof(element) <> 'string'
  ) then
    return 'groups';
  end if;
  if (
    select coalesce(array_agg(distinct key order by key), '{}'::text[])
    from jsonb_array_elements_text(p_expect -> 'groups') as key
  ) is distinct from private.catalog_event_merge_group_keys(p_event.id) then
    return 'groups';
  end if;

  -- Instants must carry an explicit offset so the comparison never depends on
  -- the session TimeZone; the pattern check also keeps the cast from raising.
  if jsonb_typeof(p_expect -> 'occurrenceStarts') is distinct from 'array' then
    return 'occurrenceStarts';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_expect -> 'occurrenceStarts') as element
    where jsonb_typeof(element) <> 'string'
  ) then
    return 'occurrenceStarts';
  end if;
  if exists (
    select 1 from jsonb_array_elements_text(p_expect -> 'occurrenceStarts') as instant
    where instant !~ v_instant_pattern
  ) then
    return 'occurrenceStarts';
  end if;
  if (
    select coalesce(
      array_agg(distinct instant::timestamptz order by instant::timestamptz),
      '{}'::timestamptz[]
    )
    from jsonb_array_elements_text(p_expect -> 'occurrenceStarts') as instant
  ) is distinct from private.catalog_event_merge_active_starts(p_event.id) then
    return 'occurrenceStarts';
  end if;

  return null;
end;
$$;

-- Shared by plan and apply: every check of the merge and the plan of its
-- writes. Never writes. apply calls it after locking the Events.
create function private.catalog_event_merge_plan(
  p_target uuid,
  p_sources uuid[],
  p_expected jsonb
) returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_target public.events;
  v_event public.events;
  v_expect jsonb;
  v_mismatch text;
  v_expected_valid boolean;
  v_source_count integer;
  v_fresh integer;
  v_merged integer;
  v_target_groups text[];
  v_union_groups text[];
  v_target_starts timestamptz[];
  v_union_starts timestamptz[];
  v_added_occurrences jsonb;
  v_added_groups text[];
  v_starts_on date;
  v_ends_on date;
  v_aliases jsonb;
  v_repointed_aliases jsonb;
  v_repointed_merged jsonb;
begin
  -- Input shape.
  v_source_count := coalesce(cardinality(p_sources), 0);
  if p_target is null
    or v_source_count = 0
    or array_position(p_sources, null) is not null
    or (select count(distinct source_id) from unnest(p_sources) as source_id)
      <> v_source_count
    or p_target = any(p_sources) then
    raise exception 'catalog Event merge input is invalid'
      using errcode = '22023',
        detail = 'a target and one or more distinct sources other than the target are required';
  end if;

  -- Shape checks are separate steps so a later expression never runs on a
  -- value of the wrong JSON type.
  v_expected_valid := jsonb_typeof(p_expected) is not distinct from 'object';
  if v_expected_valid then
    v_expected_valid := (
      select array_agg(key order by key) from jsonb_object_keys(p_expected) as key
    ) is not distinct from array['sources', 'target']
      and jsonb_typeof(p_expected -> 'target') is not distinct from 'object'
      and jsonb_typeof(p_expected -> 'sources') is not distinct from 'array';
  end if;
  if v_expected_valid then
    v_expected_valid := jsonb_array_length(p_expected -> 'sources') = v_source_count
      and not exists (
        select 1 from jsonb_array_elements(p_expected -> 'sources') as element
        where jsonb_typeof(element) <> 'object'
      );
  end if;
  if v_expected_valid then
    v_expected_valid := not exists (
      select 1 from jsonb_array_elements(p_expected -> 'sources') as element
      where jsonb_typeof(element -> 'eventId') is distinct from 'string'
    );
  end if;
  if v_expected_valid then
    v_expected_valid := not exists (
      select 1 from jsonb_array_elements(p_expected -> 'sources') as element
      where (element ->> 'eventId')
        !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    );
  end if;
  if v_expected_valid then
    v_expected_valid := (
      select array_agg(distinct (element ->> 'eventId')::uuid
                       order by (element ->> 'eventId')::uuid)
      from jsonb_array_elements(p_expected -> 'sources') as element
    ) is not distinct from (
      select array_agg(source_id order by source_id) from unnest(p_sources) as source_id
    );
  end if;
  if not v_expected_valid then
    raise exception 'catalog Event merge expectation is invalid'
      using errcode = '22023',
        detail = 'p_expected must be {"target": {...}, "sources": [{"eventId": ..., ...}]} covering every source once';
  end if;

  -- 1. Existence.
  if (
    select count(*) from public.events as event
    where event.id = p_target or event.id = any(p_sources)
  ) <> v_source_count + 1 then
    raise exception 'catalog Event merge Event is missing'
      using errcode = '22023';
  end if;
  select event.* into v_target from public.events as event where event.id = p_target;

  -- 2. State checks shared by every state of the cluster.
  if v_target.canceled_at is not null or v_target.merged_into_event_id is not null then
    raise exception 'merge target is canceled or already merged'
      using errcode = '22023';
  end if;
  if exists (
    select 1 from public.events as event
    where (event.id = p_target or event.id = any(p_sources))
      and event.source_key is null
  ) then
    raise exception 'manually registered Events cannot be merged'
      using errcode = '22023';
  end if;
  if exists (
    select 1 from public.events as event
    where event.id = any(p_sources)
      and event.owner_id is distinct from v_target.owner_id
  ) then
    raise exception 'merged Events must share one owner'
      using errcode = '22023';
  end if;
  if exists (
    select 1
    from public.events as event
    join public.event_source_key_aliases as alias
      on alias.source_key = event.source_key
    where event.id = any(p_sources)
      and alias.event_id <> p_target
  ) then
    raise exception 'merge source key is an alias of another Event'
      using errcode = '22023';
  end if;

  for v_event in
    select event.* from public.events as event
    where event.id = any(p_sources)
    order by event.id
  loop
    select element into v_expect
    from jsonb_array_elements(p_expected -> 'sources') as element
    where (element ->> 'eventId')::uuid = v_event.id;
    v_mismatch := private.catalog_event_merge_expect_mismatch(
      v_event, v_expect, array['eventId']
    );
    if v_mismatch is not null then
      raise exception 'catalog Event merge expectation does not match the current Event'
        using errcode = '22023',
          detail = format('event %s, field %s', v_event.id, v_mismatch);
    end if;
  end loop;

  -- Cluster state (3.5): every source untouched, or every source merged.
  select
    count(*) filter (
      where event.canceled_at is null and event.merged_into_event_id is null
    ),
    count(*) filter (
      where event.canceled_at is not null
        and event.merged_into_event_id = p_target
        and exists (
          select 1 from public.event_source_key_aliases as alias
          where alias.source_key = event.source_key
            and alias.event_id = p_target
        )
    )
  into v_fresh, v_merged
  from public.events as event
  where event.id = any(p_sources);

  v_target_groups := private.catalog_event_merge_group_keys(p_target);
  v_target_starts := private.catalog_event_merge_active_starts(p_target);

  if v_merged = v_source_count then
    -- Already merged: the target still owns its key and holds every expected
    -- group and occurrence start. Anything less is a changed cluster. The
    -- source expectations were validated above; the target's groups are
    -- checked here because its other fields may change after the merge.
    if jsonb_typeof(p_expected #> '{target,groups}') is distinct from 'array'
      or (p_expected #>> '{target,sourceKey}') is distinct from v_target.source_key then
      raise exception 'catalog Event merge is partially applied'
        using errcode = '22023',
          detail = 'the sources are merged but the target no longer matches the merge';
    end if;
    v_union_groups := (
      select coalesce(array_agg(distinct key order by key), '{}'::text[])
      from (
        select jsonb_array_elements_text(p_expected #> '{target,groups}') as key
        union all
        select jsonb_array_elements_text(element -> 'groups')
        from jsonb_array_elements(p_expected -> 'sources') as element
      ) as expected_group
    );
    v_union_starts := (
      select coalesce(array_agg(distinct instant order by instant), '{}'::timestamptz[])
      from (
        select private.catalog_event_merge_active_starts(source_id) as starts
        from unnest(p_sources) as source_id
      ) as source_starts
      cross join lateral unnest(source_starts.starts) as instant
    );
    if not (v_union_groups <@ v_target_groups)
      or not (v_union_starts <@ v_target_starts) then
      raise exception 'catalog Event merge is partially applied'
        using errcode = '22023',
          detail = 'the sources are merged but the target no longer matches the merge';
    end if;
    return jsonb_build_object(
      'status', 'already_merged',
      'targetId', p_target,
      'sourceIds', to_jsonb(p_sources),
      'resultGroups', to_jsonb(v_target_groups),
      'occurrenceCount', cardinality(v_target_starts)
    );
  end if;

  if v_fresh <> v_source_count then
    raise exception 'catalog Event merge is partially applied'
      using errcode = '22023',
        detail = 'some sources are canceled, merged or aliased while others are not';
  end if;

  -- Fresh cluster: the target must match its expectation as well.
  v_mismatch := private.catalog_event_merge_expect_mismatch(
    v_target, p_expected -> 'target', '{}'::text[]
  );
  if v_mismatch is not null then
    raise exception 'catalog Event merge expectation does not match the current Event'
      using errcode = '22023',
        detail = format('event %s, field %s', p_target, v_mismatch);
  end if;

  -- Downstream state that a cancellation would leave behind under a source
  -- (EV-015). How to move it is a separate decision, so stop here.
  if exists (
    select 1 from public.ticket_opportunities as opportunity
    where opportunity.event_id = any(p_sources)
  ) then
    raise exception 'merge source has downstream references'
      using errcode = '22023', detail = 'ticket_opportunities';
  end if;
  if exists (
    select 1 from public.official_import_ticket_event_bindings as binding
    where binding.event_id = any(p_sources)
  ) then
    raise exception 'merge source has downstream references'
      using errcode = '22023', detail = 'official_import_ticket_event_bindings';
  end if;
  if exists (
    select 1
    from public.ticket_opportunity_target_occurrences as target_occurrence
    join public.event_occurrences as occurrence
      on occurrence.id = target_occurrence.occurrence_id
    where occurrence.event_id = any(p_sources)
  ) then
    raise exception 'merge source has downstream references'
      using errcode = '22023', detail = 'ticket_opportunity_target_occurrences';
  end if;

  -- 3. Occurrences: active source starts the target does not have, one row
  -- per instant (the first source in id order provides doors/ends). The
  -- result range covers the target range, every source range and the copied
  -- starts: a range is product data of its own (EV-006), so a source date
  -- without an occurrence must stay in the merged Event (EV-027).
  if exists (
    select 1
    from public.event_occurrences as occurrence
    join public.event_occurrences as target_occurrence
      on target_occurrence.event_id = p_target
      and target_occurrence.starts_at = occurrence.starts_at
      and target_occurrence.canceled_at is not null
    where occurrence.event_id = any(p_sources)
      and occurrence.canceled_at is null
  ) then
    raise exception 'merge source occurrence collides with a canceled target occurrence'
      using errcode = '22023';
  end if;

  select
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'fromOccurrenceId', added.id,
          'fromEventId', added.event_id,
          'startsAt', added.starts_at,
          'endsAt', added.ends_at,
          'doorsAt', added.doors_at
        )
        order by added.starts_at
      ),
      '[]'::jsonb
    ),
    least(v_target.starts_on, min((added.starts_at at time zone 'Asia/Tokyo')::date)),
    greatest(v_target.ends_on, max((added.starts_at at time zone 'Asia/Tokyo')::date))
  into v_added_occurrences, v_starts_on, v_ends_on
  from (
    select distinct on (occurrence.starts_at) occurrence.*
    from public.event_occurrences as occurrence
    where occurrence.event_id = any(p_sources)
      and occurrence.canceled_at is null
      and occurrence.starts_at <> all(v_target_starts)
    order by occurrence.starts_at, occurrence.event_id, occurrence.id
  ) as added;

  select least(v_starts_on, min(event.starts_on)), greatest(v_ends_on, max(event.ends_on))
  into v_starts_on, v_ends_on
  from public.events as event
  where event.id = any(p_sources);

  -- 4. Groups: union, the target's are never removed.
  v_added_groups := (
    select coalesce(array_agg(distinct grp.key order by grp.key), '{}'::text[])
    from public.event_groups as event_group
    join public.groups as grp on grp.id = event_group.group_id
    where event_group.event_id = any(p_sources)
      and grp.key <> all(v_target_groups)
  );
  v_union_groups := (
    select coalesce(array_agg(key order by key), '{}'::text[])
    from unnest(v_target_groups || v_added_groups) as key
  );

  -- 6. Aliases of the source keys, and chains to re-point.
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'sourceKey', event.source_key,
        'fromEventId', event.id,
        'action', case when alias.source_key is null then 'insert' else 'existing' end
      )
      order by event.source_key
    ),
    '[]'::jsonb
  )
  into v_aliases
  from public.events as event
  left join public.event_source_key_aliases as alias
    on alias.source_key = event.source_key
  where event.id = any(p_sources);

  select coalesce(
    jsonb_agg(
      jsonb_build_object('sourceKey', alias.source_key, 'fromEventId', alias.event_id)
      order by alias.source_key
    ),
    '[]'::jsonb
  )
  into v_repointed_aliases
  from public.event_source_key_aliases as alias
  where alias.event_id = any(p_sources);

  select coalesce(
    jsonb_agg(
      jsonb_build_object('eventId', event.id, 'fromEventId', event.merged_into_event_id)
      order by event.id
    ),
    '[]'::jsonb
  )
  into v_repointed_merged
  from public.events as event
  where event.merged_into_event_id = any(p_sources);

  return jsonb_build_object(
    'status', 'planned',
    'targetId', p_target,
    'sourceIds', to_jsonb(p_sources),
    'cancelEvents', to_jsonb(p_sources),
    'addedOccurrences', v_added_occurrences,
    'addedGroups', to_jsonb(v_added_groups),
    'resultGroups', to_jsonb(v_union_groups),
    'range', jsonb_build_object(
      'before', jsonb_build_object(
        'startsOn', pg_catalog.to_char(v_target.starts_on, 'YYYY-MM-DD'),
        'endsOn', pg_catalog.to_char(v_target.ends_on, 'YYYY-MM-DD')
      ),
      'after', jsonb_build_object(
        'startsOn', pg_catalog.to_char(v_starts_on, 'YYYY-MM-DD'),
        'endsOn', pg_catalog.to_char(v_ends_on, 'YYYY-MM-DD')
      )
    ),
    'aliases', v_aliases,
    'repointedAliases', v_repointed_aliases,
    'repointedMergedEvents', v_repointed_merged,
    'occurrenceCount',
      cardinality(v_target_starts) + jsonb_array_length(v_added_occurrences)
  );
end;
$$;

create function public.plan_catalog_event_merge(
  p_target uuid,
  p_sources uuid[],
  p_expected jsonb
) returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return private.catalog_event_merge_plan(p_target, p_sources, p_expected);
end;
$$;

create function public.apply_catalog_event_merge(
  p_target uuid,
  p_sources uuid[],
  p_expected jsonb,
  p_actor uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_plan jsonb;
  v_now timestamptz := now();
  v_added_occurrences jsonb;
  v_inserted_aliases jsonb;
  v_repointed_aliases jsonb;
  v_repointed_merged jsonb;
begin
  if p_actor is null or not exists (select 1 from auth.users where id = p_actor) then
    raise exception 'merge actor is unknown'
      using errcode = '22023';
  end if;

  -- 1. Lock the target and sources in id order (no deadlock between two
  -- merges sharing an Event), then re-run every check on the locked rows.
  perform 1
  from public.events as event
  where event.id = p_target or event.id = any(p_sources)
  order by event.id
  for update;

  -- 2. Lock every occurrence of those Events in id order as well, before the
  -- plan is computed, and hold the locks until the copy below has run.
  -- delete_event_occurrence / cancel paths lock only the occurrence row, so the
  -- Event locks alone would not stop an owner from deleting or canceling a
  -- source occurrence between the checks and the copy (the copy would then
  -- silently skip it). Event rows first, then occurrences, is the order
  -- delete_event already uses. Canceled rows are locked too: the
  -- canceled-target collision check reads them. New occurrences cannot appear
  -- meanwhile: their FK check needs a key-share lock on the locked Event row.
  perform 1
  from public.event_occurrences as occurrence
  where occurrence.event_id = p_target or occurrence.event_id = any(p_sources)
  order by occurrence.id
  for update;

  v_plan := private.catalog_event_merge_plan(p_target, p_sources, p_expected);
  if v_plan ->> 'status' = 'already_merged' then
    return v_plan;
  end if;

  -- 3. Widen the range first so the copied occurrences pass the containment
  -- trigger, then copy (never move, EV-011) the missing occurrences.
  if (v_plan #> '{range,after}') is distinct from (v_plan #> '{range,before}') then
    update public.events
    set starts_on = (v_plan #>> '{range,after,startsOn}')::date,
        ends_on = (v_plan #>> '{range,after,endsOn}')::date
    where id = p_target;
  end if;

  with inserted as (
    insert into public.event_occurrences (event_id, starts_at, ends_at, doors_at)
    select p_target, occurrence.starts_at, occurrence.ends_at, occurrence.doors_at
    from jsonb_array_elements(v_plan -> 'addedOccurrences') as added
    join public.event_occurrences as occurrence
      on occurrence.id = (added ->> 'fromOccurrenceId')::uuid
    returning id, starts_at
  )
  select coalesce(
    jsonb_agg(jsonb_build_object('id', id, 'startsAt', starts_at) order by starts_at),
    '[]'::jsonb
  )
  into v_added_occurrences
  from inserted;

  -- 4. Group union.
  insert into public.event_groups (event_id, group_id)
  select p_target, grp.id
  from public.groups as grp
  where grp.key in (select jsonb_array_elements_text(v_plan -> 'addedGroups'))
  on conflict do nothing;

  -- 5. Cancel and mark the sources. source_key, title and children are kept.
  update public.events
  set canceled_at = v_now,
      merged_into_event_id = p_target
  where id = any(p_sources);

  -- 6. Aliases. An existing alias to the target is accepted; one to another
  -- Event (including one created concurrently) aborts the merge.
  with inserted as (
    insert into public.event_source_key_aliases (
      source_key, event_id, source_id, candidate_id, reviewer
    )
    select event.source_key, p_target, null, null, p_actor
    from public.events as event
    where event.id = any(p_sources)
    on conflict (source_key) do nothing
    returning source_key
  )
  select coalesce(jsonb_agg(source_key order by source_key), '[]'::jsonb)
  into v_inserted_aliases
  from inserted;

  if exists (
    select 1
    from public.events as event
    join public.event_source_key_aliases as alias
      on alias.source_key = event.source_key
    where event.id = any(p_sources)
      and alias.event_id <> p_target
  ) then
    raise exception 'merge source key is an alias of another Event'
      using errcode = '22023';
  end if;

  with moved as (
    update public.event_source_key_aliases as alias
    set event_id = p_target
    from public.event_source_key_aliases as before
    where before.source_key = alias.source_key
      and alias.event_id = any(p_sources)
    returning alias.source_key, before.event_id as from_event_id
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object('sourceKey', source_key, 'fromEventId', from_event_id)
      order by source_key
    ),
    '[]'::jsonb
  )
  into v_repointed_aliases
  from moved;

  with moved as (
    update public.events as event
    set merged_into_event_id = p_target
    from public.events as before
    where before.id = event.id
      and event.merged_into_event_id = any(p_sources)
    returning event.id, before.merged_into_event_id as from_event_id
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object('eventId', id, 'fromEventId', from_event_id)
      order by id
    ),
    '[]'::jsonb
  )
  into v_repointed_merged
  from moved;

  -- 7. Result and rollback record (values before the merge).
  return v_plan || jsonb_build_object(
    'status', 'applied',
    'appliedAt', v_now,
    'actor', p_actor,
    'addedOccurrenceIds', (
      select coalesce(jsonb_agg(added -> 'id' order by added ->> 'startsAt'), '[]'::jsonb)
      from jsonb_array_elements(v_added_occurrences) as added
    ),
    'insertedAliases', v_inserted_aliases,
    'repointedAliases', v_repointed_aliases,
    'repointedMergedEvents', v_repointed_merged,
    'rollback', jsonb_build_object(
      'sources', (
        select jsonb_agg(
          jsonb_build_object(
            'eventId', source_id,
            'canceledAt', null,
            'mergedIntoEventId', null
          )
          order by source_id
        )
        from unnest(p_sources) as source_id
      ),
      'targetRange', v_plan #> '{range,before}',
      'deleteOccurrenceIds', (
        select coalesce(jsonb_agg(added -> 'id' order by added ->> 'startsAt'), '[]'::jsonb)
        from jsonb_array_elements(v_added_occurrences) as added
      ),
      'deleteTargetGroups', v_plan -> 'addedGroups',
      'deleteAliases', v_inserted_aliases,
      'restoreAliases', v_repointed_aliases,
      'restoreMergedEvents', v_repointed_merged
    )
  );
end;
$$;

revoke all on function private.catalog_event_merge_group_keys(uuid)
  from public, anon, authenticated;
revoke all on function private.catalog_event_merge_active_starts(uuid)
  from public, anon, authenticated;
revoke all on function private.catalog_event_merge_expect_mismatch(public.events, jsonb, text[])
  from public, anon, authenticated;
revoke all on function private.catalog_event_merge_plan(uuid, uuid[], jsonb)
  from public, anon, authenticated;

revoke execute on function public.plan_catalog_event_merge(uuid, uuid[], jsonb)
  from public, anon, authenticated;
grant execute on function public.plan_catalog_event_merge(uuid, uuid[], jsonb)
  to service_role;
revoke execute on function public.apply_catalog_event_merge(uuid, uuid[], jsonb, uuid)
  from public, anon, authenticated;
grant execute on function public.apply_catalog_event_merge(uuid, uuid[], jsonb, uuid)
  to service_role;

commit;
