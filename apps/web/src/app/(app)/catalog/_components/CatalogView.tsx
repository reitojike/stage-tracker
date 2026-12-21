"use client";

import { useMemo } from "react";
import type {
  EventClassification,
  TokyoCalendarDate,
} from "@stage-tracker/domain";
import {
  Button,
  MonthNavigation,
  PageHeading,
  StatePanel,
} from "@stage-tracker/ui";
import type { EventCatalogEntry } from "@/lib/data";
import { addMonths, type TokyoYearMonth } from "@/app/_lib/calendar-grid";
import { formatMonthJa } from "@/app/_lib/format";
import {
  READ_FAILURE_RETRY_HINT_JA,
  type BlockState,
} from "@/app/_lib/read-state";
import {
  filterCatalogEntries,
  isCatalogFilterSelectionActive,
} from "../_lib/catalog-filters";
import type {
  CatalogFilterOptionsResult,
  CatalogGroupNamesResult,
} from "../_lib/catalog-loader";
import {
  buildCatalogMonthViewModel,
  selectDayOccurrences,
  selectEventLevelFallback,
} from "../_lib/calendar-view-model";
import { catalogMonthHref } from "../_lib/catalog-links";
import { MonthCalendar } from "./MonthCalendar";
import { SelectedDayList } from "./SelectedDayList";
import {
  ClassificationFilterSheet,
  ClassificationFilterSummaryRow,
  ClassificationFilterZeroState,
  UnavailableClassificationFilterButton,
  filterSummaryLabel,
  usePersistedClassificationFilter,
} from "../../_components/ClassificationFilter";

const FILTER_STORAGE_KEY = "stage-tracker:catalog-filter:v1";

// `filterSummaryLabel` の既存の import 先（テスト）を保つための re-export。
export { filterSummaryLabel } from "../../_components/ClassificationFilter";

export interface CatalogViewProps {
  readonly month: TokyoYearMonth;
  readonly today: TokyoCalendarDate;
  /** `null` = 月ランディング（未選択）。Filter semantics: Spec 011。 */
  readonly selectedDate: TokyoCalendarDate | null;
  readonly eventsState: BlockState<readonly EventCatalogEntry[]>;
  readonly filterOptionsResult: CatalogFilterOptionsResult;
  /** `page.tsx`'s `loadCatalogEntryGroupNames` - genre に一切スコープせず
   * `eventsState`が実際に持つ `classification.groupIds` から直接解決した
   * もの（codex review 指摘の修正: facet 非対象 genre の group が
   * `filterOptionsResult` 経由では欠落する問題）。読み取り失敗時は
   * `filterOptionsResult` と同じく `ok: false` を返し、空 Map へ潰さない
   * （codex review 指摘: 「group なし」と読み取り失敗の区別）。 */
  readonly groupNamesResult: CatalogGroupNamesResult;
}

/**
 * `/catalog`'s presentational + interactive layer. Catalog lifecycle semantics
 * follow Spec 005 and filter semantics follow Spec 011. Exact presentation,
 * layout, and Sheet behavior are owned by this runtime component. A Client Component because filter
 * selection is held client-local and persisted to `localStorage`. Spec 011
 * owns the browser-local persistence semantics; this component owns the
 * storage and React-state mechanics.
 *
 * Renders the month calendar grid (`MonthCalendar`) + selected-day list
 * (`SelectedDayList`) - this Task's confirmed-gap fix, replacing this
 * component's previous flat `<ul>` of every event in the raw range. Legacy's
 * own legacy `CatalogView.tsx` is historical comparison material and never renders such a flat landing list
 * either: full per-event detail (genre/group/venue/cancellation badges) is
 * reached by selecting a day, exactly mirrored here - see this Task's report
 * for why the flat list is removed rather than kept alongside the calendar.
 *
 * The filter controls use the shared Sheet consumer. The applied/draft distinction and
 * localStorage persistence are kept in this consumer because they are
 * Catalog-specific lifecycle state, while the Sheet owns modal presentation,
 * dismiss, focus containment, and focus return.
 */
