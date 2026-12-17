// One-off, manually-run guardrail proof (Issue #3 "Guardrail proof").
//
// This is deliberately NOT part of `npm run test:rls` / blocking verify: it
// temporarily breaks real RLS policies and grants against the local
// database to prove the corresponding negative tests actually depend on
// them (would go red without them), then restores everything. Run it
// manually against a running local Supabase (`npm run db:start` /
// `npm run db:reset` first) and capture the output as PR evidence.
//
// Uses a direct superuser Postgres connection (from `supabase status`'s
// DB_URL) for the fault injection itself - this is the admin/fault-
// injection path, not the RLS assertion path. Each assertion below still
// goes through anon-key clients exactly like test/rls/events.test.ts.

import assert from 'node:assert/strict';
import pg from 'pg';
import { importOpportunity } from './support/ticketOpportunityFixtures.ts';
import {
  createTestActor,
  deleteTestActorsSequentially,
  grantCatalogCreator,
  revokeCatalogCreator,
} from './support/testActors.ts';
import { readLocalSupabaseStatus } from './support/localSupabase.ts';

const status = readLocalSupabaseStatus();

// See test/rls/catalogCreators.test.ts's identical helper for why this is
// derived from "now" rather than a wide static range.
const TOKYO_OFFSET_MS = 9 * 60 * 60 * 1000;
function todayTokyoDate() {
  const tokyo = new Date(Date.now() + TOKYO_OFFSET_MS);
  const year = String(tokyo.getUTCFullYear()).padStart(4, '0');
  const month = String(tokyo.getUTCMonth() + 1).padStart(2, '0');
  const day = String(tokyo.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// Direct authenticated INSERT into events is unsupported since Issue #17;
// create_event (Issue #88, renamed from create_event_with_occurrence) is the
// only supported create path, so every fixture event below goes through it
// instead of `.insert()`.
async function createEventAsOwner(client) {
  const { data, error } = await client.rpc('create_event', {
    p_title: `guardrail proof event ${Date.now()}-${Math.random().toString(36).slice(2)}`,
    p_starts_on: todayTokyoDate(),
    p_ends_on: todayTokyoDate(),
    p_starts_at: new Date().toISOString(),
  });
  if (error || !data) {
    throw new Error(`fixture create_event failed: ${error?.message}`);
  }
  return data;
}

// Issue #30: an occurrence the given actor is attending, i.e. the state
// every participation/invitation guardrail below starts from. The event is
// created by the actor themselves only because create_event_with_occurrence
// is the supported create path - event ownership confers no invite right,
// so it is irrelevant to what these proofs are testing.
async function createAttendedOccurrence(actor, visibility) {
  const event = await createEventAsOwner(actor.client);
  const { data: occurrences, error: occurrencesError } = await actor.client
    .from('event_occurrences')
    .select()
    .eq('event_id', event.id);
  if (occurrencesError || occurrences.length !== 1) {
    throw new Error(
      `fixture occurrence lookup failed for event ${event.id}: ${occurrencesError?.message ?? `found ${occurrences?.length}`}`,
    );
  }
  const occurrenceId = occurrences[0].id;

  const { data: participation, error } = await actor.client
    .from('occurrence_participations')
    .insert({
      occurrence_id: occurrenceId,
      user_id: actor.user.id,
      status: 'attending',
      visibility,
    })
    .select()
    .single();
  if (error || !participation) {
    throw new Error(`fixture participation insert failed: ${error?.message}`);
  }
  return { occurrenceId, participation };
}

async function withPgClient(run) {
  const client = new pg.Client({ connectionString: status.dbUrl });
  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

async function withBrokenPolicy(policyName, breakSql, restoreSql, proveRedBehavior) {
  console.log(`\n--- breaking ${policyName} ---`);
  try {
    // breakSql runs inside this try, so a failure partway through a
    // multi-statement break (e.g. connection drop) still attempts restore
    // rather than leaving real local RLS state broken.
    await withPgClient((client) => client.query(breakSql));
    await proveRedBehavior();
    console.log(
      `OK: negative test for ${policyName} goes red without the real policy, as expected.`,
    );
  } finally {
    // Restore through a fresh connection: a break-time failure (e.g. a
    // dropped connection, or an aborted transaction from a failed
    // statement) can leave the connection that ran breakSql unusable for a
    // further query.
    await withPgClient((client) => client.query(restoreSql));
    console.log(`restored ${policyName}`);
  }
}

let actorA;
let actorB;
let stranger;
let primaryError;

try {
  // actorA creates every fixture event, so it holds designated catalog
  // creator membership (Issue #29). actorB deliberately does not - the
  // creator gate item below injects that membership temporarily to prove
  // the create denial actually depends on it.
  actorA = await createTestActor('guardrail-a', 'Str0ng-Test-Passw0rd!', {
    designatedCatalogCreator: true,
  });
  actorB = await createTestActor('guardrail-b', 'Str0ng-Test-Passw0rd!');
  stranger = await createTestActor('guardrail-stranger', 'Str0ng-Test-Passw0rd!');

  // 1. events_select_authenticated: without it, RLS default-denies SELECT
  // for authenticated too, so "authenticated user can read another user's
  // event" must start returning zero rows. The fixture row is created
  // before the policy is broken, since the RPC's RETURNING also needs
  // SELECT visibility.
  {
    const created = await createEventAsOwner(actorA.client);
    await withBrokenPolicy(
      'events_select_authenticated',
      'drop policy events_select_authenticated on public.events;',
      `create policy events_select_authenticated on public.events
         for select to authenticated using (true);`,
      async () => {
        const { data } = await actorB.client.from('events').select().eq('id', created.id);
        assert.deepEqual(
          data,
          [],
          'expected read to go red (empty) with the select policy dropped',
        );
      },
    );
  }

  // 2. Direct authenticated INSERT into events is blocked primarily by the
  // revoked table grant (Issue #17), with events_insert_own's WITH CHECK
  // kept as defense-in-depth. Breaking the grant alone would not go red
  // (WITH CHECK would still block a spoofed owner_id), so - mirroring item
  // 4 below - both layers are relaxed together here to prove that
  // "authenticated client cannot directly INSERT into events" actually
  // depends on this combination, not on some other mechanism.
  await withBrokenPolicy(
    'events INSERT grant + events_insert_own (relaxed together)',
    `grant insert (owner_id, title, venue, source_url, memo) on public.events to authenticated;
     drop policy events_insert_own on public.events;
     create policy events_insert_own on public.events
       for insert to authenticated with check (true);`,
    // The restore below re-creates events_insert_own with its *current*
    // definition, which since Issue #29 also requires designated catalog
    // creator membership. Restoring the pre-#29 definition here would
    // silently drop that layer from the local database after this script
    // ran - a fault injection that quietly leaves a hole behind is worse
    // than no proof at all.
    `revoke insert on public.events from authenticated;
     drop policy events_insert_own on public.events;
     create policy events_insert_own on public.events
       for insert to authenticated with check (
         owner_id = auth.uid()
         and exists (
           select 1 from public.catalog_creators cc where cc.user_id = auth.uid()
         )
       );`,
    async () => {
      const { data, error } = await actorA.client
        .from('events')
        .insert({
          owner_id: actorB.user.id,
          title: `guardrail proof direct insert ${Date.now()}`,
        })
        .select()
        .single();
      assert.equal(
        error,
        null,
        'expected direct INSERT (with a spoofed owner_id) to go red (succeed) with both layers relaxed',
      );
      assert.equal(data.owner_id, actorB.user.id);
    },
  );

  // 3. events_update_own: replacing USING/WITH CHECK with `true` must let a
  // non-owner update succeed, proving "user B cannot update user A's event"
  // depends on this policy.
  await withBrokenPolicy(
    'events_update_own',
    `drop policy events_update_own on public.events;
     create policy events_update_own on public.events
       for update to authenticated using (true) with check (true);`,
    `drop policy events_update_own on public.events;
     create policy events_update_own on public.events
       for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());`,
    async () => {
      const created = await createEventAsOwner(actorA.client);
      const { data, error } = await actorB.client
        .from('events')
        .update({ title: 'hijacked while policy is broken' })
        .eq('id', created.id)
        .select();
      assert.equal(error, null);
      assert.equal(
        data.length,
        1,
        'expected non-owner update to go red (succeed) with the update policy broken',
      );
    },
  );

  // 4. owner_id column grant: owner transfer is actually blocked by two
  // independent layers (RLS's WITH CHECK on owner_id, and the column-level
  // UPDATE grant that excludes owner_id). To isolate and prove the grant
  // layer specifically, both must be broken together here - breaking only
  // the grant (leaving WITH CHECK intact) still correctly denies the
  // transfer, which is defense-in-depth working as designed, not a gap.
  await withBrokenPolicy(
    'events owner_id column grant (with RLS WITH CHECK also relaxed)',
    `drop policy events_update_own on public.events;
     create policy events_update_own on public.events
       for update to authenticated using (owner_id = auth.uid()) with check (true);
     grant update (owner_id) on public.events to authenticated;`,
    `revoke update (owner_id) on public.events from authenticated;
     drop policy events_update_own on public.events;
     create policy events_update_own on public.events
       for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());`,
    async () => {
      const created = await createEventAsOwner(actorA.client);
      const { data, error } = await actorA.client
        .from('events')
        .update({ owner_id: actorB.user.id })
        .eq('id', created.id)
        .select()
        .single();
      assert.equal(
        error,
        null,
        'expected owner transfer to go red (succeed) with both the grant and WITH CHECK relaxed',
      );
      assert.equal(data.owner_id, actorB.user.id);
    },
  );

  // 5. create_event's EXECUTE grant to authenticated: this is the only
  // thing letting a normal client reach the RPC at all (the function itself
  // runs SECURITY DEFINER regardless). Revoking it must make even a
  // legitimate, non-spoofing call fail.
  await withBrokenPolicy(
    'create_event EXECUTE grant',
    `revoke execute on function public.create_event(
       text, date, date, text, text, text, timestamptz, timestamptz, timestamptz
     ) from authenticated;`,
    `grant execute on function public.create_event(
       text, date, date, text, text, text, timestamptz, timestamptz, timestamptz
     ) to authenticated;`,
    async () => {
      const { error } = await actorA.client.rpc('create_event', {
        p_title: `guardrail proof rpc execute ${Date.now()}`,
        p_starts_on: todayTokyoDate(),
        p_ends_on: todayTokyoDate(),
        p_starts_at: new Date().toISOString(),
      });
      assert.ok(error, 'expected the create RPC to go red (denied) with its EXECUTE grant revoked');
    },
  );

  // 6. event_occurrences_select_authenticated: without it, RLS
  // default-denies SELECT for authenticated too, so "authenticated user
  // can read another owner's occurrence" must start returning zero rows.
  {
    const created = await createEventAsOwner(actorA.client);
    const { data: occurrence, error: occurrenceError } = await actorA.client
      .from('event_occurrences')
      .select()
      .eq('event_id', created.id)
      .single();
    if (occurrenceError || !occurrence) {
      throw new Error(`fixture occurrence lookup failed: ${occurrenceError?.message}`);
    }
    await withBrokenPolicy(
      'event_occurrences_select_authenticated',
      'drop policy event_occurrences_select_authenticated on public.event_occurrences;',
      `create policy event_occurrences_select_authenticated on public.event_occurrences
         for select to authenticated using (true);`,
      async () => {
        const { data } = await actorB.client
          .from('event_occurrences')
          .select()
          .eq('id', occurrence.id);
        assert.deepEqual(
          data,
          [],
          'expected read to go red (empty) with the select policy dropped',
        );
      },
    );
  }

  // 7. event_occurrences_insert_own: replacing its WITH CHECK with `true`
  // must let a non-owner insert an occurrence for someone else's event,
  // proving "non-owner cannot insert an occurrence for someone else's
  // event" depends on this policy.
  await withBrokenPolicy(
    'event_occurrences_insert_own',
    `drop policy event_occurrences_insert_own on public.event_occurrences;
     create policy event_occurrences_insert_own on public.event_occurrences
       for insert to authenticated with check (true);`,
    `drop policy event_occurrences_insert_own on public.event_occurrences;
     create policy event_occurrences_insert_own on public.event_occurrences
       for insert to authenticated with check (
         exists (
           select 1 from public.events e
           where e.id = event_id and e.owner_id = auth.uid()
         )
       );`,
    async () => {
      const created = await createEventAsOwner(actorA.client);
      const { data, error } = await actorB.client
        .from('event_occurrences')
        .insert({ event_id: created.id, starts_at: new Date().toISOString() })
        .select()
        .single();
      assert.equal(
        error,
        null,
        'expected a non-owner occurrence insert to go red (succeed) with the insert policy broken',
      );
      assert.equal(data.event_id, created.id);
    },
  );

  // 8. event_occurrences_update_own: replacing USING/WITH CHECK with `true`
  // must let a non-owner update someone else's occurrence, proving
  // "non-owner cannot update an occurrence" depends on this policy.
  await withBrokenPolicy(
    'event_occurrences_update_own',
    `drop policy event_occurrences_update_own on public.event_occurrences;
     create policy event_occurrences_update_own on public.event_occurrences
       for update to authenticated using (true) with check (true);`,
    `drop policy event_occurrences_update_own on public.event_occurrences;
     create policy event_occurrences_update_own on public.event_occurrences
       for update to authenticated using (
         exists (
           select 1 from public.events e
           where e.id = event_id and e.owner_id = auth.uid()
         )
       )
       with check (
         exists (
           select 1 from public.events e
           where e.id = event_id and e.owner_id = auth.uid()
         )
       );`,
    async () => {
      const created = await createEventAsOwner(actorA.client);
      const { data: occurrence, error: occurrenceError } = await actorA.client
        .from('event_occurrences')
        .select()
        .eq('event_id', created.id)
        .single();
      if (occurrenceError || !occurrence) {
        throw new Error(`fixture occurrence lookup failed: ${occurrenceError?.message}`);
      }
      const { data, error } = await actorB.client
        .from('event_occurrences')
        .update({ starts_at: new Date(0).toISOString() })
        .eq('id', occurrence.id)
        .select();
      assert.equal(error, null);
      assert.equal(
        data.length,
        1,
        'expected a non-owner occurrence update to go red (succeed) with the update policy broken',
      );
    },
  );

  // 9. event_id column grant: reassigning an occurrence to a different
  // parent event is actually blocked by two independent layers (RLS's
  // WITH CHECK re-evaluating ownership of the *new* event_id, and the
  // column-level UPDATE grant that excludes event_id entirely). Mirroring
  // item 4's owner_id case, both must be broken together here - breaking
  // only the grant (leaving WITH CHECK intact) would still correctly deny
  // reassignment to an event the caller doesn't own, which is
  // defense-in-depth working as designed, not a gap.
  await withBrokenPolicy(
    'event_occurrences event_id column grant (with RLS WITH CHECK also relaxed)',
    `drop policy event_occurrences_update_own on public.event_occurrences;
     create policy event_occurrences_update_own on public.event_occurrences
       for update to authenticated using (
         exists (
           select 1 from public.events e
           where e.id = event_id and e.owner_id = auth.uid()
         )
       ) with check (true);
     grant update (event_id) on public.event_occurrences to authenticated;`,
    `revoke update (event_id) on public.event_occurrences from authenticated;
     drop policy event_occurrences_update_own on public.event_occurrences;
     create policy event_occurrences_update_own on public.event_occurrences
       for update to authenticated using (
         exists (
           select 1 from public.events e
           where e.id = event_id and e.owner_id = auth.uid()
         )
       )
       with check (
         exists (
           select 1 from public.events e
           where e.id = event_id and e.owner_id = auth.uid()
         )
       );`,
    async () => {
      const createdA = await createEventAsOwner(actorA.client);
      const createdA2 = await createEventAsOwner(actorA.client);
      const { data: occurrence, error: occurrenceError } = await actorA.client
        .from('event_occurrences')
        .select()
        .eq('event_id', createdA.id)
        .single();
      if (occurrenceError || !occurrence) {
        throw new Error(`fixture occurrence lookup failed: ${occurrenceError?.message}`);
      }
      const { data, error } = await actorA.client
        .from('event_occurrences')
        .update({ event_id: createdA2.id })
        .eq('id', occurrence.id)
        .select()
        .single();
      assert.equal(
        error,
        null,
        'expected occurrence reassignment to go red (succeed) with both the grant and WITH CHECK relaxed',
      );
      assert.equal(data.event_id, createdA2.id);
    },
  );

  // 10-13. Add permissive policies alongside the real owner policies.
  // UPDATE and DELETE also need visibility of the target row.
  {
    const table = 'user_ticket_opportunity_states';
    const event = await createEventAsOwner(actorA.client);
    const opportunity = await importOpportunity(event.id);
    const row = { user_id: actorA.user.id, opportunity_id: opportunity.id, status: 'planned' };
    const read = () => actorB.client.from(table).select().eq('opportunity_id', opportunity.id);
    const verify = async (expected) => {
      const result = await actorA.client
        .from(table)
        .select('status')
        .eq('opportunity_id', opportunity.id);
      assert.equal(result.error, null);
      assert.deepEqual(result.data, expected);
    };
    const relax = (operation, prove) => {
      const commands = ['update', 'delete'].includes(operation)
        ? ['select', operation]
        : [operation];
      return withBrokenPolicy(
        table + '_' + operation + '_own',
        commands
          .map((cmd) => {
            const clause = cmd === 'insert' ? 'with check (true)' : 'using (true)';
            return `create policy proof_${cmd} on public.${table} for ${cmd} to authenticated ${clause};`;
          })
          .join(' '),
        commands.map((cmd) => `drop policy if exists proof_${cmd} on public.${table};`).join(' '),
        prove,
      );
    };
    await relax('insert', async () => {
      assert.equal((await actorB.client.from(table).insert(row)).error, null);
      await verify([{ status: 'planned' }]);
    });
    await relax('select', async () => {
      const result = await read();
      assert.equal(result.error, null);
      assert.equal(result.data.length, 1);
      assert.equal(result.data[0].user_id, actorA.user.id);
    });
    await relax('update', async () => {
      const result = await actorB.client
        .from(table)
        .update({ status: 'applied' })
        .eq('opportunity_id', opportunity.id);
      assert.equal(result.error, null);
      await verify([{ status: 'applied' }]);
    });
    await relax('delete', async () => {
      const result = await actorB.client.from(table).delete().eq('opportunity_id', opportunity.id);
      assert.equal(result.error, null);
      await verify([]);
    });
  }

  // 15. The designated catalog creator gate (Issue #29). Unlike the items
  // above, the mechanism under test is data (a public.catalog_creators
  // row), not a policy or grant - so the fault is injected by *granting*
  // membership to actorB, which must make "a non-creator cannot create an
  // event" go red. This proves that denial depends on the membership row
  // rather than on some unrelated failure (a broken RPC, a missing EXECUTE
  // grant, an invalid session) that would deny actorB anyway.
  //
  // Granting/revoking goes through service_role rather than the superuser
  // connection used elsewhere here, because that is the same path the real
  // operational script uses.
  {
    console.log('\n--- breaking designated catalog creator gate (granting actorB) ---');
    // Baseline first: without membership, the create must be denied. If
    // this ever stopped holding, the "red" assertion below would prove
    // nothing.
    const { error: deniedBefore } = await actorB.client.rpc('create_event', {
      p_title: `guardrail proof creator gate baseline ${Date.now()}`,
      p_starts_on: todayTokyoDate(),
      p_ends_on: todayTokyoDate(),
      p_starts_at: new Date().toISOString(),
    });
    assert.ok(deniedBefore, 'expected a non-creator to be denied before membership is granted');

    try {
      await grantCatalogCreator(actorB.user.id);
      const { data, error } = await actorB.client.rpc('create_event', {
        p_title: `guardrail proof creator gate ${Date.now()}`,
        p_starts_on: todayTokyoDate(),
        p_ends_on: todayTokyoDate(),
        p_starts_at: new Date().toISOString(),
      });
      assert.equal(
        error,
        null,
        'expected event creation to go red (succeed) once catalog creator membership is granted',
      );
      assert.equal(
        data.owner_id,
        actorB.user.id,
        'expected the creator to become the owner, unchanged by the membership gate',
      );
      console.log(
        'OK: negative test for the creator gate goes red with membership granted, as expected.',
      );
    } finally {
      await revokeCatalogCreator(actorB.user.id);
      console.log('restored designated catalog creator gate (revoked actorB)');
    }
  }

  // 16. occurrence_participations_select_visible (Issue #30): private is
  // the default, so replacing the owner-or-public condition with `true`
  // must let a stranger read someone else's private participation, proving
  // "another authenticated user cannot read a private participation"
  // depends on this policy rather than on the row simply being hard to
  // find.
  await withBrokenPolicy(
    'occurrence_participations_select_visible',
    `drop policy occurrence_participations_select_visible on public.occurrence_participations;
     create policy occurrence_participations_select_visible
       on public.occurrence_participations for select to authenticated using (true);`,
    `drop policy occurrence_participations_select_visible on public.occurrence_participations;
     create policy occurrence_participations_select_visible
       on public.occurrence_participations for select to authenticated
       using (user_id = auth.uid() or visibility = 'public');`,
    async () => {
      const { participation } = await createAttendedOccurrence(actorA, 'private');
      const { data, error } = await stranger.client
        .from('occurrence_participations')
        .select()
        .eq('id', participation.id);
      assert.equal(error, null);
      assert.equal(
        data.length,
        1,
        'expected a private participation to go red (readable) with the select policy broken',
      );
    },
  );

  // 17. occurrence_participations_insert_own: user_id is deliberately
  // grantable on INSERT (the column grant is what lets a client state whose
  // participation it is), so this policy's WITH CHECK is the only thing
  // stopping a client from recording a participation on somebody else’s
  // behalf. Replacing it with `true` must let that spoof succeed.
  await withBrokenPolicy(
    'occurrence_participations_insert_own',
    `drop policy occurrence_participations_insert_own on public.occurrence_participations;
     create policy occurrence_participations_insert_own
       on public.occurrence_participations for insert to authenticated with check (true);`,
    `drop policy occurrence_participations_insert_own on public.occurrence_participations;
     create policy occurrence_participations_insert_own
       on public.occurrence_participations for insert to authenticated
       with check (user_id = auth.uid());`,
    async () => {
      const { occurrenceId } = await createAttendedOccurrence(actorA, 'private');
      // No .select(): the SELECT policy stays intact throughout this proof
      // (see guardrail item 11), and actorB has no visibility into a
      // private row it just spoofed to actorA - a RETURNING clause would
      // fail this assertion for the wrong reason.
      const { error } = await actorB.client.from('occurrence_participations').insert({
        occurrence_id: occurrenceId,
        user_id: stranger.user.id,
        status: 'considering',
      });
      assert.equal(
        error,
        null,
        'expected an on-behalf-of insert to go red (succeed) with the insert policy broken',
      );

      const spoofed = await withPgClient((client) =>
        client.query(
          `select 1 from public.occurrence_participations where occurrence_id = $1 and user_id = $2`,
          [occurrenceId, stranger.user.id],
        ),
      );
      assert.equal(
        spoofed.rowCount,
        1,
        'expected the spoofed participation to actually exist once the insert policy is broken',
      );
    },
  );

  // 18. occurrence_participations_update_own: this is what makes
  // "only the invitee can move considering -> attending" true. Replacing
  // USING/WITH CHECK with `true` must let another user rewrite someone
  // else's status. The fixture row is public so the (intact) SELECT policy
  // gives actorB the visibility UPDATE also requires - see guardrail item
  // 12 for why that matters.
  await withBrokenPolicy(
    'occurrence_participations_update_own',
    `drop policy occurrence_participations_update_own on public.occurrence_participations;
     create policy occurrence_participations_update_own
       on public.occurrence_participations for update to authenticated
       using (true) with check (true);`,
    `drop policy occurrence_participations_update_own on public.occurrence_participations;
     create policy occurrence_participations_update_own
       on public.occurrence_participations for update to authenticated
       using (user_id = auth.uid()) with check (user_id = auth.uid());`,
    async () => {
      const { participation } = await createAttendedOccurrence(actorA, 'public');
      const { data, error } = await actorB.client
        .from('occurrence_participations')
        .update({ status: 'considering' })
        .eq('id', participation.id)
        .select();
      assert.equal(error, null);
      assert.equal(
        data.length,
        1,
        'expected a third-party status rewrite to go red (succeed) with the update policy broken',
      );
    },
  );

  // 19. occurrence_invitations_select_invitee: SELECT belongs to the invitee
  // alone, and that is load-bearing twice over. Obviously it keeps third
  // parties out. Less obviously it is half of what makes
  // public.invite_to_occurrence opaque: the already-attending branch is the
  // one that writes no invitation row, so an inviter who could list their own
  // invitations would recover the invitee's private participation status from
  // the row's presence or absence, no matter what the RPC returned.
  //
  // The fault injected here is therefore the tempting-looking widening -
  // adding `inviter_id = auth.uid()` back - and the red behavior proved is
  // that the inviter can then read the row, which is exactly the observation
  // the opacity tests in occurrenceInvitations.test.ts assert is impossible.
  await withBrokenPolicy(
    'occurrence_invitations_select_invitee',
    `drop policy occurrence_invitations_select_invitee on public.occurrence_invitations;
     create policy occurrence_invitations_select_invitee
       on public.occurrence_invitations for select to authenticated
       using (inviter_id = auth.uid() or invitee_id = auth.uid());`,
    `drop policy occurrence_invitations_select_invitee on public.occurrence_invitations;
     create policy occurrence_invitations_select_invitee
       on public.occurrence_invitations for select to authenticated
       using (invitee_id = auth.uid());`,
    async () => {
      const { occurrenceId } = await createAttendedOccurrence(actorA, 'private');
      const { error: inviteError } = await actorA.client.rpc('invite_to_occurrence', {
        p_occurrence_id: occurrenceId,
        p_invitee_id: actorB.user.id,
      });
      if (inviteError) {
        throw new Error(`fixture invite_to_occurrence failed: ${inviteError.message}`);
      }

      const { data, error } = await actorA.client
        .from('occurrence_invitations')
        .select()
        .eq('occurrence_id', occurrenceId);
      assert.equal(error, null);
      assert.equal(
        data.length,
        1,
        'expected the inviter to go red (able to read their own invitation) with the select policy widened',
      );
    },
  );

  // 19b. The same boundary from the third-party side: a stranger must not be
  // able to read an invitation they are not the invitee of.
  await withBrokenPolicy(
    'occurrence_invitations_select_invitee (widened to all authenticated)',
    `drop policy occurrence_invitations_select_invitee on public.occurrence_invitations;
     create policy occurrence_invitations_select_invitee
       on public.occurrence_invitations for select to authenticated using (true);`,
    `drop policy occurrence_invitations_select_invitee on public.occurrence_invitations;
     create policy occurrence_invitations_select_invitee
       on public.occurrence_invitations for select to authenticated
       using (invitee_id = auth.uid());`,
    async () => {
      const { occurrenceId } = await createAttendedOccurrence(actorA, 'private');
      const { error: inviteError } = await actorA.client.rpc('invite_to_occurrence', {
        p_occurrence_id: occurrenceId,
        p_invitee_id: actorB.user.id,
      });
      if (inviteError) {
        throw new Error(`fixture invite_to_occurrence failed: ${inviteError.message}`);
      }

      const { data, error } = await stranger.client
        .from('occurrence_invitations')
        .select()
        .eq('occurrence_id', occurrenceId);
      assert.equal(error, null);
      assert.equal(
        data.length,
        1,
        'expected a third party read to go red (succeed) with the select policy broken',
      );
    },
  );

  // 20. occurrence_invitations has no UPDATE grant and no UPDATE policy at
  // all (Issue #225/#230: a pending invitation is immutable and decline
  // resolves it by DELETE through the bounded RPC). That absence is what
  // keeps a client from rewriting invitation identity fields directly, so it
  // is worth proving the negative test depends on it. Both layers
  // have to be added together (like guardrail items 2 and 4): a grant with
  // no policy still default-denies, and a policy with no grant is never
  // reached. Deliberately exercised against a still-*pending* invitation
  // (decline deletes the row, leaving nothing left to UPDATE), mirroring the
  // real "pending invitation fields are not writable" test.
  await withBrokenPolicy(
    'occurrence_invitations inviter_id UPDATE grant + policy (added together)',
    `grant update (inviter_id) on public.occurrence_invitations to authenticated;
     create policy occurrence_invitations_update_own
       on public.occurrence_invitations for update to authenticated
       using (invitee_id = auth.uid()) with check (invitee_id = auth.uid());`,
    `drop policy occurrence_invitations_update_own on public.occurrence_invitations;
     revoke update on public.occurrence_invitations from authenticated;`,
    async () => {
      const { occurrenceId } = await createAttendedOccurrence(actorA, 'private');
      const { error: inviteError } = await actorA.client.rpc('invite_to_occurrence', {
        p_occurrence_id: occurrenceId,
        p_invitee_id: actorB.user.id,
      });
      if (inviteError) {
        throw new Error(`fixture invite_to_occurrence failed: ${inviteError.message}`);
      }

      // invite_to_occurrence returns void, and only the invitee can read the
      // row back - so the invitation id comes from actorB's own client.
      const { data: invitation, error: readError } = await actorB.client
        .from('occurrence_invitations')
        .select()
        .eq('occurrence_id', occurrenceId)
        .single();
      if (readError || !invitation) {
        throw new Error(`fixture invitation read failed: ${readError?.message}`);
      }

      const { data, error } = await actorB.client
        .from('occurrence_invitations')
        .update({ inviter_id: stranger.user.id })
        .eq('id', invitation.id)
        .select();
      assert.equal(error, null);
      assert.equal(
        data.length,
        1,
        'expected a direct inviter_id UPDATE to go red (succeed) once an UPDATE grant and policy exist',
      );
    },
  );

  console.log(
    '\nAll guardrail proofs complete. Every broken mechanism produced red behavior, and all were restored.',
  );
} catch (error) {
  // Captured explicitly, rather than left to propagate straight out of this
  // try, so a cleanup failure in the finally block below can't silently
  // discard it: a guardrail assertion failing here is exactly the signal
  // this script exists to surface (a policy that should have gone red
  // didn't), and standard try/finally semantics would let an unconditional
  // throw in finally erase it.
  primaryError = error;
} finally {
  // Attempt cleanup for every actor that was actually created, even if one
  // fails, but still exit non-zero if any cleanup failed - a silently-
  // swallowed cleanup failure would leave stale users/events behind while
  // reporting success.
  //
  // Sequential, not concurrent: these actors can share event/occurrence
  // rows, so running the deletes together can have one actor remove a parent
  // while another is still deleting its children. The helper exists for
  // exactly that reason and already aggregates per-actor failures.
  let cleanupError;
  try {
    await deleteTestActorsSequentially(
      [actorA, actorB, stranger].filter((actor) => actor !== undefined),
    );
  } catch (error) {
    cleanupError = error instanceof Error ? error : new Error(String(error));
  }

  if (primaryError && cleanupError) {
    throw new AggregateError(
      [primaryError, cleanupError],
      'guardrail proof failed, and test actor cleanup also failed',
    );
  }
  if (primaryError) {
    throw primaryError;
  }
  if (cleanupError) {
    throw cleanupError;
  }
}
