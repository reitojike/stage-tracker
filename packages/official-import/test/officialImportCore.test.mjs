import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyEventPlans,
  formatEventPlanReport,
  normalizeEventVenue,
  resolveEventPlans,
  validateEventEntries,
  validateEventEntry,
} from '@stage-tracker/official-import/event';

const owner = { id: 'owner-1', email: 'creator@example.test' };

function validEvent(overrides = {}) {
  return {
    sourceKey: 'official:example:event',
    title: 'Example Event',
    venue: 'Example Hall',
    memo: null,
    sourceUrl: 'https://example.test/event',
    startsOn: '2026-07-11',
    endsOn: '2026-07-11',
    occurrences: [{ startsAt: '2026-07-11T13:00:00+09:00', doorsAt: null, endsAt: null }],
    ...overrides,
  };
}

function fakeAdmin({
  event = null,
  ownerId = owner.id,
  creator = true,
  groups = [],
  eventGroups = [],
  aliases = [],
} = {}) {
  const rpcCalls = [];
  const rows = { event, ownerId, creator };
  function builder(table) {
    const state = { table };
    return {
      select() {
        return this;
      },
      eq(column, value) {
        state[column] = value;
        return this;
      },
      in(column, values) {
        state[column] = values;
        return this;
      },
      maybeSingle: async () => {
        if (table === 'catalog_creators')
          return { data: rows.creator ? { user_id: rows.ownerId } : null, error: null };
        if (table === 'events')
          return {
            data:
              rows.event &&
              (rows.event.source_key === state.source_key || rows.event.id === state.id)
                ? rows.event
                : null,
            error: null,
          };
        return { data: null, error: null };
      },
      then(resolve, reject) {
        const data =
          table === 'genres'
            ? [{ id: 'genre-1', key: 'theatre', display_name: 'Theatre' }]
            : table === 'groups'
              ? groups.filter((group) => state.key.includes(group.key))
              : [];
        return Promise.resolve({ data, error: null }).then(resolve, reject);
      },
    };
  }
  return {
    rpcCalls,
    from(table) {
      if (table === 'event_occurrences') {
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                range: async (start, end) => ({
                  data: (rows.event?.occurrences ?? []).slice(start, end + 1),
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      if (table === 'event_source_key_aliases') {
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                range: async (start, end) => ({
                  data: aliases.slice(start, end + 1),
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      if (table === 'event_groups') {
        return {
          select: () => ({
            eq: () => ({
              order: () => ({
                range: async (start, end) => ({
                  data: eventGroups.slice(start, end + 1),
                  error: null,
                }),
              }),
            }),
          }),
        };
      }
      return builder(table);
    },
    async rpc(name, args) {
      rpcCalls.push({ name, args });
      return name === 'apply_import_event_plan'
        ? { data: { id: 'created-event-1' }, error: null }
        : { data: null, error: null };
    },
  };
}

void test('Event core preserves shape, run-wide duplicate, and classification validation', () => {
  assert.equal(validateEventEntry(validEvent()).ok, true);
  const invalid = validateEventEntry(validEvent({ startsOn: '2026-07-12' }), 'seed.json[0]');
  assert.equal(invalid.ok, false);
  assert.ok(invalid.problems.some((problem) => problem.includes("outside the event's range")));
  const duplicate = validateEventEntries([
    { raw: validEvent(), where: 'a.json[0]' },
    { raw: validEvent(), where: 'b.json[0]' },
  ]);
  assert.equal(duplicate.ok, false);
  assert.match(duplicate.problems[0], /Duplicate sourceKey/);
  const conflict = validateEventEntries([
    { raw: validEvent({ groups: [{ key: 'cast', displayName: 'Cast A' }] }), where: 'a.json[0]' },
    {
      raw: validEvent({ sourceKey: 'other', groups: [{ key: 'cast', displayName: 'Cast B' }] }),
      where: 'b.json[0]',
    },
  ]);
  assert.equal(conflict.ok, false);
  assert.match(conflict.problems[0], /Conflicting group definitions/);
});

void test('Event core strips leading 劇場： prefix from venue across all import paths', () => {
  assert.equal(normalizeEventVenue('劇場：歌舞伎座'), '歌舞伎座');
  assert.equal(normalizeEventVenue('劇場：その他'), 'その他');
  assert.equal(normalizeEventVenue('  劇場： 南座  '), '南座');
  assert.equal(normalizeEventVenue('歌舞伎座'), '歌舞伎座');
  assert.equal(normalizeEventVenue('京都劇場：ホール'), '京都劇場：ホール');
  assert.equal(normalizeEventVenue(null), null);
  assert.equal(normalizeEventVenue(undefined), null);

  for (const [input, expected] of [
    ['劇場：歌舞伎座', '歌舞伎座'],
    ['劇場：その他', 'その他'],
    ['劇場：御園座', '御園座'],
    ['歌舞伎座', '歌舞伎座'],
    ['京都劇場：ホール', '京都劇場：ホール'],
    [null, null],
  ]) {
    const result = validateEventEntry(validEvent({ venue: input }));
    assert.equal(result.ok, true);
    assert.equal(result.entry.venue, expected);
  }

  const prefixOnly = validateEventEntry(validEvent({ venue: '劇場：' }));
  assert.equal(prefixOnly.ok, false);
  assert.ok(prefixOnly.problems.some((problem) => problem.includes('venue must be a non-empty')));
});

void test('Event core rejects impossible calendar dates before planning', () => {
  for (const [field, value] of [
    ['startsOn', '2026-02-30'],
    ['endsOn', '2026-13-01'],
    ['startsOn', '0000-01-01'],
  ]) {
    const result = validateEventEntry(validEvent({ occurrences: [], [field]: value }));
    assert.equal(result.ok, false);
    assert.ok(result.problems.some((problem) => problem.includes(`${field} must be a real`)));
  }

  assert.equal(
    validateEventEntry(
      validEvent({ startsOn: '2028-02-29', endsOn: '2028-02-29', occurrences: [] }),
    ).ok,
    true,
  );
  assert.equal(
    validateEventEntry(
      validEvent({ startsOn: '2026-02-29', endsOn: '2026-02-29', occurrences: [] }),
    ).ok,
    false,
  );
});

void test('Event core rejects impossible occurrence calendar components', () => {
  for (const occurrence of [
    { startsAt: '2026-02-30T13:00:00+09:00', doorsAt: null, endsAt: null },
    {
      startsAt: '2026-07-11T13:00:00+09:00',
      doorsAt: '2026-02-30T12:00:00+09:00',
      endsAt: null,
    },
    {
      startsAt: '2026-07-11T13:00:00+09:00',
      doorsAt: null,
      endsAt: '2026-02-30T14:00:00+09:00',
    },
  ]) {
    const result = validateEventEntry(validEvent({ occurrences: [occurrence] }));
    assert.equal(result.ok, false);
    assert.ok(result.problems.some((problem) => problem.includes('must be a real')));
  }
});

void test('Event core creates and applies through existing atomic RPCs with structured report', async () => {
  const admin = fakeAdmin();
  const validated = validateEventEntries([
    { raw: validEvent({ genre: 'theatre' }), where: 'seed.json[0]' },
  ]);
  assert.equal(validated.ok, true);
  const resolved = await resolveEventPlans(admin, validated.entries, {
    owner,
    ownerEmail: owner.email,
  });
  assert.equal(resolved.ok, true);
  assert.equal(resolved.plans[0].action, 'create');
  assert.match(
    formatEventPlanReport(resolved.plans, {
      apply: false,
      remote: false,
      ownerEmail: owner.email,
      ownerId: owner.id,
    }),
    /DRY RUN/,
  );
  const applied = await applyEventPlans(admin, resolved.plans, { ownerId: owner.id });
  assert.deepEqual(applied, { ok: true, applied: ['official:example:event'] });
  assert.deepEqual(
    admin.rpcCalls.map((call) => call.name),
    ['apply_import_event_plan'],
  );
});

void test('Event core can plan a deterministic cross-source match by explicit Event id', async () => {
  const admin = fakeAdmin({
    event: {
      id: 'matched-event-1',
      source_key: 'other-official:event',
      owner_id: owner.id,
      title: 'Older title',
      venue: 'Example Hall',
      source_url: 'https://other.example.test/event',
      memo: null,
      starts_on: '2026-07-11',
      ends_on: '2026-07-11',
      genre_id: null,
      occurrences: [],
    },
  });
  const validated = validateEventEntries([{ raw: validEvent(), where: 'seed.json[0]' }]);
  assert.equal(validated.ok, true);

  const resolved = await resolveEventPlans(admin, validated.entries, {
    owner,
    ownerEmail: owner.email,
    targetEventIdsBySourceKey: new Map([['official:example:event', 'matched-event-1']]),
  });

  assert.equal(resolved.ok, true);
  assert.equal(resolved.plans[0].action, 'update');
  assert.equal(resolved.plans[0].event.id, 'matched-event-1');
});

void test('Event core keeps the target source URL and memo for a cross-route merge (Issue #1166)', async () => {
  const target = {
    id: 'legend-target',
    source_key: 'bitfan:sayostay:legend',
    owner_id: owner.id,
    title: '良イ音シヲ！LEGEND SONGS 2026',
    venue: 'KANDA SQUARE HALL',
    source_url: 'https://sayonarastaytune.example/schedules/legend',
    memo: 'bitfan memo',
    starts_on: '2026-12-29',
    ends_on: '2026-12-29',
    genre_id: null,
    canceled_at: null,
    occurrences: [],
  };
  const admin = fakeAdmin({
    event: target,
    groups: [
      { key: 'sayostay', display_name: 'さよならステイチューン' },
      { key: 'meme-tokyo', display_name: 'ミームトーキョー' },
    ],
    eventGroups: [{ groups: { key: 'sayostay', display_name: 'さよならステイチューン' } }],
  });
  const validated = validateEventEntries([
    {
      raw: validEvent({
        sourceKey: 'skiyaki:memetokyo.jp:legend',
        title: '良イ音シヲ！LEGEND SONGS 2026',
        venue: 'KANDA SQUARE HALL',
        memo: 'skiyaki announcement body',
        sourceUrl: 'https://memetokyo.example/news/legend',
        startsOn: '2026-12-29',
        endsOn: '2026-12-29',
        occurrences: [{ startsAt: '2026-12-29T15:00:00+09:00', doorsAt: null, endsAt: null }],
        // The planner sends the union of the target's and the proposal's groups.
        groups: [
          { key: 'sayostay', displayName: 'さよならステイチューン' },
          { key: 'meme-tokyo', displayName: 'ミームトーキョー' },
        ],
      }),
      where: 'candidate',
    },
  ]);
  assert.equal(validated.ok, true);
  const resolved = await resolveEventPlans(admin, validated.entries, {
    owner,
    targetEventIdsBySourceKey: new Map([['skiyaki:memetokyo.jp:legend', 'legend-target']]),
  });
  assert.equal(resolved.ok, true);
  const [plan] = resolved.plans;
  assert.equal(plan.detailsChanged, false);
  assert.equal(plan.action, 'update');
  assert.equal(plan.newOccurrences.length, 1);
  assert.deepEqual(plan.groupsPlan.removed, []);
  assert.deepEqual(
    plan.groupsPlan.added.map((group) => group.key),
    ['meme-tokyo'],
  );

  await applyEventPlans(admin, resolved.plans, { ownerId: owner.id, reviewed: true });
  const call = admin.rpcCalls.find((entry) => entry.name === 'apply_reviewed_import_event_plan');
  assert.equal(call.args.p_event_id, 'legend-target');
  assert.equal(call.args.p_source_key, 'skiyaki:memetokyo.jp:legend');
  assert.equal(call.args.p_source_url, 'https://sayonarastaytune.example/schedules/legend');
  assert.equal(call.args.p_memo, 'bitfan memo');
});

void test('Event core cannot remove merged groups on a representative refresh, including old proposals', async () => {
  const groups = [
    { key: 'arcana', display_name: 'ARCANA PROJECT' },
    { key: 'cynhn', display_name: 'CYNHN' },
    { key: 'meme', display_name: 'ミームトーキョー' },
    { key: 'sayostay', display_name: 'さよならステイチューン' },
  ];
  const event = {
    id: 'legend-target',
    source_key: 'skiyaki:arcana.example:legend',
    owner_id: owner.id,
    title: 'LEGEND SONGS',
    venue: 'Hall',
    source_url: 'https://example.test/old',
    memo: null,
    starts_on: '2026-12-29',
    ends_on: '2026-12-29',
    genre_id: null,
    canceled_at: null,
    occurrences: [],
  };
  const validated = validateEventEntries([
    {
      raw: validEvent({
        sourceKey: event.source_key,
        title: 'LEGEND SONGS 出演決定！',
        startsOn: '2026-12-29',
        endsOn: '2026-12-29',
        occurrences: [{ startsAt: '2026-12-29T15:00:00+09:00', doorsAt: null, endsAt: null }],
        groups: [{ key: 'arcana', displayName: 'ARCANA PROJECT' }],
      }),
      where: 'old candidate',
    },
  ]);
  assert.equal(validated.ok, true);
  for (const aliases of [[], [{ source_key: 'bitfan:sayostay:legend' }]]) {
    const admin = fakeAdmin({
      event,
      groups,
      aliases,
      eventGroups: groups.map((group) => ({ groups: group })),
    });
    const result = await resolveEventPlans(admin, validated.entries, { owner });
    assert.equal(result.ok, true);
    const [plan] = result.plans;
    assert.equal(plan.groupsPlan.removed.length, aliases.length === 0 ? 3 : 0);
    assert.equal(plan.entry.title, aliases.length === 0 ? 'LEGEND SONGS 出演決定！' : event.title);
    assert.equal(plan.newOccurrences.length, 1);
    await applyEventPlans(admin, result.plans, { ownerId: owner.id, reviewed: true });
    const call = admin.rpcCalls.find((entry) => entry.name === 'apply_reviewed_import_event_plan');
    assert.equal(call.args.p_groups.length, aliases.length === 0 ? 1 : 4);
    assert.equal(call.args.p_expected_proposed_groups.length, aliases.length === 0 ? 1 : 4);
  }
});

void test('Event core keeps the proposal source URL for a same-route update', async () => {
  const admin = fakeAdmin({
    event: {
      id: 'same-route-1',
      source_key: 'official:example:event',
      owner_id: owner.id,
      title: 'Example Event',
      venue: 'Example Hall',
      source_url: 'https://example.test/old',
      memo: null,
      starts_on: '2026-07-11',
      ends_on: '2026-07-11',
      genre_id: null,
      canceled_at: null,
      occurrences: [],
    },
  });
  const validated = validateEventEntries([{ raw: validEvent(), where: 'seed.json[0]' }]);
  const resolved = await resolveEventPlans(admin, validated.entries, { owner });
  assert.equal(resolved.ok, true);
  assert.equal(resolved.plans[0].detailsChanged, true);
  assert.equal(resolved.plans[0].entry.sourceUrl, 'https://example.test/event');
});

void test('reviewed Event apply sends its read snapshot and surfaces a stale catalog', async () => {
  const admin = fakeAdmin({
    event: {
      id: 'matched-event-1',
      source_key: 'official:example:event',
      owner_id: owner.id,
      title: 'Older title',
      venue: 'Example Hall',
      source_url: 'https://example.test/event',
      memo: null,
      starts_on: '2026-07-11',
      ends_on: '2026-07-11',
      genre_id: null,
      canceled_at: null,
      occurrences: [],
    },
  });
  const validated = validateEventEntries([{ raw: validEvent(), where: 'seed.json[0]' }]);
  assert.equal(validated.ok, true);
  const resolved = await resolveEventPlans(admin, validated.entries, { owner });
  assert.equal(resolved.ok, true);
  admin.rpc = async (name, args) => {
    admin.rpcCalls.push({ name, args });
    return { data: null, error: { code: '40001', message: 'stale catalog' } };
  };

  const result = await applyEventPlans(admin, resolved.plans, {
    ownerId: owner.id,
    reviewed: true,
  });

  assert.equal(admin.rpcCalls[0].name, 'apply_reviewed_import_event_plan');
  assert.equal(admin.rpcCalls[0].args.p_expected_current.event.id, 'matched-event-1');
  assert.equal(result.ok, false);
  assert.equal(result.stale, true);
});

void test('candidate-aware Kabuki apply binds identity/token and requires atomic completion', async () => {
  const admin = fakeAdmin();
  const validated = validateEventEntries([
    { raw: validEvent({ sourceKey: 'kabuki-bito:978' }), where: 'reviewed candidate' },
  ]);
  assert.equal(validated.ok, true);
  const resolved = await resolveEventPlans(admin, validated.entries, { owner });
  assert.equal(resolved.ok, true);
  const originalRpc = admin.rpc;
  admin.rpc = async (name, args) => {
    await originalRpc(name, args);
    return { data: 'applied', error: null };
  };
  const context = {
    candidateId: '00000000-0000-4000-8000-000000000101',
    attemptToken: 'a'.repeat(64),
  };
  const result = await applyEventPlans(admin, resolved.plans, {
    ownerId: owner.id,
    reviewed: true,
    kabukiCandidate: context,
  });
  assert.deepEqual(result, { ok: true, applied: ['kabuki-bito:978'] });
  assert.equal(admin.rpcCalls[0].name, 'apply_official_import_kabuki_event_candidate');
  assert.equal(Object.keys(admin.rpcCalls[0].args).length, 20);
  assert.equal(admin.rpcCalls[0].args.p_candidate_id, context.candidateId);
  assert.equal(admin.rpcCalls[0].args.p_attempt_token, context.attemptToken);
  assert.equal(admin.rpcCalls[0].args.p_expected_current, null);
  assert.deepEqual(admin.rpcCalls[0].args.p_expected_proposed_groups, []);
  assert.equal(admin.rpcCalls[0].args.p_set_genre, false);
  assert.equal(admin.rpcCalls[0].args.p_set_groups, false);

  admin.rpc = async () => ({ data: 'queued', error: null });
  const callbacks = [];
  const uncertain = await applyEventPlans(admin, resolved.plans, {
    ownerId: owner.id,
    reviewed: true,
    kabukiCandidate: context,
    onApplied: (key) => callbacks.push(key),
  });
  assert.equal(uncertain.ok, false);
  assert.deepEqual(uncertain.applied, []);
  assert.deepEqual(callbacks, []);
});

void test('atomic Kabuki update preserves reviewed snapshots, child fixes and explicit facets', async () => {
  const sourceKey = 'kabuki-bito:978';
  const admin = fakeAdmin({
    event: {
      id: 'matched-event-1',
      source_key: sourceKey,
      owner_id: owner.id,
      title: 'Older title',
      venue: 'Example Hall',
      source_url: 'https://example.test/event',
      memo: null,
      starts_on: '2026-07-11',
      ends_on: '2026-07-11',
      genre_id: null,
      canceled_at: null,
      occurrences: [
        {
          id: 'occurrence-1',
          starts_at: '2026-07-11T04:00:00.000Z',
          doors_at: null,
          ends_at: null,
          canceled_at: null,
        },
      ],
    },
  });
  const validated = validateEventEntries([
    {
      raw: validEvent({
        sourceKey,
        genre: 'theatre',
        groups: [{ key: 'cast', displayName: 'Cast' }],
        occurrences: [
          {
            startsAt: '2026-07-11T13:00:00+09:00',
            doorsAt: '2026-07-11T12:30:00+09:00',
            endsAt: '2026-07-11T15:00:00+09:00',
          },
        ],
      }),
      where: 'reviewed update',
    },
  ]);
  assert.equal(validated.ok, true);
  const resolved = await resolveEventPlans(admin, validated.entries, { owner });
  assert.equal(resolved.ok, true);
  assert.equal(resolved.plans[0].action, 'update');
  await applyEventPlans(admin, resolved.plans, { ownerId: owner.id, reviewed: true });
  const reviewedArgs = admin.rpcCalls[0].args;
  const originalRpc = admin.rpc;
  admin.rpc = async (name, args) => {
    await originalRpc(name, args);
    return { data: 'applied', error: null };
  };
  const context = {
    candidateId: '00000000-0000-4000-8000-000000000101',
    attemptToken: 'a'.repeat(64),
  };
  const result = await applyEventPlans(admin, resolved.plans, {
    ownerId: owner.id,
    reviewed: true,
    kabukiCandidate: context,
  });
  assert.equal(result.ok, true);
  const { p_candidate_id, p_attempt_token, ...atomicArgs } = admin.rpcCalls[1].args;
  assert.equal(p_candidate_id, context.candidateId);
  assert.equal(p_attempt_token, context.attemptToken);
  assert.deepEqual(atomicArgs, reviewedArgs);
  assert.equal(atomicArgs.p_expected_current.event.id, 'matched-event-1');
  assert.deepEqual(atomicArgs.p_occurrence_fixes, [
    {
      id: 'occurrence-1',
      endsAt: '2026-07-11T15:00:00+09:00',
      doorsAt: '2026-07-11T12:30:00+09:00',
    },
  ]);
  assert.equal(atomicArgs.p_set_genre, true);
  assert.equal(atomicArgs.p_set_groups, true);
});

void test('candidate-aware mode refuses unrelated, multiple or unreviewed plans before RPC', async () => {
  const admin = fakeAdmin();
  const validated = validateEventEntries([
    { raw: validEvent({ sourceKey: 'kabuki-bito:978' }), where: 'candidate' },
    { raw: validEvent({ sourceKey: 'other:978' }), where: 'unrelated' },
  ]);
  assert.equal(validated.ok, true);
  const resolved = await resolveEventPlans(admin, validated.entries, { owner });
  assert.equal(resolved.ok, true);
  const context = { candidateId: 'candidate-1', attemptToken: 'a'.repeat(64) };
  for (const [plans, reviewed] of [
    [[resolved.plans[0]], false],
    [[resolved.plans[1]], true],
    [resolved.plans, true],
    [[], true],
  ]) {
    const result = await applyEventPlans(admin, plans, {
      ownerId: owner.id,
      reviewed,
      kabukiCandidate: context,
    });
    assert.equal(result.ok, false);
    assert.deepEqual(result.applied, []);
  }
  assert.deepEqual(admin.rpcCalls, []);
});

void test('reviewed Event snapshots paginate all existing occurrences and groups', async () => {
  const occurrences = Array.from({ length: 1_001 }, (_, index) => ({
    id: `occurrence-${index}`,
    starts_at: new Date(Date.parse('2026-07-11T04:00:00Z') + index * 60_000).toISOString(),
    doors_at: null,
    ends_at: null,
    canceled_at: null,
  }));
  const eventGroups = Array.from({ length: 1_001 }, (_, index) => ({
    group_id: `group-${index}`,
    groups: { key: `group-${index}`, display_name: `Group ${index}` },
  }));
  const event = {
    id: 'event-1',
    source_key: 'official:example:event',
    owner_id: owner.id,
    title: 'Example Event',
    venue: 'Example Hall',
    source_url: 'https://example.test/event',
    memo: null,
    starts_on: '2026-07-11',
    ends_on: '2026-07-11',
    genre_id: null,
    canceled_at: null,
    occurrences,
  };
  const validated = validateEventEntries([{ raw: validEvent(), where: 'seed.json[0]' }]);
  assert.equal(validated.ok, true);
  const resolved = await resolveEventPlans(fakeAdmin({ event, eventGroups }), validated.entries, {
    owner,
  });
  assert.equal(resolved.ok, true);
  assert.equal(resolved.plans[0].expectedCurrent.occurrences.length, 1_001);
  assert.equal(resolved.plans[0].expectedCurrent.groups.length, 1_001);

  event.occurrences = Array.from({ length: 5_001 }, (_, index) => ({
    ...occurrences[0],
    id: `large-${index}`,
    starts_at: new Date(Date.parse('2026-07-11T04:00:00Z') + index * 60_000).toISOString(),
  }));
  const oversized = await resolveEventPlans(fakeAdmin({ event, eventGroups }), validated.entries, {
    owner,
  });
  assert.equal(oversized.ok, false);
  assert.match(oversized.problems[0], /exceeds the reviewed Event match-fact limit/);
});

void test('Event core refuses an existing Event owned by another user during resolution', async () => {
  const admin = fakeAdmin({
    event: { source_key: 'official:example:event', owner_id: 'other-owner' },
  });
  const validated = validateEventEntries([{ raw: validEvent(), where: 'seed.json[0]' }]);
  assert.equal(validated.ok, true);
  const resolved = await resolveEventPlans(admin, validated.entries, {
    owner,
    ownerEmail: owner.email,
  });
  assert.equal(resolved.ok, false);
  assert.match(resolved.problems[0], /Refusing to touch it/);
});

void test('reviewed Event plans retain proposed canonical Group labels, including absent keys', async () => {
  const admin = fakeAdmin({
    groups: [{ key: 'existing-group', display_name: 'Current canonical label' }],
  });
  const validated = validateEventEntries([
    {
      raw: validEvent({
        groups: [
          { key: 'existing-group', displayName: 'Reviewed correction' },
          { key: 'new-group', displayName: 'New group' },
        ],
      }),
      where: 'seed.json[0]',
    },
  ]);
  assert.equal(validated.ok, true);
  const resolved = await resolveEventPlans(admin, validated.entries, { owner });
  assert.equal(resolved.ok, true);
  assert.deepEqual(resolved.plans[0].expectedProposedGroups, [
    { key: 'existing-group', displayName: 'Current canonical label' },
    { key: 'new-group', displayName: null },
  ]);
  await applyEventPlans(admin, resolved.plans, { ownerId: owner.id, reviewed: true });
  assert.deepEqual(
    admin.rpcCalls[0].args.p_expected_proposed_groups,
    resolved.plans[0].expectedProposedGroups,
  );
});

void test('reviewed Event batch carries forward only its own successful Group creation', async () => {
  const admin = fakeAdmin();
  const validated = validateEventEntries([
    {
      raw: validEvent({ sourceKey: 'first', groups: [{ key: 'shared', displayName: 'Shared' }] }),
      where: 'first.json',
    },
    {
      raw: validEvent({ sourceKey: 'second', groups: [{ key: 'shared', displayName: 'Shared' }] }),
      where: 'second.json',
    },
  ]);
  assert.equal(validated.ok, true);
  const resolved = await resolveEventPlans(admin, validated.entries, { owner });
  assert.equal(resolved.ok, true);
  const result = await applyEventPlans(admin, resolved.plans, {
    ownerId: owner.id,
    reviewed: true,
  });
  assert.equal(result.ok, true);
  assert.deepEqual(admin.rpcCalls[0].args.p_expected_proposed_groups, [
    { key: 'shared', displayName: null },
  ]);
  assert.deepEqual(admin.rpcCalls[1].args.p_expected_proposed_groups, [
    { key: 'shared', displayName: 'Shared' },
  ]);
});

void test('Event apply returns committed progress when a later RPC fails', async () => {
  const admin = fakeAdmin();
  let calls = 0;
  const originalRpc = admin.rpc;
  admin.rpc = async (name, args) => {
    calls += 1;
    if (calls === 2) return { data: null, error: { message: 'later failure' } };
    return originalRpc.call(admin, name, args);
  };
  const validated = validateEventEntries([
    { raw: validEvent({ sourceKey: 'first' }), where: 'seed.json[0]' },
    { raw: validEvent({ sourceKey: 'second' }), where: 'seed.json[1]' },
  ]);
  assert.equal(validated.ok, true);
  const resolved = await resolveEventPlans(admin, validated.entries, {
    owner,
    ownerEmail: owner.email,
  });
  assert.equal(resolved.ok, true);
  const progress = [];
  const result = await applyEventPlans(admin, resolved.plans, {
    ownerId: owner.id,
    onApplied: (sourceKey) => progress.push(sourceKey),
  });
  assert.equal(result.ok, false);
  assert.deepEqual(result.applied, ['first']);
  assert.deepEqual(progress, ['first']);
});

void test('Event apply emits prior progress before a later RPC rejection', async () => {
  const admin = fakeAdmin();
  let calls = 0;
  const originalRpc = admin.rpc;
  admin.rpc = async (name, args) => {
    calls += 1;
    if (calls === 2) throw new Error('later rejection');
    return originalRpc.call(admin, name, args);
  };
  const validated = validateEventEntries([
    { raw: validEvent({ sourceKey: 'first' }), where: 'seed.json[0]' },
    { raw: validEvent({ sourceKey: 'second' }), where: 'seed.json[1]' },
  ]);
  assert.equal(validated.ok, true);
  const resolved = await resolveEventPlans(admin, validated.entries, {
    owner,
    ownerEmail: owner.email,
  });
  assert.equal(resolved.ok, true);
  const progress = [];
  await assert.rejects(
    applyEventPlans(admin, resolved.plans, {
      ownerId: owner.id,
      onApplied: (sourceKey) => progress.push(sourceKey),
    }),
    /later rejection/,
  );
  assert.deepEqual(progress, ['first']);
});
