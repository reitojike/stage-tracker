import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import pg from 'pg';
import { readLocalSupabaseStatus } from './support/localSupabase.ts';
import {
  createAdminClient,
  createAnonymousClient,
  createTestActor,
  deleteTestActor,
  type TestActor,
} from './support/testActors.ts';

// Real local Supabase/Postgres RLS & privilege boundary tests for
// `public.google_calendar_targets` (Issue #1030 PR 1, Spec 014).
//
// Mirrors `catalogCreators.test.ts`: every end-user assertion runs through an
// anon-key client (anonymous or signed-in authenticated user), while
// `service_role` is exercised specifically to confirm the operator write path
// and to set up/inspect fixtures.

const PASSWORD = 'Str0ng-Test-Passw0rd!';
const INITIAL_CALENDAR_A = 'rls-target-a-initial@example.test';
const UPDATED_CALENDAR_A = 'rls-target-a-updated@example.test';
const CALENDAR_B = 'rls-target-b@example.test';

let userA: TestActor;
let userB: TestActor;
let unregisteredUser: TestActor;
const createdActors: TestActor[] = [];

before(async () => {
  userA = await createTestActor('rls-gcal-user-a', PASSWORD);
  createdActors.push(userA);
  userB = await createTestActor('rls-gcal-user-b', PASSWORD);
  createdActors.push(userB);
  unregisteredUser = await createTestActor('rls-gcal-unregistered', PASSWORD);
  createdActors.push(unregisteredUser);

  const admin = createAdminClient();
  const { error } = await admin.from('google_calendar_targets').insert([
    {
      user_id: userA.user.id,
      calendar_id: INITIAL_CALENDAR_A,
      updated_at: '2026-01-01T00:00:00.000Z',
    },
    {
      user_id: userB.user.id,
      calendar_id: CALENDAR_B,
      updated_at: '2026-01-01T00:00:00.000Z',
    },
  ]);
  assert.equal(error, null, `expected service_role fixture insert to succeed: ${error?.message}`);
});

after(async () => {
  const results = await Promise.allSettled(createdActors.map((actor) => deleteTestActor(actor)));
  const failures = results.filter((result) => result.status === 'rejected');
  if (failures.length > 0) {
    const messages = failures.map((failure) =>
      failure.reason instanceof Error ? failure.reason.message : String(failure.reason),
    );
    throw new Error(`test actor cleanup failed:\n${messages.join('\n')}`);
  }
});

// --- Own-row-only SELECT for authenticated ---

void test('an authenticated user can read their own google_calendar_targets row', async () => {
  const { data, error } = await userA.client
    .from('google_calendar_targets')
    .select('user_id, calendar_id')
    .eq('user_id', userA.user.id);
  assert.equal(error, null);
  assert.deepEqual(data, [{ user_id: userA.user.id, calendar_id: INITIAL_CALENDAR_A }]);
});

void test('an authenticated user cannot read another user’s google_calendar_targets row', async () => {
  const { data, error } = await userA.client
    .from('google_calendar_targets')
    .select()
    .eq('user_id', userB.user.id);
  assert.equal(error, null);
  assert.deepEqual(data, [], 'expected another user’s calendar target row to be invisible');
});

void test('an unfiltered read returns only the caller’s own google_calendar_targets row', async () => {
  const { data, error } = await userA.client.from('google_calendar_targets').select('user_id');
  assert.equal(error, null);
  assert.deepEqual(
    data.map((row) => row.user_id),
    [userA.user.id],
  );
});

void test('an unregistered authenticated user sees zero rows in google_calendar_targets', async () => {
  const { data, error } = await unregisteredUser.client.from('google_calendar_targets').select();
  assert.equal(error, null);
  assert.deepEqual(data, []);
});

// --- Authenticated write denial ---

void test('an authenticated user cannot self-register a calendar_id', async () => {
  const { error } = await unregisteredUser.client
    .from('google_calendar_targets')
    .insert({ user_id: unregisteredUser.user.id, calendar_id: 'self-registered@example.test' });
  assert.ok(error, 'expected authenticated INSERT to be denied');
  assert.equal(error.code, '42501');

  const { data } = await unregisteredUser.client.from('google_calendar_targets').select();
  assert.deepEqual(data, [], 'expected no row to be created after denied INSERT');
});

void test('an authenticated user cannot update their own google_calendar_targets row', async () => {
  const { error } = await userA.client
    .from('google_calendar_targets')
    .update({ calendar_id: 'hijacked-by-self@example.test' })
    .eq('user_id', userA.user.id);
  assert.ok(error, 'expected authenticated UPDATE to be denied');
  assert.equal(error.code, '42501');

  const { data } = await userA.client
    .from('google_calendar_targets')
    .select('calendar_id')
    .eq('user_id', userA.user.id)
    .single();
  assert.equal(data?.calendar_id, INITIAL_CALENDAR_A);
});

void test('an authenticated user cannot delete their own or another user’s google_calendar_targets row', async () => {
  const { error: ownDeleteError } = await userA.client
    .from('google_calendar_targets')
    .delete()
    .eq('user_id', userA.user.id);
  assert.ok(ownDeleteError, 'expected authenticated DELETE of own row to be denied');
  assert.equal(ownDeleteError.code, '42501');

  const { error: otherDeleteError } = await userA.client
    .from('google_calendar_targets')
    .delete()
    .eq('user_id', userB.user.id);
  assert.ok(otherDeleteError, 'expected authenticated DELETE of another user’s row to be denied');
  assert.equal(otherDeleteError.code, '42501');

  const { data } = await userB.client
    .from('google_calendar_targets')
    .select('calendar_id')
    .eq('user_id', userB.user.id);
  assert.equal(data?.length, 1, 'expected user B’s row to survive');
});

