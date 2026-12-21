"use client";

import {
  useId,
  useMemo,
  useState,
  useSyncExternalStore,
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
  Checkbox,
  ClearFilterButton,
  FilterButton,
  Input,
  MonthNavigation,
  PageHeading,
  RadioChip,
  RadioGroup,
  StatePanel,
} from "@stage-tracker/ui";
import { groupIdSchema } from "@stage-tracker/domain";
import { z } from "zod";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@stage-tracker/ui/components/sheet";
import type { EventCatalogEntry } from "@/lib/data";
import { addMonths, type TokyoYearMonth } from "@/app/_lib/calendar-grid";
import { formatMonthJa } from "@/app/_lib/format";
import {
  READ_FAILURE_RETRY_HINT_JA,
  type BlockState,
} from "@/app/_lib/read-state";
import {
  DEFAULT_CATALOG_FILTER_SELECTION,
  activeKnownSelection,
  activeFacetForGenre,
  filterCatalogEntries,
  filterCatalogEntriesByKeyword,
  isCatalogFilterSelectionActive,
  sortUpcomingCatalogEntries,
  type CatalogFilterOptions,
  type CatalogFilterSelection,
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

const FILTER_STORAGE_KEY = "stage-tracker:catalog-filter:v1";

const storedCatalogFilterSelectionSchema = z.object({
  genreKey: z.string().nullable(),
  groupIds: z.array(groupIdSchema),
  venues: z.array(z.string()),
});

/**
 * The current Spec 011 classification identity has three Gate-A examples;
 * this is not a permanent closed world. This implementation shows those
 * known three choices -
 * 将来 genre が increaseした場合は `filterOptionsResult.options.genres`
 * （catalog全体の known values defined by Spec 011's option-universe semantics）を
 * そのまま列挙する形に変えられる。ここでは genre の表示順・ラベルを
 * 固定するために、読み込んだ genre 行のうち Gate A の3件のみ使う。
 */
const GENRE_LABELS_JA: Readonly<Record<string, string>> = {
  takarazuka: "宝塚",
  kabuki: "歌舞伎",
  idol: "アイドル",
};

export function filterSummaryLabel(
  selection: CatalogFilterSelection,
  options: CatalogFilterOptions,
): string | null {
  if (selection.genreKey === null) {
    return null;
  }
  const parts = [GENRE_LABELS_JA[selection.genreKey] ?? selection.genreKey];
  const facet = activeFacetForGenre(selection.genreKey);
  if (facet === "group") {
    const groups = options.groupsByGenreKey[selection.genreKey] ?? [];
    const active = activeKnownSelection(
      selection.groupIds,
      groups.map((group) => group.id),
    );
    if (active.isActive) {
      parts.push(
        ...active.ids.map(
          (id) => groups.find((group) => group.id === id)?.displayName ?? id,
        ),
      );
    }
  }
  if (facet === "venue") {
    const venues = options.venuesByGenreKey[selection.genreKey] ?? [];
    const active = activeKnownSelection(selection.venues, venues);
    if (active.isActive) {
      parts.push(...active.ids);
    }
  }
  return parts.join(" / ");
}

function readStoredSelection(): CatalogFilterSelection | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(FILTER_STORAGE_KEY);
    if (raw === null) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    const selection = storedCatalogFilterSelectionSchema.safeParse(parsed);
    return selection.success ? selection.data : null;
  } catch {
    return null;
  }
}

function storeSelection(selection: CatalogFilterSelection): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(FILTER_STORAGE_KEY, JSON.stringify(selection));
  } catch {
    // localStorage が使えない環境（プライベートブラウジングの容量制限等）
    // では黙って諦める - フィルタは client-local な利便性機能であり、
    // 永続化できないことを画面のエラーにはしない。
  }
}

/**
 * `useSyncExternalStore` の client snapshot。React は render のたびに
 * `getSnapshot` を呼ぶため、保存値が変わっていないのに毎回新しい object を
 * 返すと無限ループとして扱われる。raw 文字列をキーに cache して同一参照を返す。
 */
let cachedRaw: string | null | undefined;
let cachedSelection: CatalogFilterSelection = DEFAULT_CATALOG_FILTER_SELECTION;

