import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import {
  createAdminClient,
  createAnonymousClient,
  createTestActor,
  deleteTestActor,
  type TestActor,
} from './support/testActors.ts';
import {
  createEventWithOccurrence,
  createEventWithoutOccurrence,
} from './support/eventFixtures.ts';
import {
  createEventWithOpportunity,
  importOpportunity,
  opportunitySourceKey,
  readTargetOccurrencesAsAdmin,
} from './support/ticketOpportunityFixtures.ts';

// Real local Supabase/Postgres RLS/RPC tests for Issue #124's Event/
// Occurrence hard deletion (delete_event_occurrence / delete_event, both
// SECURITY DEFINER - see supabase/migrations/20260826000100_create_event_
// delete_rpcs.sql for the full design rationale this file exercises).
//
// This test exercises the current deletion contract in
// specs/005-event-occurrence-lifecycle/spec.md against the RPC implementation
// in supabase/migrations/20260826000100_create_event_delete_rpcs.sql:
// - owner-only, for both RPCs.
// - a standalone occurrence cannot be deleted while it is an explicit target
//   of a selected TicketOpportunity - no cascade/silent target narrowing.
//   The participation / invitation blockers were retired with their tables
//   (Issue #1146).
// - an event's delete removes itself and every child occurrence atomically.
// - a 0-occurrence event (or an occurrence's deletion that leaves its
//   parent at 0 occurrences) is a valid end state (Issue #87/#88).
//
// See test/rls/events.test.ts's header comment for the general anon/
// service_role/authenticated client conventions used throughout.

const PASSWORD = 'Str0ng-Test-Passw0rd!';

let owner: TestActor;
let nonOwner: TestActor;
const createdActors: TestActor[] = [];

before(async () => {
  // `owner` creates fixture events, so it needs designated catalog creator
  // membership (Issue #29); `nonOwner` is used only to prove ownership
  // denial and deliberately lacks it.
  owner = await createTestActor('rls-del-owner', PASSWORD, { designatedCatalogCreator: true });
  createdActors.push(owner);
  nonOwner = await createTestActor('rls-del-non-owner', PASSWORD);
  createdActors.push(nonOwner);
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

async function occurrenceExists(occurrenceId: string): Promise<boolean> {
  const admin = createAdminClient();
  const { data, error } = await admin.from('event_occurrences').select('id').eq('id', occurrenceId);
  if (error) {
    throw new Error(`admin occurrence read failed: ${error.message}`);
  }
  return data.length === 1;
}

async function eventExists(eventId: string): Promise<boolean> {
  const admin = createAdminClient();
  const { data, error } = await admin.from('events').select('id').eq('id', eventId);
  if (error) {
    throw new Error(`admin event read failed: ${error.message}`);
  }
  return data.length === 1;
}

async function opportunityExists(opportunityId: string): Promise<boolean> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from('ticket_opportunities')
    .select('id')
    .eq('id', opportunityId);
  if (error) {
    throw new Error(`admin opportunity read failed: ${error.message}`);
  }
  return data.length === 1;
}

async function occurrenceCount(eventId: string): Promise<number> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from('event_occurrences')
    .select('id')
    .eq('event_id', eventId);
  if (error) {
    throw new Error(`admin occurrence count read failed: ${error.message}`);
  }
  return data.length;
}

// --- Occurrence delete: positive ---

void test('owner can delete a safe occurrence (no downstream data)', async () => {
  const { occurrence } = await createEventWithOccurrence(owner);
  const { error } = await owner.client.rpc('delete_event_occurrence', {
    p_occurrence_id: occurrence.id,
  });
  assert.equal(error, null);
  assert.equal(await occurrenceExists(occurrence.id), false);
});

void test('deleting the last occurrence leaves a valid 0-occurrence event, not a deleted event', async () => {
  const { event, occurrence } = await createEventWithOccurrence(owner);
  const { error } = await owner.client.rpc('delete_event_occurrence', {
    p_occurrence_id: occurrence.id,
  });
  assert.equal(error, null);
  assert.equal(await eventExists(event.id), true);
  assert.equal(await occurrenceCount(event.id), 0);
});

// --- Occurrence delete: negative permission ---

void test('non-owner cannot delete another owner’s occurrence', async () => {
  const { occurrence } = await createEventWithOccurrence(owner);
  const { error } = await nonOwner.client.rpc('delete_event_occurrence', {
    p_occurrence_id: occurrence.id,
  });
  assert.ok(error, 'expected a permission error for a non-owner delete');
  assert.equal(error.code, '42501');
  assert.equal(await occurrenceExists(occurrence.id), true);
});

void test('anonymous cannot delete an occurrence', async () => {
  const { occurrence } = await createEventWithOccurrence(owner);
  const anon = createAnonymousClient();
  const { error } = await anon.rpc('delete_event_occurrence', {
    p_occurrence_id: occurrence.id,
  });
  assert.ok(error, 'expected a permission error for an anonymous delete');
  assert.equal(await occurrenceExists(occurrence.id), true);
});

// --- Occurrence delete: downstream blockers ---

void test('occurrence delete is blocked while a selected TicketOpportunity explicitly targets it', async () => {
  const { event, occurrence } = await createEventWithOccurrence(owner);
  const opportunity = await importOpportunity(event.id, {
    targetScope: 'selected_occurrences',
    occurrenceIds: [occurrence.id],
  });

  const { error } = await owner.client.rpc('delete_event_occurrence', {
    p_occurrence_id: occurrence.id,
  });
  assert.ok(error, 'expected the delete to be blocked by an explicit TicketOpportunity target');
  assert.equal(error.code, '90001');
  assert.equal(await occurrenceExists(occurrence.id), true);
  assert.equal(await opportunityExists(opportunity.id), true);

  const targets = await readTargetOccurrencesAsAdmin(opportunity.id);
  assert.equal(targets.length, 1);
  assert.equal(targets[0]?.occurrence_id, occurrence.id);
});

