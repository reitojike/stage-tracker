import fs from 'node:fs';
import path from 'node:path';

// Pure logic and I/O helpers for scripts/merge-catalog-events.mjs
// (Issue #1166, stage 4, unit U3).
//
// Builds on the service_role-only RPCs added in U2
// (supabase/migrations/20261224100000_catalog_event_merge_rpcs.sql):
// - public.plan_catalog_event_merge(p_target, p_sources, p_expected)
// - public.apply_catalog_event_merge(p_target, p_sources, p_expected, p_actor)
//
// Dry-run is always the default: apply_catalog_event_merge is only called when
// --apply is explicitly specified.

export const USAGE =
  'Usage: node scripts/merge-catalog-events.mjs <definition.json> [--actor <email>] [--record <path>] [--apply] [--remote]';

const UUID_PATTERN =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
// Matches private.catalog_event_merge_expect_mismatch's v_instant_pattern.
const OFFSET_INSTANT_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|([+-])(\d{2}):(\d{2}))$/;

const ROOT_ALLOWED_KEYS = new Set(['clusters']);
const CLUSTER_ALLOWED_KEYS = new Set(['label', 'target', 'sources']);
const EVENT_REQUIRED_KEYS = [
  'eventId',
  'sourceKey',
  'title',
  'startsOn',
  'endsOn',
  'groups',
  'occurrenceStarts',
];
const EVENT_ALLOWED_KEYS = new Set(EVENT_REQUIRED_KEYS);

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function isValidUuid(value) {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

export function isValidIsoDate(value) {
  if (typeof value !== 'string') return false;
  const match = ISO_DATE_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

export function isValidOffsetInstant(value) {
  if (typeof value !== 'string') return false;
  const match = OFFSET_INSTANT_PATTERN.exec(value);
  if (!match) return false;
  const datePart = `${match[1]}-${match[2]}-${match[3]}`;
  if (!isValidIsoDate(datePart)) return false;
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] === undefined ? 0 : Number(match[6]);
  if (hour > 23 || minute > 59 || second > 59) return false;
  if (match[7] !== 'Z') {
    const offsetHour = Number(match[9]);
    const offsetMinute = Number(match[10]);
    if (offsetHour > 23 || offsetMinute > 59) return false;
  }
  return !Number.isNaN(Date.parse(value));
}

function normalizeUuid(value) {
  return value.toLowerCase();
}

/**
 * Parses CLI arguments for scripts/merge-catalog-events.mjs.
 * Dry-run (`apply: false`) and local target (`remote: false`) are always the
 * defaults. Bare `--` separators forwarded by `pnpm run catalog:merge -- ...`
 * are ignored.
 *
 * @returns {{
 *   ok: true,
 *   definitionPath: string,
 *   apply: boolean,
 *   remote: boolean,
 *   actorEmail: string | null,
 *   recordPath: string | null,
 * } | { ok: false, message: string }}
 */
export function parseMergeCatalogEventsArgs(rawArgv) {
  const argv = rawArgv.filter((arg) => arg !== '--');
  let apply = false;
  let remote = false;
  let actorEmail = null;
  let recordPath = null;
  const positional = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--apply') {
      apply = true;
      continue;
    }
    if (arg === '--remote') {
      remote = true;
      continue;
    }
    if (arg === '--actor' || arg.startsWith('--actor=')) {
      const value = arg === '--actor' ? argv[++i] : arg.slice('--actor='.length);
      if (typeof value !== 'string' || value.trim().length === 0 || value.startsWith('--')) {
        return { ok: false, message: `--actor requires an email address.\n${USAGE}` };
      }
      if (actorEmail !== null) {
        return { ok: false, message: `--actor may only be specified once.\n${USAGE}` };
      }
      actorEmail = value.trim();
      continue;
    }
    if (arg === '--record' || arg.startsWith('--record=')) {
      const value = arg === '--record' ? argv[++i] : arg.slice('--record='.length);
      if (typeof value !== 'string' || value.trim().length === 0 || value.startsWith('--')) {
        return { ok: false, message: `--record requires a file path.\n${USAGE}` };
      }
      if (recordPath !== null) {
        return { ok: false, message: `--record may only be specified once.\n${USAGE}` };
      }
      recordPath = value.trim();
      continue;
    }
    if (arg.startsWith('--')) {
      return { ok: false, message: `Unknown option: ${arg}\n${USAGE}` };
    }
    positional.push(arg);
  }

  if (positional.length !== 1 || positional[0].trim().length === 0) {
    return { ok: false, message: USAGE };
  }

  if (apply && actorEmail === null) {
    return { ok: false, message: `--apply requires --actor <email>.\n${USAGE}` };
  }
  if (apply && recordPath === null) {
    return {
      ok: false,
      message: `--apply requires --record <path> to save the merge and rollback record.\n${USAGE}`,
    };
  }

  return {
    ok: true,
    definitionPath: positional[0].trim(),
    apply,
    remote,
    actorEmail,
    recordPath,
  };
}

