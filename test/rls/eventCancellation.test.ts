import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import {
  createAnonymousClient,
  createTestActor,
  deleteTestActor,
  type TestActor,
} from './support/testActors.ts';
import { createEventWithOccurrence } from './support/eventFixtures.ts';

// Real local Supabase/Postgres RLS tests for Issue #125's Event/Occurrence
// cancellation lifecycle (PO decision #123) - see
// supabase/migrations/20260826000200_create_event_occurrence_cancellation.sql
// for the original design rationale.
//
// This test exercises the current cancellation contract in
// specs/005-event-occurrence-lifecycle/spec.md:
// - Event-level and Occurrence-level cancellation are independent booleans,
//   owner-only, both directions (cancel and uncancel) reversible.
// - Effective cancellation = Event canceled OR Occurrence canceled.
// - Un-canceling the Event never clears an Occurrence's own cancellation.
// The participation/invitation guards that once used effective cancellation
// were retired with their tables (Issue #1146).

const PASSWORD = 'Str0ng-Test-Passw0rd!';

let owner: TestActor;
let nonOwner: TestActor;
const createdActors: TestActor[] = [];

before(async () => {
  owner = await createTestActor('rls-cancel-owner', PASSWORD, { designatedCatalogCreator: true });
  createdActors.push(owner);
  nonOwner = await createTestActor('rls-cancel-non-owner', PASSWORD);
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

async function readEventCanceledAt(eventId: string): Promise<string | null> {
  const { data, error } = await owner.client
    .from('events')
    .select('canceled_at')
    .eq('id', eventId)
    .single();
  if (error) {
    throw new Error(`event read failed: ${error.message}`);
  }
  return data.canceled_at;
}

async function readOccurrenceCanceledAt(occurrenceId: string): Promise<string | null> {
  const { data, error } = await owner.client
    .from('event_occurrences')
    .select('canceled_at')
    .eq('id', occurrenceId)
    .single();
  if (error) {
    throw new Error(`occurrence read failed: ${error.message}`);
  }
  return data.canceled_at;
}

// --- Event cancel/uncancel: positive, owner-only ---

void test('owner can cancel and then uncancel an event', async () => {
  const { event } = await createEventWithOccurrence(owner);
  assert.equal(await readEventCanceledAt(event.id), null);

  const { error: cancelError } = await owner.client
    .from('events')
    .update({ canceled_at: new Date().toISOString() })
    .eq('id', event.id);
  assert.equal(cancelError, null);
  assert.notEqual(await readEventCanceledAt(event.id), null);

  const { error: uncancelError } = await owner.client
    .from('events')
    .update({ canceled_at: null })
    .eq('id', event.id);
  assert.equal(uncancelError, null);
  assert.equal(await readEventCanceledAt(event.id), null);
});

void test('non-owner cannot cancel another owner’s event', async () => {
  const { event } = await createEventWithOccurrence(owner);
  const { data, error } = await nonOwner.client
    .from('events')
    .update({ canceled_at: new Date().toISOString() })
    .eq('id', event.id)
    .select();
  assert.equal(error, null);
  assert.deepEqual(data, [], 'expected RLS to filter out a non-owner update, affecting no rows');
  assert.equal(await readEventCanceledAt(event.id), null);
});

void test('anonymous cannot cancel an event', async () => {
  const { event } = await createEventWithOccurrence(owner);
  const anon = createAnonymousClient();
  const { error } = await anon
    .from('events')
    .update({ canceled_at: new Date().toISOString() })
    .eq('id', event.id);
  assert.ok(error, 'expected a permission error for an anonymous update');
  assert.equal(await readEventCanceledAt(event.id), null);
});

// --- Occurrence cancel/uncancel: positive, owner-only, independent of Event ---

void test('owner can cancel and then uncancel an occurrence independently of its event', async () => {
  const { event, occurrence } = await createEventWithOccurrence(owner);

  const { error: cancelError } = await owner.client
    .from('event_occurrences')
    .update({ canceled_at: new Date().toISOString() })
    .eq('id', occurrence.id);
  assert.equal(cancelError, null);
  assert.notEqual(await readOccurrenceCanceledAt(occurrence.id), null);
  assert.equal(
    await readEventCanceledAt(event.id),
    null,
    'occurrence cancel must not cancel the event',
  );

  const { error: uncancelError } = await owner.client
    .from('event_occurrences')
    .update({ canceled_at: null })
    .eq('id', occurrence.id);
  assert.equal(uncancelError, null);
  assert.equal(await readOccurrenceCanceledAt(occurrence.id), null);
});

void test('non-owner cannot cancel another owner’s occurrence', async () => {
  const { occurrence } = await createEventWithOccurrence(owner);
  const { data, error } = await nonOwner.client
    .from('event_occurrences')
    .update({ canceled_at: new Date().toISOString() })
    .eq('id', occurrence.id)
    .select();
  assert.equal(error, null);
  assert.deepEqual(data, []);
  assert.equal(await readOccurrenceCanceledAt(occurrence.id), null);
});

void test('event uncancel does not clear an already-canceled occurrence’s own cancellation', async () => {
  const { event, occurrence } = await createEventWithOccurrence(owner);

  await owner.client
    .from('events')
    .update({ canceled_at: new Date().toISOString() })
    .eq('id', event.id);
  await owner.client
    .from('event_occurrences')
    .update({ canceled_at: new Date().toISOString() })
    .eq('id', occurrence.id);

  const { error: uncancelEventError } = await owner.client
    .from('events')
    .update({ canceled_at: null })
    .eq('id', event.id);
  assert.equal(uncancelEventError, null);

  assert.equal(await readEventCanceledAt(event.id), null);
  assert.notEqual(
    await readOccurrenceCanceledAt(occurrence.id),
    null,
    'occurrence cancellation must survive an event-level uncancel',
  );
});
