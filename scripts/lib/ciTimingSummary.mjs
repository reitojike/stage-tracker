// GitHub Actions の job 一覧（REST: `GET /repos/{owner}/{repo}/actions/runs/{run_id}/
// attempts/{attempt}/jobs`）から、job / step 単位の所要時間を Markdown の表にする
// 純関数（Issue #1143「まず CI の所要時間を計測する」）。
//
// GitHub の run 画面にも各 job の所要時間は出るが、run ごとに開いて見比べる
// 必要がある。Step Summary に同じ形の表を残しておくと、run 同士を並べて比較
// しやすい。追加のサービスや有料機能は使わない。
//
// この表は観測の記録であり、合否には関与しない（workflow 側でも失敗を
// job の失敗にしない）。

function parseTime(value) {
  if (typeof value !== 'string' || value.length === 0) return null;
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : t;
}

export function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '-';
  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return minutes > 0 ? `${String(minutes)}m ${String(seconds)}s` : `${String(seconds)}s`;
}

function span(start, end) {
  const s = parseTime(start);
  const e = parseTime(end);
  if (s === null || e === null) return null;
  return e - s;
}

function escapeCell(value) {
  return String(value ?? '')
    .replace(/\|/gu, '\\|')
    .replace(/[\r\n]+/gu, ' ');
}

function outcome(item) {
  if (item?.conclusion) return item.conclusion;
  if (item?.status) return item.status;
  return 'unknown';
}

/**
 * @param {{ jobs?: object[] }} payload REST API の応答（jobs 配列を持つ）
 * @param {{ excludeJobNames?: string[] }} [options]
 * @returns {string} Markdown
 */
export function renderCiTimingSummary(payload, { excludeJobNames = [] } = {}) {
  const jobs = Array.isArray(payload?.jobs) ? payload.jobs : [];
  const excluded = new Set(excludeJobNames);
  const targets = jobs.filter((job) => !excluded.has(job?.name));

  const lines = ['## CI 所要時間', ''];
  if (targets.length === 0) {
    lines.push('job の情報を取得できませんでした。');
    return `${lines.join('\n')}\n`;
  }

  lines.push(
    '| job | 結果 | 待ち時間 | 所要時間 | 開始 | 終了 |',
    '| --- | --- | --- | --- | --- | --- |',
  );
  for (const job of targets) {
    lines.push(
      `| ${escapeCell(job.name)} | ${escapeCell(outcome(job))} | ` +
        `${formatDuration(span(job.created_at, job.started_at))} | ` +
        `${formatDuration(span(job.started_at, job.completed_at))} | ` +
        `${escapeCell(job.started_at ?? '-')} | ${escapeCell(job.completed_at ?? '-')} |`,
    );
  }

  lines.push('', '### step ごとの所要時間', '');
  for (const job of targets) {
    const steps = Array.isArray(job.steps) ? job.steps : [];
    lines.push(`<details><summary>${escapeCell(job.name)}</summary>`, '');
    if (steps.length === 0) {
      lines.push('step の情報がありません。', '', '</details>', '');
      continue;
    }
    lines.push('| # | step | 結果 | 所要時間 |', '| --- | --- | --- | --- |');
    for (const step of steps) {
      lines.push(
        `| ${escapeCell(step.number)} | ${escapeCell(step.name)} | ${escapeCell(outcome(step))} | ` +
          `${formatDuration(span(step.started_at, step.completed_at))} |`,
      );
    }
    lines.push('', '</details>', '');
  }

  return `${lines.join('\n')}\n`;
}
