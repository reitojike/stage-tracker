-- Issue #1029: DB-enforced read-only & shared-catalog-only boundary for
-- `catalog_api_reader` and `catalog_api.*` views.
\ir helpers/auth.psql

begin;
create extension if not exists pgtap with schema extensions;

select no_plan();

-- Helper that executes arbitrary SQL as `catalog_api_reader` with an empty
-- search_path (matching the role's session defaults) while keeping the outer
-- pgTAP session on `postgres` so `extensions.*` assertions do not require
-- granting `catalog_api_reader` access to the `extensions` schema.
create or replace function pg_temp.exec_as_catalog_api_reader(p_sql text)
returns void
language plpgsql
as $$
declare
  v_prev_search_path text := pg_catalog.current_setting('search_path');
begin
  execute 'set local role catalog_api_reader';
  execute 'set local search_path = ''''';
  execute p_sql;
  reset role;
  perform pg_catalog.set_config('search_path', v_prev_search_path, true);
exception
  when others then
    reset role;
    perform pg_catalog.set_config('search_path', v_prev_search_path, true);
    raise;
end;
$$;

create or replace function pg_temp.capture_sqlstate_as_catalog_api_reader(p_sql text)
returns text
language plpgsql
as $$
declare
  v_prev_search_path text := pg_catalog.current_setting('search_path');
begin
  execute 'set local role catalog_api_reader';
  execute 'set local search_path = ''''';
  execute p_sql;
  reset role;
  perform pg_catalog.set_config('search_path', v_prev_search_path, true);
  return 'OK';
exception
  when others then
    reset role;
    perform pg_catalog.set_config('search_path', v_prev_search_path, true);
    return sqlstate;
end;
$$;

-- 1. Role attributes and safe session defaults.
select ok(
  exists (
    select 1
    from pg_catalog.pg_roles
    where rolname = 'catalog_api_reader'
      and not rolsuper
      and not rolinherit
      and not rolcreaterole
      and not rolcreatedb
      and not rolcanlogin
      and not rolreplication
      and not rolbypassrls
  ),
  'catalog_api_reader exists as a minimal NOLOGIN NOINHERIT non-privileged role'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_roles r,
         lateral unnest(r.rolconfig) as cfg
    where r.rolname = 'catalog_api_reader'
      and cfg = 'default_transaction_read_only=on'
  ),
  'catalog_api_reader defaults sessions to read-only transactions'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_roles r,
         lateral unnest(r.rolconfig) as cfg
    where r.rolname = 'catalog_api_reader'
      and cfg in ('search_path=""', 'search_path=')
  ),
  'catalog_api_reader defaults sessions to an empty search_path'
);

-- 2. Schema and view privilege boundaries.
select ok(
  has_schema_privilege('catalog_api_reader', 'catalog_api', 'USAGE')
  and not has_schema_privilege('catalog_api_reader', 'catalog_api', 'CREATE'),
  'catalog_api_reader has USAGE (and not CREATE) on catalog_api schema'
);

select ok(
  not has_schema_privilege('anon', 'catalog_api', 'USAGE')
  and not has_schema_privilege('authenticated', 'catalog_api', 'USAGE')
  and not has_schema_privilege('public', 'catalog_api', 'USAGE'),
  'anon, authenticated, and PUBLIC have no USAGE on catalog_api schema'
);

-- catalog_api_reader has ZERO privileges on ANY table in public schema.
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
    select
      format('%I.%I', t.schemaname, t.tablename) as table_name,
      p.privilege_name
    from pg_catalog.pg_tables t
    cross join all_privileges p
    where t.schemaname = 'public'
      and has_table_privilege(
        'catalog_api_reader',
        format('%I.%I', t.schemaname, t.tablename),
        p.privilege_name
      )
    order by table_name, privilege_name
  $$,
  $$
    select null::text as table_name, null::text as privilege_name
    where false
  $$,
  'catalog_api_reader holds zero privileges on every table in public schema'
);

