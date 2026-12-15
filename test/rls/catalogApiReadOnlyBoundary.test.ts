import assert from 'node:assert/strict';
import { test } from 'node:test';
import pg from 'pg';
import { readLocalSupabaseStatus } from './support/localSupabase.ts';

// Direct Postgres privilege & behavioral boundary checks for Issue #1029's
// Catalog Read API v1 dedicated role (`catalog_api_reader`) and views
// (`catalog_api.*`). Complements pgTAP `35_catalog_api_read_only_boundary_test.sql`
// with live node-postgres assertions mirroring how the Next.js Route Handlers
// query the `catalog_api` views.

const status = readLocalSupabaseStatus();

async function withPgClient<T>(run: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: status.dbUrl });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

function getPgErrorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return undefined;
  }
  const code: unknown = Reflect.get(error, 'code');
  return typeof code === 'string' ? code : undefined;
}

const EXPECTED_CATALOG_API_VIEWS = [
  'event_groups',
  'events',
  'occurrences',
  'ticket_opportunities',
  'ticket_opportunity_milestones',
  'ticket_opportunity_target_occurrences',
] as const;

void test('catalog_api_reader has SELECT only on catalog_api views and zero privileges on all public tables', async () => {
  await withPgClient(async (client) => {
    const { rows: roleRows } = await client.query<{
      rolsuper: boolean;
      rolinherit: boolean;
      rolcreaterole: boolean;
      rolcreatedb: boolean;
      rolcanlogin: boolean;
      rolreplication: boolean;
      rolbypassrls: boolean;
      rolconfig: string[] | null;
    }>(
      `select rolsuper, rolinherit, rolcreaterole, rolcreatedb,
              rolcanlogin, rolreplication, rolbypassrls, rolconfig
       from pg_catalog.pg_roles
       where rolname = 'catalog_api_reader'`,
    );
    assert.equal(roleRows.length, 1, 'expected catalog_api_reader role to exist');
    const role = roleRows[0];
    assert.ok(role !== undefined);
    assert.equal(role.rolsuper, false);
    assert.equal(role.rolinherit, false);
    assert.equal(role.rolcreaterole, false);
    assert.equal(role.rolcreatedb, false);
    assert.equal(role.rolcanlogin, false);
    assert.equal(role.rolreplication, false);
    assert.equal(role.rolbypassrls, false);
    assert.ok(
      role.rolconfig?.includes('default_transaction_read_only=on'),
      `expected default_transaction_read_only=on in rolconfig, got ${JSON.stringify(role.rolconfig)}`,
    );

    const { rows: publicGrants } = await client.query<{ tablename: string; privilege: string }>(
      `select t.tablename, p.privilege
       from pg_catalog.pg_tables t
       cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) as p(privilege)
       where t.schemaname = 'public'
         and has_table_privilege('catalog_api_reader', format('%I.%I', t.schemaname, t.tablename), p.privilege)
       order by t.tablename, p.privilege`,
    );
    assert.deepEqual(
      publicGrants,
      [],
      `expected catalog_api_reader to hold zero privileges on public tables, got ${JSON.stringify(publicGrants)}`,
    );

    const { rows: viewGrants } = await client.query<{ viewname: string; privilege: string }>(
      `select v.viewname, p.privilege
       from pg_catalog.pg_views v
       cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) as p(privilege)
       where v.schemaname = 'catalog_api'
         and has_table_privilege('catalog_api_reader', format('%I.%I', v.schemaname, v.viewname), p.privilege)
       order by v.viewname, p.privilege`,
    );
    assert.deepEqual(
      viewGrants,
      EXPECTED_CATALOG_API_VIEWS.map((viewname) => ({ viewname, privilege: 'SELECT' })),
    );
  });
});

