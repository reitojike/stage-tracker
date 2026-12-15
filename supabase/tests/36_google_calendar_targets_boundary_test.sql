-- Issue #1030 (PR 1): privilege, RLS, constraint, trigger, and FK boundary for
-- `public.google_calendar_targets` (Spec 014).
\ir helpers/auth.psql

begin;
create extension if not exists pgtap with schema extensions;

select plan(29);

-- --------------------------------------------------------------------
-- 1. Schema, RLS, privilege, and trigger-function hardening checks.
-- --------------------------------------------------------------------
select ok(
  (
    select c.relrowsecurity
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'google_calendar_targets'
  ),
  'RLS is enabled on public.google_calendar_targets'
);

-- `information_schema.role_table_grants.privilege_type` and
-- `role_column_grants.privilege_type` use domain `information_schema.character_data`
-- (`character varying COLLATE "C"` in PostgreSQL); `::text` keeps collation "C",
-- so pin both cursors to collation "default" for pgTAP's `results_eq` row comparison.
select results_eq(
  $$
    select distinct privilege_type::text collate "default" as privilege_type
    from information_schema.role_table_grants
    where table_schema = 'public'
      and table_name = 'google_calendar_targets'
      and grantee = 'authenticated'
    union
    select distinct privilege_type::text collate "default" as privilege_type
    from information_schema.role_column_grants
    where table_schema = 'public'
      and table_name = 'google_calendar_targets'
      and grantee = 'authenticated'
    order by 1
  $$,
  $$ values ('SELECT'::text collate "default") $$,
  'authenticated holds SELECT and no other privilege on public.google_calendar_targets'
);

select results_eq(
  $$
    select distinct privilege_type::text collate "default" as privilege_type
    from information_schema.role_table_grants
    where table_schema = 'public'
      and table_name = 'google_calendar_targets'
      and grantee = 'anon'
    union
    select distinct privilege_type::text collate "default" as privilege_type
    from information_schema.role_column_grants
    where table_schema = 'public'
      and table_name = 'google_calendar_targets'
      and grantee = 'anon'
    order by 1
  $$,
  $$ select null::text collate "default" where false $$,
  'anon holds zero privileges on public.google_calendar_targets'
);

select ok(
  not has_table_privilege('public', 'public.google_calendar_targets', 'SELECT')
  and not has_table_privilege('public', 'public.google_calendar_targets', 'INSERT')
  and not has_table_privilege('public', 'public.google_calendar_targets', 'UPDATE')
  and not has_table_privilege('public', 'public.google_calendar_targets', 'DELETE')
  and not has_table_privilege('public', 'public.google_calendar_targets', 'TRUNCATE')
  and not has_table_privilege('public', 'public.google_calendar_targets', 'REFERENCES')
  and not has_table_privilege('public', 'public.google_calendar_targets', 'TRIGGER'),
  'PUBLIC holds zero privileges on public.google_calendar_targets'
);

select ok(
  has_table_privilege('service_role', 'public.google_calendar_targets', 'SELECT')
  and has_table_privilege('service_role', 'public.google_calendar_targets', 'INSERT')
  and has_table_privilege('service_role', 'public.google_calendar_targets', 'UPDATE')
  and has_table_privilege('service_role', 'public.google_calendar_targets', 'DELETE'),
  'service_role holds SELECT, INSERT, UPDATE, and DELETE on public.google_calendar_targets'
);

select ok(
  (
    select 'search_path=""' = any(p.proconfig)
    from pg_catalog.pg_proc p
    where p.oid = 'public.set_google_calendar_targets_updated_at()'::regprocedure
  ),
  'set_google_calendar_targets_updated_at pins an empty search_path'
);