function getStoredSelectionSnapshot(): CatalogFilterSelection {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(FILTER_STORAGE_KEY);
  } catch {
    raw = null;
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cachedSelection = readStoredSelection() ?? DEFAULT_CATALOG_FILTER_SELECTION;
  }
  return cachedSelection;
}

/**
 * server snapshot。React は hydration の初回 render でも**こちら**を使い、
 * hydration 完了後に `getStoredSelectionSnapshot` へ切り替える。これが
 * `useSyncExternalStore` を使う理由そのもので、初回 client render は必ず
 * server render と一致する。
 */
function getServerStoredSelectionSnapshot(): CatalogFilterSelection {
  return DEFAULT_CATALOG_FILTER_SELECTION;
}

function subscribeStoredSelection(onStoreChange: () => void): () => void {
  // 他タブでの変更のみを購読する。同一タブの変更は storeSelection を呼ぶ側が
  // そのまま state を更新するので、ここで再通知する必要はない。
  window.addEventListener("storage", onStoreChange);
  return () => {
    window.removeEventListener("storage", onStoreChange);
  };
}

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
 * The filter controls use the shared Sheet consumer. The applied/draft distinction and
 * localStorage persistence are kept in this consumer because they are
 * Catalog-specific lifecycle state, while the Sheet owns modal presentation,
 * dismiss, focus containment, and focus return.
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
  // 保存済みフィルタは `useSyncExternalStore` で読む。以前は lazy な
  // `useState(() => readStoredSelection() ?? ...)` だったが、これは server
  // pass（`window` 無し -> default）と client の**初回** render pass
  // （`window` 有り -> 保存値）で結果が変わる。初回 client render は
  // hydration そのもので effect より前に走るため、保存値を持つ再訪ユーザーには
  // 1 フレームの見た目調整ではなく本当の hydration mismatch が起きていた
  // （React が server/client の markup 不一致を検出して subtree を作り直す）。
  //
  // `useSyncExternalStore` は hydration 中は server snapshot を使い、完了後に
  // client snapshot へ切り替えるので、この不一致が構造的に起きない。
  // effect 内での同期 setState（cascading render を招く）も避けられる。
  const storedSelection = useSyncExternalStore(
    subscribeStoredSelection,
    getStoredSelectionSnapshot,
    getServerStoredSelectionSnapshot,
  );

  // ユーザーがこの画面で操作するまでは保存値（hydration 前は default）を使う。
  // null = 「まだこの画面で操作していない」。
  const [userApplied, setUserApplied] = useState<CatalogFilterSelection | null>(
    null,
  );
  const [userDraft, setUserDraft] = useState<CatalogFilterSelection | null>(
    null,
  );
  const applied = userApplied ?? storedSelection;
  const draft = userDraft ?? applied;
  const [sheetOpen, setSheetOpen] = useState(false);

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

  function handleSheetOpenChange(nextOpen: boolean) {
    if (nextOpen) {
      // Every opening starts a new editing session from the current applied
      // value. A draft abandoned by dismiss is deliberately not retained.
      setUserDraft(applied);
    } else {
      setUserDraft(null);
    }
    setSheetOpen(nextOpen);
  }

  function applyDraft() {
    setUserApplied(draft);
    setUserDraft(null);
    storeSelection(draft);
    setSheetOpen(false);
  }

  function resetFilter() {
    setUserApplied(DEFAULT_CATALOG_FILTER_SELECTION);
    setUserDraft(null);
    storeSelection(DEFAULT_CATALOG_FILTER_SELECTION);
    setSheetOpen(false);
  }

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
          <Sheet open={sheetOpen} onOpenChange={handleSheetOpenChange}>
            <SheetTrigger
              render={
                <FilterButton
                  type="button"
                  active={filterActive}
                  aria-label={filterActive ? "絞り込み（適用中）" : "絞り込み"}
                  aria-haspopup="dialog"
                />
              }
            />
            <SheetContent side="bottom">
              <SheetHeader>
                <SheetTitle>絞り込み</SheetTitle>
                <SheetDescription className="sr-only">
                  イベントの表示条件を選択します。
                </SheetDescription>
              </SheetHeader>
              <div className="min-h-0 flex-1 overflow-y-auto px-md py-sm">
                <FilterPanel
                  options={filterOptionsResult.options}
                  draft={draft}
                  onChange={setUserDraft}
                />
              </div>
              <SheetFooter className="flex-row items-center">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setUserDraft(DEFAULT_CATALOG_FILTER_SELECTION)}
                >
                  条件をクリア
                </Button>
                <Button type="button" className="flex-1" onClick={applyDraft}>
                  この条件で絞り込む
                </Button>
              </SheetFooter>
            </SheetContent>
          </Sheet>
        ) : (
          <FilterButton
            type="button"
            aria-label="絞り込み（利用不可）"
            disabled
          />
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
        <div className="flex min-h-11 items-center gap-sm border-y border-border">
          <p className="min-w-0 flex-1 truncate text-body-sm text-foreground">
            絞り込み中: <span className="font-semibold">{filterSummary}</span>
          </p>
          <ClearFilterButton
            type="button"
            aria-label="絞り込みを解除"
            onClick={resetFilter}
          />
        </div>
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

function FilterPanel({
  options,
  draft,
  onChange,
}: {
  readonly options: CatalogFilterOptions;
  readonly draft: CatalogFilterSelection;
  readonly onChange: (next: CatalogFilterSelection) => void;
}) {
  const facet = activeFacetForGenre(draft.genreKey);
  const knownGenreKeys = Object.keys(GENRE_LABELS_JA).filter((key) =>
    options.genres.some((genre) => genre.key === key),
  );
  const groupOptions =
    draft.genreKey !== null
      ? (options.groupsByGenreKey[draft.genreKey] ?? [])
      : [];
  const venueOptions =
    draft.genreKey !== null
      ? (options.venuesByGenreKey[draft.genreKey] ?? [])
      : [];

  function setGenre(genreKey: string | null) {
    onChange({ genreKey, groupIds: [], venues: [] });
  }

  function toggleGroup(id: CatalogFilterSelection["groupIds"][number]) {
    const has = draft.groupIds.includes(id);
    onChange({
      ...draft,
      groupIds: has
        ? draft.groupIds.filter((existing) => existing !== id)
        : [...draft.groupIds, id],
    });
  }

  function toggleVenue(venue: string) {
    const has = draft.venues.includes(venue);
    onChange({
      ...draft,
      venues: has
        ? draft.venues.filter((existing) => existing !== venue)
        : [...draft.venues, venue],
    });
  }

  return (
    <div className="flex flex-col gap-sm">
      <fieldset className="flex flex-col gap-sm py-sm">
        <legend className="sr-only">ジャンル</legend>
        <RadioGroup
          value={draft.genreKey ?? "all"}
          onValueChange={(value) => setGenre(value === "all" ? null : value)}
        >
          <RadioChip value="all">すべて</RadioChip>
          {knownGenreKeys.map((key) => (
            <RadioChip key={key} value={key}>
              {GENRE_LABELS_JA[key]}
            </RadioChip>
          ))}
        </RadioGroup>
      </fieldset>

      {facet === "group" ? (
        <fieldset className="flex flex-col gap-2xs border-t border-border py-sm">
          <legend className="text-label font-semibold text-foreground">
            {draft.genreKey === "idol" ? "グループ" : "組"}（複数選べます）
          </legend>
          <div className="flex flex-wrap gap-xs">
            {groupOptions.map((group) => (
              <label
                key={group.id}
                className="flex min-h-11 items-center gap-sm text-body-sm"
              >
                <Checkbox
                  checked={draft.groupIds.includes(group.id)}
                  onCheckedChange={() => toggleGroup(group.id)}
                />
                {group.displayName}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}

      {facet === "venue" ? (
        <fieldset className="flex flex-col gap-2xs border-t border-border py-sm">
          <legend className="text-label font-semibold text-foreground">
            会場（複数選べます）
          </legend>
          <div className="flex flex-wrap gap-xs">
            {venueOptions.map((venue) => (
              <label
                key={venue}
                className="flex min-h-11 items-center gap-sm text-body-sm"
              >
                <Checkbox
                  checked={draft.venues.includes(venue)}
                  onCheckedChange={() => toggleVenue(venue)}
                />
                {venue}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
    </div>
  );
}
