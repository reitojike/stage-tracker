"use client";

import { useState, useSyncExternalStore } from "react";
import { groupIdSchema } from "@stage-tracker/domain";
import {
  Button,
  Checkbox,
  ClearFilterButton,
  FilterButton,
  RadioChip,
  RadioGroup,
} from "@stage-tracker/ui";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@stage-tracker/ui/components/sheet";
import { z } from "zod";
import {
  DEFAULT_CATALOG_FILTER_SELECTION,
  activeFacetForGenre,
  activeKnownSelection,
  isCatalogFilterSelectionActive,
  type CatalogFilterOptions,
  type CatalogFilterSelection,
} from "../catalog/_lib/catalog-filters";

/**
 * Spec 011 の分類絞り込みの画面部品。`/catalog`、`/tickets`、ホームの
 * 申し込み期限が同じ選択肢・同じ意味づけ（`../catalog/_lib/catalog-filters.ts`）
 * で絞り込めるよう、Sheet・選択パネル・要約行・browser-local な保存の
 * 仕組みをここに1つだけ置く（Issue #1140）。どの一覧を絞り込むか、0件時の
 * 文言、保存キーは各画面が持つ。
 */

/**
 * The current Spec 011 classification identity has three Gate-A examples;
 * this is not a permanent closed world. This implementation shows those
 * known three choices -
 * 将来 genre が increaseした場合は `options.genres`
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

const storedCatalogFilterSelectionSchema = z.object({
  genreKey: z.string().nullable(),
  groupIds: z.array(groupIdSchema),
  venues: z.array(z.string()),
});

function readStoredSelection(
  storageKey: string,
): CatalogFilterSelection | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(storageKey);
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

function storeSelection(
  storageKey: string,
  selection: CatalogFilterSelection,
): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(selection));
  } catch {
    // localStorage が使えない環境（プライベートブラウジングの容量制限等）
    // では黙って諦める - フィルタは client-local な利便性機能であり、
    // 永続化できないことを画面のエラーにはしない。
  }
}

/**
 * `useSyncExternalStore` の client snapshot。React は render のたびに
 * `getSnapshot` を呼ぶため、保存値が変わっていないのに毎回新しい object を
 * 返すと無限ループとして扱われる。保存キーごとに raw 文字列をキーに cache
 * して同一参照を返す。
 */
const snapshotCache = new Map<
  string,
  { readonly raw: string | null; readonly selection: CatalogFilterSelection }
>();

function getStoredSelectionSnapshot(
  storageKey: string,
): CatalogFilterSelection {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(storageKey);
  } catch {
    raw = null;
  }
  const cached = snapshotCache.get(storageKey);
  if (cached !== undefined && cached.raw === raw) {
    return cached.selection;
  }
  const selection =
    readStoredSelection(storageKey) ?? DEFAULT_CATALOG_FILTER_SELECTION;
  snapshotCache.set(storageKey, { raw, selection });
  return selection;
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
  // 他タブでの変更のみを購読する。同一タブの変更は apply/reset を呼ぶ側が
  // そのまま state を更新するので、ここで再通知する必要はない。
  window.addEventListener("storage", onStoreChange);
  return () => {
    window.removeEventListener("storage", onStoreChange);
  };
}

export interface PersistedClassificationFilter {
  readonly applied: CatalogFilterSelection;
  readonly apply: (selection: CatalogFilterSelection) => void;
  readonly reset: () => void;
}

/**
 * 適用中の絞り込み条件を browser-local に保存して読む（Spec 011 CF-012）。
 *
 * 保存済みの条件は `useSyncExternalStore` で読む。lazy な `useState` で
 * `localStorage` を読むと、server pass（`window` 無し -> default）と client の
 * 初回 render pass（`window` 有り -> 保存値）で結果が変わり、保存値を持つ
 * 再訪ユーザーに hydration mismatch が起きる。`useSyncExternalStore` は
 * hydration 中は server snapshot を使い、完了後に client snapshot へ切り替える
 * ので、この不一致が構造的に起きない。
 */
