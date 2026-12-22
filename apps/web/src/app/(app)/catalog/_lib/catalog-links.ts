import type { TokyoCalendarDate } from "@stage-tracker/domain";
import {
  formatMonthParam,
  tokyoYearMonthOf,
  type TokyoYearMonth,
} from "@/app/_lib/calendar-grid";

/**
 * `/catalog`'s own mode/query/month/day/event href helpers. Exact destination
 * paths and query parameter encoding are runtime mechanics owned by this
 * feature (unlike `@/app/_lib/calendar-grid.ts`'s date math).
 */

export type CatalogMode = "calendar" | "list";

/** Parses `?mode=calendar|list`. Missing or unrecognized values fall back to
 * `"calendar"` (the default month-calendar view). */
export function parseCatalogMode(raw: string | undefined): CatalogMode {
  return raw === "list" ? "list" : "calendar";
}

/** Trims surrounding whitespace (including full-width spaces) from `?q=...`. */
export function normalizeCatalogQuery(raw: string | undefined): string {
  return raw === undefined ? "" : raw.trim();
}

export interface CatalogHrefOptions {
  readonly mode: CatalogMode;
  readonly month?: TokyoYearMonth | undefined;
  readonly date?: TokyoCalendarDate | null | undefined;
  readonly query?: string | undefined;
}

/** Builds a `/catalog` URL encoding mode, optional search query, and
 * calendar-mode month/date navigation state. */
export function catalogHref({
  mode,
  month,
  date = null,
  query = "",
}: CatalogHrefOptions): string {
  const params = new URLSearchParams();
  const normalizedQuery = normalizeCatalogQuery(query);

  if (mode === "list") {
    params.set("mode", "list");
    if (normalizedQuery.length > 0) {
      params.set("q", normalizedQuery);
    }
    return `/catalog?${params.toString()}`;
  }

  if (date !== null) {
    params.set("month", formatMonthParam(tokyoYearMonthOf(date)));
    params.set("date", date);
  } else if (month !== undefined) {
    params.set("month", formatMonthParam(month));
  }
  if (normalizedQuery.length > 0) {
    params.set("q", normalizedQuery);
  }
  const qs = params.toString();
  return qs.length > 0 ? `/catalog?${qs}` : "/catalog";
}

export function catalogMonthHref(
  month: TokyoYearMonth,
  query?: string,
): string {
  return catalogHref({ mode: "calendar", month, query });
}

/** A day-cell href always carries `date`'s own month (not necessarily the
 * currently displayed `month`) - a lead/trail cell from an adjacent month
 * must navigate the grid onto that month, not stay pinned to the currently
 * displayed one. */
export function catalogDayHref(
  date: TokyoCalendarDate,
  query?: string,
): string {
  return catalogHref({ mode: "calendar", date, query });
}

export function catalogEventHref(
  eventId: string,
  month: TokyoYearMonth,
  selectedDate: TokyoCalendarDate | null,
  occurrenceId?: string,
  query?: string,
): string {
  const params = new URLSearchParams({ month: formatMonthParam(month) });
  if (selectedDate !== null) {
    params.set("date", selectedDate);
  }
  const normalizedQuery = normalizeCatalogQuery(query);
  if (normalizedQuery.length > 0) {
    params.set("q", normalizedQuery);
  }
  if (occurrenceId !== undefined) {
    params.set("occurrence", occurrenceId);
  }
  return `/catalog/events/${eventId}?${params.toString()}`;
}

/** Builds an event detail href from `/catalog?mode=list`, carrying `mode=list`
 * and any active `q` so the event detail back link restores the list context. */
export function catalogListEventHref(eventId: string, query?: string): string {
  const params = new URLSearchParams({ mode: "list" });
  const normalizedQuery = normalizeCatalogQuery(query);
  if (normalizedQuery.length > 0) {
    params.set("q", normalizedQuery);
  }
  return `/catalog/events/${eventId}?${params.toString()}`;
}
