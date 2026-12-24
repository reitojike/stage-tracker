import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/data/database.types";
import type { SaturdayRunOutcome } from "../schedule";
import type { RunFailureClassification } from "../shadow-execution";
import { createPrivilegedIngestionClient } from "./supabase";

function isRunStatus(value: string): value is SaturdayRunOutcome["status"] {
  return value === "running" || value === "completed" || value === "failed";
}

function isFailureClassification(
  value: string,
): value is RunFailureClassification {
  return (
    value === "source_fetch" ||
    value === "source_parse" ||
    value === "provider_unavailable" ||
    value === "validation" ||
    value === "unexpected"
  );
}

/**
 * Reads, per weekly source, the latest run (scheduled or manual) that started
 * on the given Tokyo Saturday. It only reads run rows; the Cron route uses the
 * result to decide the one Sunday retry and never alters a run here.
 */
export async function loadSaturdayRunOutcomes(
  sourceIds: readonly string[],
  saturdayTokyoDate: string,
  client: SupabaseClient<Database> = createPrivilegedIngestionClient(),
): Promise<ReadonlyMap<string, SaturdayRunOutcome>> {
  const from = new Date(`${saturdayTokyoDate}T00:00:00+09:00`);
  if (Number.isNaN(from.getTime()))
    throw new Error("Saturday schedule date is invalid");
  const until = new Date(from.getTime() + 24 * 60 * 60 * 1_000);
  const { data, error } = await client
    .from("official_import_runs")
    .select("source_id, status, failure_classification, started_at")
    .in("source_id", [...sourceIds])
    .gte("started_at", from.toISOString())
    .lt("started_at", until.toISOString())
    .order("started_at", { ascending: false });
  if (error !== null || data === null)
    throw new Error("Failed to read Saturday official import runs");

  const outcomes = new Map<string, SaturdayRunOutcome>();
  for (const row of data) {
    if (outcomes.has(row.source_id)) continue;
    const { status, failure_classification: classification } = row;
    if (
      !isRunStatus(status) ||
      (classification !== null && !isFailureClassification(classification))
    )
      throw new Error("Saturday official import run has an invalid state");
    outcomes.set(row.source_id, {
      status,
      failureClassification: classification,
    });
  }
  return outcomes;
}