export function CatalogView({
  month,
  today,
  selectedDate,
  eventsState,
  filterOptionsResult,
  groupNamesResult,
}: CatalogViewProps) {
  // 保存・hydration の扱いは `usePersistedClassificationFilter` が持つ
  // （`/tickets`・ホームの申し込み期限と共通、Issue #1140）。
  const {
    applied,
    apply: applyFilter,
    reset: resetFilter,
  } = usePersistedClassificationFilter(FILTER_STORAGE_KEY);

  const filteredEntries = useMemo(() => {
    const rawEntries =
      eventsState.variant === "populated" ? eventsState.data : [];
    if (!filterOptionsResult.ok) {
      return rawEntries;
    }
    return filterCatalogEntries(
      rawEntries,
      applied,
      filterOptionsResult.options,
    );
  }, [eventsState, applied, filterOptionsResult]);

  // event id -> classification, for MonthCalendar/SelectedDayList's badges -
  // derived from the same `filteredEntries` every rendered surface shares,
  // so a filtered-out event's classification never leaks into a still-visible
  // one's lookup.
  const classificationByEventId = useMemo(
    () =>
      new Map<string, EventClassification>(
        filteredEntries.map((entry) => [entry.event.id, entry.classification]),
      ),
    [filteredEntries],
  );

  // group id -> displayName は `page.tsx` から prop で渡される
  // (`loadCatalogEntryGroupNames` - genre facet の有無に依存しない解決に
  // codex review 指摘で変更済み)。

  const viewModel = useMemo(
    () => buildCatalogMonthViewModel(month, filteredEntries),
    [month, filteredEntries],
  );

  // `empty`（raw range に Event が0件）は legacy と同じく「一覧は正常に
  // 空」という正当な状態として扱い、`unavailable`/`error` とは区別する
  // （codex/ChatGPT review 指摘: 従来は3つとも同じ StatePanel-only 分岐へ
  // 潰しており、空月ではカレンダー自体・絞り込みUI・選択日一覧まで消えて
  // いた。legacy の `CatalogView.tsx` は `isEmptyRange` を「カレンダーは
  // 描画するが月レベルの空メッセージを追加する」フラグとしてのみ使う -
  // Historical M8 comparison の「A failed catalog read leaves nothing to filter」
  // コメント参照）。
  const isRawEmpty = eventsState.variant === "empty";
  // legacy の `isFilteredZero` 定義そのまま: raw range が既に空の場合は
  // （上の月レベル空メッセージと二重にならないよう）除外し、絞り込みが
  // 実際に適用されている場合のみ「条件に合うイベントがありません」を出す。
  const isFilteredZero =
    !isRawEmpty &&
    isCatalogFilterSelectionActive(applied) &&
    filteredEntries.length === 0;
  const filterActive = isCatalogFilterSelectionActive(applied);
  const filterSummary = filterOptionsResult.ok
    ? filterSummaryLabel(applied, filterOptionsResult.options)
    : null;

  return (
    <div className="flex flex-col gap-section">
      <div className="flex min-h-11 items-start justify-between gap-sm">
        <PageHeading className="min-w-0 flex-1">イベント</PageHeading>
        {filterOptionsResult.ok ? (
          <ClassificationFilterSheet
            options={filterOptionsResult.options}
            applied={applied}
            onApply={applyFilter}
            description="イベントの表示条件を選択します。"
          />
        ) : (
          <UnavailableClassificationFilterButton />
        )}
      </div>

      {filterActive && filterSummary !== null ? (
        <ClassificationFilterSummaryRow
          summary={filterSummary}
          onClear={resetFilter}
        />
      ) : null}

      <MonthNavigation
        label={formatMonthJa(month)}
        previousHref={catalogMonthHref(addMonths(month, -1))}
        nextHref={catalogMonthHref(addMonths(month, 1))}
      />

      {eventsState.variant === "unavailable" ||
      eventsState.variant === "error" ? (
        <StatePanel
          variant={eventsState.variant}
          title={
            eventsState.variant === "unavailable"
              ? "カタログを確認できません"
              : "カタログを読み込めませんでした"
          }
          {...(eventsState.variant === "error"
            ? { description: READ_FAILURE_RETRY_HINT_JA }
            : {})}
          action={
            eventsState.variant === "error" ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => window.location.reload()}
              >
                再読み込み
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          {!filterOptionsResult.ok ? (
            <StatePanel
              variant={filterOptionsResult.variant}
              title="絞り込みを利用できません"
              {...(filterOptionsResult.variant === "error"
                ? { description: READ_FAILURE_RETRY_HINT_JA }
                : {})}
            />
          ) : null}

          <MonthCalendar
            viewModel={viewModel}
            selectedDate={selectedDate}
            today={today}
          />

          {isRawEmpty && selectedDate === null ? (
            <StatePanel
              variant="empty"
              title="この月に登録されているイベントはありません"
            />
          ) : null}

          {isFilteredZero ? (
            <ClassificationFilterZeroState
              message="条件に合うイベントがありません"
              onClear={resetFilter}
            />
          ) : null}

          {selectedDate !== null && !isFilteredZero ? (
            <>
              {!groupNamesResult.ok ? (
                <StatePanel
                  variant={groupNamesResult.variant}
                  title="組・グループの表示名を取得できませんでした"
                  {...(groupNamesResult.variant === "error"
                    ? { description: READ_FAILURE_RETRY_HINT_JA }
                    : {})}
                />
              ) : null}
              <SelectedDayList
                date={selectedDate}
                month={month}
                occurrences={selectDayOccurrences(
                  filteredEntries,
                  selectedDate,
                )}
                fallbackEntries={selectEventLevelFallback(
                  filteredEntries,
                  selectedDate,
                )}
                classificationByEventId={classificationByEventId}
                groupNameById={
                  groupNamesResult.ok ? groupNamesResult.byId : new Map()
                }
              />
            </>
          ) : null}
        </>
      )}
    </div>
  );
}
