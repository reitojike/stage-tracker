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
  ResultSourceId,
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
  sourceId: ResultSourceId,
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
 * Reads the latest official import run of one source (manual or scheduled)
 * and, once it has finished, the number of candidates and held pages that
 * run produced. It reads staging rows only and never starts or alters a run.
 */
export async function loadLatestOfficialImportRunResult(
  client: SupabaseClient<Database>,
  sourceId: ResultSourceId,
): Promise<ReadResult<OfficialImportRunResult | null>> {
  const runs = await runSupabaseSelect(
    client
      .from("official_import_runs")
      .select(
        "id, started_at, finished_at, status, failure_classification, failure_phase, failure_reason",
      )
      .eq("source_id", sourceId)
      .order("started_at", { ascending: false })
      .limit(1),
  );
  if (!runs.ok) return runs;
  if (runs.value.length === 0) return ok(null);
  const parsed = runRowSchema.safeParse(runs.value[0]);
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
 * Reads the latest run result of every listed source for the import screen.
 * Each source keeps its own state, so one unreadable source does not hide
 * the others. The screen calls this once instead of once per source.
 *
 * The runs are still read per source here: PostgREST has no
 * `DISTINCT ON (source_id)`, and a single-query read needs a database view
 * that has to ship in its own migration PR ahead of this reader.
 */
export async function loadLatestOfficialImportRunResults(
  client: SupabaseClient<Database>,
  sourceIds: readonly ResultSourceId[],
): Promise<ReadonlyMap<ResultSourceId, OfficialImportRunResultState>> {
  const states = await Promise.all(
    sourceIds.map(async (sourceId) => {
      const result = await loadLatestOfficialImportRunResult(client, sourceId);
      const state: OfficialImportRunResultState = result.ok
        ? { kind: "loaded", run: result.value }
        : { kind: "unavailable" };
      return [sourceId, state] as const;
    }),
  );
  return new Map(states);
}