// --- Anonymous denial ---

void test('anonymous cannot read or write google_calendar_targets', async () => {
  const anon = createAnonymousClient();

  const { error: selectError } = await anon.from('google_calendar_targets').select();
  assert.ok(selectError, 'expected anonymous SELECT to be denied');
  assert.equal(selectError.code, '42501');

  const { error: insertError } = await anon
    .from('google_calendar_targets')
    .insert({ user_id: unregisteredUser.user.id, calendar_id: 'anon@example.test' });
  assert.ok(insertError, 'expected anonymous INSERT to be denied');
  assert.equal(insertError.code, '42501');

  const { error: updateError } = await anon
    .from('google_calendar_targets')
    .update({ calendar_id: 'anon@example.test' })
    .eq('user_id', userA.user.id);
  assert.ok(updateError, 'expected anonymous UPDATE to be denied');
  assert.equal(updateError.code, '42501');

  const { error: deleteError } = await anon
    .from('google_calendar_targets')
    .delete()
    .eq('user_id', userA.user.id);
  assert.ok(deleteError, 'expected anonymous DELETE to be denied');
  assert.equal(deleteError.code, '42501');
});

// --- service_role operator write path & CHECK constraints ---

void test('service_role can upsert (update) and delete rows, while blank calendar_id is rejected', async () => {
  const admin = createAdminClient();

  const { error: blankError } = await admin
    .from('google_calendar_targets')
    .insert({ user_id: unregisteredUser.user.id, calendar_id: '   ' });
  assert.ok(blankError, 'expected blank calendar_id to be rejected');
  assert.equal(blankError.code, '23514');

  const { error: paddedError } = await admin
    .from('google_calendar_targets')
    .insert({ user_id: unregisteredUser.user.id, calendar_id: ' padded@example.test ' });
  assert.ok(paddedError, 'expected whitespace-padded calendar_id to be rejected');
  assert.equal(paddedError.code, '23514');

  const { data: updated, error: upsertError } = await admin
    .from('google_calendar_targets')
    .upsert({ user_id: userA.user.id, calendar_id: UPDATED_CALENDAR_A }, { onConflict: 'user_id' })
    .select('calendar_id, updated_at')
    .single();
  assert.equal(upsertError, null);
  assert.equal(updated.calendar_id, UPDATED_CALENDAR_A);
  assert.ok(
    new Date(updated.updated_at).getTime() > new Date('2026-01-01T00:00:00.000Z').getTime(),
    'expected BEFORE UPDATE trigger to advance updated_at',
  );

  // Restore userA's initial value to avoid order dependence with other tests,
  // and verify service_role INSERT + DELETE lifecycle on unregisteredUser.
  const { error: restoreError } = await admin
    .from('google_calendar_targets')
    .update({ calendar_id: INITIAL_CALENDAR_A })
    .eq('user_id', userA.user.id);
  assert.equal(restoreError, null);

  const { error: tempInsertError } = await admin
    .from('google_calendar_targets')
    .insert({ user_id: unregisteredUser.user.id, calendar_id: 'temp-service-write@example.test' });
  assert.equal(tempInsertError, null);

  const { error: tempDeleteError } = await admin
    .from('google_calendar_targets')
    .delete()
    .eq('user_id', unregisteredUser.user.id);
  assert.equal(tempDeleteError, null);
});

// --- ON DELETE CASCADE on auth.users ---

void test('deleting an auth user cascades to remove their google_calendar_targets row', async () => {
  const disposable = await createTestActor('rls-gcal-cascade', PASSWORD);
  const admin = createAdminClient();
  try {
    const { error: insertError } = await admin
      .from('google_calendar_targets')
      .insert({ user_id: disposable.user.id, calendar_id: 'cascade-target@example.test' });
    assert.equal(insertError, null);

    await deleteTestActor(disposable);

    const { data, error: selectError } = await admin
      .from('google_calendar_targets')
      .select('user_id')
      .eq('user_id', disposable.user.id);
    assert.equal(selectError, null);
    assert.deepEqual(data, [], 'expected calendar target row to be deleted with its auth user');
  } catch (error) {
    await deleteTestActor(disposable).catch(() => undefined);
    throw error;
  }
});

// --- Direct Postgres privilege inspection ---

void test('authenticated holds only SELECT and anon holds nothing on google_calendar_targets', async () => {
  const status = readLocalSupabaseStatus();
  const client = new pg.Client({ connectionString: status.dbUrl });
  await client.connect();
  try {
    const queryGrants = async (grantee: 'authenticated' | 'anon'): Promise<string[]> => {
      const { rows } = await client.query<{ privilege_type: string }>(
        `select distinct privilege_type
         from information_schema.role_table_grants
         where table_schema = 'public'
           and table_name = 'google_calendar_targets'
           and grantee = $1
         union
         select distinct privilege_type
         from information_schema.role_column_grants
         where table_schema = 'public'
           and table_name = 'google_calendar_targets'
           and grantee = $1`,
        [grantee],
      );
      return rows.map((row) => row.privilege_type).sort();
    };

    assert.deepEqual(
      await queryGrants('authenticated'),
      ['SELECT'],
      'expected authenticated to hold SELECT and nothing else on google_calendar_targets',
    );
    assert.deepEqual(
      await queryGrants('anon'),
      [],
      'expected anon to hold zero privileges on google_calendar_targets',
    );
  } finally {
    await client.end();
  }
});
