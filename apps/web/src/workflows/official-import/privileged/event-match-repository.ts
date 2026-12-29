import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/data/database.types";
import type {
  CatalogEventMatch,
  EventCandidateMatchRepository,
} from "../event-candidate-planner";
import {
  EVENT_MATCH_LIMIT,
  requireCompleteEventMatchWindow,
} from "../event-match-window";
import { createPrivilegedIngestionClient } from "./supabase";

type EventRow = Pick<
  Database["public"]["Tables"]["events"]["Row"],
  | "id"
  | "source_key"
  | "title"
  | "venue"
  | "source_url"
  | "memo"
  | "genre_id"
  | "starts_on"
  | "ends_on"
> & { readonly current_genre: { readonly key: string } | null };

const MATCH_FACT_PAGE_SIZE = 500;
const MAX_MATCH_FACT_ROWS = 5_000;
const TICKET_MATCH_SCAN_LIMIT = 500;

const EVENT_COLUMNS =
  "id, source_key, title, venue, source_url, memo, genre_id, starts_on, ends_on, current_genre:genres!events_genre_id_fkey(key)";

async function readOccurrences(
  client: SupabaseClient<Database>,
  eventId: string,
): Promise<CatalogEventMatch["occurrences"]> {
  const rows: CatalogEventMatch["occurrences"][number][] = [];
  for (
    let start = 0;
    start <= MAX_MATCH_FACT_ROWS;
    start += MATCH_FACT_PAGE_SIZE
  ) {
    const { data, error } = await client
      .from("event_occurrences")
      .select("starts_at, doors_at, ends_at")
      .eq("event_id", eventId)
      .order("starts_at")
      .range(start, start + MATCH_FACT_PAGE_SIZE - 1);
    if (error !== null || data === null)
      throw new Error("Failed to read bounded Event occurrence match facts");
    if (rows.length + data.length > MAX_MATCH_FACT_ROWS)
      throw new Error("Event occurrence match facts exceed the bounded limit");
    rows.push(
      ...data.map((row) => ({
        startsAt: row.starts_at,
        doorsAt: row.doors_at,
        endsAt: row.ends_at,
      })),
    );
    if (data.length < MATCH_FACT_PAGE_SIZE) return rows;
  }
  throw new Error("Event occurrence match facts exceed the bounded limit");
}

async function readGroups(
  client: SupabaseClient<Database>,
  eventId: string,
): Promise<CatalogEventMatch["groups"]> {
  const rows: CatalogEventMatch["groups"][number][] = [];
  let seen = 0;
  for (
    let start = 0;
    start <= MAX_MATCH_FACT_ROWS;
    start += MATCH_FACT_PAGE_SIZE
  ) {
    const { data, error } = await client
      .from("event_groups")
      .select("groups(key, display_name)")
      .eq("event_id", eventId)
      .order("group_id")
      .range(start, start + MATCH_FACT_PAGE_SIZE - 1);
    if (error !== null || data === null)
      throw new Error("Failed to read bounded Event group match facts");
    if (seen + data.length > MAX_MATCH_FACT_ROWS)
      throw new Error("Event group match facts exceed the bounded limit");
    seen += data.length;
    rows.push(
      ...data.flatMap((row) =>
        row.groups === null
          ? []
          : [{ key: row.groups.key, displayName: row.groups.display_name }],
      ),
    );
    if (data.length < MATCH_FACT_PAGE_SIZE) return rows;
  }
  throw new Error("Event group match facts exceed the bounded limit");
}

async function hydrate(
  client: SupabaseClient<Database>,
  event: EventRow,
): Promise<CatalogEventMatch> {
  const [occurrences, groups] = await Promise.all([
    // The shared import core preserves cancellation state and treats a row at
    // the same instant as existing. Include canceled rows here so the review
    // fingerprint and the apply-time catalog plan use the same semantics.
    readOccurrences(client, event.id),
    readGroups(client, event.id),
  ]);
  return {
    id: event.id,
    sourceKey: event.source_key,
    title: event.title,
    venue: event.venue,
    sourceUrl: event.source_url,
    memo: event.memo,
    genreId: event.genre_id,
    genreKey: event.current_genre?.key ?? null,
    startsOn: event.starts_on,
    endsOn: event.ends_on,
    occurrences,
    groups,
  };
}

