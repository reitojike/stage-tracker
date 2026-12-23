import type { SupabaseClient } from "@supabase/supabase-js";
import {
  compareInstants,
  err,
  ok,
  type CatalogFreshnessFacts,
  type Event,
  type EventId,
  type Genre,
  type Group,
  type Occurrence,
  type Result,
} from "@stage-tracker/domain";
import type { Database } from "../database.types";
import {
  mapGenreRow,
  mapGroupRow,
  type GenreRow,
  type GroupRow,
} from "../mappers/classificationRow";
import {
  mapEventRow,
  mapOccurrenceRow,
  type EventRow,
  type OccurrenceRow,
} from "../mappers/eventRow";
import {
  CATALOG_FRESHNESS_COLUMNS,
  mapCatalogFreshnessFacts,
  type CatalogFreshnessEmbed,
} from "../mappers/freshnessRow";
import { mapRows } from "../row-mapping";
import type { ReadResult } from "../read-result";
import { runSupabaseSelect } from "../supabase-select";

export interface EventWithOccurrences {
  readonly event: Event;
  readonly occurrences: readonly Occurrence[];
  /** Issue #1142 新着 / 更新 / 出典・最終確認日 inputs for this Event. */
  readonly freshness: CatalogFreshnessFacts;
  readonly genre: Genre | null;
  readonly groups: readonly Group[];
}

interface EventGroupEmbedRow {
  readonly groups: GroupRow | null;
}

interface EventWithOccurrencesRow extends EventRow {
  readonly event_occurrences: readonly OccurrenceRow[];
  readonly event_freshness?: CatalogFreshnessEmbed;
  readonly genres?: GenreRow | null;
  readonly event_groups?: readonly EventGroupEmbedRow[];
}

function compareGroupsForDisplay(left: Group, right: Group): number {
  const displayNameDiff = left.displayName.localeCompare(
    right.displayName,
    "ja",
  );
  if (displayNameDiff !== 0) {
    return displayNameDiff;
  }
  const keyDiff = left.key.localeCompare(right.key);
  if (keyDiff !== 0) {
    return keyDiff;
  }
  return left.id.localeCompare(right.id);
}

function mapEventWithOccurrencesRow(
  row: EventWithOccurrencesRow,
): Result<EventWithOccurrences, string> {
  const eventResult = mapEventRow(row);
  if (!eventResult.ok) {
    return eventResult;
  }

  const occurrences: Occurrence[] = [];
  for (const occurrenceRow of row.event_occurrences) {
    const occurrenceResult = mapOccurrenceRow(occurrenceRow);
    if (!occurrenceResult.ok) {
      return occurrenceResult;
    }
    occurrences.push(occurrenceResult.value);
  }

  occurrences.sort((left, right) =>
    compareInstants(left.startsAt, right.startsAt),
  );

  const freshness = mapCatalogFreshnessFacts(
    "event_freshness",
    row.id,
    eventResult.value.createdAt,
    row.event_freshness,
  );
  if (!freshness.ok) {
    return freshness;
  }

  let genre: Genre | null = null;
  if (row.genres !== undefined && row.genres !== null) {
    const genreResult = mapGenreRow(row.genres);
    if (!genreResult.ok) {
      return genreResult;
    }
    genre = genreResult.value;
  }

  const groupsById = new Map<string, Group>();
  for (const eventGroupRow of row.event_groups ?? []) {
    if (eventGroupRow.groups === null) {
      return err(
        `Invalid event_groups row (event_id=${row.id}): embedded groups row missing.`,
      );
    }
    const groupResult = mapGroupRow(eventGroupRow.groups);
    if (!groupResult.ok) {
      return groupResult;
    }
    groupsById.set(groupResult.value.id, groupResult.value);
  }
  const groups = [...groupsById.values()].sort(compareGroupsForDisplay);

  return ok({
    event: eventResult.value,
    occurrences,
    freshness: freshness.value,
    genre,
    groups,
  });
}

/**
 * Read one catalog event, its occurrences, freshness, and classification
 * (genre and groups) for detail and edit screens.
 * The generated Database query result remains authoritative; the hand-written
 * row shape is only the lower-bound shape consumed by the existing mappers.
 * Chronological occurrence ordering is part of this shared read contract.
 * An Event merged into another Event (`merged_into_event_id` set, Issue #1166)
 * reads as not found, so its URL shows the existing not-found state instead of
 * a 「中止」 Event (Spec 005 EV-027). Ordinary canceled Events still read.
 */
export async function getEventWithOccurrences(
  client: SupabaseClient<Database>,
  eventId: EventId,
): Promise<ReadResult<readonly EventWithOccurrences[]>> {
  const rowsResult = await runSupabaseSelect(
    client
      .from("events")
      .select(
        `*, event_occurrences(*), event_freshness(${CATALOG_FRESHNESS_COLUMNS}), genres(*), event_groups(groups(*))`,
      )
      .eq("id", eventId)
      .is("merged_into_event_id", null),
  );
  if (!rowsResult.ok) {
    return rowsResult;
  }
  return mapRows(rowsResult.value, mapEventWithOccurrencesRow);
}
