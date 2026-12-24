import { loadSaturdayRunOutcomes } from "../privileged/saturday-run-outcomes";
import {
  dueScheduledSourceSlots,
  toScheduledShadowSources,
  weeklyRetryLookup,
  type ScheduledShadowSource,
} from "../schedule";
import { listScheduledShadowSources } from "../source-registry";

/**
 * Due slots of the Cron clock including the one weekly next-day retry
 * (Issue #1136). The Saturday run read needs the privileged ingestion client,
 * so it runs here inside the Workflow boundary instead of in the Cron route.
 */
export async function resolveScheduledSourcesWithWeeklyRetry(
  clock: string,
): Promise<ScheduledShadowSource[]> {
  "use step";

  const now = new Date(clock);
  const sources = listScheduledShadowSources();
  const lookup = weeklyRetryLookup(sources, now);
  const outcomes =
    lookup === null
      ? undefined
      : await loadSaturdayRunOutcomes(
          lookup.sourceIds,
          lookup.saturdayTokyoDate,
        );
  return toScheduledShadowSources(
    dueScheduledSourceSlots(sources, now, outcomes),
  );
}