-- catalog_api_reader holds ONLY SELECT on the six catalog_api views.
-- `pg_views.viewname` is type `name` (collation "C"); pin both cursors'
-- view_name to collation "default" so pgTAP's row comparison can pick one.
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
    select
      v.viewname::text collate "default" as view_name,
      p.privilege_name
    from pg_catalog.pg_views v
    cross join all_privileges p
    where v.schemaname = 'catalog_api'
      and has_table_privilege(
        'catalog_api_reader',
        format('%I.%I', v.schemaname, v.viewname),
        p.privilege_name
      )
    order by view_name, privilege_name
  $$,
  $$
    values
      ('event_groups'::text collate "default", 'SELECT'::text),
      ('events'::text collate "default", 'SELECT'::text),
      ('occurrences'::text collate "default", 'SELECT'::text),
      ('ticket_opportunities'::text collate "default", 'SELECT'::text),
      ('ticket_opportunity_milestones'::text collate "default", 'SELECT'::text),
      ('ticket_opportunity_target_occurrences'::text collate "default", 'SELECT'::text)
  $$,
  'catalog_api_reader holds SELECT only on the six catalog_api views'
);

-- anon, authenticated, and PUBLIC hold zero privileges on any catalog_api view.
select results_eq(
  $$
    with client_roles(role_name) as (
      values ('anon'::text), ('authenticated'::text), ('public'::text)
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
      v.viewname::text collate "default" as view_name,
      r.role_name,
      p.privilege_name
    from pg_catalog.pg_views v
    cross join client_roles r
    cross join all_privileges p
    where v.schemaname = 'catalog_api'
      and has_table_privilege(
        r.role_name,
        format('%I.%I', v.schemaname, v.viewname),
        p.privilege_name
      )
    order by view_name, role_name, privilege_name
  $$,
  $$
    select null::text collate "default" as view_name, null::text as role_name, null::text as privilege_name
    where false
  $$,
  'anon, authenticated, and PUBLIC have zero privileges on all catalog_api views'
);

-- Sensitive/internal columns are excluded from catalog_api views.
select ok(
  not exists (
    select 1
    from information_schema.columns
    where table_schema = 'catalog_api'
      and column_name in ('owner_id', 'user_id', 'source_key', 'recipient_id', 'inviter_id', 'invitee_id')
  ),
  'catalog_api views never expose owner_id, user_id, source_key, or personal columns'
);

-- 3. Fixtures for behavioral read & denial assertions.
select pg_temp.create_test_user('catalog-api-owner@example.test') as owner_id \gset
select pg_temp.create_test_user('catalog-api-member@example.test') as member_id \gset

select id as kabuki_genre_id from public.genres where key = 'kabuki' \gset

insert into public.groups (key, display_name)
values ('catalog-api-test-group', 'テスト組')
returning id as group_id \gset

insert into public.events (owner_id, title, venue, source_url, memo, starts_on, ends_on, genre_id)
values (
  :'owner_id',
  'Catalog API Active Event',
  'Kabukiza',
  'https://example.test/events/active',
  'Shared catalog memo',
  '2026-12-20',
  '2026-12-22',
  :'kabuki_genre_id'
)
returning id as active_event_id \gset

insert into public.event_groups (event_id, group_id)
values (:'active_event_id', :'group_id');

insert into public.event_occurrences (event_id, doors_at, starts_at, ends_at)
values (
  :'active_event_id',
  '2026-12-20T17:30:00+09:00',
  '2026-12-20T18:00:00+09:00',
  '2026-12-20T20:30:00+09:00'
)
returning id as active_occ_id \gset

insert into public.event_occurrences (event_id, starts_at, canceled_at)
values (
  :'active_event_id',
  '2026-12-21T18:00:00+09:00',
  '2026-12-14T10:00:00+09:00'
)
returning id as canceled_occ_id \gset

insert into public.events (owner_id, title, source_url, starts_on, ends_on, canceled_at)
values (
  :'owner_id',
  'Catalog API Canceled Event',
  'https://example.test/events/canceled',
  '2026-12-25',
  '2026-12-25',
  '2026-12-14T11:00:00+09:00'
)
returning id as canceled_event_id \gset

insert into public.event_occurrences (event_id, starts_at)
values (:'canceled_event_id', '2026-12-25T13:00:00+09:00')
returning id as inherited_canceled_occ_id \gset

-- Personal state rows that MUST NOT be readable by catalog_api_reader.
insert into public.occurrence_participations (occurrence_id, user_id, status)
values (:'active_occ_id', :'member_id', 'attending');

insert into public.personal_schedule_entries (owner_id, title, is_all_day, starts_on, ends_on, blocking)
values (:'member_id', 'Private Schedule', true, '2026-12-20', '2026-12-20', true);

-- TicketOpportunities covering event_wide, selected_occurrences (all canceled),
-- selected_occurrences (partially canceled), and parent event canceled.
insert into public.ticket_opportunities (event_id, target_scope, display_name, source_key, source_url)
values (
  :'active_event_id',
  'event_wide',
  '一般前売',
  'test:catalog-api:event-wide',
  null
)
returning id as event_wide_opp_id \gset

insert into public.user_ticket_opportunity_states (user_id, opportunity_id, status)
values (:'member_id', :'event_wide_opp_id', 'planned');

insert into public.ticket_opportunities (event_id, target_scope, display_name, source_key, source_url)
values (
  :'active_event_id',
  'selected_occurrences',
  '中止回限定先行',
  'test:catalog-api:all-canceled-selected',
  'https://example.test/tickets/all-canceled'
)
returning id as all_canceled_selected_opp_id \gset

insert into public.ticket_opportunity_target_occurrences (opportunity_id, occurrence_id)
values (:'all_canceled_selected_opp_id', :'canceled_occ_id');

insert into public.ticket_opportunities (event_id, target_scope, display_name, source_key, source_url)
values (
  :'active_event_id',
  'selected_occurrences',
  '一部中止回先行',
  'test:catalog-api:partial-selected',
  'https://example.test/tickets/partial'
)
returning id as partial_selected_opp_id \gset

insert into public.ticket_opportunity_target_occurrences (opportunity_id, occurrence_id)
values
  (:'partial_selected_opp_id', :'active_occ_id'),
  (:'partial_selected_opp_id', :'canceled_occ_id');

insert into public.ticket_opportunities (event_id, target_scope, display_name, source_key, source_url)
values (
  :'canceled_event_id',
  'event_wide',
  '中止公演一般前売',
  'test:catalog-api:event-canceled',
  null
)
returning id as event_canceled_opp_id \gset

-- Milestones across all 3 precisions (date / datetime / window).
insert into public.ticket_opportunity_milestones (
  opportunity_id, milestone_type, temporal_precision, date_value
)
values (:'event_wide_opp_id', 'sale_start', 'date', '2026-12-16')
returning id as date_milestone_id \gset

insert into public.ticket_opportunity_milestones (
  opportunity_id, milestone_type, temporal_precision, at
)
values (:'event_wide_opp_id', 'application_close', 'datetime', '2026-12-17T23:59:00+09:00')
returning id as datetime_milestone_id \gset

insert into public.ticket_opportunity_milestones (
  opportunity_id, milestone_type, temporal_precision, starts_at, ends_at
)
values (
  :'all_canceled_selected_opp_id',
  'payment_window',
  'window',
  '2026-12-18T10:00:00+09:00',
  '2026-12-20T23:00:00+09:00'
)
returning id as window_milestone_id \gset

-- 4. Verify catalog_api_reader CAN read shared catalog views accurately.
-- PostgreSQL 16+ grants a non-superuser CREATEROLE (`postgres`) ADMIN OPTION
-- on roles it creates without SET OPTION by default (`createrole_self_grant`
-- is empty). Grant transaction-local SET-only membership here—reverted by
-- the final `rollback`—so sections 4 and 5 exercise live `catalog_api_reader`
-- queries without altering production role memberships.
grant catalog_api_reader to current_user with inherit false, set true;

select pg_catalog.current_setting('search_path') as saved_search_path \gset
set local role catalog_api_reader;
set local search_path = '';

select title as read_event_title, genre_key as read_genre_key
from catalog_api.events
where id = :'active_event_id' \gset

select group_key as read_group_key
from catalog_api.event_groups
where event_id = :'active_event_id' \gset

select is_effectively_canceled as active_occ_eff_canceled
from catalog_api.occurrences
where id = :'active_occ_id' \gset

select is_effectively_canceled as canceled_occ_eff_canceled
from catalog_api.occurrences
where id = :'canceled_occ_id' \gset

select is_effectively_canceled as inherited_occ_eff_canceled
from catalog_api.occurrences
where id = :'inherited_canceled_occ_id' \gset

select official_url as event_wide_official_url, is_effectively_canceled as event_wide_eff_canceled
from catalog_api.ticket_opportunities
where id = :'event_wide_opp_id' \gset

select official_url as selected_official_url, is_effectively_canceled as all_canceled_selected_eff_canceled
from catalog_api.ticket_opportunities
where id = :'all_canceled_selected_opp_id' \gset

select is_effectively_canceled as partial_selected_eff_canceled
from catalog_api.ticket_opportunities
where id = :'partial_selected_opp_id' \gset

select official_url as event_canceled_official_url, is_effectively_canceled as event_canceled_eff_canceled
from catalog_api.ticket_opportunities
where id = :'event_canceled_opp_id' \gset

select temporal_precision as m_date_prec, date_value::text as m_date_val, effective_tokyo_date::text as m_date_eff
from catalog_api.ticket_opportunity_milestones
where id = :'date_milestone_id' \gset

select temporal_precision as m_dt_prec, effective_tokyo_date::text as m_dt_eff
from catalog_api.ticket_opportunity_milestones
where id = :'datetime_milestone_id' \gset

select temporal_precision as m_win_prec, effective_tokyo_date::text as m_win_eff
from catalog_api.ticket_opportunity_milestones
where id = :'window_milestone_id' \gset

select count(*)::integer as target_count
from catalog_api.ticket_opportunity_target_occurrences
where opportunity_id = :'partial_selected_opp_id' \gset

reset role;
select pg_catalog.set_config('search_path', :'saved_search_path', true);

select is(:'read_event_title'::text, 'Catalog API Active Event'::text, 'catalog_api_reader reads event title through catalog_api.events');
select is(:'read_genre_key'::text, 'kabuki'::text, 'catalog_api_reader reads event genre key through catalog_api.events');
select is(:'read_group_key'::text, 'catalog-api-test-group'::text, 'catalog_api_reader reads event groups through catalog_api.event_groups');
select is(:'active_occ_eff_canceled'::boolean, false, 'active occurrence is not effectively canceled');
select is(:'canceled_occ_eff_canceled'::boolean, true, 'directly canceled occurrence is effectively canceled');
select is(:'inherited_occ_eff_canceled'::boolean, true, 'occurrence under canceled event is effectively canceled');
select is(:'event_wide_official_url'::text, 'https://example.test/events/active'::text, 'official_url falls back to event.source_url when opportunity.source_url is null');
select is(:'event_wide_eff_canceled'::boolean, false, 'event_wide opportunity under active event is not canceled by one canceled occurrence');
select is(:'selected_official_url'::text, 'https://example.test/tickets/all-canceled'::text, 'official_url prefers opportunity.source_url when present');
select is(:'all_canceled_selected_eff_canceled'::boolean, true, 'selected_occurrences opportunity with all targets canceled is effectively canceled');
select is(:'partial_selected_eff_canceled'::boolean, false, 'selected_occurrences opportunity with an active target is not effectively canceled');
select is(:'event_canceled_official_url'::text, 'https://example.test/events/canceled'::text, 'event-canceled opportunity carries parent official_url');
select is(:'event_canceled_eff_canceled'::boolean, true, 'opportunity under canceled event is effectively canceled');
select is(:'m_date_prec'::text, 'date'::text, 'date milestone preserves temporal_precision=date');
select is(:'m_date_val'::text, '2026-12-16'::text, 'date milestone preserves exact calendar date');
select is(:'m_date_eff'::text, '2026-12-16'::text, 'date milestone effective_tokyo_date equals date_value');
select is(:'m_dt_prec'::text, 'datetime'::text, 'datetime milestone preserves temporal_precision=datetime');
select is(:'m_dt_eff'::text, '2026-12-17'::text, 'datetime milestone effective_tokyo_date resolves in Asia/Tokyo');
select is(:'m_win_prec'::text, 'window'::text, 'window milestone preserves temporal_precision=window');
select is(:'m_win_eff'::text, '2026-12-20'::text, 'window milestone effective_tokyo_date uses ends_at in Asia/Tokyo');
select is(:'target_count'::integer, 2, 'catalog_api_reader reads ticket_opportunity_target_occurrences');

-- 5. Verify catalog_api_reader CANNOT read any base public or personal table,
-- CANNOT write through views or base tables, and CANNOT call app RPCs.
select throws_ok(
  $$ select pg_temp.exec_as_catalog_api_reader('select 1 from public.events limit 1') $$,
  '42501',
  null,
  'catalog_api_reader cannot select directly from public.events'
);

select throws_ok(
  $$ select pg_temp.exec_as_catalog_api_reader('select 1 from public.event_occurrences limit 1') $$,
  '42501',
  null,
  'catalog_api_reader cannot select directly from public.event_occurrences'
);

select throws_ok(
  $$ select pg_temp.exec_as_catalog_api_reader('select 1 from public.occurrence_participations limit 1') $$,
  '42501',
  null,
  'catalog_api_reader cannot read public.occurrence_participations'
);

select throws_ok(
  $$ select pg_temp.exec_as_catalog_api_reader('select 1 from public.user_ticket_opportunity_states limit 1') $$,
  '42501',
  null,
  'catalog_api_reader cannot read public.user_ticket_opportunity_states'
);

select throws_ok(
  $$ select pg_temp.exec_as_catalog_api_reader('select 1 from public.personal_schedule_entries limit 1') $$,
  '42501',
  null,
  'catalog_api_reader cannot read public.personal_schedule_entries'
);

select throws_ok(
  $$ select pg_temp.exec_as_catalog_api_reader('select 1 from public.occurrence_invitations limit 1') $$,
  '42501',
  null,
  'catalog_api_reader cannot read public.occurrence_invitations'
);

select throws_ok(
  $$ select pg_temp.exec_as_catalog_api_reader('select 1 from public.notifications limit 1') $$,
  '42501',
  null,
  'catalog_api_reader cannot read public.notifications'
);

select throws_ok(
  $$ select pg_temp.exec_as_catalog_api_reader('select 1 from auth.users limit 1') $$,
  '42501',
  null,
  'catalog_api_reader cannot read auth.users'
);

select ok(
  pg_temp.capture_sqlstate_as_catalog_api_reader(
    format('update catalog_api.events set title = ''tampered'' where id = %L', :'active_event_id')
  ) in ('42501', '55000'),
  'catalog_api_reader cannot update catalog_api.events'
);

select ok(
  pg_temp.capture_sqlstate_as_catalog_api_reader(
    format('delete from catalog_api.events where id = %L', :'active_event_id')
  ) in ('42501', '55000'),
  'catalog_api_reader cannot delete from catalog_api.events'
);

select throws_ok(
  $$ select pg_temp.exec_as_catalog_api_reader('insert into public.events (owner_id, title, starts_on, ends_on) values (pg_catalog.gen_random_uuid(), ''x'', ''2026-12-20'', ''2026-12-20'')') $$,
  '42501',
  null,
  'catalog_api_reader cannot insert into public.events'
);

select throws_ok(
  format(
    $$ select pg_temp.exec_as_catalog_api_reader(%L) $$,
    format('update public.events set title = ''tampered'' where id = %L', :'active_event_id')
  ),
  '42501',
  null,
  'catalog_api_reader cannot update public.events'
);

select throws_ok(
  format(
    $$ select pg_temp.exec_as_catalog_api_reader(%L) $$,
    format('delete from public.events where id = %L', :'active_event_id')
  ),
  '42501',
  null,
  'catalog_api_reader cannot delete from public.events'
);

select throws_ok(
  format(
    $$ select pg_temp.exec_as_catalog_api_reader(%L) $$,
    format('select public.delete_event(%L::uuid)', :'active_event_id')
  ),
  '42501',
  null,
  'catalog_api_reader cannot execute public.delete_event'
);

-- 6. Verify anon and authenticated cannot access catalog_api views.
call pg_temp.auth_as_anon();
select throws_ok(
  $$ select 1 from catalog_api.events limit 1 $$,
  '42501',
  null,
  'anon cannot select from catalog_api.events'
);

call pg_temp.auth_as_user(:'member_id');
select throws_ok(
  $$ select 1 from catalog_api.events limit 1 $$,
  '42501',
  null,
  'authenticated cannot select from catalog_api.events'
);

call pg_temp.auth_as_admin();

select * from finish();
rollback;
