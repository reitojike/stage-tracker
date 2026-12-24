import {
  isTransientFailure,
  type RunFailureClassification,
} from "./shadow-execution";
import type { OfficialSourceDefinition } from "./source-registry";

export interface ScheduledSourceSlot {
  readonly source: OfficialSourceDefinition;
  readonly tokyoDate: string;
  /** Present only on the one next-day retry of a weekly source. */
  readonly retry?: true;
}

/** Serializable Workflow input for one due slot. */
export interface ScheduledShadowSource {
  readonly sourceId: string;
  readonly tokyoDate: string;
  /** The one next-day retry of a weekly source; absent on a normal slot. */
  readonly retry?: true;
}

export function toScheduledShadowSources(
  slots: readonly ScheduledSourceSlot[],
): ScheduledShadowSource[] {
  return slots.map(({ source, tokyoDate, retry }) => ({
    sourceId: source.id,
    tokyoDate,
    ...(retry === true ? { retry } : {}),
  }));
}

/** Latest run a weekly source started on the Tokyo Saturday before a retry slot. */
export interface SaturdayRunOutcome {
  readonly status: "running" | "completed" | "failed";
  readonly failureClassification: RunFailureClassification | null;
}

const TOKYO_OFFSET_MS = 9 * 60 * 60 * 1_000;
const DAY_MS = 24 * 60 * 60 * 1_000;

function tokyoClock(now: Date): Date {
  if (Number.isNaN(now.getTime())) throw new Error("Invalid Cron clock");
  return new Date(now.getTime() + TOKYO_OFFSET_MS);
}

/**
 * On the Tokyo Sunday slot, the weekly sources whose Saturday outcome decides
 * a retry, with that Saturday's Tokyo date. Other days need no run read.
 */
export function weeklyRetryLookup(
  sources: readonly OfficialSourceDefinition[],
  now: Date,
): {
  readonly saturdayTokyoDate: string;
  readonly sourceIds: readonly string[];
} | null {
  const tokyo = tokyoClock(now);
  if (tokyo.getUTCDay() !== 0) return null;
  const sourceIds = sources
    .filter((source) => source.fetchCadenceHint === "weekly")
    .map((source) => source.id);
  if (sourceIds.length === 0) return null;
  return {
    saturdayTokyoDate: new Date(tokyo.getTime() - DAY_MS)
      .toISOString()
      .slice(0, 10),
    sourceIds,
  };
}

/**
 * Only an ended run with a transient classification earns the retry.
 * Structural failures (`source_parse`, `validation`) recur on the same page,
 * and `unexpected` is already terminal without a step retry. A still-running
 * or missing Saturday run is not retried.
 */
function earnsWeeklyRetry(outcome: SaturdayRunOutcome | undefined): boolean {
  return (
    outcome !== undefined &&
    outcome.status === "failed" &&
    outcome.failureClassification !== null &&
    isTransientFailure(outcome.failureClassification)
  );
}

/**
 * Vercel Cron invokes one daily slot at 22:00 UTC (07:00 JST); weekly sources
 * use its Saturday slot. A weekly source whose latest Saturday run failed
 * transiently is also due once in the following Sunday slot (Issue #1136);
 * the Sunday slot never looks further back, so a failed retry is not retried.
 */
export function dueScheduledSourceSlots(
  sources: readonly OfficialSourceDefinition[],
  now: Date,
  saturdayOutcomes: ReadonlyMap<string, SaturdayRunOutcome> = new Map(),
): readonly ScheduledSourceSlot[] {
  const tokyo = tokyoClock(now);
  const tokyoDate = tokyo.toISOString().slice(0, 10);
  const saturdayInTokyo = tokyo.getUTCDay() === 6;
  const sundayInTokyo = tokyo.getUTCDay() === 0;
  return sources
    .flatMap((source): ScheduledSourceSlot[] => {
      if (
        source.fetchCadenceHint === "daily" ||
        (source.fetchCadenceHint === "weekly" && saturdayInTokyo)
      )
        return [{ source, tokyoDate }];
      if (
        source.fetchCadenceHint === "weekly" &&
        sundayInTokyo &&
        earnsWeeklyRetry(saturdayOutcomes.get(source.id))
      )
        return [{ source, tokyoDate, retry: true }];
      return [];
    })
    .sort((left, right) =>
      left.source.domainKind === right.source.domainKind
        ? 0
        : left.source.domainKind === "event"
          ? -1
          : 1,
    );
}
