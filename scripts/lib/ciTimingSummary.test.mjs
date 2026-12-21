import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatDuration, renderCiTimingSummary } from './ciTimingSummary.mjs';

const PAYLOAD = {
  total_count: 3,
  jobs: [
    {
      name: 'Verify / Code',
      status: 'completed',
      conclusion: 'success',
      created_at: '2026-12-20T10:00:00Z',
      started_at: '2026-12-20T10:00:05Z',
      completed_at: '2026-12-20T10:04:35Z',
      steps: [
        {
          number: 1,
          name: 'Set up job',
          status: 'completed',
          conclusion: 'success',
          started_at: '2026-12-20T10:00:05Z',
          completed_at: '2026-12-20T10:00:07Z',
        },
        {
          number: 2,
          name: 'Verify / Code',
          status: 'completed',
          conclusion: 'skipped',
          started_at: null,
          completed_at: null,
        },
      ],
    },
    {
      name: 'Verify / E2E',
      status: 'in_progress',
      conclusion: null,
      created_at: '2026-12-20T10:00:00Z',
      started_at: '2026-12-20T10:00:10Z',
      completed_at: null,
      steps: [],
    },
    {
      name: 'Verify / Timing Summary',
      status: 'in_progress',
      conclusion: null,
      started_at: '2026-12-20T10:05:00Z',
    },
  ],
};

describe('formatDuration', () => {
  it('分と秒で表す', () => {
    assert.equal(formatDuration(0), '0s');
    assert.equal(formatDuration(59_400), '59s');
    assert.equal(formatDuration(270_000), '4m 30s');
  });

  it('計測できない値は - にする', () => {
    for (const v of [undefined, null, Number.NaN, -1, Infinity])
      assert.equal(formatDuration(v), '-');
  });
});

describe('renderCiTimingSummary', () => {
  it('job ごとに結果・待ち時間・所要時間を表にする', () => {
    const md = renderCiTimingSummary(PAYLOAD, { excludeJobNames: ['Verify / Timing Summary'] });
    assert.match(
      md,
      /\| Verify \/ Code \| success \| 5s \| 4m 30s \| 2026-12-20T10:00:05Z \| 2026-12-20T10:04:35Z \|/u,
    );
    // 実行中の job は所要時間を出さない（推測値を書かない）。
    assert.match(md, /\| Verify \/ E2E \| in_progress \| 10s \| - \|/u);
    // 集計 job 自身は除外する。
    assert.doesNotMatch(md, /Timing Summary/u);
  });

  it('step ごとの所要時間を job 単位の折りたたみに書く', () => {
    const md = renderCiTimingSummary(PAYLOAD);
    assert.match(md, /<details><summary>Verify \/ Code<\/summary>/u);
    assert.match(md, /\| 1 \| Set up job \| success \| 2s \|/u);
    assert.match(md, /\| 2 \| Verify \/ Code \| skipped \| - \|/u);
    assert.match(md, /step の情報がありません/u);
  });

  it('job が取れなければその旨を書く', () => {
    for (const payload of [undefined, {}, { jobs: [] }]) {
      assert.match(renderCiTimingSummary(payload), /job の情報を取得できませんでした/u);
    }
  });
});
