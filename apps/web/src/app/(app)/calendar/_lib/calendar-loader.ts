import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/data/database.types";
import {
  instantToTokyoCalendarDate,
  compareTokyoCalendarDates,
  type Event,
  type Occurrence,
  type Participation,
  type TokyoCalendarDate,
  type UserId,
} from "@stage-tracker/domain";
import { listMyParticipations } from "@/lib/data";
import { classifyBlock1, type BlockState } from "@/app/_lib/read-state";

/**
 * `/calendar` data loading and read-state classification are owned by this
 * module; month-grid cancellation semantics follow Spec 004.
 *
 * Since the screen reduction (Issue #1038), My Calendar composes only the
 * caller's participations - personal schedule entries are no longer read
 * or displayed here - so this screen has a single loader with its own
 * `BlockState`.
 */

export interface TokyoDateIndex<T> {
  readonly items: readonly T[];
  readonly byDate: ReadonlyMap<TokyoCalendarDate, readonly T[]>;
}

function buildIndex<T>(
  items: readonly T[],
  dateOf: (item: T) => readonly TokyoCalendarDate[],
): TokyoDateIndex<T> {
  const byDate = new Map<TokyoCalendarDate, T[]>();
  for (const item of items) {
    for (const date of dateOf(item)) {
      const existing = byDate.get(date);
      if (existing === undefined) {
        byDate.set(date, [item]);
      } else {
        existing.push(item);
      }
    }
  }
  return { items, byDate };
}

export interface CalendarOccurrenceItem {
  readonly participation: Participation;
  readonly occurrence: Occurrence;
  readonly event: Event;
}

/**
 * "参加予定" block: occurrences the caller has a Participation for, indexed
 * by the Asia/Tokyo calendar date of `occurrence.startsAt` (this Task's
 * "date the item concerns" is a runtime indexing rule based on `startsAt`'s
 * date over `doorsAt`/`endsAt` for the Event range containment invariant -
 * the same reasoning applies here). Restricted to `[gridStart, gridEnd]`
 * (the visible month grid, including its leading/trailing adjacent-month
 * days - the current calendar loader contract).
 */
export async function loadCalendarOccurrences(
  supabase: SupabaseClient<Database>,
  userId: UserId,
  gridStart: TokyoCalendarDate,
  gridEnd: TokyoCalendarDate,
): Promise<BlockState<TokyoDateIndex<CalendarOccurrenceItem>>> {
  const result = await listMyParticipations(supabase, userId);
  return classifyBlock1(
    result,
    (participations) => {
      const items: CalendarOccurrenceItem[] = participations
        .filter((entry) => {
          const date = instantToTokyoCalendarDate(entry.occurrence.startsAt);
          return date >= gridStart && date <= gridEnd;
        })
        .map((entry) => ({
          participation: entry.participation,
          occurrence: entry.occurrence,
          event: entry.event,
        }));
      return buildIndex(items, (item) => [
        instantToTokyoCalendarDate(item.occurrence.startsAt),
      ]);
    },
    (index) => index.items.length === 0,
  );
}

/** Sorts occurrence items chronologically by their occurrence's `startsAt`
 * (stable tie-break by participation id). Used when rendering a single
 * day's or month's agenda. The pure implementation lives with the calendar
 * view-model so the loader can reuse its pure schedule date-range helper
 * without a runtime module cycle. */
export { compareCalendarOccurrenceItems } from "./calendar-view-model";

/** Re-exported for callers that only have 2 `TokyoCalendarDate`s and want
 * this module's chronological ordering guarantee, without importing
 * `@stage-tracker/domain` directly just for this. */
export { compareTokyoCalendarDates };
