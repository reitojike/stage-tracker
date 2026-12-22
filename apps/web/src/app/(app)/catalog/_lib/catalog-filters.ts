import type {
  EventClassification,
  Genre,
  Group,
  GroupId,
} from "@stage-tracker/domain";
import type { EventCatalogEntry } from "@/lib/data";

/**
 * Client-local catalog filter state. Filter semantics belong to
 * `specs/011-catalog-classification-filter/spec.md`; this module owns the
 * client state mechanics. Genre is single-select (including "すべて" = `null`); group/
 * venue are OR-within-facet multi-select. Persisted to `localStorage` by the
 * caller (`../_components/CatalogView.tsx`) - this module is pure and has
 * no I/O of its own.
 */
export interface CatalogFilterSelection {
  readonly genreKey: string | null;
  readonly groupIds: readonly GroupId[];
  readonly venues: readonly string[];
}

export const DEFAULT_CATALOG_FILTER_SELECTION: CatalogFilterSelection = {
  genreKey: null,
  groupIds: [],
  venues: [],
};

/**
 * group/venue options are scoped by genre under Spec 011's classification
 * semantics: a genre's related groups are derived from the groups actually
 * associated with Events of that genre. The genre `key` is the index
 * にする（M8 で確定した v2 の不具合の修正 - 旧実装は genre 非依存の flat
 * list を全 genre で共有しており、例えば宝塚選択時にアイドルの group まで
 * 選択肢に混ざっていた）。
 */
export interface CatalogFilterOptions {
  readonly genres: readonly Genre[];
  readonly groupsByGenreKey: Readonly<Record<string, readonly Group[]>>;
  readonly venuesByGenreKey: Readonly<Record<string, readonly string[]>>;
}

/** The one secondary facet active for a given genre under Spec 011's current
 * facet topology. `null` for "すべて" or a genre this
 * Task's Gate-A facet table does not name. */
export type CatalogFacet = "group" | "venue" | null;

const GENRE_ACTIVE_FACET: Readonly<Record<string, CatalogFacet>> = {
  takarazuka: "group",
  kabuki: "venue",
  idol: "group",
};

export function activeFacetForGenre(genreKey: string | null): CatalogFacet {
  if (genreKey === null) {
    return null;
  }
  return GENRE_ACTIVE_FACET[genreKey] ?? null;
}

/**
 * Selecting every known option in a facet means "don't filter by this facet"
 * (Spec 011's filter-matching semantics treat no selection and all-known
 * selection as no filtering for that facet).
 *
 * `selectedIds` may contain ids that are not in `knownIds` - most commonly a
 * stale `localStorage`-persisted selection saved before the known-option set
 * for this genre existed in its current (genre-scoped) shape (M8 review
 * finding on this same fix: a pre-fix build's flat, genre-independent
 * option list let a user's saved selection carry ids belonging to a
 * *different* genre). Such a stale id must not count as "still actively
 * narrowing this facet" - it can never match a real entry's classification
 * either way, but if left uncorrected it silently inflates the numerator in
 * the "is every known option selected" comparison below, incorrectly
 * treating a real, intentional partial selection (e.g. 2 of this genre's 3
 * known groups) as if every known option were selected (falsely disabling
 * the filter). Only ids that are still known are counted, both for this
 * "is the facet active" decision and for the actual match below.
 */
export function activeKnownSelection(
  selectedIds: readonly string[],
  knownIds: readonly string[],
): { readonly ids: readonly string[]; readonly isActive: boolean } {
  const known = new Set(knownIds);
  const ids = selectedIds.filter((id) => known.has(id));
  return { ids, isActive: ids.length > 0 && ids.length < knownIds.length };
}

/**
 * The minimal shape a row needs to be matched by this filter: the Event's
 * explicit classification and its Event-level venue text. `/catalog`'s
 * `EventCatalogEntry` satisfies it as-is; `/tickets` and home's 申し込み期限
 * build it from each TicketOpportunity's parent Event so the same Spec 011
 * matching applies there without a second implementation.
 */
export interface CatalogFilterSubject {
  readonly event: { readonly venue: string | null };
  readonly classification: Pick<EventClassification, "genre" | "groupIds">;
}

