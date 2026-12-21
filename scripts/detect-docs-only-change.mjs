import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { evaluateDocsOnlyChange, parseNulSeparatedPaths } from './lib/docsOnlyChange.mjs';

// 文書だけの PR かを判定し、`docs_only=true|false` を GITHUB_OUTPUT に書く
// （Issue #1143）。判定ロジックは lib/docsOnlyChange.mjs の純関数が持ち、
// ここは git/env の I/O だけを担う（check-artifact-sequencing-fence.mjs と同じ分離）。
//
// 前提: pull_request event の checkout（`refs/pull/<n>/merge`）を
// `fetch-depth: 2` で取得していること。merge commit と第 1 親（base）の差分が
// 「この PR が base に持ち込む変更」そのものになる。
//
// **判定できないときは常に `docs_only=false`**（重い検証を走らせる側）に倒す。
// git の失敗もこの script の失敗にはせず、false を出して検証を続けさせる。
// workflow 側は `!= 'true'` で重い step を実行するので、この script が output を
// 書けずに終わった場合も検証は走る。

function git(args) {
  const result = spawnSync('git', args, { encoding: 'utf8' });
  if (result.error || result.status !== 0) {
    const detail = result.error ? result.error.message : (result.stderr ?? '').trim();
    return { ok: false, detail };
  }
  return { ok: true, stdout: result.stdout };
}

function observe() {
  const eventName = process.env.EVENT_NAME ?? '';
  const expectedHeadSha = process.env.PR_HEAD_SHA ?? '';
  if (eventName !== 'pull_request') {
    return { eventName, expectedHeadSha, parents: [], changedFiles: [] };
  }

  const parentsResult = git(['rev-list', '--parents', '-n', '1', 'HEAD']);
  if (!parentsResult.ok) {
    return { error: `git rev-list failed: ${parentsResult.detail}` };
  }
  // 出力は "<HEAD> <parent1> <parent2>"。先頭は HEAD 自身。
  const parents = parentsResult.stdout.trim().split(/\s+/u).slice(1);

  // `--no-renames`: rename を delete + add として両方の path を出す
  // （移動元が文書以外の場合に見落とさない）。`-z`: quote/escape させない。
  const diffResult = git(['diff', '--name-only', '-z', '--no-renames', 'HEAD^1', 'HEAD']);
  if (!diffResult.ok) {
    return { error: `git diff failed: ${diffResult.detail}` };
  }

  return {
    eventName,
    expectedHeadSha,
    parents,
    changedFiles: parseNulSeparatedPaths(diffResult.stdout),
  };
}

const observation = observe();
const result =
  'error' in observation
    ? {
        docsOnly: false,
        reason: `${observation.error}: run full verification.`,
        nonDocs: [],
      }
    : evaluateDocsOnlyChange(observation);

console.log(`docs_only=${String(result.docsOnly)}: ${result.reason}`);
for (const file of result.nonDocs.slice(0, 20)) console.log(`  not documentation: ${file}`);
if (result.nonDocs.length > 20) {
  console.log(`  ... and ${String(result.nonDocs.length - 20)} more`);
}

const outputPath = process.env.GITHUB_OUTPUT;
if (typeof outputPath === 'string' && outputPath.length > 0) {
  appendFileSync(outputPath, `docs_only=${String(result.docsOnly)}\n`);
}

const summaryPath = process.env.GITHUB_STEP_SUMMARY;
if (typeof summaryPath === 'string' && summaryPath.length > 0 && result.docsOnly) {
  appendFileSync(
    summaryPath,
    '文書だけの変更と判定したため、この job の重い検証 step を skip しました' +
      `（${result.reason}）。\n`,
  );
}