function validateEventExpectation(raw, where, problems) {
  if (!isPlainObject(raw)) {
    problems.push(`${where}: must be an object`);
    return null;
  }

  for (const key of Object.keys(raw)) {
    if (!EVENT_ALLOWED_KEYS.has(key)) {
      problems.push(`${where}: unknown key "${key}"`);
    }
  }
  for (const key of EVENT_REQUIRED_KEYS) {
    if (!(key in raw)) {
      problems.push(`${where}: missing required key "${key}"`);
    }
  }

  if ('eventId' in raw && !isValidUuid(raw.eventId)) {
    problems.push(`${where}.eventId: must be a valid UUID`);
  }
  if (
    'sourceKey' in raw &&
    (typeof raw.sourceKey !== 'string' || raw.sourceKey.trim().length === 0)
  ) {
    problems.push(`${where}.sourceKey: must be a non-empty string`);
  }
  if ('title' in raw && (typeof raw.title !== 'string' || raw.title.trim().length === 0)) {
    problems.push(`${where}.title: must be a non-empty string`);
  }

  const validStartsOn = 'startsOn' in raw && isValidIsoDate(raw.startsOn);
  const validEndsOn = 'endsOn' in raw && isValidIsoDate(raw.endsOn);
  if ('startsOn' in raw && !validStartsOn) {
    problems.push(`${where}.startsOn: must be a valid YYYY-MM-DD calendar date`);
  }
  if ('endsOn' in raw && !validEndsOn) {
    problems.push(`${where}.endsOn: must be a valid YYYY-MM-DD calendar date`);
  }
  if (validStartsOn && validEndsOn && raw.startsOn > raw.endsOn) {
    problems.push(`${where}: startsOn (${raw.startsOn}) must not be after endsOn (${raw.endsOn})`);
  }

  if ('groups' in raw) {
    if (!Array.isArray(raw.groups)) {
      problems.push(`${where}.groups: must be an array of group keys`);
    } else {
      const seenGroups = new Set();
      raw.groups.forEach((groupKey, idx) => {
        if (typeof groupKey !== 'string' || groupKey.trim().length === 0) {
          problems.push(`${where}.groups[${idx}]: must be a non-empty string`);
          return;
        }
        if (seenGroups.has(groupKey)) {
          problems.push(`${where}.groups[${idx}]: duplicate group key "${groupKey}"`);
          return;
        }
        seenGroups.add(groupKey);
      });
    }
  }

  if ('occurrenceStarts' in raw) {
    if (!Array.isArray(raw.occurrenceStarts)) {
      problems.push(`${where}.occurrenceStarts: must be an array of ISO 8601 instants with offset`);
    } else {
      const seenInstants = new Set();
      raw.occurrenceStarts.forEach((instant, idx) => {
        if (!isValidOffsetInstant(instant)) {
          problems.push(
            `${where}.occurrenceStarts[${idx}]: must be a valid ISO 8601 timestamp with explicit timezone offset`,
          );
          return;
        }
        const epochMs = Date.parse(instant);
        if (seenInstants.has(epochMs)) {
          problems.push(
            `${where}.occurrenceStarts[${idx}]: duplicate occurrence start instant "${instant}"`,
          );
          return;
        }
        seenInstants.add(epochMs);
      });
    }
  }

  return {
    eventId: raw.eventId,
    sourceKey: raw.sourceKey,
    title: raw.title,
    startsOn: raw.startsOn,
    endsOn: raw.endsOn,
    groups: Array.isArray(raw.groups) ? [...raw.groups] : [],
    occurrenceStarts: Array.isArray(raw.occurrenceStarts) ? [...raw.occurrenceStarts] : [],
  };
}

/**
 * Validates the parsed JSON content of a merge definition file.
 *
 * Guarantees:
 * - Unknown keys are rejected at every level (root, cluster, target, source).
 * - Every eventId is a valid UUID.
 * - Every target and source carries the exact p_expected fields required by U2.
 * - A cluster's target is never listed in its sources, and sources are unique.
 * - Event IDs never overlap across clusters.
 *
 * @returns {{ ok: true, definition: { clusters: Array<object> } }
 *   | { ok: false, problems: string[] }}
 */
