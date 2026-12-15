-- Per-user Google Calendar target mapping (Issue #1030, Spec 014).
--
-- Migration ordering: additive.
-- This migration introduces a brand-new table (`public.google_calendar_targets`)
-- and its per-table `updated_at` trigger function. No existing table, column,
-- policy, function, or role grant is altered or removed.
--
-- Product semantics (Spec 014 GCR-003 / GCR-016 / GCR-017 / GCR-018 / GCR-020):
-- - Each user who uses one-shot "参加する" registration to Google Calendar has
--   at most one operator-registered target `calendar_id` pointing at their
--   dedicated Google Calendar shared with the stage-tracker service account.
-- - This table holds ONLY the registration destination mapping (user ->
--   calendar ID). It is not personal participation state, and users do not
--   self-register or edit their target from the app UI.
--
-- Why a dedicated DB table, and not the alternatives (2026-12-15 decision):
-- - Hard-coding user UUIDs, emails, or real calendar IDs into migrations or
--   application code is ruled out: target mappings live in data, managed out
--   of band by an operator via `service_role`, so no user identity or real
--   calendar ID ever appears in this repository.
-- - `auth.users.app_metadata` is NOT adopted: this repository has no precedent
--   for storing operational config in `app_metadata`; `app_metadata` is
--   embedded in the user's Supabase JWT payload delivered to the browser
--   session rather than kept behind database RLS/grant boundaries; and it is
--   outside SQL constraints, pgTAP, and schema-wide privilege guardrails.
-- - Vercel environment variables are NOT adopted: keeping a per-user map in
--   deployment environment variables breaks away from the repository's
--   established Supabase-backed operator script workflow (see
--   `public.catalog_creators` and `scripts/grant-catalog-creator.mjs`) and
--   would couple per-user onboarding/re-registration to deployment config.
--
-- Deliberately NOT here (Spec 014 GCR-003 / GCR-016 / GCR-019):
-- - No sync status, registration history, created Google Calendar event ID
--   mapping, retry queue, or failure state columns/tables.
-- - No per-user OAuth tokens or ICS feed tokens.
--
-- Why `updated_at` is included here (unlike `public.catalog_creators`):
-- - `catalog_creators` is presence-only boolean membership with no mutable
--   payload column. Here `calendar_id` is mutable when an operator updates or
--   re-registers a user's dedicated calendar, so `updated_at` (maintained by a
--   database-owned BEFORE UPDATE trigger) records when the current target was
--   last updated without storing any historical log.

begin;
set local lock_timeout = '10s';

create table public.google_calendar_targets (
  user_id uuid primary key references auth.users (id) on delete cascade,
  calendar_id text not null
    constraint google_calendar_targets_calendar_id_nonempty
    check (btrim(calendar_id) <> '' and calendar_id = btrim(calendar_id)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Keep operational timestamps database-owned, mirroring the repository's
-- existing per-table trigger convention (e.g. `public.set_events_updated_at`,
-- `public.set_user_ticket_opportunity_states_updated_at`). `search_path` is
-- pinned empty (function_search_path_mutable hardening); `now()` resolves from
-- `pg_catalog`.
create function public.set_google_calendar_targets_updated_at() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.set_google_calendar_targets_updated_at()
  from public, anon, authenticated;

create trigger google_calendar_targets_set_updated_at
  before update on public.google_calendar_targets
  for each row
  execute function public.set_google_calendar_targets_updated_at();

alter table public.google_calendar_targets enable row level security;

-- Grants are additive to RLS, not a substitute for it - mirroring
-- `public.catalog_creators` (20260822000200_create_catalog_creators.sql) and
-- the public schema grant hardening (20260822120000_harden_public_schema_client_grants.sql).
--
-- Strip Supabase's residual default privileges (TRUNCATE, REFERENCES, TRIGGER,
-- MAINTAIN) from `public`, `anon`, and `authenticated` before granting only
-- what is intended. Revoking `public` also ensures non-client roles such as
-- `catalog_api_reader` cannot inherit any privilege on this table.
--
-- `service_role` is the *only* role with write privileges: registering,
-- updating, and removing a user's dedicated calendar ID is an operational step
-- performed with the service key, never something an authenticated client can
-- do to itself or to anyone else. `authenticated` deliberately receives no
-- INSERT/UPDATE/DELETE grant at all, so even a future permissive policy cannot
-- open a self-registration or cross-user write path without also re-granting
-- privileges here.
revoke all on public.google_calendar_targets from public, anon, authenticated;

grant select, insert, update, delete on public.google_calendar_targets to service_role;

grant select on public.google_calendar_targets to authenticated;

-- Own-row only: an authenticated user (and server-side actions acting with the
-- user's Supabase session under anon key + RLS) may resolve only their own
-- registered `calendar_id` (or observe that none is registered, per Spec 014
-- GCR-020). Other users' calendar IDs are never exposed, and `anon` receives
-- neither grant nor policy.
create policy google_calendar_targets_select_own
  on public.google_calendar_targets
  for select
  to authenticated
  using (user_id = auth.uid());

-- ON DELETE CASCADE on `user_id` above mirrors `public.catalog_creators`: a
-- per-user calendar target mapping has no meaning once the auth user is
-- removed, and cascading keeps account teardown self-cleaning.

commit;
