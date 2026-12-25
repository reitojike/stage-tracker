-- Issue #1135: latest-run-per-source view and security_invoker RLS boundary
-- for `public.official_import_latest_runs`.
\ir helpers/auth.psql

begin;
create extension if not exists pgtap with schema extensions;

select plan(19);

-- Helper to capture SQLSTATE without aborting the outer pgTAP transaction.
-- Defined as `postgres` (default SECURITY INVOKER) so `execute p_sql` runs
-- under the caller's active role (`authenticated`, etc.).
create or replace function pg_temp.capture_sqlstate(p_sql text)
returns text
language plpgsql
as $$
begin
  execute p_sql;
  return 'OK';
exception
  when others then
    return sqlstate;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1-4. View existence, security_invoker=true reloption, and column projection.
-- ---------------------------------------------------------------------------
select has_view(
  'public',
  'official_import_latest_runs',
  'public.official_import_latest_runs view exists'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'official_import_latest_runs'
      and c.relkind = 'v'
      and coalesce(c.reloptions, array[]::text[]) @> array['security_invoker=true']
  ),
  'official_import_latest_runs sets security_invoker=true in reloptions'
);

select columns_are(
  'public',
  'official_import_latest_runs',
  array[
    'id',
    'source_id',
    'started_at',
    'finished_at',
    'status',
    'failure_classification',
    'failure_phase',
    'failure_reason'
  ],
  'official_import_latest_runs projects only the run-result reader columns plus source_id'
);

select ok(
  not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'official_import_latest_runs'
      and column_name in (
        'active_attempt_token',
        'active_attempt_lease_expires_at',
        'failure_url',
        'publication_ordinal',
        'created_at',
        'updated_at'
      )
  ),
  'internal attempt, clue-url, publication_ordinal, and audit columns are excluded'
);

-- ---------------------------------------------------------------------------
-- 5-8. Exact privilege boundary on public.official_import_latest_runs.
-- ---------------------------------------------------------------------------
select results_eq(
  $$
    with target_roles(role_name) as (
      values ('anon'::text), ('public'::text)
    ),
    all_privileges(privilege_name) as (
      values
        ('SELECT'::text),
        ('INSERT'::text),
        ('UPDATE'::text),
        ('DELETE'::text),
        ('TRUNCATE'::text),
        ('REFERENCES'::text),
        ('TRIGGER'::text)
      union all
      select 'MAINTAIN'::text
      where current_setting('server_version_num')::integer >= 170000
    )
    select
      r.role_name,
      p.privilege_name
    from target_roles r
    cross join all_privileges p
    where has_table_privilege(
      r.role_name,
      'public.official_import_latest_runs',
      p.privilege_name
    )
    order by r.role_name, p.privilege_name
  $$,
  $$
    select null::text as role_name, null::text as privilege_name
    where false
  $$,
  'anon and PUBLIC hold zero privileges on public.official_import_latest_runs'
);

select results_eq(
  $$
    with all_privileges(privilege_name) as (
      values
        ('SELECT'::text),
        ('INSERT'::text),
        ('UPDATE'::text),
        ('DELETE'::text),
        ('TRUNCATE'::text),
        ('REFERENCES'::text),
        ('TRIGGER'::text)
      union all
      select 'MAINTAIN'::text
      where current_setting('server_version_num')::integer >= 170000
    )
    select p.privilege_name
    from all_privileges p
    where has_table_privilege(
      'authenticated',
      'public.official_import_latest_runs',
      p.privilege_name
    )
    order by p.privilege_name
  $$,
  $$ values ('SELECT'::text) $$,
  'authenticated holds SELECT and no other privilege on public.official_import_latest_runs'
);

select results_eq(
  $$
    with all_privileges(privilege_name) as (
      values
        ('SELECT'::text),
        ('INSERT'::text),
        ('UPDATE'::text),
        ('DELETE'::text),
        ('TRUNCATE'::text),
        ('REFERENCES'::text),
        ('TRIGGER'::text)
      union all
      select 'MAINTAIN'::text
      where current_setting('server_version_num')::integer >= 170000
    )
    select p.privilege_name
    from all_privileges p
    where has_table_privilege(
      'service_role',
      'public.official_import_latest_runs',
      p.privilege_name
    )
    order by p.privilege_name
  $$,
  $$ values ('SELECT'::text) $$,
  'service_role holds SELECT and no other privilege on public.official_import_latest_runs'
);