export function matchesCatalogFilter(
  entry: CatalogFilterSubject,
  selection: CatalogFilterSelection,
  options: CatalogFilterOptions,
): boolean {
  if (selection.genreKey !== null) {
    if (
      entry.classification.genre === null ||
      entry.classification.genre.key !== selection.genreKey
    ) {
      return false;
    }
  }

  const facet = activeFacetForGenre(selection.genreKey);

  if (facet === "group" && selection.genreKey !== null) {
    const knownGroupIds = (
      options.groupsByGenreKey[selection.genreKey] ?? []
    ).map((group) => group.id);
    const active = activeKnownSelection(selection.groupIds, knownGroupIds);
    if (active.isActive) {
      const selected = new Set(active.ids);
      if (!entry.classification.groupIds.some((id) => selected.has(id))) {
        return false;
      }
    }
  }

  if (facet === "venue" && selection.genreKey !== null) {
    const knownVenues = options.venuesByGenreKey[selection.genreKey] ?? [];
    const active = activeKnownSelection(selection.venues, knownVenues);
    if (active.isActive) {
      if (
        entry.event.venue === null ||
        !active.ids.includes(entry.event.venue)
      ) {
        return false;
      }
    }
  }

  return true;
}

export function filterCatalogEntries<T extends CatalogFilterSubject>(
  entries: readonly T[],
  selection: CatalogFilterSelection,
  options: CatalogFilterOptions,
): readonly T[] {
  return entries.filter((entry) =>
    matchesCatalogFilter(entry, selection, options),
  );
}

export function isCatalogFilterSelectionActive(
  selection: CatalogFilterSelection,
): boolean {
  return (
    selection.genreKey !== null ||
    selection.groupIds.length > 0 ||
    selection.venues.length > 0
  );
}

function normalizeSearchText(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase("ja");
}

/** Splits a catalog keyword query into normalized AND-matched tokens.
 * Handles ASCII and full-width whitespace as separators. */
export function tokenizeCatalogQuery(query: string): readonly string[] {
  const normalized = normalizeSearchText(query).trim();
  if (normalized.length === 0) {
    return [];
  }
  return normalized.split(/\s+/u).filter((token) => token.length > 0);
}

/**
 * Spec 011 keyword search matching semantics:
 * - Targets event title, nullable event venue, and explicitly associated
 *   group display names (`groupNameById`).
 * - Multiple whitespace-separated tokens are combined with AND; each token
 *   matches if it appears in at least one target field (case- and width-
 *   insensitive via NFKC normalization).
 * - Never infers or mutates classification from text matches.
 */
export function matchesCatalogKeyword(
  entry: EventCatalogEntry,
  query: string,
  groupNameById: ReadonlyMap<GroupId, string>,
): boolean {
  const tokens = tokenizeCatalogQuery(query);
  if (tokens.length === 0) {
    return true;
  }

  const fields: string[] = [normalizeSearchText(entry.event.title)];
  if (entry.event.venue !== null) {
    fields.push(normalizeSearchText(entry.event.venue));
  }
  for (const groupId of entry.classification.groupIds) {
    const groupName = groupNameById.get(groupId);
    if (groupName !== undefined) {
      fields.push(normalizeSearchText(groupName));
    }
  }

  return tokens.every((token) => fields.some((field) => field.includes(token)));
}

export function filterCatalogEntriesByKeyword(
  entries: readonly EventCatalogEntry[],
  query: string,
  groupNameById: ReadonlyMap<GroupId, string>,
): readonly EventCatalogEntry[] {
  if (tokenizeCatalogQuery(query).length === 0) {
    return entries;
  }
  return entries.filter((entry) =>
    matchesCatalogKeyword(entry, query, groupNameById),
  );
}

/** Deterministic `startsOn` ascending order for `/catalog?mode=list`
 * (tie-broken by `endsOn` ascending, then `event.id` ascending). */
export function sortUpcomingCatalogEntries(
  entries: readonly EventCatalogEntry[],
): readonly EventCatalogEntry[] {
  return [...entries].sort((a, b) => {
    if (a.event.startsOn !== b.event.startsOn) {
      return a.event.startsOn < b.event.startsOn ? -1 : 1;
    }
    if (a.event.endsOn !== b.event.endsOn) {
      return a.event.endsOn < b.event.endsOn ? -1 : 1;
    }
    return a.event.id < b.event.id ? -1 : a.event.id > b.event.id ? 1 : 0;
  });
}