export function validateMergeDefinition(raw) {
  const problems = [];
  if (!isPlainObject(raw)) {
    return {
      ok: false,
      problems: ['definition root must be a JSON object with a "clusters" array'],
    };
  }

  for (const key of Object.keys(raw)) {
    if (!ROOT_ALLOWED_KEYS.has(key)) {
      problems.push(`root: unknown key "${key}"`);
    }
  }

  if (!('clusters' in raw)) {
    problems.push('root: missing required key "clusters"');
    return { ok: false, problems };
  }
  if (!Array.isArray(raw.clusters) || raw.clusters.length === 0) {
    problems.push('root.clusters: must be a non-empty array');
    return { ok: false, problems };
  }

  const normalizedClusters = [];
  // Tracks Event IDs across clusters so no two clusters touch the same Event.
  const crossClusterIds = new Map();

  raw.clusters.forEach((cluster, index) => {
    const where = `clusters[${index}]`;
    if (!isPlainObject(cluster)) {
      problems.push(`${where}: must be an object`);
      return;
    }

    for (const key of Object.keys(cluster)) {
      if (!CLUSTER_ALLOWED_KEYS.has(key)) {
        problems.push(`${where}: unknown key "${key}"`);
      }
    }

    if (
      'label' in cluster &&
      (typeof cluster.label !== 'string' || cluster.label.trim().length === 0)
    ) {
      problems.push(`${where}.label: must be a non-empty string when provided`);
    }

    let target = null;
    if (!('target' in cluster)) {
      problems.push(`${where}: missing required key "target"`);
    } else {
      target = validateEventExpectation(cluster.target, `${where}.target`, problems);
    }

    const sources = [];
    if (!('sources' in cluster)) {
      problems.push(`${where}: missing required key "sources"`);
    } else if (!Array.isArray(cluster.sources) || cluster.sources.length === 0) {
      problems.push(`${where}.sources: must be a non-empty array`);
    } else {
      cluster.sources.forEach((source, sourceIndex) => {
        const parsed = validateEventExpectation(
          source,
          `${where}.sources[${sourceIndex}]`,
          problems,
        );
        if (parsed !== null) {
          sources.push(parsed);
        }
      });
    }

    const clusterIds = new Map();
    const targetNorm = target && isValidUuid(target.eventId) ? normalizeUuid(target.eventId) : null;
    if (targetNorm !== null) {
      clusterIds.set(targetNorm, `${where}.target`);
      const prev = crossClusterIds.get(targetNorm);
      if (prev !== undefined) {
        problems.push(
          `${where}.target.eventId: duplicate eventId "${target.eventId}" across clusters (already used at ${prev})`,
        );
      } else {
        crossClusterIds.set(targetNorm, `${where}.target`);
      }
    }

    sources.forEach((source, sourceIndex) => {
      if (!isValidUuid(source.eventId)) return;
      const sourceNorm = normalizeUuid(source.eventId);
      const sourceWhere = `${where}.sources[${sourceIndex}]`;

      if (targetNorm !== null && sourceNorm === targetNorm) {
        problems.push(
          `${sourceWhere}.eventId: target eventId "${source.eventId}" must not be included in sources`,
        );
        return;
      }

      const prevInCluster = clusterIds.get(sourceNorm);
      if (prevInCluster !== undefined) {
        problems.push(
          `${sourceWhere}.eventId: duplicate source eventId "${source.eventId}" in cluster (already used at ${prevInCluster})`,
        );
        return;
      }
      clusterIds.set(sourceNorm, sourceWhere);

      const prevAcross = crossClusterIds.get(sourceNorm);
      if (prevAcross !== undefined) {
        problems.push(
          `${sourceWhere}.eventId: duplicate eventId "${source.eventId}" across clusters (already used at ${prevAcross})`,
        );
      } else {
        crossClusterIds.set(sourceNorm, sourceWhere);
      }
    });

    if (target !== null) {
      normalizedClusters.push({
        index,
        label:
          typeof cluster.label === 'string' && cluster.label.trim().length > 0
            ? cluster.label.trim()
            : typeof target.title === 'string'
              ? target.title
              : where,
        target,
        sources,
      });
    }
  });

  if (problems.length > 0) {
    return { ok: false, problems };
  }

  return { ok: true, definition: { clusters: normalizedClusters } };
}

/**
 * Reads and validates a merge definition JSON file from disk.
 */
