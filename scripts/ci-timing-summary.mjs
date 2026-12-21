import { readFileSync } from 'node:fs';
import { renderCiTimingSummary } from './lib/ciTimingSummary.mjs';

// 使い方: node scripts/ci-timing-summary.mjs <jobs.json> [除外する job 名...]
//
// <jobs.json> は `gh api .../actions/runs/{run_id}/attempts/{attempt}/jobs` の応答。
// Markdown を標準出力に書く（workflow 側で $GITHUB_STEP_SUMMARY に追記する）。
// 判定ロジックは lib/ciTimingSummary.mjs が持つ。

const [file, ...excludeJobNames] = process.argv.slice(2);
if (typeof file !== 'string' || file.length === 0) {
  console.error('usage: node scripts/ci-timing-summary.mjs <jobs.json> [exclude job name...]');
  process.exit(2);
}

const payload = JSON.parse(readFileSync(file, 'utf8'));
process.stdout.write(renderCiTimingSummary(payload, { excludeJobNames }));
