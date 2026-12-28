import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, mock, test } from 'node:test';
import {
  applyCatalogEventMerges,
  assertRecordPathAvailable,
  buildMergeResultRecord,
  buildMergeRpcPayload,
  executeCatalogEventMerge,
  executeCatalogEventMergeWithRecord,
  formatMergeReport,
  loadMergeDefinitionFile,
  parseMergeCatalogEventsArgs,
  persistReservedRecordProgress,
  releaseReservedRecordPath,
  reserveRecordPath,
  validateMergeDefinition,
  writeMergeResultRecord,
} from './catalogEventMerge.mjs';

const TARGET_1 = '11111111-1111-4111-8111-111111111111';
const SOURCE_1A = '22222222-2222-4222-8222-222222222221';
const SOURCE_1B = '22222222-2222-4222-8222-222222222222';
const TARGET_2 = '33333333-3333-4333-8333-333333333333';
const SOURCE_2A = '44444444-4444-4444-8444-444444444441';
const TARGET_3 = '55555555-5555-4555-8555-555555555555';
const SOURCE_3A = '66666666-6666-4666-8666-666666666661';
const ACTOR_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function makeEvent(overrides = {}) {
  return {
    eventId: TARGET_1,
    sourceKey: 'bitfan:sayostay:2026-12-29',
    title: '良イ音シヲ！LEGEND SONGS 2026',
    startsOn: '2026-12-29',
    endsOn: '2026-12-29',
    groups: ['sayostay'],
    occurrenceStarts: ['2026-12-29T15:00:00+09:00'],
    ...overrides,
  };
}

function makeValidDefinition() {
  return {
    clusters: [
      {
        label: '2026-12-29 良イ音シヲ！LEGEND SONGS 2026',
        target: makeEvent({
          eventId: TARGET_1,
          sourceKey: 'bitfan:sayostay:legend-2026',
          title: '良イ音シヲ！LEGEND SONGS 2026',
          groups: ['sayostay'],
          occurrenceStarts: ['2026-12-29T15:00:00+09:00'],
        }),
        sources: [
          makeEvent({
            eventId: SOURCE_1A,
            sourceKey: 'skiyaki:memetokyo:legend-2026',
            title: '12/29(火)『良イ音シヲ！LEGEND SONGS 2026』出演決定！',
            groups: ['memetokyo'],
            occurrenceStarts: ['2026-12-29T15:00:00+09:00'],
          }),
          makeEvent({
            eventId: SOURCE_1B,
            sourceKey: 'skiyaki:cynhn:legend-2026',
            title: '2026.12.29(火)『良イ音シヲ！LEGEND SONGS 2026』',
            startsOn: '2026-12-29',
            endsOn: '2026-12-30',
            groups: ['cynhn'],
            occurrenceStarts: ['2026-12-30T15:00:00+09:00'],
          }),
        ],
      },
      {
        label: '2027-01-10 別公演',
        target: makeEvent({
          eventId: TARGET_2,
          sourceKey: 'bitfan:sayostay:other-2027',
          title: '別公演',
          startsOn: '2027-01-10',
          endsOn: '2027-01-10',
          groups: ['sayostay'],
          occurrenceStarts: [],
        }),
        sources: [
          makeEvent({
            eventId: SOURCE_2A,
            sourceKey: 'skiyaki:arcana:other-2027',
            title: '別公演 出演決定',
            startsOn: '2027-01-10',
            endsOn: '2027-01-10',
            groups: ['arcana-project'],
            occurrenceStarts: [],
          }),
        ],
      },
    ],
  };
}

function makePlanResponse(targetId, sourceIds, overrides = {}) {
  return {
    status: 'planned',
    targetId,
    sourceIds,
    cancelEvents: sourceIds,
    addedOccurrences: [
      {
        fromOccurrenceId: '77777777-7777-4777-8777-777777777777',
        fromEventId: sourceIds[0],
        startsAt: '2026-12-30T15:00:00+09:00',
        endsAt: null,
        doorsAt: null,
      },
    ],
    addedGroups: ['cynhn', 'memetokyo'],
    resultGroups: ['cynhn', 'memetokyo', 'sayostay'],
    range: {
      before: { startsOn: '2026-12-29', endsOn: '2026-12-29' },
      after: { startsOn: '2026-12-29', endsOn: '2026-12-30' },
    },
    aliases: sourceIds.map((id, i) => ({
      sourceKey: `skiyaki:src:${i}`,
      fromEventId: id,
      action: 'insert',
    })),
    repointedAliases: [],
    repointedMergedEvents: [],
    occurrenceCount: 2,
    ...overrides,
  };
}

function makeApplyResponse(targetId, sourceIds, overrides = {}) {
  const plan = makePlanResponse(targetId, sourceIds);
  return {
    ...plan,
    status: 'applied',
    appliedAt: '2026-12-24T09:40:00.000Z',
    actor: ACTOR_ID,
    addedOccurrenceIds: ['88888888-8888-4888-8888-888888888888'],
    insertedAliases: ['skiyaki:src:0'],
    rollback: {
      sources: sourceIds.map((eventId) => ({
        eventId,
        canceledAt: null,
        mergedIntoEventId: null,
      })),
      targetRange: { startsOn: '2026-12-29', endsOn: '2026-12-29' },
      deleteOccurrenceIds: ['88888888-8888-4888-8888-888888888888'],
      deleteTargetGroups: ['cynhn', 'memetokyo'],
      deleteAliases: ['skiyaki:src:0'],
      restoreAliases: [],
      restoreMergedEvents: [],
    },
    ...overrides,
  };
}

