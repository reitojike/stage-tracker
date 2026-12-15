-- Issue #1029: Catalog Read API v1 — dedicated read-only DB role and
-- shared-catalog views in an isolated `catalog_api` schema.
--
-- Migration ordering: additive.
-- This migration introduces a brand-new role (`catalog_api_reader`), a
-- brand-new non-PostgREST schema (`catalog_api`), and read-only views over
-- existing shared catalog tables. No existing table, column, policy, function,
-- or role grant is altered or removed.
--
-- Security design (Issue #1029):
-- 1. `catalog_api_reader` is created NOLOGIN NOINHERIT (with default
--    NOSUPERUSER / NOCREATEDB / NOCREATEROLE / NOREPLICATION / NOBYPASSRLS).
--    No password is ever stored in migrations; in Production an operator
--    enables LOGIN and sets a strong password out-of-band.
-- 2. Session defaults pin `default_transaction_read_only = on` and an empty
--    `search_path` as defense-in-depth on top of GRANT boundaries.
-- 3. Views live in `catalog_api` (not in PostgREST's exposed `public` schema)
--    with explicit `security_invoker = false`, owned by `postgres`. Because
--    `catalog_api_reader` holds ONLY `USAGE` on `catalog_api` and `SELECT` on
--    these six views, PostgreSQL itself enforces both "read-only" and
--    "no personal data / no underlying table access" (SQLSTATE 42501):
--    - No `owner_id` or internal `source_key` column is projected.
--    - No personal table (`occurrence_participations`,
--      `occurrence_invitations`, `user_ticket_opportunity_states`,
--      `personal_schedule_*`, `schedule_contact*`, `notifications`,
--      `auth.users`) is joined or granted.
--    - `anon`, `authenticated`, and `PUBLIC` hold zero privileges on the
--      `catalog_api` schema or its views.

begin;
set local lock_timeout = '10s';
set local search_path = '';

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_roles
    where rolname = 'catalog_api_reader'
  ) then
    create role catalog_api_reader nologin noinherit;
  end if;
end
$$;

alter role catalog_api_reader set default_transaction_read_only = on;
alter role catalog_api_reader set search_path = '';

create schema if not exists catalog_api;

revoke all on schema catalog_api from public, anon, authenticated;
grant usage on schema catalog_api to catalog_api_reader;

-- Shared catalog Events (no owner_id, no source_key, no personal state).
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
left join public.genres g on g.id = e.genre_id;

-- Shared Event <-> Group classification associations.
create or replace view catalog_api.event_groups
with (security_invoker = false)
as
select
  eg.event_id,
  g.id as group_id,
  g.key as group_key,
  g.display_name as group_display_name
from public.event_groups eg
join public.groups g on g.id = eg.group_id;

-- Shared catalog Occurrences with effective cancellation (Spec 005 EV-013:
-- Event.canceled_at IS NOT NULL OR Occurrence.canceled_at IS NOT NULL).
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
join public.events e on e.id = eo.event_id;

-- Shared catalog TicketOpportunities with official URL fallback and effective
-- cancellation (Spec 008: Event canceled OR selected_occurrences with >=1
-- target where every target occurrence is canceled; event_wide is never
-- canceled by occurrence state alone).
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
join public.events e on e.id = o.event_id;

-- Shared TicketOpportunity -> selected target Occurrences.
create or replace view catalog_api.ticket_opportunity_target_occurrences
with (security_invoker = false)
as
select
  t.opportunity_id,
  t.occurrence_id,
  eo.starts_at as occurrence_starts_at,
  eo.canceled_at as occurrence_canceled_at
from public.ticket_opportunity_target_occurrences t
join public.event_occurrences eo on eo.id = t.occurrence_id;

-- Shared TicketOpportunity milestones preserving exact temporal_precision
-- (date / datetime / window). `date_value` is never coerced to a timestamp;
-- `effective_tokyo_date` implements Spec 003's calendar-date filtering key
-- without synthesizing a time of day.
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
join public.ticket_opportunities o on o.id = m.opportunity_id;

revoke all on catalog_api.events from public, anon, authenticated;
revoke all on catalog_api.event_groups from public, anon, authenticated;
revoke all on catalog_api.occurrences from public, anon, authenticated;
revoke all on catalog_api.ticket_opportunities from public, anon, authenticated;
revoke all on catalog_api.ticket_opportunity_target_occurrences from public, anon, authenticated;
revoke all on catalog_api.ticket_opportunity_milestones from public, anon, authenticated;

grant select on catalog_api.events to catalog_api_reader;
grant select on catalog_api.event_groups to catalog_api_reader;
grant select on catalog_api.occurrences to catalog_api_reader;
grant select on catalog_api.ticket_opportunities to catalog_api_reader;
grant select on catalog_api.ticket_opportunity_target_occurrences to catalog_api_reader;
grant select on catalog_api.ticket_opportunity_milestones to catalog_api_reader;

commit;