select ok(
  not has_table_privilege(
    'catalog_api_reader',
    'public.official_import_latest_runs',
    'SELECT'
  ),
  'catalog_api_reader holds no SELECT privilege on public.official_import_latest_runs'
);

-- ---------------------------------------------------------------------------
-- 9-10. Fixtures (multiple runs per source, including started_at tie-break).
-- ---------------------------------------------------------------------------
select pg_temp.create_test_user() as creator_id \gset
select pg_temp.create_test_user() as outsider_id \gset

insert into public.catalog_creators (user_id)
values (:'creator_id');

set local role service_role;

-- Source A: 3 runs with distinct started_at; latest is a failed run with clues.
insert into public.official_import_runs (id, source_id, started_at)
values
  (
    '11111111-1111-4111-8111-111111111101'::uuid,
    'test.latest-runs.by-started-at',
    '2026-12-20T01:00:00+00:00'::timestamptz
  ),
  (
    '11111111-1111-4111-8111-111111111102'::uuid,
    'test.latest-runs.by-started-at',
    '2026-12-21T01:00:00+00:00'::timestamptz
  ),
  (
    '11111111-1111-4111-8111-111111111103'::uuid,
    'test.latest-runs.by-started-at',
    '2026-12-22T01:00:00+00:00'::timestamptz
  );

update public.official_import_runs
set status = 'completed',
    finished_at = '2026-12-20T01:05:00+00:00'::timestamptz
where id = '11111111-1111-4111-8111-111111111101'::uuid;

select is(
  public.claim_official_import_run_attempt(
    '11111111-1111-4111-8111-111111111103'::uuid,
    'test.latest-runs.by-started-at',
    'latest-runs-view-test-token',
    300
  ),
  'claimed',
  'fixture latest run attempt is claimed before recording failure clues'
);

select is(
  public.fail_official_import_run_attempt(
    '11111111-1111-4111-8111-111111111103'::uuid,
    'test.latest-runs.by-started-at',
    'latest-runs-view-test-token',
    'source_parse',
    'planning',
    'unsupported_format',
    null
  ),
  'failed',
  'fixture latest run records failed status and terminal failure clues'
);

-- Source B: 2 runs with identical started_at. Insert the higher id first so
-- physical insertion order disagrees with `id desc` tie-breaking.
insert into public.official_import_runs (id, source_id, started_at)
values
  (
    '22222222-2222-4222-8222-222222222202'::uuid,
    'test.latest-runs.tie-break-id',
    '2026-12-23T01:00:00+00:00'::timestamptz
  ),
  (
    '22222222-2222-4222-8222-222222222201'::uuid,
    'test.latest-runs.tie-break-id',
    '2026-12-23T01:00:00+00:00'::timestamptz
  );

update public.official_import_runs
set status = 'completed',
    finished_at = '2026-12-23T01:05:00+00:00'::timestamptz
where id = '22222222-2222-4222-8222-222222222201'::uuid;

-- Source C: single completed run.
insert into public.official_import_runs (id, source_id, started_at)
values (
  '33333333-3333-4333-8333-333333333301'::uuid,
  'test.latest-runs.single-completed',
  '2026-12-19T01:00:00+00:00'::timestamptz
);

update public.official_import_runs
set status = 'completed',
    finished_at = '2026-12-19T01:10:00+00:00'::timestamptz
where id = '33333333-3333-4333-8333-333333333301'::uuid;

-- ---------------------------------------------------------------------------
-- 11-12. Latest-per-source ordering semantics as service_role.
-- ---------------------------------------------------------------------------
select results_eq(
  $$
    select
      source_id,
      id,
      status,
      failure_classification,
      failure_phase,
      failure_reason
    from public.official_import_latest_runs
    where source_id like 'test.latest-runs.%'
    order by source_id
  $$,
  $$
    values
      (
        'test.latest-runs.by-started-at'::text,
        '11111111-1111-4111-8111-111111111103'::uuid,
        'failed'::text,
        'source_parse'::text,
        'planning'::text,
        'unsupported_format'::text
      ),
      (
        'test.latest-runs.single-completed'::text,
        '33333333-3333-4333-8333-333333333301'::uuid,
        'completed'::text,
        null::text,
        null::text,
        null::text
      ),
      (
        'test.latest-runs.tie-break-id'::text,
        '22222222-2222-4222-8222-222222222202'::uuid,
        'running'::text,
        null::text,
        null::text,
        null::text
      )
  $$,
  'service_role reads one deterministic latest run per source (started_at desc, id desc)'
);

