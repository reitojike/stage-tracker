import "server-only";

import { err, ok } from "@stage-tracker/domain";
import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/lib/data/database.types";
import { readError } from "@/lib/data/read-error";
import type { ReadResult } from "@/lib/data/read-result";
import { classifyPostgrestError } from "@/lib/data/supabase-select";
import { runSupabaseSelect } from "@/lib/data/supabase-select";
import { deriveOfficialImportScheduledRetryRunId } from "@/workflows/official-import/run-identity";
import type {
  ManualImportSourceId,
  OfficialImportRunResult,
  OfficialImportRunResultState,
} from "./official-import-run-result-types";

const runRowSchema = z.object({
  id: z.uuid(),
  started_at: z.iso.datetime({ offset: true }),
  finished_at: z.iso.datetime({ offset: true }).nullable(),
  status: z.enum(["running", "completed", "failed"]),
  failure_classification: z
    .enum([
      "source_fetch",
      "source_parse",
      "provider_unavailable",
      "validation",
      "unexpected",
    ])
    .nullable(),
  failure_phase: z.enum(["acquisition", "planning", "publication"]).nullable(),
  failure_reason: z
    .enum([
      "source_fetch",
      "unsupported_format",
      "request_limit",
      "provider_unavailable",
      "validation",
      "unexpected",
    ])
    .nullable(),
});

interface CountResponse {
  readonly count: number | null;
  readonly error: PostgrestError | null;
  readonly status: number;
}

async function countRows(
  query: PromiseLike<CountResponse>,
): Promise<ReadResult<number>> {
  let response: CountResponse;
  try {
    response = await query;
  } catch (thrown) {
    console.error("[read] unexpected exception during COUNT", thrown);
    return err(readError("failure"));
  }
  if (response.error !== null) {
    return err(classifyPostgrestError(response.error, response.status));
  }
  if (response.count === null) return err(readError("failure"));
  return ok(response.count);
}

const TOKYO_OFFSET_MS = 9 * 60 * 60 * 1_000;
const DAY_MS = 24 * 60 * 60 * 1_000;

/**
 * A weekly retry run has a code-owned identity derived from its slot date
 * (Issue #1136). The run row starts on that Tokyo date, or the next one when
 * the delivery was late, so both are checked; no column records the kind.
 */
function retryMark(
  sourceId: ManualImportSourceId,
  runId: string,
  startedAt: string,
): { readonly retry?: true } {
  const tokyo = Date.parse(startedAt) + TOKYO_OFFSET_MS;
  const isRetry = [0, 1].some(
    (daysBefore) =>
      deriveOfficialImportScheduledRetryRunId(
        sourceId,
        new Date(tokyo - daysBefore * DAY_MS).toISOString().slice(0, 10),
      ) === runId,
  );
  return isRetry ? { retry: true } : {};
}
/**
 * Both readers take the latest run from the `official_import_latest_runs`
 * view (one row per source, ordered by `started_at desc, id desc`), so the
 * import screen and the post-run poll agree on which run is the latest.
 */
const LATEST_RUN_COLUMNS =
  "id, source_id, started_at, finished_at, status, failure_classification, failure_phase, failure_reason";

/**
 * Turns one source's latest run row into its result. A finished run also
 * reads the number of candidates and held pages it produced.
 */