void test('catalog_api_reader reads only catalog_api views and receives 42501 on base/personal tables and writes', async () => {
  await withPgClient(async (client) => {
    await client.query('begin');
    try {
      const { rows: userRows } = await client.query<{ id: string }>(
        `insert into auth.users (id, email)
         values (gen_random_uuid(), 'catalog-api-rls-test@example.test')
         returning id`,
      );
      const ownerId = userRows[0]?.id;
      assert.ok(ownerId !== undefined);

      const { rows: eventRows } = await client.query<{ id: string }>(
        `insert into public.events (owner_id, title, venue, source_url, starts_on, ends_on)
         values ($1, 'RLS Catalog API Event', 'Test Hall', 'https://example.test/rls-event', '2026-12-20', '2026-12-21')
         returning id`,
        [ownerId],
      );
      const eventId = eventRows[0]?.id;
      assert.ok(eventId !== undefined);

      const { rows: occRows } = await client.query<{ id: string }>(
        `insert into public.event_occurrences (event_id, starts_at)
         values ($1, '2026-12-20T18:00:00+09:00')
         returning id`,
        [eventId],
      );
      const occId = occRows[0]?.id;
      assert.ok(occId !== undefined);

      await client.query(
        `insert into public.occurrence_participations (occurrence_id, user_id, status)
         values ($1, $2, 'attending')`,
        [occId, ownerId],
      );

      // PostgreSQL 16+ grants a non-superuser CREATEROLE (`postgres`) ADMIN OPTION
      // on roles it creates without SET OPTION by default (`createrole_self_grant`
      // is empty). Grant transaction-local SET-only membership here—reverted by
      // the outer `rollback`—so this test exercises live `catalog_api_reader`
      // queries without altering production role memberships.
      await client.query('grant catalog_api_reader to current_user with inherit false, set true');
      await client.query('set local role catalog_api_reader');
      await client.query("set local search_path = ''");

      const { rows: apiEvents } = await client.query<Record<string, unknown>>(
        `select * from catalog_api.events where id = $1::uuid`,
        [eventId],
      );
      assert.equal(apiEvents.length, 1);
      const apiEvent = apiEvents[0];
      assert.ok(apiEvent !== undefined);
      assert.equal(apiEvent.title, 'RLS Catalog API Event');
      assert.equal('owner_id' in apiEvent, false);
      assert.equal('source_key' in apiEvent, false);

      const forbiddenBaseStatements = [
        'select 1 from public.events limit 1',
        'select 1 from public.event_occurrences limit 1',
        'select 1 from public.occurrence_participations limit 1',
        'select 1 from public.user_ticket_opportunity_states limit 1',
        'select 1 from public.personal_schedule_entries limit 1',
        'select 1 from auth.users limit 1',
        `update public.events set title = 'x' where id = '${eventId}'`,
        `delete from public.events where id = '${eventId}'`,
      ];

      for (const sql of forbiddenBaseStatements) {
        await client.query('savepoint sp_denied');
        let caught: unknown;
        try {
          await client.query(sql);
        } catch (error) {
          caught = error;
        } finally {
          await client.query('rollback to savepoint sp_denied');
          await client.query('release savepoint sp_denied');
        }
        assert.equal(
          getPgErrorCode(caught),
          '42501',
          `expected SQLSTATE 42501 for "${sql}", got ${String(caught)}`,
        );
      }

      const forbiddenViewWrites = [
        `update catalog_api.events set title = 'x' where id = '${eventId}'`,
        `delete from catalog_api.events where id = '${eventId}'`,
      ];

      for (const sql of forbiddenViewWrites) {
        await client.query('savepoint sp_view_denied');
        let caught: unknown;
        try {
          await client.query(sql);
        } catch (error) {
          caught = error;
        } finally {
          await client.query('rollback to savepoint sp_view_denied');
          await client.query('release savepoint sp_view_denied');
        }
        const code = getPgErrorCode(caught);
        assert.ok(
          code === '42501' || code === '55000',
          `expected SQLSTATE 42501 or 55000 for "${sql}", got ${String(caught)}`,
        );
      }
    } finally {
      await client.query('rollback');
    }
  });
});
