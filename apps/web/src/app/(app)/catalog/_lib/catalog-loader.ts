import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/data/database.types";
import type { Group, GroupId, TokyoCalendarDate } from "@stage-tracker/domain";
import {
  listCatalogGenres,
  listCatalogGroups,
  listCatalogVenues,
  listEventCatalogInRange,
  listGroupsByIds,
  listUpcomingEventCatalog,
  toReadErrorVariant,
  type EventCatalogEntry,
  type TokyoCalendarDateRange,
} from "@/lib/data";
import { classifyBlock1, type BlockState } from "@/app/_lib/read-state";
import {
  activeFacetForGenre,
  type CatalogFilterOptions,
} from "./catalog-filters";

/**
 * `/catalog`'s data layer. Event/catalog semantics follow Specs 005 and 011;
 * read classification and loader mechanics remain in this module.
 *
 * 2 independent things are loaded, matching this runtime's distinction
 * between "list read failure blocks everything" (the events list) and
 * "filter read failure only degrades the filter UI, the list still renders"
 * (the genre/group/venue option chain) - these are 2 separate exported
 * loaders for exactly that reason, never combined into one `BlockState`.
 */

export async function loadCatalogEvents(
  supabase: SupabaseClient<Database>,
  range: TokyoCalendarDateRange,
): Promise<BlockState<readonly EventCatalogEntry[]>> {
  const result = await listEventCatalogInRange(supabase, range);
  return classifyBlock1(
    result,
    (entries) => entries,
    (entries) => entries.length === 0,
  );
}

export async function loadCatalogUpcomingEvents(
  supabase: SupabaseClient<Database>,
  today: TokyoCalendarDate,
): Promise<BlockState<readonly EventCatalogEntry[]>> {
  const result = await listUpcomingEventCatalog(supabase, today);
  return classifyBlock1(
    result,
    (entries) => entries,
    (entries) => entries.length === 0,
  );
}

export interface CatalogGroupNamesFailure {
  readonly ok: false;
  readonly variant: "unavailable" | "error";
}

export type CatalogGroupNamesResult =
  | { readonly ok: true; readonly byId: ReadonlyMap<GroupId, string> }
  | CatalogGroupNamesFailure;

/**
 * カード上の group バッジ表示専用の読み取り（codex review 指摘、M8 分類2
 * 修正）。`loadCatalogFilterOptions` の `groupsByGenreKey` は facet が
 * active な genre（宝塚/アイドル）にしかスコープしないため、venue facet の
 * genre（歌舞伎）に属す Event が group を持っていても解決できない。ここでは
 * 実際にロード済みの `entries` から `classification.groupIds` を集め、
 * genre に一切スコープせず `listGroupsByIds` で直接引く。
 *
 * 読み取り失敗を空 Map へ潰さず `loadCatalogFilterOptions` と同じ
 * `ok: false` variant を返す（codex review 指摘: 空 Map へ潰すと、実際には
 * group が関連付いている Event でも通信/権限エラー時に badge が黙って
 * 消え、「group なし」と読み取り失敗を呼び出し元が区別できなくなる -
 * `docs/ux-ui.md`「読み込み失敗をデータなしにしない」）。
 */
export async function loadCatalogEntryGroupNames(
  supabase: SupabaseClient<Database>,
  entries: readonly EventCatalogEntry[],
): Promise<CatalogGroupNamesResult> {
  const ids = [
    ...new Set(entries.flatMap((entry) => entry.classification.groupIds)),
  ];
  const result = await listGroupsByIds(supabase, ids);
  if (!result.ok) {
    return { ok: false, variant: toReadErrorVariant(result.error.kind) };
  }
  return {
    ok: true,
    byId: new Map(result.value.map((group) => [group.id, group.displayName])),
  };
}

export interface CatalogFilterOptionsFailure {
  readonly ok: false;
  readonly variant: "unavailable" | "error";
}

export type CatalogFilterOptionsResult =
  | { readonly ok: true; readonly options: CatalogFilterOptions }
  | CatalogFilterOptionsFailure;

/**
 * "フィルタ機能自体が利用不能" is a runtime state owned here -
 * unlike `BlockState`, this has no `empty` variant: 0 known genres/groups/
 * venues just means the filter UI has nothing to offer, which is not a
 * an empty lookup table is not classified as a failure by this loader.
 * `ok: false` covers exactly the 2 real failure kinds
 * (`unavailable`/`error`), using `@/lib/data`'s `toReadErrorVariant` (the
 * single canonical failure-kind mapping, PR #381 review finding 3) - kept
 * independent from `BlockState<T>` since this type deliberately excludes
 * `empty`/`populated`, so reusing `BlockState<T>` directly would let a
 * caller mistakenly branch on an `empty` case that can never occur here.
 *
 * Deliberately has no `message` (PR #381 review finding 2): the raw
 * PostgREST/network detail never leaves `@/lib/data`'s read boundary in the
 * first place (`readError()` no longer even accepts one), and the screen
 * (`CatalogView`) owns its own display copy per `variant`.
 *
 * group/venue はそれぞれの genre にスコープして読む（M8 で確定した v2 の
 * 不具合の修正、`catalog-filters.ts`「CatalogFilterOptions」参照）。genre
 * 一覧を先に読み、`activeFacetForGenre` が返す facet（宝塚/アイドル=group、
 * 歌舞伎=venue）に応じて genre ごとに 1 回だけ group か venue のどちらかを
 * 読む。facet を持たない genre は追加の読み取りを発生させない。
 */
export async function loadCatalogFilterOptions(
  supabase: SupabaseClient<Database>,
): Promise<CatalogFilterOptionsResult> {
  const genresResult = await listCatalogGenres(supabase);
  if (!genresResult.ok) {
    return { ok: false, variant: toReadErrorVariant(genresResult.error.kind) };
  }
  const genres = genresResult.value;

  const facetResults = await Promise.all(
    genres.map(async (genre) => {
      const facet = activeFacetForGenre(genre.key);
      if (facet === "group") {
        return {
          genre,
          kind: "group" as const,
          result: await listCatalogGroups(supabase, genre.id),
        };
      }
      if (facet === "venue") {
        return {
          genre,
          kind: "venue" as const,
          result: await listCatalogVenues(supabase, genre.id),
        };
      }
      return { genre, kind: null };
    }),
  );

  const groupsByGenreKey: Record<string, Group[]> = {};
  const venuesByGenreKey: Record<string, string[]> = {};
  for (const facetResult of facetResults) {
    if (facetResult.kind === null) {
      continue;
    }
    if (!facetResult.result.ok) {
      return {
        ok: false,
        variant: toReadErrorVariant(facetResult.result.error.kind),
      };
    }
    if (facetResult.kind === "group") {
      groupsByGenreKey[facetResult.genre.key] = [...facetResult.result.value];
    } else {
      venuesByGenreKey[facetResult.genre.key] = [...facetResult.result.value];
    }
  }

  return {
    ok: true,
    options: { genres, groupsByGenreKey, venuesByGenreKey },
  };
}