describe('parseMergeCatalogEventsArgs', () => {
  test('defaults to dry-run and local target when only a definition path is given', () => {
    assert.deepEqual(parseMergeCatalogEventsArgs(['./merge.json']), {
      ok: true,
      definitionPath: './merge.json',
      apply: false,
      remote: false,
      actorEmail: null,
      recordPath: null,
    });
  });

  test('accepts the pnpm run `--` separator and --remote / --record / --actor', () => {
    assert.deepEqual(
      parseMergeCatalogEventsArgs([
        '--',
        './merge.json',
        '--apply',
        '--remote',
        '--actor',
        'creator@example.com',
        '--record',
        './out/result.json',
      ]),
      {
        ok: true,
        definitionPath: './merge.json',
        apply: true,
        remote: true,
        actorEmail: 'creator@example.com',
        recordPath: './out/result.json',
      },
    );
  });

  test('accepts --actor=<email> and --record=<path> forms', () => {
    assert.deepEqual(
      parseMergeCatalogEventsArgs([
        './merge.json',
        '--apply',
        '--actor=creator@example.com',
        '--record=./out/result.json',
      ]),
      {
        ok: true,
        definitionPath: './merge.json',
        apply: true,
        remote: false,
        actorEmail: 'creator@example.com',
        recordPath: './out/result.json',
      },
    );
  });

  test('requires --actor and --record when --apply is specified', () => {
    const missingActor = parseMergeCatalogEventsArgs([
      './merge.json',
      '--apply',
      '--record',
      './r.json',
    ]);
    assert.equal(missingActor.ok, false);
    assert.match(missingActor.message, /--actor/);

    const missingRecord = parseMergeCatalogEventsArgs([
      './merge.json',
      '--apply',
      '--actor',
      'creator@example.com',
    ]);
    assert.equal(missingRecord.ok, false);
    assert.match(missingRecord.message, /--record/);
  });

  test('rejects unknown flags and missing or extra positional arguments', () => {
    for (const argv of [
      [],
      ['--'],
      ['./a.json', './b.json'],
      ['./a.json', '--force'],
      ['./a.json', '--actor'],
      ['./a.json', '--record', '--apply'],
    ]) {
      assert.equal(parseMergeCatalogEventsArgs(argv).ok, false, argv.join(' '));
    }
  });
});

