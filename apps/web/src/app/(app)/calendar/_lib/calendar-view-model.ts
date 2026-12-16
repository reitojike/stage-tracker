import {
  compareInstants,
  isEffectivelyCanceled,
  type TokyoCalendarDate,
} from "@stage-tracker/domain";
import {
  buildMonthGridDays,
  firstDayOfMonth,
  lastDayOfMonth,
  formatMonthParam,
  type TokyoYearMonth,
} from "@/app/_lib/calendar-grid";
import {
  calendarDayRole,
  isWithinJapaneseHolidayDataCoverage,
  type CalendarDayRole,
} from "@/app/_lib/calendar-day-role";
import { hasUnconfirmedHolidayCoverage } from "@/app/_lib/calendar-month-presentation";
import type { CalendarOccurrenceItem, TokyoDateIndex } from "./calendar-loader";

/**
 * Pure My Calendar projection. Effective-cancellation marker/count semantics
 * follow Spec 004; route, data, and view-model mechanics remain local.
 *
 * The loader owns read classification and only indexes data that is actually
 * visible in the grid. This module owns the deterministic presentation
 * derivation: cancellation-filtered dots/counts, holiday coverage, and agenda
 * grouping. It does not query Supabase or decide whether a failed read is
 * empty; callers pass only the data from reads that succeeded.
 *
 * Since the screen reduction (Issue #1038), My Calendar projects only the
 * caller's participations. Personal schedule entries are no longer composed
 * here, so the month grid carries no schedule bands or schedule counts.
 */

export type MyCalendarDotState = "filled" | "outline" | "none";

export interface CalendarDayViewModel {
  readonly date: TokyoCalendarDate;
  readonly inCurrentMonth: boolean;
  readonly role: CalendarDayRole;
  readonly holidayDataConfirmed: boolean;
  readonly dot: MyCalendarDotState;
  readonly attendingCount: number;
  readonly consideringCount: number;
}

export interface CalendarWeekViewModel {
  readonly days: readonly CalendarDayViewModel[];
}

export interface CalendarMonthViewModel {
  readonly month: TokyoYearMonth;
  readonly weeks: readonly CalendarWeekViewModel[];
  readonly hasUnconfirmedHolidayCoverage: boolean;
}

export interface CalendarOccurrenceDateGroup {
  readonly date: TokyoCalendarDate;
  readonly items: readonly CalendarOccurrenceItem[];
}

/** Stable chronological order for an occurrence list. */
export function compareCalendarOccurrenceItems(
  a: CalendarOccurrenceItem,
  b: CalendarOccurrenceItem,
): number {
  const byStart = compareInstants(a.occurrence.startsAt, b.occurrence.startsAt);
  if (byStart !== 0) {
    return byStart;
  }
  if (a.participation.id === b.participation.id) {
    return 0;
  }
  return a.participation.id < b.participation.id ? -1 : 1;
}

function uniqueOccurrenceItems(
  items: readonly CalendarOccurrenceItem[],
): readonly CalendarOccurrenceItem[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.occurrence.id)) {
      return false;
    }
    seen.add(item.occurrence.id);
    return true;
  });
}

export function selectCalendarOccurrenceItems(
  index: TokyoDateIndex<CalendarOccurrenceItem>,
  date: TokyoCalendarDate,
): readonly CalendarOccurrenceItem[] {
  return [...uniqueOccurrenceItems(index.byDate.get(date) ?? [])].sort(
    compareCalendarOccurrenceItems,
  );
}

function activeOccurrenceItems(
  items: readonly CalendarOccurrenceItem[],
): readonly CalendarOccurrenceItem[] {
  return items.filter(
    (item) => !isEffectivelyCanceled(item.event, item.occurrence),
  );
}

function dayDot(
  occurrences: readonly CalendarOccurrenceItem[],
): MyCalendarDotState {
  if (occurrences.some((item) => item.participation.status === "attending")) {
    return "filled";
  }
  if (occurrences.some((item) => item.participation.status === "considering")) {
    return "outline";
  }
  return "none";
}

function buildDayViewModel(
  date: TokyoCalendarDate,
  month: TokyoYearMonth,
  occurrenceIndex: TokyoDateIndex<CalendarOccurrenceItem>,
): CalendarDayViewModel {
  const allOccurrences = selectCalendarOccurrenceItems(occurrenceIndex, date);
  const activeOccurrences = activeOccurrenceItems(allOccurrences);

  return {
    date,
    inCurrentMonth: date.slice(0, 7) === formatMonthParam(month),
    role: calendarDayRole(date),
    holidayDataConfirmed: isWithinJapaneseHolidayDataCoverage(date),
    dot: dayDot(activeOccurrences),
    attendingCount: activeOccurrences.filter(
      (item) => item.participation.status === "attending",
    ).length,
    consideringCount: activeOccurrences.filter(
      (item) => item.participation.status === "considering",
    ).length,
  };
}

/**
 * Builds the complete month view model. Canceled occurrences are omitted
 * only from month markers/counts; the source index remains untouched so the
 * selected-day detail can still render them with an explicit cancellation
 * badge.
 */
export function buildMyCalendarMonthViewModel(
  month: TokyoYearMonth,
  occurrenceIndex: TokyoDateIndex<CalendarOccurrenceItem>,
): CalendarMonthViewModel {
  const gridDays = buildMonthGridDays(month);
  const weeks: CalendarWeekViewModel[] = [];

  for (let offset = 0; offset < gridDays.length; offset += 7) {
    const weekDates = gridDays.slice(offset, offset + 7);
    weeks.push({
      days: weekDates.map((date) =>
        buildDayViewModel(date, month, occurrenceIndex),
      ),
    });
  }

  return {
    month,
    weeks,
    hasUnconfirmedHolidayCoverage: hasUnconfirmedHolidayCoverage(
      month,
      gridDays,
    ),
  };
}

export function selectCalendarMonthOccurrenceGroups(
  index: TokyoDateIndex<CalendarOccurrenceItem>,
  month: TokyoYearMonth,
): readonly CalendarOccurrenceDateGroup[] {
  const monthStart = firstDayOfMonth(month);
  const monthEnd = lastDayOfMonth(month);
  return [...index.byDate.keys()]
    .filter((date) => date >= monthStart && date <= monthEnd)
    .sort()
    .map((date) => ({
      date,
      items: selectCalendarOccurrenceItems(index, date),
    }))
    .filter((group) => group.items.length > 0);
}
