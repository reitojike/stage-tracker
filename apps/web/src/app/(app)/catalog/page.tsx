import { StatePanel } from "@stage-tracker/ui";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { requireAuthenticatedUserId } from "@/app/_lib/require-authenticated-user-id";
import { resolveScreenNow } from "@/app/_lib/now";
import { READ_FAILURE_RETRY_HINT_JA } from "@/app/_lib/read-state";
import {
  buildMonthGridDays,
  resolveCalendarMonthAndDate,
  tokyoYearMonthOf,
} from "@/app/_lib/calendar-grid";
import {
  loadCatalogEntryGroupNames,
  loadCatalogEvents,
  loadCatalogFilterOptions,
  loadCatalogUpcomingEvents,
} from "./_lib/catalog-loader";
import { normalizeCatalogQuery, parseCatalogMode } from "./_lib/catalog-links";
import { CatalogView } from "./_components/CatalogView";

interface CatalogPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * `/catalog` route is runtime-owned. Event catalog semantics follow Spec 005;
 * classification/filter semantics follow Spec 011. Read-only - no
 * Server Action/mutation on this screen (this Task's scope).
 *
 * `resolveCalendarMonthAndDate` gives a valid date precedence over month.
 */
export default async function CatalogPage({ searchParams }: CatalogPageProps) {
  const supabase = await createSupabaseServerClient();
  const userResult = await requireAuthenticatedUserId(supabase);

  if (!userResult.ok) {
    return userResult.error.kind === "unauthenticated" ? (
      <StatePanel variant="unavailable" title="サインインが必要です" />
    ) : (
      <StatePanel
        variant="error"
        title="カタログを読み込めませんでした"
        description={READ_FAILURE_RETRY_HINT_JA}
      />
    );
  }

  const now = resolveScreenNow();
  const params = await searchParams;
  const mode = parseCatalogMode(firstValue(params.mode));
  const query = normalizeCatalogQuery(firstValue(params.q));
  const { month, selectedDate } = resolveCalendarMonthAndDate(
    firstValue(params.month),
    firstValue(params.date),
    tokyoYearMonthOf(now.todayTokyoDate),
  );

  let eventsStatePromise: ReturnType<typeof loadCatalogEvents>;
  if (mode === "list") {
    eventsStatePromise = loadCatalogUpcomingEvents(
      supabase,
      now.todayTokyoDate,
    );
  } else {
    // The read covers the whole *displayed grid* (including lead/trail days
    // from adjacent months the month calendar renders - `MonthCalendar.tsx`),
    // not just the calendar month itself - matching legacy's own
    // `tokyoCalendarDateRangeUtc(grid.gridFirstDate, grid.gridLastDate)`
    // from the historical M8 comparison. Without
    // this, a lead/trail cell's band/dot would always render empty even when
    // an adjacent-month Event's range actually covers that date.
    const gridDays = buildMonthGridDays(month);
    const gridStart = gridDays[0];
    const gridEnd = gridDays[gridDays.length - 1];
    if (gridStart === undefined || gridEnd === undefined) {
      // Unreachable: `buildMonthGridDays` always returns a non-empty (multiple
      // of 7) array for a month `resolveCalendarMonthAndDate` already
      // constrained to `isRenderableMonth`. Guarded only to satisfy
      // `noUncheckedIndexedAccess`.
      return (
        <StatePanel
          variant="error"
          title="カタログを読み込めませんでした"
          description={READ_FAILURE_RETRY_HINT_JA}
        />
      );
    }
    const range = { startsOn: gridStart, endsOn: gridEnd };
    eventsStatePromise = loadCatalogEvents(supabase, range);
  }

  const [eventsState, filterOptionsResult] = await Promise.all([
    eventsStatePromise,
    loadCatalogFilterOptions(supabase),
  ]);

  // genre facet の有無に関わらず group バッジ・キーワード検索対象を解決する
  // ため、event 一覧が読めた場合のみ別読み取りを行う（`loadCatalogEntryGroupNames`
  // のコメント参照）。events 自体が読めていない場合は groupIds も存在しないので、
  // 失敗ではなく正当な空として扱う。
  const groupNamesResult =
    eventsState.variant === "populated"
      ? await loadCatalogEntryGroupNames(supabase, eventsState.data)
      : { ok: true as const, byId: new Map() };

  return (
    <CatalogView
      mode={mode}
      query={query}
      month={month}
      today={now.todayTokyoDate}
      selectedDate={selectedDate}
      eventsState={eventsState}
      filterOptionsResult={filterOptionsResult}
      groupNamesResult={groupNamesResult}
    />
  );
}