void test('after target reconciliation removes an occurrence, standalone delete succeeds', async () => {
  const sourceKey = opportunitySourceKey();
  const { event, occurrence, secondOccurrence, opportunity } = await createEventWithOpportunity(
    owner,
    { sourceKey },
  );

  const { error: blockedError } = await owner.client.rpc('delete_event_occurrence', {
    p_occurrence_id: occurrence.id,
  });
  assert.ok(blockedError, 'expected the initial targeted delete to be blocked');
  assert.equal(blockedError.code, '90001');

  const refreshed = await importOpportunity(event.id, {
    sourceKey,
    targetScope: 'selected_occurrences',
    occurrenceIds: [secondOccurrence.id],
  });
  assert.equal(refreshed.id, opportunity.id);

  const targets = await readTargetOccurrencesAsAdmin(opportunity.id);
  assert.equal(targets.length, 1);
  assert.equal(targets[0]?.occurrence_id, secondOccurrence.id);

  const { error: deleteError } = await owner.client.rpc('delete_event_occurrence', {
    p_occurrence_id: occurrence.id,
  });
  assert.equal(deleteError, null);
  assert.equal(await occurrenceExists(occurrence.id), false);
  assert.equal(await occurrenceExists(secondOccurrence.id), true);
  assert.equal(await opportunityExists(opportunity.id), true);
});

void test('a blocked occurrence delete does not disturb an unrelated occurrence’s downstream data', async () => {
  const { event: blockedEvent, occurrence: blockedOccurrence } =
    await createEventWithOccurrence(owner);
  await importOpportunity(blockedEvent.id, {
    targetScope: 'selected_occurrences',
    occurrenceIds: [blockedOccurrence.id],
  });
  const { event: unrelatedEvent, occurrence: unrelatedOccurrence } =
    await createEventWithOccurrence(owner);
  const unrelatedOpportunity = await importOpportunity(unrelatedEvent.id, {
    targetScope: 'selected_occurrences',
    occurrenceIds: [unrelatedOccurrence.id],
  });

  const { error } = await owner.client.rpc('delete_event_occurrence', {
    p_occurrence_id: blockedOccurrence.id,
  });
  assert.ok(error);
  assert.equal(error.code, '90001');

  assert.equal(await occurrenceExists(unrelatedOccurrence.id), true);
  const targets = await readTargetOccurrencesAsAdmin(unrelatedOpportunity.id);
  assert.equal(targets.length, 1);
  assert.equal(targets[0]?.occurrence_id, unrelatedOccurrence.id);
});

// --- Event delete: positive ---

void test('owner can delete a 0-occurrence event', async () => {
  const { event } = await createEventWithoutOccurrence(owner, '2031-01-01', '2031-01-31');
  const { error } = await owner.client.rpc('delete_event', { p_event_id: event.id });
  assert.equal(error, null);
  assert.equal(await eventExists(event.id), false);
});

void test('whole-event delete is not blocked solely by selected TicketOpportunity targets', async () => {
  const { event, occurrence, secondOccurrence, opportunity } =
    await createEventWithOpportunity(owner);

  const { error } = await owner.client.rpc('delete_event', { p_event_id: event.id });
  assert.equal(error, null);
  assert.equal(await eventExists(event.id), false);
  assert.equal(await occurrenceExists(occurrence.id), false);
  assert.equal(await occurrenceExists(secondOccurrence.id), false);
  assert.equal(await opportunityExists(opportunity.id), false);
});

void test('owner can atomically delete an event whose children are all safe to delete', async () => {
  const { event } = await createEventWithoutOccurrence(owner, '2031-02-01', '2031-02-10');
  const { data: occA, error: insertAError } = await owner.client
    .from('event_occurrences')
    .insert({ event_id: event.id, starts_at: '2031-02-02T10:00:00Z' })
    .select()
    .single();
  assert.equal(insertAError, null);
  const { data: occB, error: insertBError } = await owner.client
    .from('event_occurrences')
    .insert({ event_id: event.id, starts_at: '2031-02-05T10:00:00Z' })
    .select()
    .single();
  assert.equal(insertBError, null);

  const { error } = await owner.client.rpc('delete_event', { p_event_id: event.id });
  assert.equal(error, null);
  assert.equal(await eventExists(event.id), false);
  assert.equal(await occurrenceExists(occA.id), false);
  assert.equal(await occurrenceExists(occB.id), false);
});

// --- Event delete: negative permission ---

void test('non-owner cannot delete another owner’s event', async () => {
  const { event } = await createEventWithoutOccurrence(owner, '2031-03-01', '2031-03-31');
  const { error } = await nonOwner.client.rpc('delete_event', { p_event_id: event.id });
  assert.ok(error, 'expected a permission error for a non-owner delete');
  assert.equal(error.code, '42501');
  assert.equal(await eventExists(event.id), true);
});

void test('anonymous cannot delete an event', async () => {
  const { event } = await createEventWithoutOccurrence(owner, '2031-04-01', '2031-04-30');
  const anon = createAnonymousClient();
  const { error } = await anon.rpc('delete_event', { p_event_id: event.id });
  assert.ok(error, 'expected a permission error for an anonymous delete');
  assert.equal(await eventExists(event.id), true);
});
