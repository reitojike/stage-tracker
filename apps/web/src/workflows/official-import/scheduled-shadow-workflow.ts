import type { ScheduledShadowSource } from "./schedule";
import { resolveScheduledSourcesWithWeeklyRetry } from "./steps/resolve-weekly-retry";
import { runOfficialImportShadowSource } from "./steps/run-shadow-source";

export type { ScheduledShadowSource } from "./schedule";

/** Present when the Cron slot may add the one weekly next-day retry. */
export interface ScheduledWeeklyRetryCheck {
  readonly clock: string;
}

/** Complete Event acquisition before starting Ticket acquisition. */
export async function officialImportScheduledShadowWorkflow(
  sources: readonly ScheduledShadowSource[],
  weeklyRetryCheck?: ScheduledWeeklyRetryCheck,
) {
  "use workflow";

  let due = sources;
  if (weeklyRetryCheck !== undefined) {
    try {
      due = await resolveScheduledSourcesWithWeeklyRetry(
        weeklyRetryCheck.clock,
      );
    } catch {
      // Skip only the retry; every normally due source still runs.
      console.error("Scheduled official import could not check weekly retry", {
        scheduled: sources.length,
      });
    }
  }

  let failed = false;
  for (const source of due) {
    try {
      const result =
        source.retry === true
          ? await runOfficialImportShadowSource(
              source.sourceId,
              source.tokyoDate,
              true,
            )
          : await runOfficialImportShadowSource(
              source.sourceId,
              source.tokyoDate,
            );
      if (result.status === "failed") failed = true;
    } catch {
      failed = true;
      console.error("Scheduled official import source failed", {
        sourceId: source.sourceId,
        retry: source.retry === true,
      });
    }
  }
  if (failed) throw new Error("One or more scheduled official imports failed");
}
