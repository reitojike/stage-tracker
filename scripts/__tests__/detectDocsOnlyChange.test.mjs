import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

// detect-docs-only-change.mjs の git/env I/O を、本物の git repository で確かめる。
// pull_request event の checkout（base と PR head の test merge commit）を再現する。

const script = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'detect-docs-only-change.mjs',
);

const GIT_ENV = {
  GIT_AUTHOR_NAME: 'test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
};

function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...GIT_ENV } });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

let root;

// 分岐点（fork）から PR head を作り、進んだ base との merge commit を checkout する。
// 返り値は { merge, head }。
function preparePr(name, files) {
  git(root, 'checkout', '-q', '-B', `pr-${name}`, 'fork');
  for (const [file, content] of Object.entries(files)) {
    writeFileSync(path.join(root, file), content);
    git(root, 'add', file);
  }
  git(root, 'commit', '-q', '-m', `pr ${name}`);
  const head = git(root, 'rev-parse', 'HEAD');
  git(root, 'checkout', '-q', '--detach', 'base');
  git(root, 'merge', '-q', '--no-ff', '-m', `merge ${name}`, head);
  return { merge: git(root, 'rev-parse', 'HEAD'), head };
}

function run(env) {
  const outputFile = path.join(root, '..', `output-${String(Math.random()).slice(2)}`);
  writeFileSync(outputFile, '');
  const r = spawnSync(process.execPath, [script], {
    cwd: root,
    encoding: 'utf8',
    env: { PATH: process.env.PATH, GITHUB_OUTPUT: outputFile, ...env },
  });
  const output = readFileSync(outputFile, 'utf8');
  rmSync(outputFile);
  return { ...r, output };
}

before(() => {
  root = path.join(mkdtempSync(path.join(os.tmpdir(), 'docs-only-change-')), 'repo');
  git(path.dirname(root), 'init', '-q', root);
  writeFileSync(path.join(root, 'README.md'), 'base\n');
  writeFileSync(path.join(root, 'index.mjs'), 'export {};\n');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'base');
  git(root, 'tag', 'fork');
  git(root, 'branch', 'base');
  // base 側が PR の分岐後に進んでも、merge commit の第 1 親との差分には
  // base 側の変更が混ざらないことを確かめるため、base を 1 commit 進める。
  git(root, 'checkout', '-q', 'base');
  writeFileSync(path.join(root, 'index.mjs'), 'export const moved = true;\n');
  git(root, 'commit', '-q', '-am', 'base moves on');
});

after(() => {
  rmSync(path.dirname(root), { recursive: true, force: true });
});

describe('detect-docs-only-change.mjs', () => {
  it('文書だけの PR では docs_only=true を書く', () => {
    const { head } = preparePr('docs', { 'README.md': 'docs change\n', 'GUIDE.md': 'new\n' });
    const r = run({ EVENT_NAME: 'pull_request', PR_HEAD_SHA: head });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.output, 'docs_only=true\n');
  });

  it('コードを含む PR では docs_only=false を書く', () => {
    const { head } = preparePr('code', { 'README.md': 'docs\n', 'other.mjs': 'export {};\n' });
    const r = run({ EVENT_NAME: 'pull_request', PR_HEAD_SHA: head });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.output, 'docs_only=false\n');
    assert.match(r.stdout, /not documentation: other\.mjs/u);
  });

  it('PR head が merge commit の第 2 親と違えば docs_only=false を書く', () => {
    preparePr('mismatch', { 'README.md': 'docs\n' });
    const r = run({ EVENT_NAME: 'pull_request', PR_HEAD_SHA: 'f'.repeat(40) });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.output, 'docs_only=false\n');
  });

  it('push event では git を見ずに docs_only=false を書く', () => {
    const r = run({ EVENT_NAME: 'push', PR_HEAD_SHA: '' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.output, 'docs_only=false\n');
  });

  it('git が使えない場所でも失敗せず docs_only=false を書く', () => {
    const outside = mkdtempSync(path.join(os.tmpdir(), 'docs-only-no-git-'));
    const outputFile = path.join(outside, 'output');
    writeFileSync(outputFile, '');
    const r = spawnSync(process.execPath, [script], {
      cwd: outside,
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH,
        GITHUB_OUTPUT: outputFile,
        GIT_CEILING_DIRECTORIES: path.dirname(outside),
        EVENT_NAME: 'pull_request',
        PR_HEAD_SHA: 'f'.repeat(40),
      },
    });
    const output = readFileSync(outputFile, 'utf8');
    rmSync(outside, { recursive: true, force: true });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(output, 'docs_only=false\n');
  });
});
