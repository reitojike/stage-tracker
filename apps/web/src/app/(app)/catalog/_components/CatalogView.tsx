"use client";

import {
  useId,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type {
  EventClassification,
  GroupId,
  TokyoCalendarDate,
} from "@stage-tracker/domain";
import {
  Button,
  Input,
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
  filterCatalogEntriesByKeyword,
  isCatalogFilterSelectionActive,
  sortUpcomingCatalogEntries,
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
import {
  catalogHref,
  catalogMonthHref,
  normalizeCatalogQuery,
  type CatalogMode,
} from "../_lib/catalog-links";
import { MonthCalendar } from "./MonthCalendar";
import { SelectedDayList } from "./SelectedDayList";
import { UpcomingEventList } from "./UpcomingEventList";
import {
  ClassificationFilterSheet,
  ClassificationFilterSummaryRow,
  UnavailableClassificationFilterButton,
  filterSummaryLabel,
  usePersistedClassificationFilter,
} from "../../_components/ClassificationFilter";

const FILTER_STORAGE_KEY = "stage-tracker:catalog-filter:v1";

// `filterSummaryLabel` の既存の import 先（テスト）を保つための re-export。
export { filterSummaryLabel } from "../../_components/ClassificationFilter";

export interface CatalogViewProps {
  /** 表示種別。既定は `"calendar"`（月カレンダー）、`"list"` は今後の公演一覧。 */
  readonly mode?: CatalogMode;
  /** URL クエリ `?q=...` から正規化されたキーワード検索語。 */
  readonly query?: string;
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

const EMPTY_GROUP_NAMES: ReadonlyMap<GroupId, string> = new Map();

/**
 * `/catalog`'s presentational + interactive layer. Catalog lifecycle semantics
 * follow Spec 005 and filter/mode/search semantics follow Spec 011. Exact
 * presentation, layout, and Sheet behavior are owned by this runtime
 * component. A Client Component because filter selection is held client-local
 * and persisted to `localStorage`, while display mode (`mode`) and keyword
 * search (`q`) are driven by URL query parameters so reload and link sharing
 * reproduce the same state.
 *
 * The filter controls use the shared ClassificationFilter component
 * (Issue #1140), which owns the Sheet presentation, the applied/draft
 * distinction, and the browser-local persistence mechanics; this component
 * passes its own storage key and filter options.
 */
export function CatalogView({
  mode = "calendar",
  query = "",
  month,
  today,
  selectedDate,
  eventsState,
  filterOptionsResult,
  groupNamesResult,
}: CatalogViewProps) {
  const router = useRouter();
  const searchInputId = useId();
  const normalizedQuery = normalizeCatalogQuery(query);
  const [searchInput, setSearchInput] = useState(normalizedQuery);
  const [syncedQuery, setSyncedQuery] = useState(normalizedQuery);
  if (syncedQuery !== normalizedQuery) {
    setSyncedQuery(normalizedQuery);
    setSearchInput(normalizedQuery);
  }
  // 保存・hydration の扱いは `usePersistedClassificationFilter` が持つ
  // （`/tickets`・ホームの申し込み期限と共通、Issue #1140）。
  const {
    applied,
    apply: applyFilter,
    reset: resetFilter,
  } = usePersistedClassificationFilter(FILTER_STORAGE_KEY);

  const groupNameById = groupNamesResult.ok
    ? groupNamesResult.byId
    : EMPTY_GROUP_NAMES;

  const filteredEntries = useMemo(() => {
    const rawEntries =
      eventsState.variant === "populated" ? eventsState.data : [];
    const byClassification = filterOptionsResult.ok
      ? filterCatalogEntries(rawEntries, applied, filterOptionsResult.options)
      : rawEntries;
    return filterCatalogEntriesByKeyword(
      byClassification,
      normalizedQuery,
      groupNameById,
    );
  }, [
    eventsState,
    applied,
    filterOptionsResult,
    normalizedQuery,
    groupNameById,
  ]);

  const sortedUpcomingEntries = useMemo(
    () => (mode === "list" ? sortUpcomingCatalogEntries(filteredEntries) : []),
    [mode, filteredEntries],
  );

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

  function clearSearch() {
    setSearchInput("");
    if (normalizedQuery.length > 0) {
      router.push(
        catalogHref({
          mode,
          month,
          date: selectedDate,
          query: "",
        }),
      );
    }
  }

  function resetAllConditions() {
    if (filterActive) {
      resetFilter();
    }
    if (queryActive) {
      clearSearch();
    }
  }

  function handleSearchSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextQuery = normalizeCatalogQuery(searchInput);
    // カレンダー表示（検索未適用）から初めてキーワード検索を実行したときは
    // 開催月が分からない公演も1回の検索で見つけられるよう「一覧」へ切り替える。
    // 既にカレンダー表示で検索語を編集している場合や検索解除時は現在の表示を維持する。
    const nextMode: CatalogMode =
      mode === "calendar" &&
      normalizedQuery.length === 0 &&
      nextQuery.length > 0
        ? "list"
        : mode;
    router.push(
      catalogHref({
        mode: nextMode,
        month,
        date: nextMode === "calendar" ? selectedDate : null,
        query: nextQuery,
      }),
    );
  }

  // `empty`（raw range に Event が0件）は legacy と同じく「一覧は正常に
  // 空」という正当な状態として扱い、`unavailable`/`error` とは区別する
  // （codex/ChatGPT review 指摘: 従来は3つとも同じ StatePanel-only 分岐へ
  // 潰しており、空月ではカレンダー自体・絞り込みUI・選択日一覧まで消えて
  // いた。legacy の `CatalogView.tsx` は `isEmptyRange` を「カレンダーは
  // 描画するが月レベルの空メッセージを追加する」フラグとしてのみ使う -
  // Historical M8 comparison の「A failed catalog read leaves nothing to filter」
  // コメント参照）。
  const isRawEmpty = eventsState.variant === "empty";
  const filterActive = isCatalogFilterSelectionActive(applied);
  const queryActive = normalizedQuery.length > 0;
  const isFilteredZero =
    !isRawEmpty &&
    (filterActive || queryActive) &&
    filteredEntries.length === 0;
  const filterSummary = filterOptionsResult.ok
    ? filterSummaryLabel(applied, filterOptionsResult.options)
    : null;

  const isEventsFailed =
    eventsState.variant === "unavailable" || eventsState.variant === "error";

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

      <nav
        aria-label="表示の切り替え"
        className="grid grid-cols-2 border-b border-border"
      >
        <Link
          href={catalogHref({
            mode: "calendar",
            month,
            query: normalizedQuery,
          })}
          aria-current={mode === "calendar" ? "page" : undefined}
          className={`flex min-h-11 items-center justify-center text-body-sm outline-none focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-ring/50 ${
            mode === "calendar"
              ? "font-bold text-foreground shadow-[inset_0_-3px_0_var(--primary)]"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          カレンダー
        </Link>
        <Link
          href={catalogHref({ mode: "list", query: normalizedQuery })}
          aria-current={mode === "list" ? "page" : undefined}
          className={`flex min-h-11 items-center justify-center text-body-sm outline-none focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-ring/50 ${
            mode === "list"
              ? "font-bold text-foreground shadow-[inset_0_-3px_0_var(--primary)]"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          一覧
        </Link>
      </nav>

      <form
        role="search"
        aria-label="公演のキーワード検索"
        onSubmit={handleSearchSubmit}
        className="flex items-center gap-xs"
      >
        <label htmlFor={searchInputId} className="sr-only">
          公演名・会場・グループで検索
        </label>
        <Input
          id={searchInputId}
          type="search"
          name="q"
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          placeholder="公演名・会場・グループで検索"
          className="min-h-11 bg-card"
        />
        {searchInput.length > 0 || queryActive ? (
          <Button
            type="button"
            variant="ghost"
            className="min-h-11 shrink-0"
            onClick={clearSearch}
          >
            クリア
          </Button>
        ) : null}
        <Button type="submit" variant="secondary" className="min-h-11 shrink-0">
          検索
        </Button>
      </form>

      {filterActive && filterSummary !== null ? (
        <ClassificationFilterSummaryRow
          summary={filterSummary}
          onClear={resetFilter}
        />
      ) : null}

      {mode === "calendar" ? (
        <MonthNavigation
          label={formatMonthJa(month)}
          previousHref={catalogMonthHref(addMonths(month, -1), normalizedQuery)}
          nextHref={catalogMonthHref(addMonths(month, 1), normalizedQuery)}
        />
      ) : null}

      {isEventsFailed ? (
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
      ) : mode === "list" ? (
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

          {!groupNamesResult.ok ? (
            <StatePanel
              variant={groupNamesResult.variant}
              title="組・グループの表示名を取得できませんでした"
              {...(groupNamesResult.variant === "error"
                ? { description: READ_FAILURE_RETRY_HINT_JA }
                : {})}
            />
          ) : null}

          {isRawEmpty ? (
            <StatePanel variant="empty" title="今後のイベントはありません" />
          ) : isFilteredZero ? (
            <div className="flex flex-col items-start gap-sm">
              <p className="text-body-sm text-muted-foreground">
                条件に合うイベントがありません
              </p>
              <Button
                type="button"
                variant="secondary"
                onClick={resetAllConditions}
              >
                {filterActive ? "条件を解除する" : "検索をクリア"}
              </Button>
            </div>
          ) : (
            <UpcomingEventList
              entries={sortedUpcomingEntries}
              groupNameById={groupNameById}
              query={normalizedQuery}
            />
          )}
        </>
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

          {!groupNamesResult.ok && queryActive ? (
            <StatePanel
              variant={groupNamesResult.variant}
              title="組・グループの表示名を取得できませんでした"
              {...(groupNamesResult.variant === "error"
                ? { description: READ_FAILURE_RETRY_HINT_JA }
                : {})}
            />
          ) : null}

          <MonthCalendar
            viewModel={viewModel}
            selectedDate={selectedDate}
            today={today}
            query={normalizedQuery}
          />

          {isRawEmpty && selectedDate === null ? (
            <StatePanel
              variant="empty"
              title="この月に登録されているイベントはありません"
            />
          ) : null}

          {isFilteredZero ? (
            <div className="flex flex-col items-start gap-sm">
              <p className="text-body-sm text-muted-foreground">
                条件に合うイベントがありません
              </p>
              <Button
                type="button"
                variant="secondary"
                onClick={resetAllConditions}
              >
                {filterActive ? "条件を解除する" : "検索をクリア"}
              </Button>
            </div>
          ) : null}

          {selectedDate !== null && !isFilteredZero ? (
            <>
              {!groupNamesResult.ok && !queryActive ? (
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
                groupNameById={groupNameById}
                query={normalizedQuery}
              />
            </>
          ) : null}
        </>
      )}
    </div>
  );
}