export function usePersistedClassificationFilter(
  storageKey: string,
): PersistedClassificationFilter {
  const storedSelection = useSyncExternalStore(
    subscribeStoredSelection,
    () => getStoredSelectionSnapshot(storageKey),
    getServerStoredSelectionSnapshot,
  );
  // ユーザーがこの画面で操作するまでは保存値（hydration 前は default）を使う。
  // null = 「まだこの画面で操作していない」。
  const [userApplied, setUserApplied] = useState<CatalogFilterSelection | null>(
    null,
  );

  function apply(selection: CatalogFilterSelection) {
    setUserApplied(selection);
    storeSelection(storageKey, selection);
  }

  return {
    applied: userApplied ?? storedSelection,
    apply,
    reset: () => apply(DEFAULT_CATALOG_FILTER_SELECTION),
  };
}

/**
 * 絞り込みボタンと、条件を選ぶ下からの Sheet。開くたびに適用中の条件から
 * 下書きを始め、閉じた下書きは保持しない（「この条件で絞り込む」でだけ
 * 適用される）。Sheet は modal 表示・dismiss・focus の閉じ込めと復帰を持つ。
 */
export function ClassificationFilterSheet({
  options,
  applied,
  onApply,
  description,
}: {
  readonly options: CatalogFilterOptions;
  readonly applied: CatalogFilterSelection;
  readonly onApply: (selection: CatalogFilterSelection) => void;
  /** Sheet の sr-only 説明文（画面ごとの対象名を含む）。 */
  readonly description: string;
}) {
  const [open, setOpen] = useState(false);
  const [userDraft, setUserDraft] = useState<CatalogFilterSelection | null>(
    null,
  );
  const draft = userDraft ?? applied;
  const active = isCatalogFilterSelectionActive(applied);

  function handleOpenChange(nextOpen: boolean) {
    // Every opening starts a new editing session from the current applied
    // value. A draft abandoned by dismiss is deliberately not retained.
    setUserDraft(nextOpen ? applied : null);
    setOpen(nextOpen);
  }

  function applyDraft() {
    onApply(draft);
    setUserDraft(null);
    setOpen(false);
  }

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetTrigger
        render={
          <FilterButton
            type="button"
            active={active}
            aria-label={active ? "絞り込み（適用中）" : "絞り込み"}
            aria-haspopup="dialog"
          />
        }
      />
      <SheetContent side="bottom">
        <SheetHeader>
          <SheetTitle>絞り込み</SheetTitle>
          <SheetDescription className="sr-only">{description}</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-md py-sm">
          <FilterPanel
            options={options}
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
  );
}

/** 絞り込みの選択肢を読めなかったときの、押せない絞り込みボタン。 */
export function UnavailableClassificationFilterButton() {
  return (
    <FilterButton type="button" aria-label="絞り込み（利用不可）" disabled />
  );
}

/** 適用中の条件の要約と、その場で解除するボタン。 */
export function ClassificationFilterSummaryRow({
  summary,
  onClear,
}: {
  readonly summary: string;
  readonly onClear: () => void;
}) {
  return (
    <div className="flex min-h-11 items-center gap-sm border-y border-border">
      <p className="min-w-0 flex-1 truncate text-body-sm text-foreground">
        絞り込み中: <span className="font-semibold">{summary}</span>
      </p>
      <ClearFilterButton
        type="button"
        aria-label="絞り込みを解除"
        onClick={onClear}
      />
    </div>
  );
}

/** 絞り込みの結果が0件のときの表示と、条件を解除する導線。 */
export function ClassificationFilterZeroState({
  message,
  onClear,
}: {
  readonly message: string;
  readonly onClear: () => void;
}) {
  return (
    <div className="flex flex-col items-start gap-sm">
      <p className="text-body-sm text-muted-foreground">{message}</p>
      <Button type="button" variant="secondary" onClick={onClear}>
        条件を解除する
      </Button>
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
