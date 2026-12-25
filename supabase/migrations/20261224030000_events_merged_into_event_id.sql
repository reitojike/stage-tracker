-- Issue #1166 (stage 4, unit U1): mark Events that were merged into another
-- Event and keep them out of every user-facing catalog read.
--
-- Background: the dedicated merge of duplicate Events (a later unit) cancels
-- each merge source and re-points its source_key to the merge target through
-- event_source_key_aliases. The current catalog renders every canceled Event
-- with a 「中止」 badge, so without this mark a merge source would show up as a
-- cancellation that never happened. The mark records which Event the source
-- was merged into, and catalog reads exclude marked Events entirely (Spec 005
-- EV-027: a merge source is not shown to users as canceled).
--
-- Migration ordering: additive. A nullable column, a self-referencing FK, a
-- check constraint, a partial index, and `create or replace view` on the
-- catalog_api views with an added predicate (column lists are unchanged).
--
-- Write boundary: no grant is added for authenticated. events' INSERT/UPDATE
-- grants are column-level (20260822120000_harden_public_schema_client_grants.sql,
-- 20260825000000_add_event_range.sql, 20260826000200_create_event_occurrence_cancellation.sql),
-- so a new column is not writable by a normal client, including the Event's
-- own owner. Only service_role (table-level privileges) and future
-- security-definer merge RPCs can set it. SELECT is table-level for
-- authenticated, so catalog reads can filter on it.
--
-- FK delete behavior: `on delete set null`. delete_event()
-- (20260826000100_create_event_delete_rpcs.sql) can remove a merge target;
-- event_source_key_aliases rows pointing at it cascade away in that case, so
-- the merge itself no longer exists and the source falls back to an ordinary
-- canceled Event rather than blocking the owner's delete.

begin;
set local lock_timeout = '10s';
set local search_path = '';

alter table public.events
  add column merged_into_event_id uuid
    references public.events (id) on delete set null;

alter table public.events
  add constraint events_merged_into_not_self
    check (merged_into_event_id is null or merged_into_event_id <> id);

create index events_merged_into_event_id_idx
  on public.events (merged_into_event_id)
  where merged_into_event_id is not null;

comment on column public.events.merged_into_event_id is
  'Merge target when this Event was merged into another Event (Issue #1166). Non-null Events are excluded from user-facing catalog reads and catalog_api views.';

-- catalog_api views: exclude merged Events and everything hanging off them.
-- Column lists are unchanged so `create or replace view` keeps grants intact.
create or replace view catalog_api.events
with (security_invoker = false)
as
select
  e.id,
  e.title,
  e.venue,
  e.source_url,
  e.memo,
  e.starts_on,
  e.ends_on,
  e.canceled_at,
  (e.canceled_at is not null) as is_canceled,
  g.id as genre_id,
  g.key as genre_key,
  g.display_name as genre_display_name,
  e.created_at,
  e.updated_at
from public.events e
left join public.genres g on g.id = e.genre_id
where e.merged_into_event_id is null;

create or replace view catalog_api.event_groups
with (security_invoker = false)
as
select
  eg.event_id,
  g.id as group_id,
  g.key as group_key,
  g.display_name as group_display_name
from public.event_groups eg
join public.groups g on g.id = eg.group_id
join public.events e on e.id = eg.event_id
where e.merged_into_event_id is null;

create or replace view catalog_api.occurrences
with (security_invoker = false)
as
select
  eo.id,
  eo.event_id,
  eo.doors_at,
  eo.starts_at,
  eo.ends_at,
  eo.canceled_at,
  (eo.canceled_at is not null) as is_canceled,
  e.canceled_at as event_canceled_at,
  (e.canceled_at is not null or eo.canceled_at is not null) as is_effectively_canceled,
  eo.created_at,
  eo.updated_at
from public.event_occurrences eo
join public.events e on e.id = eo.event_id
where e.merged_into_event_id is null;

create or replace view catalog_api.ticket_opportunities
with (security_invoker = false)
as
select
  o.id,
  o.event_id,
  o.target_scope,
  o.display_name,
  o.source_url,
  o.memo,
  e.title as event_title,
  e.venue as event_venue,
  e.source_url as event_source_url,
  e.starts_on as event_starts_on,
  e.ends_on as event_ends_on,
  e.canceled_at as event_canceled_at,
  coalesce(nullif(o.source_url, ''), nullif(e.source_url, '')) as official_url,
  (
    e.canceled_at is not null
    or (
      o.target_scope = 'selected_occurrences'
      and exists (
        select 1
        from public.ticket_opportunity_target_occurrences t
        where t.opportunity_id = o.id
      )
      and not exists (
        select 1
        from public.ticket_opportunity_target_occurrences t
        left join public.event_occurrences eo on eo.id = t.occurrence_id
        where t.opportunity_id = o.id
          and (eo.id is null or eo.canceled_at is null)
      )
    )
  ) as is_effectively_canceled,
  o.created_at,
  o.updated_at
from public.ticket_opportunities o
join public.events e on e.id = o.event_id
where e.merged_into_event_id is null;

create or replace view catalog_api.ticket_opportunity_target_occurrences
with (security_invoker = false)
as
select
  t.opportunity_id,
  t.occurrence_id,
  eo.starts_at as occurrence_starts_at,
  eo.canceled_at as occurrence_canceled_at
from public.ticket_opportunity_target_occurrences t
join public.event_occurrences eo on eo.id = t.occurrence_id
join public.events e on e.id = eo.event_id
where e.merged_into_event_id is null;

create or replace view catalog_api.ticket_opportunity_milestones
with (security_invoker = false)
as
select
  m.id,
  m.opportunity_id,
  o.event_id,
  m.milestone_type,
  m.temporal_precision,
  m.date_value,
  m.at,
  m.starts_at,
  m.ends_at,
  case m.temporal_precision
    when 'date' then m.date_value
    when 'datetime' then (m.at at time zone 'Asia/Tokyo')::date
    when 'window' then (m.ends_at at time zone 'Asia/Tokyo')::date
  end as effective_tokyo_date,
  m.created_at,
  m.updated_at
from public.ticket_opportunity_milestones m
join public.ticket_opportunities o on o.id = m.opportunity_id
join public.events e on e.id = o.event_id
where e.merged_into_event_id is null;

commit;
