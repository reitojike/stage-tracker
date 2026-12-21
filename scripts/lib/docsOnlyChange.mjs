// 「この PR は文書だけの変更か」を判定する純関数（Issue #1143）。
//
// ## 目的と境界
//
// `Verify / Build` / `Verify / Database` / `Verify / E2E` は数分かかる。
// 文書だけの PR でもこれらを毎回走らせるのは重い。一方で、これらは required
// check なので、`paths-ignore` のように **job 自体を起動しない** 方式は採らない
// （required check が「未実行」のまま PR がブロックされる）。job は必ず起動し、
// 表示名を保ったまま、この判定が `docsOnly: true` を返したときだけ重い step を
// skip して成功させる。
//
// ## 判定は検証する側に倒す（fail closed）
//
// この判定の誤りは 2 方向ある。
//
//   - 文書だけなのに「文書以外を含む」と判定する -> 重い検証が走るだけ（無害）
//   - 文書以外を含むのに「文書だけ」と判定する   -> 検証が抜ける（有害）
//
// したがって **文書と明示的に認めた path だけを通し、それ以外・曖昧なものは
// すべて「文書以外」とする**（artifactSequencingFence.mjs の allowlist と同じ
// 方針）。変更一覧が空、event が pull_request 以外、merge commit の形が想定と
// 違う、といった場合も文書だけとは判定しない。
//
// ## 文書とみなす path
//
// 拡張子が小文字の `.md` で、次のどれにも当たらないもの。
//
//   - `.mdx` は Storybook の stories glob（apps/web/.storybook/main.ts）が
//     読み込むので文書ではない。`.md` の完全一致で判定するので自然に除外される。
//   - `supabase/` 配下: migration ディレクトリの README.md 等は migration
//     fence の入力にもなるため、念のため重い検証側に倒す。
//   - `.github/` 配下: workflow と同居する設定領域なので文書扱いしない。
//   - `apps/` / `packages/` の `src/` 配下: build や test の入力になり得る
//     領域なので文書扱いしない。
//
// Markdown も Prettier の対象なので、`Verify / Code` は文書だけの PR でも
// `format:check` を実行する（workflow 側の責務）。

const DOCS_SUFFIX = '.md';

// 文書扱いしない領域。**追加は理由とともに 1 件ずつ**。
const NON_DOCS_PREFIXES = ['supabase/', '.github/'];
const NON_DOCS_SOURCE_PATTERN = /^(?:apps|packages)\/[^/]+\/src\//u;

export function isDocsPath(file) {
  if (typeof file !== 'string') return false;
  // 先頭・末尾の空白や改行を含む path、絶対 path、`..` を含む path は
  // 想定外の入力として文書扱いしない。
  if (file.length <= DOCS_SUFFIX.length) return false;
  if (file !== file.trim() || /[\n\r\0]/u.test(file)) return false;
  if (file.startsWith('/') || file.split('/').includes('..')) return false;
  if (!file.endsWith(DOCS_SUFFIX)) return false;
  // `foo/.md` のような名前の無い file は文書とみなさない。
  if (file.endsWith(`/${DOCS_SUFFIX}`)) return false;
  if (NON_DOCS_PREFIXES.some((prefix) => file.startsWith(prefix))) return false;
  if (NON_DOCS_SOURCE_PATTERN.test(file)) return false;
  return true;
}

// `git diff --name-only -z` の出力（NUL 区切り）を path 配列にする。
// NUL だけで区切り、trim しない（path の前後の空白は path の一部。
// artifactSequencingFence.mjs の parseChangedFiles と同じ理由）。
export function parseNulSeparatedPaths(output) {
  if (typeof output !== 'string' || output.length === 0) return [];
  return output.split('\0').filter((file) => file.length > 0);
}

/**
 * @param {object} input
 * @param {string} input.eventName      GITHUB_EVENT_NAME
 * @param {string} input.expectedHeadSha pull_request.head.sha
 * @param {string[]} input.parents       checkout した merge commit の親（順序どおり）
 * @param {string[]} input.changedFiles  merge commit と第 1 親の差分
 * @returns {{ docsOnly: boolean, reason: string, nonDocs: string[] }}
 */
export function evaluateDocsOnlyChange({ eventName, expectedHeadSha, parents, changedFiles }) {
  const notDocsOnly = (reason, nonDocs = []) => ({ docsOnly: false, reason, nonDocs });

  if (eventName !== 'pull_request') {
    return notDocsOnly(`event is ${String(eventName)}, not pull_request: run full verification.`);
  }

  // pull_request event の checkout は `refs/pull/<n>/merge`（base と PR head の
  // test merge commit）。第 1 親が base、第 2 親が PR head。この形でなければ
  // 差分の起点が信用できないので、文書だけとは判定しない。
  if (!Array.isArray(parents) || parents.length !== 2) {
    return notDocsOnly(
      'checked-out commit is not a two-parent merge commit: run full verification.',
    );
  }
  if (
    typeof expectedHeadSha !== 'string' ||
    expectedHeadSha.length === 0 ||
    parents[1] !== expectedHeadSha
  ) {
    return notDocsOnly(
      'second parent of the merge commit is not the pull request head: run full verification.',
    );
  }

  const files = Array.isArray(changedFiles) ? changedFiles : [];
  if (files.length === 0) {
    return notDocsOnly('no changed files were observed: run full verification.');
  }

  const nonDocs = files.filter((file) => !isDocsPath(file));
  if (nonDocs.length > 0) {
    return notDocsOnly(
      `${String(nonDocs.length)} changed file(s) are not documentation: run full verification.`,
      nonDocs,
    );
  }

  return {
    docsOnly: true,
    reason: `all ${String(files.length)} changed file(s) are documentation: skip heavy steps.`,
    nonDocs: [],
  };
}