export function loadMergeDefinitionFile(filePath) {
  let content;
  try {
    content = fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    return {
      ok: false,
      problems: [
        `${filePath}: could not read file (${error instanceof Error ? error.message : String(error)})`,
      ],
    };
  }
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch (error) {
    return {
      ok: false,
      problems: [
        `${filePath}: not valid JSON (${error instanceof Error ? error.message : String(error)})`,
      ],
    };
  }
  return validateMergeDefinition(parsed);
}

/**
 * Builds the exact argument shape accepted by plan_catalog_event_merge and
 * apply_catalog_event_merge (without p_actor).
 */
export function buildMergeRpcPayload(cluster) {
  return {
    p_target: cluster.target.eventId,
    p_sources: cluster.sources.map((source) => source.eventId),
    p_expected: {
      target: {
        sourceKey: cluster.target.sourceKey,
        title: cluster.target.title,
        startsOn: cluster.target.startsOn,
        endsOn: cluster.target.endsOn,
        groups: [...cluster.target.groups],
        occurrenceStarts: [...cluster.target.occurrenceStarts],
      },
      sources: cluster.sources.map((source) => ({
        eventId: source.eventId,
        sourceKey: source.sourceKey,
        title: source.title,
        startsOn: source.startsOn,
        endsOn: source.endsOn,
        groups: [...source.groups],
        occurrenceStarts: [...source.occurrenceStarts],
      })),
    },
  };
}

function formatRpcError(error) {
  if (error === null || error === undefined) return 'unknown RPC error';
  if (typeof error === 'string') return error;
  const parts = [];
  if (typeof error.message === 'string' && error.message.length > 0) {
    parts.push(error.message);
  }
  if (typeof error.details === 'string' && error.details.length > 0) {
    parts.push(`detail: ${error.details}`);
  }
  if (typeof error.hint === 'string' && error.hint.length > 0) {
    parts.push(`hint: ${error.hint}`);
  }
  if (typeof error.code === 'string' && error.code.length > 0) {
    parts.push(`code: ${error.code}`);
  }
  return parts.length > 0 ? parts.join(' | ') : String(error);
}

function buildClusterBaseResult(cluster) {
  return {
    index: cluster.index,
    label: cluster.label,
    targetId: cluster.target.eventId,
    sourceIds: cluster.sources.map((source) => source.eventId),
  };
}

/**
 * Calls plan_catalog_event_merge (read-only) for every cluster.
 * Never calls apply_catalog_event_merge.
 */
export async function planCatalogEventMerges(admin, clusters) {
  const results = [];
  for (const cluster of clusters) {
    const base = buildClusterBaseResult(cluster);
    try {
      const { data, error } = await admin.rpc(
        'plan_catalog_event_merge',
        buildMergeRpcPayload(cluster),
      );
      if (error) {
        results.push({ ...base, status: 'error', error: formatRpcError(error), response: null });
        continue;
      }
      if (!isPlainObject(data) || typeof data.status !== 'string') {
        results.push({
          ...base,
          status: 'error',
          error: 'plan_catalog_event_merge returned an unexpected payload',
          response: data ?? null,
        });
        continue;
      }
      results.push({ ...base, status: data.status, error: null, response: data });
    } catch (error) {
      results.push({
        ...base,
        status: 'error',
        error: formatRpcError(error),
        response: null,
      });
    }
  }
  const firstError = results.find((result) => result.status === 'error') ?? null;
  return {
    ok: firstError === null,
    mode: 'dry-run',
    stoppedAtIndex: null,
    error: firstError ? firstError.error : null,
    results,
  };
}

function skipRemainingClusters(results, clusters, fromIndex) {
  for (let j = fromIndex; j < clusters.length; j += 1) {
    results.push({
      ...buildClusterBaseResult(clusters[j]),
      status: 'skipped',
      error: null,
      response: null,
    });
  }
}

/**
 * Calls apply_catalog_event_merge sequentially for each cluster.
 * Stops immediately on the first failure without applying subsequent clusters.
 *
 * `onClusterSettled(progress)` (optional) is called synchronously after each
 * successful cluster and before the next RPC, with an in-progress execution
 * snapshot (`inProgress: true`, only the clusters processed so far). It is
 * used to persist each cluster's response (including its rollback record) so
 * an interrupted run (SIGINT / SIGTERM while a later RPC is pending) does not
 * lose rollback records of already committed clusters. If the callback throws,
 * no further RPC is called: the remaining clusters are skipped and the
 * execution stops at that cluster.
 */
