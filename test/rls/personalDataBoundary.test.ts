import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import {
  createAdminClient,
  createAnonymousClient,
  createTestActor,
  deleteTestActorsSequentially,
  type TestActor,
} from './support/testActors.ts';
import { postgrestFetchAs } from './support/postgrest.ts';

const actors: TestActor[] = [];
let owner: TestActor;
let other: TestActor;
const table = 'google_calendar_targets';
const target = (actor: TestActor) => ({
  user_id: actor.user.id,
  calendar_id: actor.user.id + '@example.test',
});

before(async () => {
  owner = await createTestActor('rls-target-owner', 'Str0ng-Test-Passw0rd!');
  actors.push(owner);
  other = await createTestActor('rls-target-other', 'Str0ng-Test-Passw0rd!');
  actors.push(other);
  const result = await createAdminClient().from(table).insert(actors.map(target));
  assert.equal(result.error, null);
});

after(async () => {
  await deleteTestActorsSequentially(actors);
});

void test('calendar targets are visible only to their owner, even without a client filter', async () => {
  for (const actor of actors) {
    const result = await actor.client.from(table).select('user_id,calendar_id');
    assert.equal(result.error, null);
    assert.deepEqual(result.data, [target(actor)]);
  }
});

void test('anonymous readers cannot access calendar targets', async () => {
  const result = await createAnonymousClient().from(table).select();
  assert.equal(result.error?.code, '42501');
});

for (const role of ['anonymous', 'owner', 'other'] as const) {
  void test(role + ' cannot register, redirect or remove a calendar target', async () => {
    const client =
      role === 'anonymous'
        ? createAnonymousClient()
        : role === 'owner'
          ? owner.client
          : other.client;
    const row = target(owner);
    const insert = await client.from(table).insert(row);
    assert.equal(insert.error?.code, '42501');
    const update = await client
      .from(table)
      .update({ calendar_id: 'redirect@example.test' })
      .eq('user_id', row.user_id);
    assert.equal(update.error?.code, '42501');
    const remove = await client.from(table).delete().eq('user_id', row.user_id);
    assert.equal(remove.error?.code, '42501');
    const persisted = await createAdminClient()
      .from(table)
      .select('user_id,calendar_id')
      .eq('user_id', row.user_id)
      .single();
    assert.equal(persisted.error, null);
    assert.deepEqual(persisted.data, row);
  });
}

void test('retired registration, sharing, invitation and notification endpoints are absent from PostgREST', async () => {
  const entry = { p_schedule_entry_id: owner.user.id };
  const email = { p_recipient_email: other.user.email };
  const contact = { p_contact_id: other.user.id };
  const request = { p_request_id: other.user.id };
  const endpoints = {
    schedule_contact_registration_enabled: {},
    request_schedule_contact_by_email: email,
    cancel_schedule_contact_request_by_email: email,
    accept_schedule_contact_request: request,
    decline_schedule_contact_request: request,
    list_received_schedule_contact_requests: {},
    list_schedule_contacts: {},
    set_schedule_contact_alias: { ...contact, p_alias: 'test' },
    unlink_schedule_contact: contact,
    is_personal_schedule_entry_owner: { p_entry_id: owner.user.id },
    list_schedule_share_recipient_emails: entry,
    share_schedule_entry_with_contact: { ...entry, ...contact },
    share_schedule_entry_by_email: { ...entry, ...email },
    invite_to_occurrence: { p_occurrence_id: owner.user.id, p_invitee_id: other.user.id },
    invite_to_occurrence_by_email: {
      p_occurrence_id: owner.user.id,
      p_invitee_email: other.user.email,
    },
    decline_occurrence_invitation: { p_invitation_id: owner.user.id },
    mark_notification_read: { p_notification_id: owner.user.id },
  };
  for (const [name, args] of Object.entries(endpoints)) {
    const response = await postgrestFetchAs(owner, 'rest/v1/rpc/' + name, args);
    assert.equal(response.status, 404, name);
    assert.equal((await response.json()).code, 'PGRST202', name);
  }
});
