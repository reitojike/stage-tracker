import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { evaluateDocsOnlyChange, isDocsPath, parseNulSeparatedPaths } from './docsOnlyChange.mjs';

const HEAD = 'b'.repeat(40);
const BASE = 'a'.repeat(40);

function pr(changedFiles, overrides = {}) {
  return evaluateDocsOnlyChange({
    eventName: 'pull_request',
    expectedHeadSha: HEAD,
    parents: [BASE, HEAD],
    changedFiles,
    ...overrides,
  });
}

describe('isDocsPath', () => {
  it('文書ディレクトリと root の Markdown を文書とみなす', () => {
    for (const file of [
      'README.md',
      'AGENTS.md',
      'docs/runbooks/pre-pr-verification.md',
      'specs/005-event-occurrence-lifecycle/spec.md',
      '.specify/memory/constitution.md',
      'apps/web/README.md',
      'docs/日本語の文書.md',
    ]) {
      assert.equal(isDocsPath(file), true, file);
    }
  });

  it('Markdown 以外は文書とみなさない', () => {
    for (const file of [
      'package.json',
      'pnpm-lock.yaml',
      'scripts/lib/docsOnlyChange.mjs',
      'docs/diagram.png',
      'apps/web/src/app/_fonts/LICENSE-biz-udpgothic.txt',
      'README.MD',
      'README.markdown',
      'README.md.bak',
    ]) {
      assert.equal(isDocsPath(file), false, file);
    }
  });

  // Storybook の stories glob が `../src/**/*.mdx` を読むため、`.mdx` は build の入力。
  it('.mdx は Storybook の入力なので文書とみなさない', () => {
    assert.equal(isDocsPath('apps/web/src/stories/Intro.mdx'), false);
    assert.equal(isDocsPath('docs/page.mdx'), false);
  });

  it('build / migration / workflow の領域にある Markdown は文書とみなさない', () => {
    for (const file of [
      'supabase/migrations/README.md',
      'supabase/tests/notes.md',
      '.github/pull_request_template.md',
      '.github/workflows/notes.md',
      'apps/web/src/content/help.md',
      'packages/ui/src/notes.md',
    ]) {
      assert.equal(isDocsPath(file), false, file);
    }
  });

  it('曖昧・異常な path は文書とみなさない', () => {
    for (const file of [
      '',
      '.md',
      'docs/.md',
      ' README.md',
      'README.md ',
      'docs/a\nb.md',
      'docs/a\0b.md',
      '/etc/passwd.md',
      'docs/../package.md',
      undefined,
      null,
      42,
    ]) {
      assert.equal(isDocsPath(file), false, JSON.stringify(file));
    }
  });
});

describe('parseNulSeparatedPaths', () => {
  it('NUL だけで区切り、trim しない', () => {
    assert.deepEqual(parseNulSeparatedPaths('README.md\0 docs/a.md\0docs/a\nb.md\0'), [
      'README.md',
      ' docs/a.md',
      'docs/a\nb.md',
    ]);
  });

  it('空・文字列以外は空配列', () => {
    assert.deepEqual(parseNulSeparatedPaths(''), []);
    assert.deepEqual(parseNulSeparatedPaths(undefined), []);
  });
});

describe('evaluateDocsOnlyChange', () => {
  it('文書だけの PR を文書だけと判定する', () => {
    const r = pr(['README.md', 'docs/runbooks/pre-pr-verification.md']);
    assert.equal(r.docsOnly, true);
    assert.deepEqual(r.nonDocs, []);
  });

  it('文書以外を 1 件でも含めば重い検証を走らせる', () => {
    const r = pr(['README.md', '.github/workflows/verify.yml']);
    assert.equal(r.docsOnly, false);
    assert.deepEqual(r.nonDocs, ['.github/workflows/verify.yml']);
  });

  it('変更一覧が空なら重い検証を走らせる', () => {
    assert.equal(pr([]).docsOnly, false);
    assert.equal(pr(undefined).docsOnly, false);
  });

  it('pull_request 以外の event では常に重い検証を走らせる', () => {
    for (const eventName of ['push', 'workflow_dispatch', '', undefined]) {
      const r = pr(['README.md'], { eventName });
      assert.equal(r.docsOnly, false, String(eventName));
    }
  });

  it('checkout した commit が 2 親の merge commit でなければ重い検証を走らせる', () => {
    assert.equal(pr(['README.md'], { parents: [HEAD] }).docsOnly, false);
    assert.equal(pr(['README.md'], { parents: [] }).docsOnly, false);
    assert.equal(pr(['README.md'], { parents: [BASE, HEAD, 'c'.repeat(40)] }).docsOnly, false);
    assert.equal(pr(['README.md'], { parents: undefined }).docsOnly, false);
  });

  it('第 2 親が PR head と一致しなければ重い検証を走らせる', () => {
    assert.equal(pr(['README.md'], { parents: [HEAD, BASE] }).docsOnly, false);
    assert.equal(pr(['README.md'], { expectedHeadSha: '' }).docsOnly, false);
    assert.equal(pr(['README.md'], { expectedHeadSha: undefined }).docsOnly, false);
  });
});
