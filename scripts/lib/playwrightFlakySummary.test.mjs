import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { findFlakyTests, renderFlakySummary } from './playwrightFlakySummary.mjs';

function test(projectName, status, results) {
  return { projectName, status, results: results.map((s, retry) => ({ retry, status: s })) };
}

const REPORT = {
  suites: [
    {
      title: 'sign-in.spec.ts',
      file: 'sign-in.spec.ts',
      specs: [
        {
          title: 'signs in through Mailpit',
          file: 'sign-in.spec.ts',
          line: 12,
          tests: [
            test('mobile-chromium', 'flaky', ['failed', 'passed']),
            test('chromium', 'expected', ['passed']),
          ],
        },
      ],
      suites: [
        {
          title: 'passkeys',
          file: 'sign-in.spec.ts',
          specs: [
            {
              title: 'registers, then signs in',
              file: 'sign-in.spec.ts',
              line: 40,
              tests: [test('chromium', 'flaky', ['timedOut', 'failed', 'passed'])],
            },
          ],
        },
      ],
    },
    {
      title: 'catalog.spec.ts',
      file: 'catalog.spec.ts',
      specs: [
        {
          title: 'fails for real',
          file: 'catalog.spec.ts',
          line: 3,
          tests: [
            test('chromium', 'unexpected', ['failed', 'failed', 'failed']),
            test('mobile-chromium', 'skipped', []),
          ],
        },
      ],
    },
  ],
  stats: { expected: 1, unexpected: 1, flaky: 2, skipped: 1 },
};

describe('findFlakyTests', () => {
  it('retry で合格した test だけを、入れ子の describe も含めて拾う', () => {
    const { flaky, reportedFlakyCount } = findFlakyTests(REPORT);
    assert.equal(reportedFlakyCount, 2);
    assert.deepEqual(flaky, [
      {
        title: 'signs in through Mailpit',
        file: 'sign-in.spec.ts',
        line: 12,
        project: 'mobile-chromium',
        attempts: 2,
      },
      {
        title: 'passkeys › registers, then signs in',
        file: 'sign-in.spec.ts',
        line: 40,
        project: 'chromium',
        attempts: 3,
      },
    ]);
  });

  // 失敗した test（unexpected）は flaky として数えない。合否は Playwright の
  // 終了コードが決めるので、ここで成功扱いにも失敗扱いにも変えない。
  it('失敗・skip・合格した test は拾わない', () => {
    const { flaky } = findFlakyTests({
      suites: [REPORT.suites[1]],
      stats: { flaky: 0 },
    });
    assert.deepEqual(flaky, []);
  });

  it('想定外の形の report でも例外を投げない', () => {
    for (const report of [undefined, null, {}, { suites: 'x' }, { suites: [null, { specs: 1 }] }]) {
      const r = findFlakyTests(report);
      assert.deepEqual(r.flaky, []);
      assert.equal(r.reportedFlakyCount, null);
    }
  });
});

describe('renderFlakySummary', () => {
  it('flaky な test を表と warning annotation にする', () => {
    const { summary, annotations } = renderFlakySummary(findFlakyTests(REPORT), {
      fileRoot: 'apps/web/e2e/',
    });
    assert.match(summary, /2 件の test が retry の後に合格しました/u);
    assert.match(
      summary,
      /\| passkeys › registers, then signs in \| chromium \| sign-in\.spec\.ts:40 \| 3 \|/u,
    );
    assert.equal(annotations.length, 2);
    assert.equal(
      annotations[0],
      '::warning file=apps/web/e2e/sign-in.spec.ts,line=12,title=Flaky test (passed on retry)::' +
        '[mobile-chromium] signs in through Mailpit passed after 2 attempts',
    );
  });

  it('flaky が無ければその旨だけを書き、annotation は出さない', () => {
    const { summary, annotations } = renderFlakySummary({ flaky: [], reportedFlakyCount: 0 });
    assert.match(summary, /retry で合格した test はありません/u);
    assert.deepEqual(annotations, []);
  });

  it('stats.flaky と一覧の件数が食い違えば黙らずに警告する', () => {
    const { summary, annotations } = renderFlakySummary({ flaky: [], reportedFlakyCount: 3 });
    assert.match(summary, /stats\.flaky は 3 件/u);
    assert.equal(annotations.length, 1);
    assert.match(annotations[0], /^::warning title=Flaky test count mismatch::/u);
  });

  it('workflow command と表を壊す文字を escape する', () => {
    const { summary, annotations } = renderFlakySummary({
      flaky: [{ title: 'a | b\n100%', file: 'x,y:z.spec.ts', line: 1, project: 'p', attempts: 2 }],
      reportedFlakyCount: 1,
    });
    assert.match(summary, /\| a \\\| b 100% \|/u);
    assert.equal(
      annotations[0],
      '::warning file=x%2Cy%3Az.spec.ts,line=1,title=Flaky test (passed on retry)::' +
        '[p] a | b%0A100%25 passed after 2 attempts',
    );
  });
});