select results_eq(
  $$
    select
      source_id,
      started_at,
      finished_at is not null as has_finished_at
    from public.official_import_latest_runs
    where source_id like 'test.latest-runs.%'
    order by source_id
  $$,
  $$
    values
      (
        'test.latest-runs.by-started-at'::text,
        '2026-12-22T01:00:00+00:00'::timestamptz,
        true
      ),
      (
        'test.latest-runs.single-completed'::text,
        '2026-12-19T01:00:00+00:00'::timestamptz,
        true
      ),
      (
        'test.latest-runs.tie-break-id'::text,
        '2026-12-23T01:00:00+00:00'::timestamptz,
        false
      )
  $$,
  'projected started_at and finished_at match the winning run for each source'
);

-- ---------------------------------------------------------------------------
-- 13-15. Designated catalog creator (authenticated) reads latest runs only.
-- ---------------------------------------------------------------------------
reset role;
call pg_temp.auth_as_user(:'creator_id');

select results_eq(
  $$
    select source_id, id, status
    from public.official_import_latest_runs
    where source_id like 'test.latest-runs.%'
    order by source_id
  $$,
  $$
    values
      (
        'test.latest-runs.by-started-at'::text,
        '11111111-1111-4111-8111-111111111103'::uuid,
        'failed'::text
      ),
      (
        'test.latest-runs.single-completed'::text,
        '33333333-3333-4333-8333-333333333301'::uuid,
        'completed'::text
      ),
      (
        'test.latest-runs.tie-break-id'::text,
        '22222222-2222-4222-8222-222222222202'::uuid,
        'running'::text
      )
  $$,
  'designated catalog creator reads the same deterministic latest runs via the view'
);

select is(
  (
    select count(*)
    from public.official_import_latest_runs
    where source_id like 'test.latest-runs.%'
  ),
  3::bigint,
  'designated catalog creator sees 1 row per source rather than all 6 base rows'
);

-- PostgreSQL rejects DELETE on a DISTINCT ON view during query rewrite with
-- SQLSTATE 55000 (object_not_in_prerequisite_state) before executor permission
-- checks (42501); accept either denial code, matching 35_catalog_api_read_only_boundary_test.sql.
select ok(
  pg_temp.capture_sqlstate('delete from public.official_import_latest_runs') in ('42501', '55000'),
  'designated catalog creator cannot delete through official_import_latest_runs'
);

-- ---------------------------------------------------------------------------
-- 16-19. RLS enforcement via security_invoker=true and anon denial.
-- ---------------------------------------------------------------------------
call pg_temp.auth_as_user(:'outsider_id');

select is(
  (select count(*) from public.official_import_runs),
  0::bigint,
  'non-creator authenticated user sees 0 rows on base official_import_runs'
);

select is(
  (select count(*) from public.official_import_latest_runs),
  0::bigint,
  'non-creator authenticated user sees 0 rows on official_import_latest_runs (security_invoker enforces base RLS)'
);

call pg_temp.auth_as_anon();

select throws_ok(
  $$ select 1 from public.official_import_latest_runs limit 1 $$,
  '42501',
  null,
  'anon is denied SELECT on public.official_import_latest_runs'
);

-- Revoking catalog_creators membership immediately hides rows through the view.
call pg_temp.auth_as_admin();
delete from public.catalog_creators where user_id = :'creator_id';

call pg_temp.auth_as_user(:'creator_id');

select is(
  (select count(*) from public.official_import_latest_runs),
  0::bigint,
  'former catalog creator sees 0 rows through official_import_latest_runs once removed from catalog_creators'
);

call pg_temp.auth_as_admin();

select * from finish();
rollback;