select ok(
  not has_function_privilege('public', 'public.set_google_calendar_targets_updated_at()', 'EXECUTE')
  and not has_function_privilege('anon', 'public.set_google_calendar_targets_updated_at()', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.set_google_calendar_targets_updated_at()', 'EXECUTE'),
  'PUBLIC, anon, and authenticated cannot execute set_google_calendar_targets_updated_at'
);

-- --------------------------------------------------------------------
-- 2. service_role CRUD, CHECK constraint, and updated_at trigger.
-- --------------------------------------------------------------------
select pg_temp.create_test_user() as user_a_id \gset
select pg_temp.create_test_user() as user_b_id \gset
select pg_temp.create_test_user() as unregistered_user_id \gset
select pg_temp.create_test_user() as deletable_user_id \gset

set local role service_role;

insert into public.google_calendar_targets (user_id, calendar_id, updated_at)
values
  (:'user_a_id', 'cal-user-a-initial@example.test', '2026-01-01T00:00:00+00'),
  (:'user_b_id', 'cal-user-b@example.test', '2026-01-01T00:00:00+00'),
  (:'deletable_user_id', 'cal-deletable@example.test', '2026-01-01T00:00:00+00');

select is(
  (
    select count(*)
    from public.google_calendar_targets
    where user_id in (:'user_a_id', :'user_b_id', :'deletable_user_id')
  ),
  3::bigint,
  'service_role can insert and read google_calendar_targets rows'
);

select throws_ok(
  format(
    $$ insert into public.google_calendar_targets (user_id, calendar_id) values (%L, '') $$,
    :'unregistered_user_id'
  ),
  '23514',
  null,
  'blank calendar_id is rejected by CHECK constraint'
);

select throws_ok(
  format(
    $$ insert into public.google_calendar_targets (user_id, calendar_id) values (%L, '   ') $$,
    :'unregistered_user_id'
  ),
  '23514',
  null,
  'whitespace-only calendar_id is rejected by CHECK constraint'
);

select throws_ok(
  format(
    $$ insert into public.google_calendar_targets (user_id, calendar_id) values (%L, ' cal-padded@example.test ') $$,
    :'unregistered_user_id'
  ),
  '23514',
  null,
  'calendar_id with leading or trailing whitespace is rejected by CHECK constraint'
);

update public.google_calendar_targets
set calendar_id = 'cal-user-a-updated@example.test'
where user_id = :'user_a_id';

select is(
  (select calendar_id from public.google_calendar_targets where user_id = :'user_a_id'),
  'cal-user-a-updated@example.test',
  'service_role can update an existing user''s calendar_id'
);

select ok(
  (
    select updated_at > '2026-01-01T00:00:00+00'::timestamptz
    from public.google_calendar_targets
    where user_id = :'user_a_id'
  ),
  'BEFORE UPDATE trigger advances updated_at when service_role updates calendar_id'
);

delete from public.google_calendar_targets
where user_id = :'deletable_user_id';

select is(
  (select count(*) from public.google_calendar_targets where user_id = :'deletable_user_id'),
  0::bigint,
  'service_role can delete a google_calendar_targets row'
);

-- --------------------------------------------------------------------
-- 3. authenticated own-row-only SELECT and denied writes.
-- --------------------------------------------------------------------
call pg_temp.auth_as_user(:'user_a_id');

select is(
  (select calendar_id from public.google_calendar_targets where user_id = :'user_a_id'),
  'cal-user-a-updated@example.test',
  'authenticated user can read their own google_calendar_targets row'
);

select is(
  (select count(*) from public.google_calendar_targets where user_id = :'user_b_id'),
  0::bigint,
  'authenticated user cannot read another user''s google_calendar_targets row'
);

select results_eq(
  $$ select user_id from public.google_calendar_targets $$,
  format($$ values (%L::uuid) $$, :'user_a_id'),
  'unfiltered SELECT as authenticated returns only the caller''s own row'
);

select throws_ok(
  format(
    $$ insert into public.google_calendar_targets (user_id, calendar_id) values (%L, 'cal-self@example.test') $$,
    :'user_a_id'
  ),
  '42501',
  null,
  'authenticated user cannot INSERT into public.google_calendar_targets'
);

select throws_ok(
  format(
    $$ update public.google_calendar_targets set calendar_id = 'cal-hijacked@example.test' where user_id = %L $$,
    :'user_a_id'
  ),
  '42501',
  null,
  'authenticated user cannot UPDATE their own google_calendar_targets row'
);

select throws_ok(
  format(
    $$ delete from public.google_calendar_targets where user_id = %L $$,
    :'user_a_id'
  ),
  '42501',
  null,
  'authenticated user cannot DELETE their own google_calendar_targets row'
);

select throws_ok(
  format(
    $$ delete from public.google_calendar_targets where user_id = %L $$,
    :'user_b_id'
  ),
  '42501',
  null,
  'authenticated user cannot DELETE another user''s google_calendar_targets row'
);

call pg_temp.auth_as_user(:'unregistered_user_id');

select is(
  (select count(*) from public.google_calendar_targets),
  0::bigint,
  'an unregistered authenticated user sees zero rows in public.google_calendar_targets'
);

select throws_ok(
  format(
    $$ insert into public.google_calendar_targets (user_id, calendar_id) values (%L, 'cal-self-register@example.test') $$,
    :'unregistered_user_id'
  ),
  '42501',
  null,
  'an unregistered authenticated user cannot self-register a calendar_id'
);

-- --------------------------------------------------------------------
-- 4. anon has zero access (SELECT / INSERT / UPDATE / DELETE all denied).
-- --------------------------------------------------------------------
call pg_temp.auth_as_anon();

select throws_ok(
  $$ select 1 from public.google_calendar_targets limit 1 $$,
  '42501',
  null,
  'anon cannot SELECT from public.google_calendar_targets'
);

select throws_ok(
  format(
    $$ insert into public.google_calendar_targets (user_id, calendar_id) values (%L, 'cal-anon@example.test') $$,
    :'unregistered_user_id'
  ),
  '42501',
  null,
  'anon cannot INSERT into public.google_calendar_targets'
);

select throws_ok(
  format(
    $$ update public.google_calendar_targets set calendar_id = 'cal-anon@example.test' where user_id = %L $$,
    :'user_a_id'
  ),
  '42501',
  null,
  'anon cannot UPDATE public.google_calendar_targets'
);

select throws_ok(
  format(
    $$ delete from public.google_calendar_targets where user_id = %L $$,
    :'user_a_id'
  ),
  '42501',
  null,
  'anon cannot DELETE from public.google_calendar_targets'
);

-- --------------------------------------------------------------------
-- 5. ON DELETE CASCADE removes only the deleted user's target row.
-- --------------------------------------------------------------------
call pg_temp.auth_as_admin();

delete from auth.users where id = :'user_b_id';

select is(
  (select count(*) from public.google_calendar_targets where user_id = :'user_b_id'),
  0::bigint,
  'deleting an auth.users row cascades to remove their google_calendar_targets row'
);

select is(
  (select calendar_id from public.google_calendar_targets where user_id = :'user_a_id'),
  'cal-user-a-updated@example.test',
  'deleting user B leaves user A''s google_calendar_targets row intact'
);

select * from finish();
rollback;
