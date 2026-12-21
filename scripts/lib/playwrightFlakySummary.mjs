// Playwright の JSON reporter の出力から、**retry で合格した（flaky な）test** を
// 拾い出す純関数（Issue #1143「リトライで通ったテストを見える化する」）。
//
// `apps/web/playwright.config.ts` は CI で `retries: 2` を使う。retry で通った
// test は job としては成功するため、そのままでは誰も気付かない。この結果を
// Step Summary と warning annotation に出して、PR 上で気付けるようにする。
//
// 合格基準は変えない。flaky な test を失敗扱いにも成功扱いにも変えず、
// 「retry で通った」という事実を表示するだけ。
//
// JSON report の形（Playwright の JSONReport）:
//   { suites: [{ title, file, specs: [{ title, file, line, tests: [{
//       projectName, status: 'expected'|'unexpected'|'flaky'|'skipped',
//       results: [{ retry, status }] }] }], suites: [...] }],
//     stats: { expected, unexpected, flaky, skipped } }

function collectSpecs(suite, titlePath, out) {
  if (!suite || typeof suite !== 'object') return;
  const path = suite.title ? [...titlePath, suite.title] : titlePath;
  for (const spec of Array.isArray(suite.specs) ? suite.specs : []) {
    out.push({ spec, titlePath: path });
  }
  for (const child of Array.isArray(suite.suites) ? suite.suites : []) {
    collectSpecs(child, path, out);
  }
}

/**
 * @param {object} report Playwright JSON report
 * @returns {{ flaky: { title: string, file: string, line: number|null,
 *   project: string, attempts: number }[], reportedFlakyCount: number|null }}
 */
export function findFlakyTests(report) {
  const specs = [];
  for (const suite of Array.isArray(report?.suites) ? report.suites : []) {
    collectSpecs(suite, [], specs);
  }

  const flaky = [];
  for (const { spec, titlePath } of specs) {
    for (const test of Array.isArray(spec?.tests) ? spec.tests : []) {
      if (test?.status !== 'flaky') continue;
      const results = Array.isArray(test.results) ? test.results : [];
      flaky.push({
        // 先頭の title は file 名なので、file を別に持つ以上は title から外す。
        title: [...titlePath.slice(1), spec.title].filter(Boolean).join(' › '),
        file: String(spec.file ?? titlePath[0] ?? ''),
        line: Number.isInteger(spec.line) ? spec.line : null,
        project: String(test.projectName ?? ''),
        attempts: results.length,
      });
    }
  }

  const reported = report?.stats?.flaky;
  return { flaky, reportedFlakyCount: Number.isInteger(reported) ? reported : null };
}

function escapeCell(value) {
  return String(value ?? '')
    .replace(/\|/gu, '\\|')
    .replace(/[\r\n]+/gu, ' ');
}

// GitHub workflow command の値として安全な形にする。
// https://docs.github.com/actions/reference/workflow-commands-for-github-actions
function escapeData(value) {
  return String(value).replace(/%/gu, '%25').replace(/\r/gu, '%0D').replace(/\n/gu, '%0A');
}

function escapeProperty(value) {
  return escapeData(value).replace(/:/gu, '%3A').replace(/,/gu, '%2C');
}

/**
 * @param {ReturnType<typeof findFlakyTests>} result
 * @param {{ fileRoot?: string }} [options] annotation の file を repo root 相対にする接頭辞
 * @returns {{ summary: string, annotations: string[] }}
 */
export function renderFlakySummary(result, { fileRoot = '' } = {}) {
  const lines = ['## Playwright: retry で合格した test', ''];
  const annotations = [];

  if (result.flaky.length === 0) {
    lines.push('retry で合格した test はありません。');
  } else {
    lines.push(
      `${String(result.flaky.length)} 件の test が retry の後に合格しました。` +
        '合格基準は変えていませんが、不安定な test の可能性があります。',
      '',
      '| test | project | 場所 | 試行回数 |',
      '| --- | --- | --- | --- |',
    );
    for (const t of result.flaky) {
      const location = t.line === null ? t.file : `${t.file}:${String(t.line)}`;
      lines.push(
        `| ${escapeCell(t.title)} | ${escapeCell(t.project)} | ${escapeCell(location)} | ` +
          `${String(t.attempts)} |`,
      );
      const props = [`title=${escapeProperty('Flaky test (passed on retry)')}`];
      if (t.file) props.unshift(`file=${escapeProperty(`${fileRoot}${t.file}`)}`);
      if (t.line !== null) props.splice(1, 0, `line=${String(t.line)}`);
      annotations.push(
        `::warning ${props.join(',')}::${escapeData(
          `[${t.project}] ${t.title} passed after ${String(t.attempts)} attempts`,
        )}`,
      );
    }
  }

  // 集計値と一覧が食い違う場合（report の形が想定と違う等）は黙らずに出す。
  if (result.reportedFlakyCount !== null && result.reportedFlakyCount !== result.flaky.length) {
    lines.push(
      '',
      `注意: report の stats.flaky は ${String(result.reportedFlakyCount)} 件ですが、` +
        `一覧から拾えたのは ${String(result.flaky.length)} 件です。`,
    );
    annotations.push(
      `::warning title=${escapeProperty('Flaky test count mismatch')}::${escapeData(
        `stats.flaky=${String(result.reportedFlakyCount)} but ${String(result.flaky.length)} flaky test(s) were listed`,
      )}`,
    );
  }

  return { summary: `${lines.join('\n')}\n`, annotations };
}