async function resolveRunResult(
  client: SupabaseClient<Database>,
  sourceId: ManualImportSourceId,
  row: unknown,
): Promise<ReadResult<OfficialImportRunResult>> {
  const parsed = runRowSchema.safeParse(row);
  if (!parsed.success) return err(readError("failure"));
  const run = parsed.data;
  const retry = retryMark(sourceId, run.id, run.started_at);

  if (run.status === "running") {
    return ok({
      sourceId,
      runId: run.id,
      startedAt: run.started_at,
      ...retry,
      finishedAt: null,
      status: "running",
    });
  }
  if (run.finished_at === null) return err(readError("failure"));

  if (run.status === "failed") {
    if (run.failure_classification === null) return err(readError("failure"));
    return ok({
      sourceId,
      runId: run.id,
      startedAt: run.started_at,
      ...retry,
      finishedAt: run.finished_at,
      status: "failed",
      failureClassification: run.failure_classification,
      failurePhase: run.failure_phase,
      failureReason: run.failure_reason,
    });
  }

  const [candidates, heldPages] = await Promise.all([
    countRows(
      client
        .from("official_import_candidates")
        .select("id", { count: "exact", head: true })
        .eq("run_id", run.id),
    ),
    countRows(
      client
        .from("official_import_held_pages")
        .select("run_id", { count: "exact", head: true })
        .eq("run_id", run.id),
    ),
  ]);
  if (!candidates.ok) return candidates;
  if (!heldPages.ok) return heldPages;
  return ok({
    sourceId,
    runId: run.id,
    startedAt: run.started_at,
    ...retry,
    finishedAt: run.finished_at,
    status: "completed",
    candidateCount: candidates.value,
    heldPageCount: heldPages.value,
  });
}

/**
 * Reads the latest official import run of one source (manual or scheduled)
 * and, once it has finished, the number of candidates and held pages that
 * run produced. It reads staging rows only and never starts or alters a run.
 */
export async function loadLatestOfficialImportRunResult(
  client: SupabaseClient<Database>,
  sourceId: ManualImportSourceId,
): Promise<ReadResult<OfficialImportRunResult | null>> {
  const runs = await runSupabaseSelect(
    client
      .from("official_import_latest_runs")
      .select(LATEST_RUN_COLUMNS)
      .eq("source_id", sourceId),
  );
  if (!runs.ok) return runs;
  if (runs.value.length === 0) return ok(null);
  // The view holds at most one row per source; more means it is not the
  // view this reader was written for, so nothing is shown as the latest.
  if (runs.value.length > 1) return err(readError("failure"));
  return resolveRunResult(client, sourceId, runs.value[0]);
}

/**
 * Reads the latest run result of every listed source for the import screen
 * with one query on the `official_import_latest_runs` view (Issue #1135),
 * instead of one `official_import_runs` query per source. Only completed
 * runs then add their candidate and held-page counts.
 *
 * When that one query fails, every listed source is unavailable: there is
 * no per-source read left that could still succeed. Past the query, each
 * source keeps its own state, so one malformed row or failed count hides no
 * other source.
 */
export async function loadLatestOfficialImportRunResults(
  client: SupabaseClient<Database>,
  sourceIds: readonly ManualImportSourceId[],
): Promise<ReadonlyMap<ManualImportSourceId, OfficialImportRunResultState>> {
  if (sourceIds.length === 0) return new Map();
  const runs = await runSupabaseSelect(
    client
      .from("official_import_latest_runs")
      .select(LATEST_RUN_COLUMNS)
      .in("source_id", [...sourceIds]),
  );
  const unavailable: OfficialImportRunResultState = { kind: "unavailable" };
  if (!runs.ok) {
    return new Map(sourceIds.map((sourceId) => [sourceId, unavailable]));
  }
  const rows = runs.value;
  const states = await Promise.all(
    sourceIds.map(
      async (
        sourceId,
      ): Promise<[ManualImportSourceId, OfficialImportRunResultState]> => {
        const sourceRows = rows.filter((row) => row.source_id === sourceId);
        if (sourceRows.length === 0) {
          return [sourceId, { kind: "loaded", run: null }];
        }
        if (sourceRows.length > 1) return [sourceId, unavailable];
        const result = await resolveRunResult(client, sourceId, sourceRows[0]);
        return [
          sourceId,
          result.ok ? { kind: "loaded", run: result.value } : unavailable,
        ];
      },
    ),
  );
  return new Map(states);
}