describe('validateMergeDefinition & buildMergeRpcPayload', () => {
  test('accepts a valid multi-cluster definition and builds exact U2 RPC payloads', () => {
    const result = validateMergeDefinition(makeValidDefinition());
    assert.equal(result.ok, true);
    assert.equal(result.definition.clusters.length, 2);

    const payload = buildMergeRpcPayload(result.definition.clusters[0]);
    assert.equal(payload.p_target, TARGET_1);
    assert.deepEqual(payload.p_sources, [SOURCE_1A, SOURCE_1B]);
    assert.deepEqual(Object.keys(payload.p_expected).sort(), ['sources', 'target']);
    // p_expected.target must NOT include eventId (U2 RPC rejects unknown keys).
    assert.deepEqual(Object.keys(payload.p_expected.target).sort(), [
      'endsOn',
      'groups',
      'occurrenceStarts',
      'sourceKey',
      'startsOn',
      'title',
    ]);
    // p_expected.sources elements MUST include eventId plus the 6 expectation fields.
    for (const source of payload.p_expected.sources) {
      assert.deepEqual(Object.keys(source).sort(), [
        'endsOn',
        'eventId',
        'groups',
        'occurrenceStarts',
        'sourceKey',
        'startsOn',
        'title',
      ]);
    }
  });

  test('rejects unknown keys at root, cluster, target, and source levels', () => {
    const def = makeValidDefinition();
    def.extraRoot = true;
    def.clusters[0].extraCluster = 'nope';
    def.clusters[0].target.extraTarget = 123;
    def.clusters[0].sources[0].extraSource = 'bad';

    const result = validateMergeDefinition(def);
    assert.equal(result.ok, false);
    assert.ok(result.problems.some((p) => p.includes('root: unknown key "extraRoot"')));
    assert.ok(result.problems.some((p) => p.includes('clusters[0]: unknown key "extraCluster"')));
    assert.ok(
      result.problems.some((p) => p.includes('clusters[0].target: unknown key "extraTarget"')),
    );
    assert.ok(
      result.problems.some((p) => p.includes('clusters[0].sources[0]: unknown key "extraSource"')),
    );
  });

  test('rejects invalid UUID format', () => {
    const def = makeValidDefinition();
    def.clusters[0].target.eventId = 'not-a-uuid';
    def.clusters[0].sources[0].eventId = '12345';

    const result = validateMergeDefinition(def);
    assert.equal(result.ok, false);
    assert.ok(result.problems.some((p) => p.includes('clusters[0].target.eventId')));
    assert.ok(result.problems.some((p) => p.includes('clusters[0].sources[0].eventId')));
  });

  test('rejects target appearing in sources (case-insensitive UUID match)', () => {
    const def = makeValidDefinition();
    def.clusters[0].sources[0].eventId = TARGET_1.toUpperCase();

    const result = validateMergeDefinition(def);
    assert.equal(result.ok, false);
    assert.ok(result.problems.some((p) => p.includes('must not be included in sources')));
  });

  test('rejects duplicate source IDs within the same cluster', () => {
    const def = makeValidDefinition();
    def.clusters[0].sources[1].eventId = SOURCE_1A.toUpperCase();

    const result = validateMergeDefinition(def);
    assert.equal(result.ok, false);
    assert.ok(result.problems.some((p) => p.includes('duplicate source eventId')));
  });

  test('rejects overlapping event IDs across clusters (target/target, source/target, source/source)', () => {
    const defTargetTarget = makeValidDefinition();
    defTargetTarget.clusters[1].target.eventId = TARGET_1.toUpperCase();
    const res1 = validateMergeDefinition(defTargetTarget);
    assert.equal(res1.ok, false);
    assert.ok(res1.problems.some((p) => p.includes('across clusters')));

    const defSourceTarget = makeValidDefinition();
    defSourceTarget.clusters[1].target.eventId = SOURCE_1A;
    const res2 = validateMergeDefinition(defSourceTarget);
    assert.equal(res2.ok, false);
    assert.ok(res2.problems.some((p) => p.includes('across clusters')));

    const defSourceSource = makeValidDefinition();
    defSourceSource.clusters[1].sources[0].eventId = SOURCE_1B;
    const res3 = validateMergeDefinition(defSourceSource);
    assert.equal(res3.ok, false);
    assert.ok(res3.problems.some((p) => p.includes('across clusters')));
  });

  test('rejects occurrenceStarts without explicit timezone offset or with impossible dates', () => {
    const def = makeValidDefinition();
    def.clusters[0].target.occurrenceStarts = ['2026-12-29T15:00:00'];
    def.clusters[0].sources[0].startsOn = '2026-02-30';
    def.clusters[0].sources[0].endsOn = '2026-02-30';

    const result = validateMergeDefinition(def);
    assert.equal(result.ok, false);
    assert.ok(result.problems.some((p) => p.includes('explicit timezone offset')));
    assert.ok(result.problems.some((p) => p.includes('YYYY-MM-DD calendar date')));
  });

  test('rejects missing required expectation fields and reversed date ranges', () => {
    const def = makeValidDefinition();
    delete def.clusters[0].target.title;
    def.clusters[0].sources[0].startsOn = '2026-12-30';
    def.clusters[0].sources[0].endsOn = '2026-12-29';

    const result = validateMergeDefinition(def);
    assert.equal(result.ok, false);
    assert.ok(result.problems.some((p) => p.includes('missing required key "title"')));
    assert.ok(result.problems.some((p) => p.includes('must not be after endsOn')));
  });

  test('rejects duplicate groups, duplicate occurrenceStarts instants, and empty clusters', () => {
    const def = makeValidDefinition();
    def.clusters[0].target.groups = ['sayostay', 'sayostay'];
    def.clusters[0].target.occurrenceStarts = ['2026-12-29T15:00:00+09:00', '2026-12-29T06:00:00Z'];

    const res1 = validateMergeDefinition(def);
    assert.equal(res1.ok, false);
    assert.ok(res1.problems.some((p) => p.includes('duplicate group key')));
    assert.ok(res1.problems.some((p) => p.includes('duplicate occurrence start instant')));

    assert.equal(validateMergeDefinition({ clusters: [] }).ok, false);
    assert.equal(validateMergeDefinition([]).ok, false);
  });

  test('loadMergeDefinitionFile reports invalid JSON cleanly', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-merge-invalid-'));
    try {
      const file = path.join(dir, 'bad.json');
      fs.writeFileSync(file, '{ not json', 'utf8');
      const loaded = loadMergeDefinitionFile(file);
      assert.equal(loaded.ok, false);
      assert.ok(loaded.problems.some((p) => p.includes('not valid JSON')));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('dry-run default and --apply isolation', () => {
  test('defaults to dry-run and never calls apply_catalog_event_merge without apply: true', async () => {
    const validated = validateMergeDefinition(makeValidDefinition());
    assert.equal(validated.ok, true);

    const calls = [];
    const fakeAdmin = {
      async rpc(fn, params) {
        calls.push({ fn, params });
        if (fn === 'plan_catalog_event_merge') {
          return {
            data: makePlanResponse(params.p_target, params.p_sources),
            error: null,
          };
        }
        throw new Error(`unexpected RPC call: ${fn}`);
      },
    };

    // Calling without options -> dry-run default.
    const defaultRun = await executeCatalogEventMerge(fakeAdmin, validated.definition);
    assert.equal(defaultRun.ok, true);
    assert.equal(defaultRun.mode, 'dry-run');
    assert.equal(calls.length, 2);
    assert.ok(calls.every((c) => c.fn === 'plan_catalog_event_merge'));
    assert.ok(!calls.some((c) => c.fn === 'apply_catalog_event_merge'));

    // Calling explicitly with apply: false -> still only plan RPC.
    calls.length = 0;
    const explicitDryRun = await executeCatalogEventMerge(fakeAdmin, validated.definition, {
      apply: false,
      actorId: ACTOR_ID,
    });
    assert.equal(explicitDryRun.ok, true);
    assert.equal(explicitDryRun.mode, 'dry-run');
    assert.equal(calls.length, 2);
    assert.ok(!calls.some((c) => c.fn === 'apply_catalog_event_merge'));
  });

  test('calls apply_catalog_event_merge with p_actor only when apply: true', async () => {
    const validated = validateMergeDefinition(makeValidDefinition());
    assert.equal(validated.ok, true);

    const calls = [];
    const fakeAdmin = {
      async rpc(fn, params) {
        calls.push({ fn, params });
        if (fn === 'apply_catalog_event_merge') {
          return {
            data: makeApplyResponse(params.p_target, params.p_sources),
            error: null,
          };
        }
        throw new Error(`unexpected RPC call: ${fn}`);
      },
    };

    const applied = await executeCatalogEventMerge(fakeAdmin, validated.definition, {
      apply: true,
      actorId: ACTOR_ID,
    });
    assert.equal(applied.ok, true);
    assert.equal(applied.mode, 'apply');
    assert.equal(calls.length, 2);
    assert.ok(calls.every((c) => c.fn === 'apply_catalog_event_merge'));
    assert.ok(calls.every((c) => c.params.p_actor === ACTOR_ID));
  });
});

describe('applyCatalogEventMerges sequential stop-on-first-failure', () => {
  test('stops immediately at the first failed cluster and skips remaining clusters', async () => {
    const def = makeValidDefinition();
    def.clusters.push({
      label: '2027-02-01 第3クラスタ',
      target: makeEvent({
        eventId: TARGET_3,
        sourceKey: 'bitfan:sayostay:third-2027',
        title: '第3公演',
        startsOn: '2027-02-01',
        endsOn: '2027-02-01',
        groups: ['sayostay'],
        occurrenceStarts: [],
      }),
      sources: [
        makeEvent({
          eventId: SOURCE_3A,
          sourceKey: 'skiyaki:memetokyo:third-2027',
          title: '第3公演 出演',
          startsOn: '2027-02-01',
          endsOn: '2027-02-01',
          groups: ['memetokyo'],
          occurrenceStarts: [],
        }),
      ],
    });
    const validated = validateMergeDefinition(def);
    assert.equal(validated.ok, true);

    const rpcTargets = [];
    const fakeAdmin = {
      async rpc(fn, params) {
        assert.equal(fn, 'apply_catalog_event_merge');
        rpcTargets.push(params.p_target);
        if (params.p_target === TARGET_1) {
          return { data: makeApplyResponse(params.p_target, params.p_sources), error: null };
        }
        if (params.p_target === TARGET_2) {
          return {
            data: null,
            error: {
              message: 'catalog Event merge expectation does not match the current Event',
              details: `event ${TARGET_2}, field title`,
              code: '22023',
            },
          };
        }
        throw new Error('third cluster must not be called after cluster #2 failed');
      },
    };

    const result = await applyCatalogEventMerges(fakeAdmin, validated.definition.clusters, {
      actorId: ACTOR_ID,
    });
    assert.equal(result.ok, false);
    assert.equal(result.stoppedAtIndex, 1);
    assert.deepEqual(rpcTargets, [TARGET_1, TARGET_2]);
    assert.equal(result.results.length, 3);
    assert.equal(result.results[0].status, 'applied');
    assert.ok(result.results[0].response.rollback);
    assert.equal(result.results[1].status, 'error');
    assert.match(result.results[1].error, /field title/);
    assert.equal(result.results[2].status, 'skipped');
    assert.equal(result.results[2].response, null);
  });

  test('continues past an already_merged cluster and applies subsequent clusters', async () => {
    const validated = validateMergeDefinition(makeValidDefinition());
    assert.equal(validated.ok, true);

    const rpcTargets = [];
    const fakeAdmin = {
      async rpc(fn, params) {
        assert.equal(fn, 'apply_catalog_event_merge');
        rpcTargets.push(params.p_target);
        if (params.p_target === TARGET_1) {
          return {
            data: {
              status: 'already_merged',
              targetId: TARGET_1,
              sourceIds: [SOURCE_1A, SOURCE_1B],
              resultGroups: ['cynhn', 'memetokyo', 'sayostay'],
              occurrenceCount: 2,
            },
            error: null,
          };
        }
        return { data: makeApplyResponse(params.p_target, params.p_sources), error: null };
      },
    };

    const result = await applyCatalogEventMerges(fakeAdmin, validated.definition.clusters, {
      actorId: ACTOR_ID,
    });
    assert.equal(result.ok, true);
    assert.deepEqual(rpcTargets, [TARGET_1, TARGET_2]);
    assert.equal(result.results[0].status, 'already_merged');
    assert.equal(result.results[1].status, 'applied');
  });

  test('records plan RPC errors in dry-run without throwing or calling apply', async () => {
    const validated = validateMergeDefinition(makeValidDefinition());
    assert.equal(validated.ok, true);

    const calls = [];
    const fakeAdmin = {
      async rpc(fn, params) {
        calls.push(fn);
        if (params.p_target === TARGET_1) {
          return {
            data: null,
            error: {
              message: 'merge source has downstream references',
              details: 'ticket_opportunities',
            },
          };
        }
        return { data: makePlanResponse(params.p_target, params.p_sources), error: null };
      },
    };

    const result = await executeCatalogEventMerge(fakeAdmin, validated.definition);
    assert.equal(result.ok, false);
    assert.equal(result.mode, 'dry-run');
    assert.deepEqual(calls, ['plan_catalog_event_merge', 'plan_catalog_event_merge']);
    assert.equal(result.results[0].status, 'error');
    assert.match(result.results[0].error, /ticket_opportunities/);
    assert.equal(result.results[1].status, 'planned');
  });
});

describe('formatMergeReport', () => {
  test('renders a structured table for dry-run plan output', () => {
    const execution = {
      ok: true,
      mode: 'dry-run',
      stoppedAtIndex: null,
      error: null,
      results: [
        {
          index: 0,
          label: '2026-12-29 良イ音シヲ！LEGEND SONGS 2026',
          targetId: TARGET_1,
          sourceIds: [SOURCE_1A, SOURCE_1B],
          status: 'planned',
          error: null,
          response: makePlanResponse(TARGET_1, [SOURCE_1A, SOURCE_1B], {
            repointedAliases: [{ sourceKey: 'tribe:old:1', fromEventId: SOURCE_1B }],
          }),
        },
        {
          index: 1,
          label: '2027-01-10 別公演',
          targetId: TARGET_2,
          sourceIds: [SOURCE_2A],
          status: 'already_merged',
          error: null,
          response: {
            status: 'already_merged',
            targetId: TARGET_2,
            sourceIds: [SOURCE_2A],
            resultGroups: ['arcana-project', 'sayostay'],
            occurrenceCount: 0,
          },
        },
      ],
    };

    const output = formatMergeReport(execution, {
      remote: false,
      definitionPath: './merge.json',
    });
    assert.match(output, /DRY RUN/);
    assert.match(
      output,
      /# \| Status\s+\| Target\s+\| Sources \| \+Occ \| \+Groups\s+\| Range\s+\| Aliases\s+\| Cluster/,
    );
    assert.match(output, new RegExp(TARGET_1));
    assert.match(output, /planned/);
    assert.match(output, /already_merged/);
    assert.match(output, /cynhn, memetokyo/);
    assert.match(output, /2026-12-29\.\.2026-12-29 -> 2026-12-29\.\.2026-12-30/);
    assert.match(output, /2 \(\+1 repointed\)/);
    assert.match(output, /良イ音シヲ！LEGEND SONGS 2026/);
    assert.match(output, /No changes were written/);
  });

  test('renders error details and stop notice on failed apply', () => {
    const execution = {
      ok: false,
      mode: 'apply',
      stoppedAtIndex: 0,
      error: 'cluster #1: merge source has downstream references',
      results: [
        {
          index: 0,
          label: '失敗クラスタ',
          targetId: TARGET_1,
          sourceIds: [SOURCE_1A],
          status: 'error',
          error: 'merge source has downstream references | detail: ticket_opportunities',
          response: null,
        },
        {
          index: 1,
          label: '後続クラスタ',
          targetId: TARGET_2,
          sourceIds: [SOURCE_2A],
          status: 'skipped',
          error: null,
          response: null,
        },
      ],
    };

    const output = formatMergeReport(execution, {
      remote: true,
      actorEmail: 'creator@example.com',
      definitionPath: './merge.json',
    });
    assert.match(output, /APPLY/);
    assert.match(output, /Target environment: remote/);
    assert.match(output, /Errors:/);
    assert.match(output, /ticket_opportunities/);
    assert.match(output, /skipped/);
    assert.match(output, /Apply stopped at cluster #1/);
  });
});

describe('writeMergeResultRecord & buildMergeResultRecord', () => {
  test('writes result JSON including rollback records and refuses to overwrite an existing file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-merge-record-'));
    try {
      const recordPath = path.join(dir, 'nested', 'merge-result.json');
      const execution = {
        ok: false,
        mode: 'apply',
        stoppedAtIndex: 1,
        error: 'cluster #2 failed',
        results: [
          {
            index: 0,
            label: 'クラスタ1',
            targetId: TARGET_1,
            sourceIds: [SOURCE_1A],
            status: 'applied',
            error: null,
            response: makeApplyResponse(TARGET_1, [SOURCE_1A]),
          },
          {
            index: 1,
            label: 'クラスタ2',
            targetId: TARGET_2,
            sourceIds: [SOURCE_2A],
            status: 'error',
            error: 'merge source has downstream references',
            response: null,
          },
        ],
      };

      const record = buildMergeResultRecord(execution, {
        recordedAt: '2026-12-24T09:45:00.000Z',
        remote: false,
        definitionPath: './merge.json',
        actorEmail: 'creator@example.com',
        actorId: ACTOR_ID,
      });

      assertRecordPathAvailable(recordPath);
      const writtenPath = writeMergeResultRecord(recordPath, record);
      assert.equal(writtenPath, path.resolve(recordPath));

      const parsed = JSON.parse(fs.readFileSync(writtenPath, 'utf8'));
      assert.equal(parsed.mode, 'apply');
      assert.equal(parsed.ok, false);
      assert.equal(parsed.stoppedAtIndex, 1);
      assert.deepEqual(parsed.summary, {
        total: 2,
        planned: 0,
        applied: 1,
        alreadyMerged: 0,
        error: 1,
        skipped: 0,
      });
      assert.deepEqual(parsed.clusters[0].response.rollback.deleteOccurrenceIds, [
        '88888888-8888-4888-8888-888888888888',
      ]);

      // Refuses to overwrite so a prior rollback record cannot be clobbered.
      assert.throws(() => assertRecordPathAvailable(recordPath), /already exists/);
      assert.throws(() => writeMergeResultRecord(recordPath, record));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('reserves record path exclusively before writing and rejects overwrite or reuse', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-merge-reserve-'));
    try {
      const recordPath = path.join(dir, 'nested', 'merge-result.json');
      const execution = {
        ok: true,
        mode: 'apply',
        stoppedAtIndex: null,
        error: null,
        results: [
          {
            index: 0,
            label: 'クラスタ1',
            targetId: TARGET_1,
            sourceIds: [SOURCE_1A],
            status: 'applied',
            error: null,
            response: makeApplyResponse(TARGET_1, [SOURCE_1A]),
          },
        ],
      };
      const record = buildMergeResultRecord(execution, {
        recordedAt: '2026-12-24T12:00:00.000Z',
        remote: false,
        definitionPath: './merge.json',
        actorEmail: 'creator@example.com',
        actorId: ACTOR_ID,
      });

      const reservation = reserveRecordPath(recordPath);
      assert.equal(reservation.path, path.resolve(recordPath));
      assert.equal(fs.existsSync(reservation.path), true);

      // A concurrent reservation for the same path must fail without clobbering.
      assert.throws(() => reserveRecordPath(recordPath), /already exists/);

      const writtenPath = writeMergeResultRecord(reservation, record);
      assert.equal(writtenPath, path.resolve(recordPath));

      const parsed = JSON.parse(fs.readFileSync(writtenPath, 'utf8'));
      assert.equal(parsed.ok, true);
      assert.equal(parsed.mode, 'apply');
      assert.deepEqual(parsed.clusters[0].response.rollback.deleteOccurrenceIds, [
        '88888888-8888-4888-8888-888888888888',
      ]);

      // Neither reusing the reservation handle nor writing by path can overwrite.
      assert.throws(() => writeMergeResultRecord(reservation, record), /already been written/);
      assert.throws(() => writeMergeResultRecord(recordPath, record));
      assert.throws(() => reserveRecordPath(recordPath), /already exists/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('rejects a regular-file parent even when lstat reports ENOENT (Windows behaviour)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-merge-parent-enoent-'));
    const realLstatSync = fs.lstatSync;
    // Windows reports ENOENT instead of ENOTDIR when a parent component is a
    // regular file; simulate that so the check is exercised on every platform.
    const lstatMock = mock.method(fs, 'lstatSync', (target, ...rest) => {
      try {
        return realLstatSync(target, ...rest);
      } catch (error) {
        if (error && error.code === 'ENOTDIR') {
          throw Object.assign(new Error(`ENOENT: no such file or directory, lstat '${target}'`), {
            code: 'ENOENT',
          });
        }
        throw error;
      }
    });
    try {
      const parentFile = path.join(dir, 'not-a-directory');
      fs.writeFileSync(parentFile, 'regular file', 'utf8');

      assert.throws(
        () => assertRecordPathAvailable(path.join(parentFile, 'result.json')),
        /not a directory/,
      );
      assert.throws(
        () => assertRecordPathAvailable(path.join(parentFile, 'sub', 'result.json')),
        /not a directory/,
      );
      assert.ok(lstatMock.mock.callCount() >= 2);

      // Genuinely missing paths under a real directory stay available.
      const missingPath = path.join(dir, 'missing', 'deeper', 'result.json');
      assert.equal(assertRecordPathAvailable(missingPath), path.resolve(missingPath));
    } finally {
      lstatMock.mock.restore();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('fails before calling any RPC when record parent path is a regular file', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-merge-parent-file-'));
    try {
      const parentFile = path.join(dir, 'not-a-directory');
      fs.writeFileSync(parentFile, 'regular file', 'utf8');
      const directChildPath = path.join(parentFile, 'result.json');
      const nestedChildPath = path.join(parentFile, 'sub', 'result.json');

      assert.throws(() => assertRecordPathAvailable(directChildPath), /not a directory/);
      assert.throws(() => assertRecordPathAvailable(nestedChildPath), /not a directory/);
      assert.throws(() => reserveRecordPath(directChildPath), /Cannot create parent directory/);
      assert.throws(() => reserveRecordPath(nestedChildPath), /Cannot create parent directory/);

      const validated = validateMergeDefinition(makeValidDefinition());
      assert.equal(validated.ok, true);

      const rpcCalls = [];
      const fakeAdmin = {
        async rpc(fn, params) {
          rpcCalls.push({ fn, params });
          return { data: makeApplyResponse(params.p_target, params.p_sources), error: null };
        },
      };

      await assert.rejects(
        () =>
          executeCatalogEventMergeWithRecord(fakeAdmin, validated.definition, {
            apply: true,
            actorId: ACTOR_ID,
            recordPath: directChildPath,
            actorEmail: 'creator@example.com',
            definitionPath: './merge.json',
          }),
        /Cannot create parent directory/,
      );
      assert.equal(rpcCalls.length, 0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('executeCatalogEventMergeWithRecord rejects existing record path before calling RPC', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-merge-existing-record-'));
    try {
      const existingPath = path.join(dir, 'existing.json');
      fs.writeFileSync(existingPath, '{"preserved":true}\n', 'utf8');

      const validated = validateMergeDefinition(makeValidDefinition());
      assert.equal(validated.ok, true);

      const rpcCalls = [];
      const fakeAdmin = {
        async rpc(fn, params) {
          rpcCalls.push({ fn, params });
          return { data: makeApplyResponse(params.p_target, params.p_sources), error: null };
        },
      };

      await assert.rejects(
        () =>
          executeCatalogEventMergeWithRecord(fakeAdmin, validated.definition, {
            apply: true,
            actorId: ACTOR_ID,
            recordPath: existingPath,
            actorEmail: 'creator@example.com',
            definitionPath: './merge.json',
          }),
        /already exists/,
      );
      assert.equal(rpcCalls.length, 0);
      assert.equal(fs.readFileSync(existingPath, 'utf8'), '{"preserved":true}\n');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('executeCatalogEventMergeWithRecord reserves, applies, and persists rollback record end-to-end', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-merge-e2e-record-'));
    try {
      const recordPath = path.join(dir, 'out', 'apply-record.json');
      const validated = validateMergeDefinition(makeValidDefinition());
      assert.equal(validated.ok, true);

      const rpcCalls = [];
      const fakeAdmin = {
        async rpc(fn, params) {
          // Confirm the record file is already reserved on disk before RPC runs.
          assert.equal(fs.existsSync(recordPath), true);
          rpcCalls.push({ fn, params });
          return { data: makeApplyResponse(params.p_target, params.p_sources), error: null };
        },
      };

      const { execution, writtenRecordPath } = await executeCatalogEventMergeWithRecord(
        fakeAdmin,
        validated.definition,
        {
          apply: true,
          actorId: ACTOR_ID,
          recordPath,
          actorEmail: 'creator@example.com',
          definitionPath: './merge.json',
          recordedAt: '2026-12-24T12:00:00.000Z',
        },
      );

      assert.equal(execution.ok, true);
      assert.equal(rpcCalls.length, 2);
      assert.ok(rpcCalls.every((c) => c.fn === 'apply_catalog_event_merge'));
      assert.equal(writtenRecordPath, path.resolve(recordPath));

      const saved = JSON.parse(fs.readFileSync(writtenRecordPath, 'utf8'));
      assert.equal(saved.ok, true);
      assert.equal(saved.mode, 'apply');
      assert.equal(saved.summary.applied, 2);
      assert.deepEqual(saved.clusters[0].response.rollback.deleteOccurrenceIds, [
        '88888888-8888-4888-8888-888888888888',
      ]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('persists each applied cluster (with rollback) to the reserved record before the next RPC', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-merge-progress-'));
    try {
      const recordPath = path.join(dir, 'out', 'apply-record.json');
      const validated = validateMergeDefinition(makeValidDefinition());
      assert.equal(validated.ok, true);

      const snapshotsSeenByRpc = [];
      const fakeAdmin = {
        async rpc(fn, params) {
          snapshotsSeenByRpc.push(fs.readFileSync(recordPath, 'utf8'));
          return { data: makeApplyResponse(params.p_target, params.p_sources), error: null };
        },
      };

      const { execution, writtenRecordPath } = await executeCatalogEventMergeWithRecord(
        fakeAdmin,
        validated.definition,
        {
          apply: true,
          actorId: ACTOR_ID,
          recordPath,
          actorEmail: 'creator@example.com',
          definitionPath: './merge.json',
          recordedAt: '2026-12-24T12:00:00.000Z',
        },
      );

      assert.equal(execution.ok, true);
      assert.equal(snapshotsSeenByRpc.length, 2);
      // Before cluster #1's RPC the reserved file is still empty.
      assert.equal(snapshotsSeenByRpc[0], '');
      // Before cluster #2's RPC, cluster #1's response and rollback are on disk.
      const progress = JSON.parse(snapshotsSeenByRpc[1]);
      assert.equal(progress.mode, 'apply');
      assert.equal(progress.inProgress, true);
      assert.equal(progress.ok, false);
      assert.equal(progress.actorId, ACTOR_ID);
      assert.equal(progress.clusters.length, 1);
      assert.equal(progress.clusters[0].targetId, TARGET_1);
      assert.equal(progress.clusters[0].status, 'applied');
      assert.deepEqual(progress.clusters[0].response.rollback.deleteOccurrenceIds, [
        '88888888-8888-4888-8888-888888888888',
      ]);

      const saved = JSON.parse(fs.readFileSync(writtenRecordPath, 'utf8'));
      assert.equal(saved.inProgress, false);
      assert.equal(saved.ok, true);
      assert.equal(saved.clusters.length, 2);
      assert.equal(saved.summary.applied, 2);
      // No temp files are left behind next to the record.
      assert.deepEqual(fs.readdirSync(path.dirname(writtenRecordPath)), ['apply-record.json']);
      // The finalized record still refuses overwrite.
      assert.throws(() => reserveRecordPath(recordPath), /already exists/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('keeps the committed cluster rollback record when the process is killed by SIGINT during a later RPC', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-merge-sigint-'));
    try {
      const recordPath = path.join(dir, 'out', 'apply-record.json');
      const definitionPath = path.join(dir, 'definition.json');
      fs.writeFileSync(definitionPath, JSON.stringify(makeValidDefinition()), 'utf8');
      const libUrl = new URL('./catalogEventMerge.mjs', import.meta.url).href;
      const childPath = path.join(dir, 'child.mjs');
      fs.writeFileSync(
        childPath,
        `
import { executeCatalogEventMergeWithRecord, loadMergeDefinitionFile } from ${JSON.stringify(libUrl)};
const [definitionPath, recordPath, actorId, response] = process.argv.slice(2);
const loaded = loadMergeDefinitionFile(definitionPath);
if (!loaded.ok) throw new Error(loaded.problems.join('; '));
let calls = 0;
const admin = {
  async rpc(fn, params) {
    calls += 1;
    if (calls === 1) {
      return { data: { ...JSON.parse(response), targetId: params.p_target }, error: null };
    }
    process.stdout.write('WAITING_SECOND_RPC\\n');
    setInterval(() => {}, 1000);
    return new Promise(() => {});
  },
};
await executeCatalogEventMergeWithRecord(admin, loaded.definition, {
  apply: true,
  actorId,
  recordPath,
  definitionPath,
  actorEmail: 'creator@example.com',
});
`,
        'utf8',
      );

      const child = spawn(
        process.execPath,
        [
          childPath,
          definitionPath,
          recordPath,
          ACTOR_ID,
          JSON.stringify(makeApplyResponse(TARGET_1, [SOURCE_1A, SOURCE_1B])),
        ],
        { stdio: ['ignore', 'pipe', 'pipe'] },
      );
      let stderr = '';
      child.stderr.on('data', (chunk) => {
        stderr += chunk;
      });
      const exited = new Promise((resolve) => {
        child.on('exit', (code, signal) => resolve({ code, signal }));
      });
      await new Promise((resolve, reject) => {
        let stdout = '';
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          reject(new Error(`child never reached the second RPC; stderr: ${stderr}`));
        }, 20000);
        child.stdout.on('data', (chunk) => {
          stdout += chunk;
          if (stdout.includes('WAITING_SECOND_RPC')) {
            clearTimeout(timer);
            resolve();
          }
        });
        child.on('exit', () => {
          clearTimeout(timer);
          reject(new Error(`child exited before the second RPC; stderr: ${stderr}`));
        });
      });
      child.kill('SIGINT');
      const { signal } = await exited;
      assert.equal(signal, 'SIGINT');

      const saved = JSON.parse(fs.readFileSync(recordPath, 'utf8'));
      assert.equal(saved.inProgress, true);
      assert.equal(saved.mode, 'apply');
      assert.equal(saved.clusters.length, 1);
      assert.equal(saved.clusters[0].targetId, TARGET_1);
      assert.equal(saved.clusters[0].status, 'applied');
      assert.deepEqual(saved.clusters[0].response.rollback.deleteOccurrenceIds, [
        '88888888-8888-4888-8888-888888888888',
      ]);
      assert.deepEqual(
        saved.clusters[0].response.rollback.sources.map((source) => source.eventId),
        [SOURCE_1A, SOURCE_1B],
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('stops before the next RPC when saving the in-progress record fails', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-merge-progress-fail-'));
    try {
      const outDir = path.join(dir, 'out');
      const recordPath = path.join(outDir, 'apply-record.json');
      const validated = validateMergeDefinition(makeValidDefinition());
      assert.equal(validated.ok, true);

      const rpcTargets = [];
      const fakeAdmin = {
        async rpc(fn, params) {
          rpcTargets.push(params.p_target);
          // Make the per-cluster save impossible (works even when run as root).
          fs.rmSync(outDir, { recursive: true, force: true });
          return { data: makeApplyResponse(params.p_target, params.p_sources), error: null };
        },
      };

      let reported = null;
      await assert.rejects(
        () =>
          executeCatalogEventMergeWithRecord(fakeAdmin, validated.definition, {
            apply: true,
            actorId: ACTOR_ID,
            recordPath,
            actorEmail: 'creator@example.com',
            definitionPath: './merge.json',
            onExecution(execution) {
              reported = execution;
            },
          }),
        /Failed to save the result record after an applied cluster/,
      );

      assert.deepEqual(rpcTargets, [TARGET_1]);
      assert.notEqual(reported, null);
      assert.equal(reported.ok, false);
      assert.equal(reported.stoppedAtIndex, 0);
      assert.match(reported.error, /saving its result record failed/);
      assert.equal(reported.results[0].status, 'applied');
      assert.equal(reported.results[1].status, 'skipped');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('dry-run with a record path writes only the final record (no in-progress saves)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-merge-dryrun-record-'));
    try {
      const recordPath = path.join(dir, 'plan-record.json');
      const validated = validateMergeDefinition(makeValidDefinition());
      assert.equal(validated.ok, true);

      const seenByRpc = [];
      const fakeAdmin = {
        async rpc(fn, params) {
          seenByRpc.push({ fn, content: fs.readFileSync(recordPath, 'utf8') });
          return { data: makePlanResponse(params.p_target, params.p_sources), error: null };
        },
      };

      const { execution, writtenRecordPath } = await executeCatalogEventMergeWithRecord(
        fakeAdmin,
        validated.definition,
        { apply: false, recordPath },
      );

      assert.equal(execution.mode, 'dry-run');
      assert.deepEqual(
        seenByRpc.map((c) => [c.fn, c.content]),
        [
          ['plan_catalog_event_merge', ''],
          ['plan_catalog_event_merge', ''],
        ],
      );
      const saved = JSON.parse(fs.readFileSync(writtenRecordPath, 'utf8'));
      assert.equal(saved.mode, 'dry-run');
      assert.equal(saved.inProgress, false);
      assert.equal(saved.clusters.length, 2);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('closes the reservation before rename on Windows and saves successive records', (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-merge-windows-'));
    try {
      const recordPath = path.join(dir, 'record.json');
      const open = t.mock.method(fs, 'openSync');
      const reservation = reserveRecordPath(recordPath);
      const reservedFd = open.mock.calls[0].result;
      const close = t.mock.method(fs, 'closeSync');
      const rename = fs.renameSync;
      const replace = t.mock.method(fs, 'renameSync', (from, to) => {
        assert.equal(to, recordPath);
        assert.ok(close.mock.calls.some((call) => call.arguments[0] === reservedFd));
        rename(from, to);
      });

      for (const count of [1, 2]) {
        const progress = { inProgress: true, count };
        persistReservedRecordProgress(reservation, progress);
        assert.deepEqual(JSON.parse(fs.readFileSync(recordPath, 'utf8')), progress);
      }
      const final = { inProgress: false, count: 2 };
      writeMergeResultRecord(reservation, final);
      assert.equal(replace.mock.callCount(), 3);
      assert.deepEqual(JSON.parse(fs.readFileSync(recordPath, 'utf8')), final);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('can finalize or release the reservation after a failed first rename', (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-merge-retry-'));
    try {
      const rename = t.mock.method(fs, 'renameSync');
      for (const action of ['finalize', 'release']) {
        const recordPath = path.join(dir, action);
        const reservation = reserveRecordPath(recordPath);
        rename.mock.mockImplementationOnce(() => {
          throw new Error('rename failed');
        });
        const record = { rollback: [TARGET_1] };
        assert.throws(() => persistReservedRecordProgress(reservation, record), /rename failed/);
        if (action === 'finalize') {
          writeMergeResultRecord(reservation, record);
          assert.deepEqual(JSON.parse(fs.readFileSync(recordPath, 'utf8')), record);
        } else {
          releaseReservedRecordPath(reservation);
          assert.equal(fs.existsSync(recordPath), false);
        }
      }
      assert.deepEqual(fs.readdirSync(dir), ['finalize']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('releaseReservedRecordPath keeps a record that already holds in-progress results', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-merge-release-'));
    try {
      const recordPath = path.join(dir, 'apply-record.json');
      const reservation = reserveRecordPath(recordPath);
      persistReservedRecordProgress(reservation, { inProgress: true, clusters: [] });
      releaseReservedRecordPath(reservation);
      assert.deepEqual(JSON.parse(fs.readFileSync(recordPath, 'utf8')), {
        inProgress: true,
        clusters: [],
      });

      // An unused reservation is still cleaned up as before.
      const unusedPath = path.join(dir, 'unused.json');
      releaseReservedRecordPath(reserveRecordPath(unusedPath));
      assert.equal(fs.existsSync(unusedPath), false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('executeCatalogEventMergeWithRecord leaves dry-run without recordPath untouched', async () => {
    const validated = validateMergeDefinition(makeValidDefinition());
    assert.equal(validated.ok, true);

    const rpcCalls = [];
    const fakeAdmin = {
      async rpc(fn, params) {
        rpcCalls.push(fn);
        return { data: makePlanResponse(params.p_target, params.p_sources), error: null };
      },
    };

    const { execution, writtenRecordPath } = await executeCatalogEventMergeWithRecord(
      fakeAdmin,
      validated.definition,
      { apply: false, recordPath: null },
    );

    assert.equal(execution.ok, true);
    assert.equal(execution.mode, 'dry-run');
    assert.equal(writtenRecordPath, null);
    assert.deepEqual(rpcCalls, ['plan_catalog_event_merge', 'plan_catalog_event_merge']);
  });
});

describe('CLI --remote safety guard', () => {
  test('exits non-zero when --remote is passed without remote Supabase env vars', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-merge-cli-'));
    try {
      const defPath = path.join(dir, 'merge.json');
      fs.writeFileSync(defPath, JSON.stringify(makeValidDefinition()), 'utf8');

      const cleanEnv = { ...process.env };
      delete cleanEnv.STAGE_TRACKER_REMOTE_SUPABASE_URL;
      delete cleanEnv.STAGE_TRACKER_REMOTE_SERVICE_ROLE_KEY;

      const scriptPath = path.resolve(import.meta.dirname, '..', 'merge-catalog-events.mjs');
      const run = spawnSync(process.execPath, [scriptPath, defPath, '--remote'], {
        encoding: 'utf8',
        env: cleanEnv,
      });
      assert.notEqual(run.status, 0);
      assert.match(run.stderr, /STAGE_TRACKER_REMOTE_SUPABASE_URL/);
      assert.match(run.stderr, /STAGE_TRACKER_REMOTE_SERVICE_ROLE_KEY/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('fails on invalid definition before checking remote environment variables', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-merge-cli-invalid-'));
    try {
      const defPath = path.join(dir, 'invalid.json');
      fs.writeFileSync(defPath, JSON.stringify({ clusters: [], extra: 1 }), 'utf8');

      const cleanEnv = { ...process.env };
      delete cleanEnv.STAGE_TRACKER_REMOTE_SUPABASE_URL;
      delete cleanEnv.STAGE_TRACKER_REMOTE_SERVICE_ROLE_KEY;

      const scriptPath = path.resolve(import.meta.dirname, '..', 'merge-catalog-events.mjs');
      const run = spawnSync(process.execPath, [scriptPath, defPath, '--remote'], {
        encoding: 'utf8',
        env: cleanEnv,
      });
      assert.notEqual(run.status, 0);
      assert.match(run.stderr, /Invalid merge definition/);
      assert.doesNotMatch(run.stderr, /STAGE_TRACKER_REMOTE_SUPABASE_URL/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('fails before checking remote env vars when --record parent path is a regular file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'catalog-merge-cli-parent-file-'));
    try {
      const defPath = path.join(dir, 'merge.json');
      fs.writeFileSync(defPath, JSON.stringify(makeValidDefinition()), 'utf8');
      const parentFile = path.join(dir, 'not-a-dir');
      fs.writeFileSync(parentFile, 'regular file', 'utf8');
      const recordPath = path.join(parentFile, 'result.json');

      const cleanEnv = { ...process.env };
      delete cleanEnv.STAGE_TRACKER_REMOTE_SUPABASE_URL;
      delete cleanEnv.STAGE_TRACKER_REMOTE_SERVICE_ROLE_KEY;

      const scriptPath = path.resolve(import.meta.dirname, '..', 'merge-catalog-events.mjs');
      const run = spawnSync(
        process.execPath,
        [
          scriptPath,
          defPath,
          '--apply',
          '--actor',
          'creator@example.com',
          '--record',
          recordPath,
          '--remote',
        ],
        { encoding: 'utf8', env: cleanEnv },
      );
      assert.notEqual(run.status, 0);
      assert.match(run.stderr, /not a directory/);
      assert.doesNotMatch(run.stderr, /STAGE_TRACKER_REMOTE_SUPABASE_URL/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