export async function applyCatalogEventMerges(
  admin,
  clusters,
  { actorId, onClusterSettled = null },
) {
  if (!isValidUuid(actorId)) {
    throw new Error('applyCatalogEventMerges requires a valid UUID actorId');
  }
  const results = [];
  for (let i = 0; i < clusters.length; i += 1) {
    const cluster = clusters[i];
    const base = buildClusterBaseResult(cluster);
    let failedMessage = null;
    let payloadData = null;

    try {
      const { data, error } = await admin.rpc('apply_catalog_event_merge', {
        ...buildMergeRpcPayload(cluster),
        p_actor: actorId,
      });
      if (error) {
        failedMessage = formatRpcError(error);
      } else if (!isPlainObject(data) || typeof data.status !== 'string') {
        failedMessage = 'apply_catalog_event_merge returned an unexpected payload';
        payloadData = data ?? null;
      } else {
        payloadData = data;
      }
    } catch (error) {
      failedMessage = formatRpcError(error);
    }

    if (failedMessage !== null) {
      results.push({ ...base, status: 'error', error: failedMessage, response: payloadData });
      skipRemainingClusters(results, clusters, i + 1);
      return {
        ok: false,
        mode: 'apply',
        stoppedAtIndex: i,
        error: `cluster #${i + 1} (${cluster.label}): ${failedMessage}`,
        results,
      };
    }

    results.push({ ...base, status: payloadData.status, error: null, response: payloadData });

    if (typeof onClusterSettled === 'function') {
      try {
        onClusterSettled({
          ok: false,
          inProgress: true,
          mode: 'apply',
          stoppedAtIndex: null,
          error: null,
          results: [...results],
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        skipRemainingClusters(results, clusters, i + 1);
        return {
          ok: false,
          mode: 'apply',
          stoppedAtIndex: i,
          error: `cluster #${i + 1} (${cluster.label}) returned ${payloadData.status}, but saving its result record failed, so no further clusters were applied: ${message}`,
          results,
        };
      }
    }
  }

  return {
    ok: true,
    mode: 'apply',
    stoppedAtIndex: null,
    error: null,
    results,
  };
}

/**
 * Runs dry-run (default) or apply based on `options.apply`.
 * Without `apply: true`, apply_catalog_event_merge is never called.
 */
export async function executeCatalogEventMerge(admin, definition, options = {}) {
  const { apply = false, actorId = null, onClusterSettled = null } = options;
  if (!apply) {
    return planCatalogEventMerges(admin, definition.clusters);
  }
  return applyCatalogEventMerges(admin, definition.clusters, { actorId, onClusterSettled });
}

function formatRangeCell(response) {
  if (!isPlainObject(response) || !isPlainObject(response.range)) return '-';
  const before = response.range.before;
  const after = response.range.after;
  if (!isPlainObject(before) || !isPlainObject(after)) return '-';
  const beforeStr = `${before.startsOn}..${before.endsOn}`;
  const afterStr = `${after.startsOn}..${after.endsOn}`;
  return beforeStr === afterStr ? beforeStr : `${beforeStr} -> ${afterStr}`;
}

function formatAddedGroupsCell(response) {
  if (!isPlainObject(response) || !Array.isArray(response.addedGroups)) return '-';
  return response.addedGroups.length === 0 ? '(none)' : response.addedGroups.join(', ');
}

function formatAddedOccurrencesCell(response) {
  if (!isPlainObject(response)) return '-';
  if (Array.isArray(response.addedOccurrences)) {
    return String(response.addedOccurrences.length);
  }
  return '-';
}

function formatAliasesCell(response) {
  if (!isPlainObject(response)) return '-';
  const aliasesCount = Array.isArray(response.aliases) ? response.aliases.length : null;
  const repointedCount = Array.isArray(response.repointedAliases)
    ? response.repointedAliases.length
    : 0;
  if (aliasesCount === null) return '-';
  return repointedCount > 0
    ? `${aliasesCount} (+${repointedCount} repointed)`
    : String(aliasesCount);
}

/**
 * Formats plan or apply results as an aligned plain-text table for operator
 * review.
 */
export function formatMergeReport(execution, options = {}) {
  const { remote = false, actorEmail = null, definitionPath = null } = options;
  const lines = [];
  lines.push(
    execution.mode === 'apply'
      ? 'Catalog Event Merge — APPLY'
      : 'Catalog Event Merge — DRY RUN (plan only; no database writes)',
  );
  lines.push(`Target environment: ${remote ? 'remote' : 'local'}`);
  if (definitionPath) lines.push(`Definition file:    ${definitionPath}`);
  if (actorEmail) lines.push(`Actor:              ${actorEmail}`);
  lines.push('');

  const headers = [
    '#',
    'Status',
    'Target',
    'Sources',
    '+Occ',
    '+Groups',
    'Range',
    'Aliases',
    'Cluster',
  ];
  const rows = execution.results.map((result) => [
    String(result.index + 1),
    result.status,
    result.targetId,
    String(result.sourceIds.length),
    formatAddedOccurrencesCell(result.response),
    formatAddedGroupsCell(result.response),
    formatRangeCell(result.response),
    formatAliasesCell(result.response),
    result.label,
  ]);

  // Keep Cluster as the final unpadded column so full-width Japanese titles
  // never shift preceding ASCII columns.
  const paddedCols = headers.length - 1;
  const widths = Array.from({ length: paddedCols }, (_, col) =>
    Math.max(headers[col].length, ...rows.map((row) => row[col].length)),
  );

  const formatRow = (row) => {
    const prefix = row
      .slice(0, paddedCols)
      .map((cell, col) => cell.padEnd(widths[col]))
      .join(' | ');
    return `${prefix} | ${row[paddedCols]}`;
  };

  lines.push(formatRow(headers));
  lines.push(
    `${widths.map((w) => '-'.repeat(w)).join('-+-')}-+-${'-'.repeat(headers[paddedCols].length)}`,
  );
  for (const row of rows) {
    lines.push(formatRow(row));
  }

  const errors = execution.results.filter((result) => result.status === 'error');
  if (errors.length > 0) {
    lines.push('');
    lines.push('Errors:');
    for (const err of errors) {
      lines.push(
        `  - cluster #${err.index + 1} (${err.label}, target=${err.targetId}): ${err.error}`,
      );
    }
  }

  lines.push('');
  if (execution.mode === 'dry-run') {
    lines.push(
      execution.ok
        ? 'Dry run complete. No changes were written. Re-run with --apply --actor <email> --record <path> to apply.'
        : 'Dry run failed. No changes were written. Fix the errors above before applying.',
    );
  } else if (execution.ok) {
    lines.push('Apply complete.');
  } else {
    lines.push(
      `Apply stopped at cluster #${execution.stoppedAtIndex + 1}. Subsequent clusters were skipped.`,
    );
  }

  return lines.join('\n');
}

/**
 * Builds the JSON-serializable result record (including every RPC response and
 * rollback record returned by apply_catalog_event_merge).
 *
 * `inProgress: true` marks an intermediate record persisted after each applied
 * cluster; it lists only the clusters processed so far. If a run is
 * interrupted, the file keeps the last such record.
 */
export function buildMergeResultRecord(execution, metadata = {}) {
  const {
    recordedAt = new Date().toISOString(),
    remote = false,
    definitionPath = null,
    actorEmail = null,
    actorId = null,
  } = metadata;

  const summary = {
    total: execution.results.length,
    planned: 0,
    applied: 0,
    alreadyMerged: 0,
    error: 0,
    skipped: 0,
  };
  for (const result of execution.results) {
    if (result.status === 'planned') summary.planned += 1;
    else if (result.status === 'applied') summary.applied += 1;
    else if (result.status === 'already_merged') summary.alreadyMerged += 1;
    else if (result.status === 'error') summary.error += 1;
    else if (result.status === 'skipped') summary.skipped += 1;
  }

  return {
    recordedAt,
    mode: execution.mode,
    targetEnvironment: remote ? 'remote' : 'local',
    definitionPath,
    actorEmail,
    actorId,
    ok: execution.ok,
    inProgress: execution.inProgress === true,
    stoppedAtIndex: execution.stoppedAtIndex,
    error: execution.error,
    summary,
    clusters: execution.results.map((result) => ({
      index: result.index,
      label: result.label,
      targetId: result.targetId,
      sourceIds: [...result.sourceIds],
      status: result.status,
      error: result.error,
      response: result.response,
    })),
  };
}

const RECORD_RESERVATIONS = new WeakMap();

function alreadyExistsError(resolved) {
  return new Error(
    `Result record file already exists: ${resolved}. Choose a new path so a previous rollback record is not overwritten.`,
  );
}

function notADirectoryError(resolved, cause) {
  return new Error(
    `Cannot create result record at ${resolved}: a parent path component is not a directory.`,
    { cause },
  );
}

/**
 * Returns true when the nearest existing ancestor of `resolved` is not a
 * directory (symlinks are followed). Missing ancestors are skipped; any other
 * stat failure keeps the previous "available" behaviour and returns false.
 */
function hasNonDirectoryAncestor(resolved) {
  let current = resolved;
  for (let parent = path.dirname(current); parent !== current; parent = path.dirname(current)) {
    current = parent;
    try {
      return !fs.statSync(current).isDirectory();
    } catch (error) {
      if (error && error.code === 'ENOENT') {
        continue;
      }
      return Boolean(error && error.code === 'ENOTDIR');
    }
  }
  return false;
}

/**
 * Fails fast if the chosen result record path already exists or cannot reside
 * under an existing ancestor (for example, a parent path component is a regular
 * file), without creating files or directories yet.
 */
export function assertRecordPathAvailable(recordPath) {
  const resolved = path.resolve(recordPath);
  try {
    fs.lstatSync(resolved);
  } catch (error) {
    // Windows reports ENOENT (not ENOTDIR) when a parent component is a
    // regular file, so on ENOENT confirm the nearest existing ancestor is a
    // directory before treating the path as available.
    if (error && error.code === 'ENOENT' && !hasNonDirectoryAncestor(resolved)) {
      return resolved;
    }
    if (error && (error.code === 'ENOTDIR' || error.code === 'ENOENT')) {
      throw notADirectoryError(resolved, error);
    }
    throw new Error(
      `Cannot access result record path ${resolved}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  throw alreadyExistsError(resolved);
}

/**
 * Exclusively creates and reserves the result record file on disk (creating
 * missing parent directories first) so any path, parent-type, collision, or
 * permission failure happens before apply RPCs run.
 *
 * Returns an opaque reservation handle to pass to `writeMergeResultRecord` (or
 * `releaseReservedRecordPath` if execution aborts before writing).
 */
export function reserveRecordPath(recordPath) {
  const resolved = path.resolve(recordPath);
  const parentDir = path.dirname(resolved);
  try {
    fs.mkdirSync(parentDir, { recursive: true });
  } catch (error) {
    throw new Error(
      `Cannot create parent directory for result record (${parentDir}): ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  let fd;
  try {
    fd = fs.openSync(resolved, 'wx');
  } catch (error) {
    if (error && error.code === 'EEXIST') {
      throw alreadyExistsError(resolved);
    }
    throw new Error(
      `Cannot create result record file at ${resolved}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  const reservation = Object.freeze({ path: resolved });
  RECORD_RESERVATIONS.set(reservation, { path: resolved, fd, used: false, persisted: false });
  return reservation;
}

function closeReservedRecordFd(state) {
  if (state.fd !== null) {
    const fd = state.fd;
    state.fd = null;
    fs.closeSync(fd);
  }
}

let replaceSequence = 0;

/**
 * Atomically replaces the reserved record file's content: writes a sibling
 * temp file (created exclusively), fsyncs it, then renames it over the
 * reserved path. A process killed at any point leaves either the previous
 * complete record or the new complete record at the reserved path.
 */
function replaceReservedRecordContent(state, content) {
  replaceSequence += 1;
  const tmpPath = path.join(
    path.dirname(state.path),
    `.${path.basename(state.path)}.${process.pid}.${replaceSequence}.tmp`,
  );
  let tmpFd = null;
  try {
    tmpFd = fs.openSync(tmpPath, 'wx');
    fs.writeFileSync(tmpFd, content, { encoding: 'utf8' });
    fs.fsyncSync(tmpFd);
    fs.closeSync(tmpFd);
    tmpFd = null;
    // Windows cannot replace the destination while its reservation is open.
    closeReservedRecordFd(state);
    fs.renameSync(tmpPath, state.path);
  } catch (error) {
    if (tmpFd !== null) {
      try {
        fs.closeSync(tmpFd);
      } catch {
        // Ignore close errors during cleanup.
      }
    }
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // Ignore: the temp file may not exist.
    }
    throw error;
  }
}

function serializeRecord(record) {
  return `${JSON.stringify(record, null, 2)}\n`;
}

/**
 * Persists an intermediate (in-progress) result record to the reserved file
 * without finalizing the reservation. Called after each applied cluster so the
 * rollback records of committed clusters survive an interrupted run.
 * Throws if the reservation is unknown, already finalized, or the write fails.
 */
export function persistReservedRecordProgress(reservation, record) {
  const state = RECORD_RESERVATIONS.get(reservation);
  if (state === undefined) {
    throw new Error('Unknown result record reservation');
  }
  if (state.used) {
    throw new Error(
      `Result record reservation has already been written or released: ${state.path}`,
    );
  }
  replaceReservedRecordContent(state, serializeRecord(record));
  state.persisted = true;
  return state.path;
}

/**
 * Closes and removes an unused reserved result record file (e.g., if an
 * unexpected error occurs before writing the record). If an in-progress record
 * has already been persisted, the file is kept so committed rollback records
 * are never deleted.
 */
export function releaseReservedRecordPath(reservation) {
  const state = RECORD_RESERVATIONS.get(reservation);
  if (!state || state.used) {
    return;
  }
  state.used = true;
  if (state.persisted) {
    return;
  }
  try {
    closeReservedRecordFd(state);
  } catch {
    // Ignore close errors during cleanup.
  }
  try {
    fs.unlinkSync(state.path);
  } catch {
    // Ignore unlink errors during cleanup.
  }
}

/**
 * Writes the merge result record as formatted JSON. Accepts either a
 * reservation handle returned by `reserveRecordPath` (writing through the
 * exclusive descriptor while open, otherwise replacing atomically) or a file path string (opened with `wx`
 * so an existing file is never overwritten).
 */
export function writeMergeResultRecord(recordPathOrReservation, record) {
  const state =
    recordPathOrReservation !== null && typeof recordPathOrReservation === 'object'
      ? RECORD_RESERVATIONS.get(recordPathOrReservation)
      : undefined;

  if (state !== undefined) {
    if (state.used) {
      throw new Error(
        `Result record reservation has already been written or released: ${state.path}`,
      );
    }
    state.used = true;
    const content = serializeRecord(record);
    if (state.fd === null) {
      // Even a failed first rename leaves the reservation descriptor closed.
      replaceReservedRecordContent(state, content);
      return state.path;
    }
    try {
      fs.writeFileSync(state.fd, content, { encoding: 'utf8' });
    } finally {
      closeReservedRecordFd(state);
    }
    return state.path;
  }

  const resolved = path.resolve(recordPathOrReservation);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, `${JSON.stringify(record, null, 2)}\n`, {
    encoding: 'utf8',
    flag: 'wx',
  });
  return resolved;
}

/**
 * Reserves the result record file (when `recordPath` is provided) before
 * executing any merge RPCs, runs the merge (dry-run or apply), and writes the
 * result record to the reserved file.
 *
 * If the result record path cannot be created/reserved, no RPC is called.
 * In apply mode, an in-progress record is saved to the reserved file after
 * every applied cluster, before the next RPC; if that save fails, no further
 * RPC is called and this function throws after reporting the execution.
 * Dry-run never writes in-progress records.
 */
export async function executeCatalogEventMergeWithRecord(admin, definition, options = {}) {
  const {
    apply = false,
    actorId = null,
    recordPath = null,
    remote = false,
    definitionPath = null,
    actorEmail = null,
    recordedAt,
    onExecution = null,
  } = options;

  const reservation = recordPath !== null ? reserveRecordPath(recordPath) : null;
  const recordMetadata = { recordedAt, remote, definitionPath, actorEmail, actorId };

  // Persist each applied cluster's response (with its rollback record) before
  // the next RPC, so an interrupted multi-cluster apply keeps the rollback
  // records of the clusters that were already committed.
  let progressError = null;
  const onClusterSettled =
    reservation !== null && apply
      ? (progress) => {
          try {
            persistReservedRecordProgress(
              reservation,
              buildMergeResultRecord(progress, recordMetadata),
            );
          } catch (error) {
            progressError = error;
            throw error;
          }
        }
      : null;

  let execution;
  try {
    execution = await executeCatalogEventMerge(admin, definition, {
      apply,
      actorId,
      onClusterSettled,
    });
  } catch (error) {
    if (reservation !== null) {
      releaseReservedRecordPath(reservation);
    }
    throw error;
  }

  let writtenRecordPath = null;
  let writeError = null;
  if (reservation !== null) {
    const record = buildMergeResultRecord(execution, recordMetadata);
    try {
      writtenRecordPath = writeMergeResultRecord(reservation, record);
    } catch (error) {
      writeError = new Error(
        `Failed to write result record: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
  }
  if (progressError !== null) {
    // Even if the final write happened to succeed, the run was stopped early
    // because a per-cluster save failed; surface that as a failure.
    writeError = new Error(
      `Failed to save the result record after an applied cluster; no further clusters were applied: ${progressError instanceof Error ? progressError.message : String(progressError)}${writeError !== null ? ` (final write also failed: ${writeError.message})` : ''}`,
      { cause: progressError },
    );
  }

  if (typeof onExecution === 'function') {
    onExecution(execution);
  }

  if (writeError !== null) {
    throw writeError;
  }

  return { execution, writtenRecordPath };
}
