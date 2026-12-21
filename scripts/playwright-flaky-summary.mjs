import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { findFlakyTests, renderFlakySummary } from './lib/playwrightFlakySummary.mjs';

// 使い方: node scripts/playwright-flaky-summary.mjs <results.json> [annotation の file 接頭辞]
//
// Playwright の JSON report から retry で合格した test を拾い、
// warning annotation（標準出力）と Step Summary（$GITHUB_STEP_SUMMARY）に出す。
// 判定ロジックは lib/playwrightFlakySummary.mjs が持つ。
//
// この script は観測の記録であり、合否には関与しない。report が無い
// （E2E が起動前に失敗した等）場合もその旨を出して 0 で終わる。

const [file, fileRoot = ''] = process.argv.slice(2);
if (typeof file !== 'string' || file.length === 0) {
  console.error('usage: node scripts/playwright-flaky-summary.mjs <results.json> [file prefix]');
  process.exit(2);
}

const summaryPath = process.env.GITHUB_STEP_SUMMARY;
function writeSummary(text) {
  if (typeof summaryPath === 'string' && summaryPath.length > 0) {
    appendFileSync(summaryPath, text);
  } else {
    process.stdout.write(text);
  }
}

if (!existsSync(file)) {
  console.log(`Playwright JSON report not found: ${file}`);
  writeSummary(
    '## Playwright: retry で合格した test\n\nJSON report が無いため集計できませんでした。\n',
  );
  process.exit(0);
}

const result = findFlakyTests(JSON.parse(readFileSync(file, 'utf8')));
const { summary, annotations } = renderFlakySummary(result, { fileRoot });
for (const line of annotations) console.log(line);
console.log(`flaky (passed on retry): ${String(result.flaky.length)}`);
writeSummary(summary);
