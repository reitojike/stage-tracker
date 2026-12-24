-- Issue #1135: read the latest official_import_runs row per source_id in one
-- query through a security_invoker view.
--
-- Background: PostgREST does not support `DISTINCT ON (source_id)`, so the
-- `/catalog/imports` page previously issued one `official_import_runs` query
-- per source. This view projects only the columns consumed by the run-result
-- reader (`apps/web/src/lib/data/reads/official-import-run-result.ts`:
-- `runRowSchema` plus `source_id`) and returns one deterministic latest row
-- per `source_id` ordered by `(started_at desc, id desc)`.
--
-- Excluded base columns (deliberate):
-- - `active_attempt_token`, `active_attempt_lease_expires_at`: internal lease
--   coordination state, not read by the UI run-result reader.
-- - `failure_url`: diagnostic URL clue omitted from `runRowSchema`.
-- - `publication_ordinal`: Kabuki-only internal publication sequence.
-- - `created_at`, `updated_at`: audit timestamps not used by `runRowSchema`.
--
-- Migration ordering: additive.
-- This migration adds a new read-only view and its privileges only. No
-- existing table, column, policy, function, grant, or view is altered or
-- removed, and no already-deployed reader depends on it yet.
--
-- Security and privilege boundary:
-- - `with (security_invoker = true)` ensures PostgreSQL evaluates privileges
--   and row-level security policies on `public.official_import_runs` as the
--   calling role rather than the view owner (`postgres`).
-- - Base table `public.official_import_runs` grants SELECT to `authenticated`
--   (gated by RLS policy `official_import_runs_select_catalog_creators`) and
--   CRUD to `service_role`; `public` and `anon` hold no privileges.
-- - View privileges mirror that boundary without widening it: `revoke all`
--   from `public, anon, authenticated, service_role`, then `grant select` to
--   `authenticated` and `service_role` only. Because `security_invoker = true`
--   is set, `authenticated` callers still see rows only if they satisfy the
--   base table's RLS policy (designated catalog creators); non-creators see
--   zero rows, and `anon` is denied at both the view and base-table layers.

begin;
set local lock_timeout = '10s';
set local search_path = '';

create view public.official_import_latest_runs
with (security_invoker = true)
as
select distinct on (r.source_id)
  r.id,
  r.source_id,
  r.started_at,
  r.finished_at,
  r.status,
  r.failure_classification,
  r.failure_phase,
  r.failure_reason
from public.official_import_runs as r
order by r.source_id, r.started_at desc, r.id desc;

comment on view public.official_import_latest_runs is
  'Latest official import run per source_id ordered deterministically by (started_at desc, id desc). Runs with security_invoker = true so official_import_runs RLS remains authoritative (Issue #1135).';

revoke all on public.official_import_latest_runs from public, anon, authenticated, service_role;
grant select on public.official_import_latest_runs to authenticated, service_role;

commit;