export function createEventMatchRepository(
  client: SupabaseClient<Database> = createPrivilegedIngestionClient(),
): EventCandidateMatchRepository {
  async function findActiveById(eventId: string) {
    const { data, error } = await client
      .from("events")
      .select(EVENT_COLUMNS)
      .eq("id", eventId)
      .is("canceled_at", null)
      .maybeSingle();
    if (error !== null) throw new Error("Failed to resolve Event by id");
    return data === null ? null : hydrate(client, data);
  }

  return {
    async findExactBySourceKey(sourceKey) {
      const { data, error } = await client
        .from("events")
        .select(EVENT_COLUMNS)
        .eq("source_key", sourceKey)
        .is("canceled_at", null)
        .maybeSingle();
      if (error !== null)
        throw new Error("Failed to resolve exact Event identity");
      if (data !== null) return hydrate(client, data);
      // A reviewed cross-route merge keeps the merged route's source key as
      // an alias of the target Event (Issue #1166). An active Event that owns
      // the key itself always wins over an alias.
      const { data: alias, error: aliasError } = await client
        .from("event_source_key_aliases")
        .select("event_id")
        .eq("source_key", sourceKey)
        .maybeSingle();
      if (aliasError !== null)
        throw new Error("Failed to resolve Event source key alias");
      return alias === null ? null : findActiveById(alias.event_id);
    },
    findById: findActiveById,
    async findMergeAliasKeys(eventId) {
      const keys: string[] = [];
      for (
        let start = 0;
        start <= MAX_MATCH_FACT_ROWS;
        start += MATCH_FACT_PAGE_SIZE
      ) {
        const { data, error } = await client
          .from("event_source_key_aliases")
          .select("source_key")
          .eq("event_id", eventId)
          .order("source_key")
          .range(start, start + MATCH_FACT_PAGE_SIZE - 1);
        if (error !== null || data === null)
          throw new Error("Failed to read Event merge aliases");
        if (keys.length + data.length > MAX_MATCH_FACT_ROWS)
          throw new Error("Event merge aliases exceed the bounded limit");
        keys.push(...data.map((row) => row.source_key));
        if (data.length < MATCH_FACT_PAGE_SIZE) return keys;
      }
      throw new Error("Event merge aliases exceed the bounded limit");
    },
    async findPotentialMatches(startsOn, endsOn, prefilter) {
      if (prefilter !== undefined) {
        // Only the compact identity facts are scanned before the ticket-only
        // title/venue filter. Do not hydrate unrelated overlapping Events.
        const readMatchingSummaries = async () => {
          const { data: summaries, error: summaryError } = await client
            .from("events")
            .select("id, title, venue")
            .is("canceled_at", null)
            .lte("starts_on", endsOn)
            .gte("ends_on", startsOn)
            .order("starts_on")
            .order("id")
            .limit(TICKET_MATCH_SCAN_LIMIT + 1);
          if (summaryError !== null || summaries === null)
            throw new Error("Failed to retrieve ticket Event match summaries");
          if (summaries.length > TICKET_MATCH_SCAN_LIMIT)
            throw new Error(
              "Ticket Event match scan exceeded the bounded limit",
            );
          return requireCompleteEventMatchWindow(summaries.filter(prefilter));
        };
        const matching = await readMatchingSummaries();
        if (matching.length === 0) return [];
        const { data, error } = await client
          .from("events")
          .select(EVENT_COLUMNS)
          .is("canceled_at", null)
          .lte("starts_on", endsOn)
          .gte("ends_on", startsOn)
          .in(
            "id",
            matching.map((event) => event.id),
          );
        if (error !== null || data === null || data.length !== matching.length)
          throw new Error("Failed to retrieve ticket Event match facts");
        const byId = new Map(data.map((event) => [event.id, event]));
        const hydrated = await Promise.all(
          matching.map((summary) => {
            const event = byId.get(summary.id);
            if (event === undefined || !prefilter(event))
              throw new Error("Ticket Event match facts are incomplete");
            return hydrate(client, event);
          }),
        );
        const currentMatching = await readMatchingSummaries();
        if (
          currentMatching.length !== matching.length ||
          currentMatching.some(
            (event, index) => event.id !== matching[index]?.id,
          )
        )
          throw new Error("Ticket Event match set changed during hydration");
        return hydrated;
      }
      const { data, error } = await client
        .from("events")
        .select(EVENT_COLUMNS)
        .is("canceled_at", null)
        .lte("starts_on", endsOn)
        .gte("ends_on", startsOn)
        .order("starts_on")
        .order("id")
        .limit(EVENT_MATCH_LIMIT + 1);
      if (error !== null)
        throw new Error("Failed to retrieve bounded Event matches");
      return Promise.all(
        requireCompleteEventMatchWindow(data).map((event) =>
          hydrate(client, event),
        ),
      );
    },
  };
}
