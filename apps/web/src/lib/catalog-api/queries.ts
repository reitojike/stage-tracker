import "server-only";
import { z } from "zod";
import {
  compareInstants,
  eventIdSchema,
  genreIdSchema,
  groupIdSchema,
  instantSchema,
  occurrenceIdSchema,
  ticketOpportunityIdSchema,
  ticketOpportunityMilestoneIdSchema,
  ticketOpportunityMilestoneSchema,
  ticketOpportunityMilestoneSortInstant,
  ticketOpportunityDeadlineSortInstant,
  ticketOpportunityMilestoneTypeSchema,
  ticketOpportunityTargetScopeSchema,
  tokyoCalendarDateSchema,
  type EventId,
  type GenreId,
  type GroupId,
  type Instant,
  type OccurrenceId,
  type TicketOpportunityId,
  type TicketOpportunityMilestone,
  type TicketOpportunityMilestoneId,
  type TicketOpportunityMilestoneType,
  type TicketOpportunityTargetScope,
  type TokyoCalendarDate,
} from "@stage-tracker/domain";
import type { CatalogApiQueryRunner } from "./db";

const rawInstantSchema = z.preprocess(
  (value) => (value instanceof Date ? value.toISOString() : value),
  instantSchema,
);

const rawNullableInstantSchema = z.preprocess(
  (value) => (value instanceof Date ? value.toISOString() : value),
  instantSchema.nullable(),
);

const rawEventRowSchema = z.object({
  id: eventIdSchema,
  title: z.string().min(1),
  venue: z.string().nullable(),
  source_url: z.string().nullable(),
  memo: z.string().nullable(),
  starts_on: tokyoCalendarDateSchema,
  ends_on: tokyoCalendarDateSchema,
  canceled_at: rawNullableInstantSchema,
  is_canceled: z.boolean(),
  genre_id: genreIdSchema.nullable(),
  genre_key: z.string().min(1).nullable(),
  genre_display_name: z.string().min(1).nullable(),
  created_at: rawInstantSchema,
  updated_at: rawInstantSchema,
});

const rawEventGroupRowSchema = z.object({
  event_id: eventIdSchema,
  group_id: groupIdSchema,
  group_key: z.string().min(1),
  group_display_name: z.string().min(1),
});

const rawOccurrenceRowSchema = z.object({
  id: occurrenceIdSchema,
  event_id: eventIdSchema,
  doors_at: rawNullableInstantSchema,
  starts_at: rawInstantSchema,
  ends_at: rawNullableInstantSchema,
  canceled_at: rawNullableInstantSchema,
  is_canceled: z.boolean(),
  is_effectively_canceled: z.boolean(),
  created_at: rawInstantSchema,
  updated_at: rawInstantSchema,
});

const rawTicketOpportunityRowSchema = z.object({
  id: ticketOpportunityIdSchema,
  event_id: eventIdSchema,
  target_scope: ticketOpportunityTargetScopeSchema,
  display_name: z.string().min(1),
  source_url: z.string().nullable(),
  memo: z.string().nullable(),
  event_title: z.string().min(1),
  event_venue: z.string().nullable(),
  event_source_url: z.string().nullable(),
  event_starts_on: tokyoCalendarDateSchema,
  event_ends_on: tokyoCalendarDateSchema,
  event_canceled_at: rawNullableInstantSchema,
  official_url: z.string().nullable(),
  is_effectively_canceled: z.boolean(),
  created_at: rawInstantSchema,
  updated_at: rawInstantSchema,
});

const rawTargetOccurrenceRowSchema = z.object({
  opportunity_id: ticketOpportunityIdSchema,
  occurrence_id: occurrenceIdSchema,
});

const rawMilestoneRowSchema = z.object({
  id: ticketOpportunityMilestoneIdSchema,
  opportunity_id: ticketOpportunityIdSchema,
  event_id: eventIdSchema,
  milestone_type: ticketOpportunityMilestoneTypeSchema,
  temporal_precision: z.enum(["date", "datetime", "window"]),
  date_value: tokyoCalendarDateSchema.nullable(),
  at: rawNullableInstantSchema,
  starts_at: rawNullableInstantSchema,
  ends_at: rawNullableInstantSchema,
  created_at: rawInstantSchema,
  updated_at: rawInstantSchema,
});

const rawDeadlineJoinedRowSchema = rawMilestoneRowSchema.extend({
  target_scope: ticketOpportunityTargetScopeSchema,
  display_name: z.string().min(1),
  opportunity_source_url: z.string().nullable(),
  opportunity_memo: z.string().nullable(),
  official_url: z.string().nullable(),
  is_effectively_canceled: z.boolean(),
  event_title: z.string().min(1),
  event_venue: z.string().nullable(),
  event_source_url: z.string().nullable(),
  event_starts_on: tokyoCalendarDateSchema,
  event_ends_on: tokyoCalendarDateSchema,
  event_canceled_at: rawNullableInstantSchema,
});

export interface CatalogApiGenre {
  readonly id: GenreId;
  readonly key: string;
  readonly displayName: string;
}

export interface CatalogApiGroup {
  readonly id: GroupId;
  readonly key: string;
  readonly displayName: string;
}

export interface CatalogApiEventSummary {
  readonly id: EventId;
  readonly title: string;
  readonly venue: string | null;
  readonly sourceUrl: string | null;
  readonly memo: string | null;
  readonly startsOn: TokyoCalendarDate;
  readonly endsOn: TokyoCalendarDate;
  readonly canceledAt: Instant | null;
  readonly isCanceled: boolean;
  readonly genre: CatalogApiGenre | null;
  readonly groups: readonly CatalogApiGroup[];
  readonly createdAt: Instant;
  readonly updatedAt: Instant;
}

export interface CatalogApiOccurrence {
  readonly id: OccurrenceId;
  readonly eventId: EventId;
  readonly doorsAt: Instant | null;
  readonly startsAt: Instant;
  readonly endsAt: Instant | null;
  readonly canceledAt: Instant | null;
  readonly isCanceled: boolean;
  readonly isEffectivelyCanceled: boolean;
  readonly createdAt: Instant;
  readonly updatedAt: Instant;
}

export interface CatalogApiEventWithOccurrences extends CatalogApiEventSummary {
  readonly occurrences: readonly CatalogApiOccurrence[];
}

export type CatalogApiMilestone =
  | {
      readonly id: TicketOpportunityMilestoneId;
      readonly opportunityId: TicketOpportunityId;
      readonly milestoneType: TicketOpportunityMilestoneType;
      readonly temporalPrecision: "date";
      readonly dateValue: TokyoCalendarDate;
      readonly createdAt: Instant;
      readonly updatedAt: Instant;
    }
  | {
      readonly id: TicketOpportunityMilestoneId;
      readonly opportunityId: TicketOpportunityId;
      readonly milestoneType: TicketOpportunityMilestoneType;
      readonly temporalPrecision: "datetime";
      readonly at: Instant;
      readonly createdAt: Instant;
      readonly updatedAt: Instant;
    }
  | {
      readonly id: TicketOpportunityMilestoneId;
      readonly opportunityId: TicketOpportunityId;
      readonly milestoneType: TicketOpportunityMilestoneType;
      readonly temporalPrecision: "window";
      readonly startsAt: Instant;
      readonly endsAt: Instant;
      readonly createdAt: Instant;
      readonly updatedAt: Instant;
    };

export interface CatalogApiTicketOpportunity {
  readonly id: TicketOpportunityId;
  readonly eventId: EventId;
  readonly displayName: string;
  readonly targetScope: TicketOpportunityTargetScope;
  readonly targetOccurrenceIds: readonly OccurrenceId[];
  readonly sourceUrl: string | null;
  readonly officialUrl: string | null;
  readonly memo: string | null;
  readonly isEffectivelyCanceled: boolean;
  readonly createdAt: Instant;
  readonly updatedAt: Instant;
  readonly milestones: readonly CatalogApiMilestone[];
}

export interface CatalogApiEventDetail extends CatalogApiEventWithOccurrences {
  readonly ticketOpportunities: readonly CatalogApiTicketOpportunity[];
}

export interface CatalogApiOccurrenceDetail extends CatalogApiOccurrence {
  readonly event: CatalogApiEventSummary;
}

interface CatalogApiDeadlineCommon {
  readonly milestoneId: TicketOpportunityMilestoneId;
  readonly milestoneType: TicketOpportunityMilestoneType;
  readonly isEffectivelyCanceled: boolean;
  readonly officialUrl: string | null;
  readonly opportunity: {
    readonly id: TicketOpportunityId;
    readonly eventId: EventId;
    readonly displayName: string;
    readonly targetScope: TicketOpportunityTargetScope;
    readonly targetOccurrenceIds: readonly OccurrenceId[];
    readonly sourceUrl: string | null;
    readonly memo: string | null;
  };
  readonly event: {
    readonly id: EventId;
    readonly title: string;
    readonly venue: string | null;
    readonly sourceUrl: string | null;
    readonly startsOn: TokyoCalendarDate;
    readonly endsOn: TokyoCalendarDate;
    readonly canceledAt: Instant | null;
    readonly isCanceled: boolean;
  };
}

export type CatalogApiTicketDeadline =
  | (CatalogApiDeadlineCommon & {
      readonly temporalPrecision: "date";
      readonly dateValue: TokyoCalendarDate;
    })
  | (CatalogApiDeadlineCommon & {
      readonly temporalPrecision: "datetime";
      readonly at: Instant;
    })
  | (CatalogApiDeadlineCommon & {
      readonly temporalPrecision: "window";
      readonly startsAt: Instant;
      readonly endsAt: Instant;
    });

function parseRows<T>(
  schema: z.ZodType<T>,
  rows: readonly unknown[],
  context: string,
): readonly T[] {
  return rows.map((row, index) => {
    const parsed = schema.safeParse(row);
    if (!parsed.success) {
      throw new Error(
        `Invalid ${context} row at index ${String(index)}: ${parsed.error.message}`,
      );
    }
    return parsed.data;
  });
}

function mapEventSummary(
  row: z.infer<typeof rawEventRowSchema>,
  groups: readonly CatalogApiGroup[],
): CatalogApiEventSummary {
  const genre: CatalogApiGenre | null =
    row.genre_id !== null &&
    row.genre_key !== null &&
    row.genre_display_name !== null
      ? {
          id: row.genre_id,
          key: row.genre_key,
          displayName: row.genre_display_name,
        }
      : null;

  return {
    id: row.id,
    title: row.title,
    venue: row.venue,
    sourceUrl: row.source_url,
    memo: row.memo,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    canceledAt: row.canceled_at,
    isCanceled: row.is_canceled,
    genre,
    groups,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapOccurrence(
  row: z.infer<typeof rawOccurrenceRowSchema>,
): CatalogApiOccurrence {
  return {
    id: row.id,
    eventId: row.event_id,
    doorsAt: row.doors_at,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    canceledAt: row.canceled_at,
    isCanceled: row.is_canceled,
    isEffectivelyCanceled: row.is_effectively_canceled,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapDomainMilestone(
  row: z.infer<typeof rawMilestoneRowSchema>,
): TicketOpportunityMilestone {
  const common = {
    id: row.id,
    opportunityId: row.opportunity_id,
    milestoneType: row.milestone_type,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };

  let candidate: unknown;
  switch (row.temporal_precision) {
    case "date":
      candidate = {
        ...common,
        temporalPrecision: "date",
        dateValue: row.date_value,
      };
      break;
    case "datetime":
      candidate = {
        ...common,
        temporalPrecision: "datetime",
        at: row.at,
      };
      break;
    case "window":
      candidate = {
        ...common,
        temporalPrecision: "window",
        startsAt: row.starts_at,
        endsAt: row.ends_at,
      };
      break;
  }

  const parsed = ticketOpportunityMilestoneSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new Error(
      `Invalid catalog_api.ticket_opportunity_milestones row (id=${row.id}): ${parsed.error.message}`,
    );
  }
  return parsed.data;
}

function serializeMilestone(
  milestone: TicketOpportunityMilestone,
): CatalogApiMilestone {
  switch (milestone.temporalPrecision) {
    case "date":
      return {
        id: milestone.id,
        opportunityId: milestone.opportunityId,
        milestoneType: milestone.milestoneType,
        temporalPrecision: "date",
        dateValue: milestone.dateValue,
        createdAt: milestone.createdAt,
        updatedAt: milestone.updatedAt,
      };
    case "datetime":
      return {
        id: milestone.id,
        opportunityId: milestone.opportunityId,
        milestoneType: milestone.milestoneType,
        temporalPrecision: "datetime",
        at: milestone.at,
        createdAt: milestone.createdAt,
        updatedAt: milestone.updatedAt,
      };
    case "window":
      return {
        id: milestone.id,
        opportunityId: milestone.opportunityId,
        milestoneType: milestone.milestoneType,
        temporalPrecision: "window",
        startsAt: milestone.startsAt,
        endsAt: milestone.endsAt,
        createdAt: milestone.createdAt,
        updatedAt: milestone.updatedAt,
      };
  }
}

function compareMilestonesChronologically(
  left: TicketOpportunityMilestone,
  right: TicketOpportunityMilestone,
): number {
  const instantDiff = compareInstants(
    ticketOpportunityMilestoneSortInstant(left),
    ticketOpportunityMilestoneSortInstant(right),
  );
  if (instantDiff !== 0) {
    return instantDiff;
  }
  const typeDiff = left.milestoneType.localeCompare(right.milestoneType);
  if (typeDiff !== 0) {
    return typeDiff;
  }
  return left.id.localeCompare(right.id);
}

async function listEventGroupsMap(
  runner: CatalogApiQueryRunner,
  eventIds: readonly EventId[],
): Promise<ReadonlyMap<EventId, readonly CatalogApiGroup[]>> {
  if (eventIds.length === 0) {
    return new Map();
  }
  const result = await runner.query(
    `select
       event_id,
       group_id,
       group_key,
       group_display_name
     from catalog_api.event_groups
     where event_id = any($1::uuid[])
     order by group_display_name asc, group_key asc, group_id asc`,
    [eventIds],
  );
  const rows = parseRows(
    rawEventGroupRowSchema,
    result.rows,
    "catalog_api.event_groups",
  );
  const byEventId = new Map<EventId, CatalogApiGroup[]>();
  for (const row of rows) {
    const list = byEventId.get(row.event_id) ?? [];
    list.push({
      id: row.group_id,
      key: row.group_key,
      displayName: row.group_display_name,
    });
    byEventId.set(row.event_id, list);
  }
  return byEventId;
}

async function listTargetOccurrenceIdsMap(
  runner: CatalogApiQueryRunner,
  opportunityIds: readonly TicketOpportunityId[],
): Promise<ReadonlyMap<TicketOpportunityId, readonly OccurrenceId[]>> {
  if (opportunityIds.length === 0) {
    return new Map();
  }
  const result = await runner.query(
    `select
       opportunity_id,
       occurrence_id
     from catalog_api.ticket_opportunity_target_occurrences
     where opportunity_id = any($1::uuid[])
     order by occurrence_starts_at asc, occurrence_id asc`,
    [opportunityIds],
  );
  const rows = parseRows(
    rawTargetOccurrenceRowSchema,
    result.rows,
    "catalog_api.ticket_opportunity_target_occurrences",
  );
  const byOpportunityId = new Map<TicketOpportunityId, OccurrenceId[]>();
  for (const row of rows) {
    const list = byOpportunityId.get(row.opportunity_id) ?? [];
    list.push(row.occurrence_id);
    byOpportunityId.set(row.opportunity_id, list);
  }
  return byOpportunityId;
}

export interface CatalogFilters {
  readonly updatedSince?: Instant | undefined;
  readonly genreKey?: string | undefined;
  readonly groupKey?: string | undefined;
  readonly keyword?: string | undefined;
}

function addFilters(
  filters: CatalogFilters,
  source: "events" | "deadlines",
  conditions: string[],
  params: unknown[],
) {
  const bind = (value: string) => "$" + String(params.push(value));
  const events = source === "events";
  const id = events ? "e.id" : "m.event_id";
  if (filters.updatedSince) {
    conditions.push(
      `${events ? "e" : "m"}.updated_at >= ${bind(filters.updatedSince)}::timestamptz`,
    );
  }
  if (filters.genreKey) {
    const match = `e.genre_key = ${bind(filters.genreKey)}::text`;
    conditions.push(
      events
        ? match
        : `exists (select 1 from catalog_api.events e where e.id = m.event_id and ${match})`,
    );
  }
  if (filters.groupKey) {
    conditions.push(
      `exists (select 1 from catalog_api.event_groups g where g.event_id = ${id} and g.group_key = ${bind(filters.groupKey)}::text)`,
    );
  }
  if (filters.keyword) {
    const term = bind(filters.keyword);
    const fields = events
      ? ["e.title", "e.venue"]
      : ["o.event_title", "o.event_venue", "o.display_name"];
    conditions.push(
      "(" +
        fields
          .map((field) => `strpos(lower(${field}), lower(${term}::text)) > 0`)
          .join(" or ") +
        ")",
    );
  }
}

export async function listClassifications(runner: CatalogApiQueryRunner) {
  const names = { key: z.string().min(1), displayName: z.string().min(1) };
  const genres =
    await runner.query(`select distinct genre_id as id, genre_key as key, genre_display_name as "displayName"
    from catalog_api.events where genre_id is not null order by key, id`);
  const groups =
    await runner.query(`select distinct group_id as id, group_key as key, group_display_name as "displayName"
    from catalog_api.event_groups order by key, id`);
  return {
    genres: parseRows(
      z.object({ id: genreIdSchema, ...names }),
      genres.rows,
      "genres",
    ),
    groups: parseRows(
      z.object({ id: groupIdSchema, ...names }),
      groups.rows,
      "groups",
    ),
  };
}

/**
 * Lists all shared-catalog Events overlapping `[from, to]` (inclusive
 * Asia/Tokyo calendar dates, Spec 005 EV-004 — including 0-occurrence Events),
 * together with each Event's chronologically ordered Occurrences.
 */
export async function listCatalogEventsInRange(
  runner: CatalogApiQueryRunner,
  range: CatalogFilters & {
    readonly from: TokyoCalendarDate;
    readonly to: TokyoCalendarDate;
  },
): Promise<readonly CatalogApiEventWithOccurrences[]> {
  const params: unknown[] = [range.from, range.to];
  const conditions = ["starts_on <= $2::date", "ends_on >= $1::date"];
  addFilters(range, "events", conditions, params);
  const eventsResult = await runner.query(
    `select
       id,
       title,
       venue,
       source_url,
       memo,
       starts_on::text as starts_on,
       ends_on::text as ends_on,
       canceled_at,
       is_canceled,
       genre_id,
       genre_key,
       genre_display_name,
       created_at,
       updated_at
     from catalog_api.events e
     where ${conditions.join(" and ")}
     order by starts_on asc, ends_on asc, id asc`,
    params,
  );
  const eventRows = parseRows(
    rawEventRowSchema,
    eventsResult.rows,
    "catalog_api.events",
  );
  if (eventRows.length === 0) {
    return [];
  }

  const eventIds = eventRows.map((row) => row.id);
  const [groupsByEventId, occurrencesResult] = await Promise.all([
    listEventGroupsMap(runner, eventIds),
    runner.query(
      `select
         id,
         event_id,
         doors_at,
         starts_at,
         ends_at,
         canceled_at,
         is_canceled,
         is_effectively_canceled,
         created_at,
         updated_at
       from catalog_api.occurrences
       where event_id = any($1::uuid[])
       order by starts_at asc, id asc`,
      [eventIds],
    ),
  ]);

  const occurrenceRows = parseRows(
    rawOccurrenceRowSchema,
    occurrencesResult.rows,
    "catalog_api.occurrences",
  );
  const occurrencesByEventId = new Map<EventId, CatalogApiOccurrence[]>();
  for (const row of occurrenceRows) {
    const list = occurrencesByEventId.get(row.event_id) ?? [];
    list.push(mapOccurrence(row));
    occurrencesByEventId.set(row.event_id, list);
  }

  return eventRows.map((row) => {
    const summary = mapEventSummary(row, groupsByEventId.get(row.id) ?? []);
    const occurrences = occurrencesByEventId.get(row.id) ?? [];
    occurrences.sort((left, right) => {
      const diff = compareInstants(left.startsAt, right.startsAt);
      return diff !== 0 ? diff : left.id.localeCompare(right.id);
    });
    return {
      ...summary,
      occurrences,
    };
  });
}

/**
 * Fetches one shared-catalog Event with its Occurrences, TicketOpportunities,
 * and precision-preserving milestones. Returns `null` if the Event does not
 * exist.
 */
export async function getCatalogEventDetail(
  runner: CatalogApiQueryRunner,
  eventId: EventId,
): Promise<CatalogApiEventDetail | null> {
  const eventResult = await runner.query(
    `select
       id,
       title,
       venue,
       source_url,
       memo,
       starts_on::text as starts_on,
       ends_on::text as ends_on,
       canceled_at,
       is_canceled,
       genre_id,
       genre_key,
       genre_display_name,
       created_at,
       updated_at
     from catalog_api.events
     where id = $1::uuid`,
    [eventId],
  );
  const eventRows = parseRows(
    rawEventRowSchema,
    eventResult.rows,
    "catalog_api.events",
  );
  const eventRow = eventRows[0];
  if (eventRow === undefined) {
    return null;
  }

  const [
    groupsByEventId,
    occurrencesResult,
    opportunitiesResult,
    milestonesResult,
  ] = await Promise.all([
    listEventGroupsMap(runner, [eventId]),
    runner.query(
      `select
           id,
           event_id,
           doors_at,
           starts_at,
           ends_at,
           canceled_at,
           is_canceled,
           is_effectively_canceled,
           created_at,
           updated_at
         from catalog_api.occurrences
         where event_id = $1::uuid
         order by starts_at asc, id asc`,
      [eventId],
    ),
    runner.query(
      `select
           id,
           event_id,
           target_scope,
           display_name,
           source_url,
           memo,
           event_title,
           event_venue,
           event_source_url,
           event_starts_on::text as event_starts_on,
           event_ends_on::text as event_ends_on,
           event_canceled_at,
           official_url,
           is_effectively_canceled,
           created_at,
           updated_at
         from catalog_api.ticket_opportunities
         where event_id = $1::uuid
         order by created_at asc, id asc`,
      [eventId],
    ),
    runner.query(
      `select
           id,
           opportunity_id,
           event_id,
           milestone_type,
           temporal_precision,
           date_value::text as date_value,
           at,
           starts_at,
           ends_at,
           created_at,
           updated_at
         from catalog_api.ticket_opportunity_milestones
         where event_id = $1::uuid
         order by id asc`,
      [eventId],
    ),
  ]);

  const occurrences = parseRows(
    rawOccurrenceRowSchema,
    occurrencesResult.rows,
    "catalog_api.occurrences",
  )
    .map(mapOccurrence)
    .sort((left, right) => {
      const diff = compareInstants(left.startsAt, right.startsAt);
      return diff !== 0 ? diff : left.id.localeCompare(right.id);
    });

  const opportunityRows = parseRows(
    rawTicketOpportunityRowSchema,
    opportunitiesResult.rows,
    "catalog_api.ticket_opportunities",
  );
  const milestoneRows = parseRows(
    rawMilestoneRowSchema,
    milestonesResult.rows,
    "catalog_api.ticket_opportunity_milestones",
  );
  const targetIdsByOpportunityId = await listTargetOccurrenceIdsMap(
    runner,
    opportunityRows.map((row) => row.id),
  );

  const milestonesByOpportunityId = new Map<
    TicketOpportunityId,
    TicketOpportunityMilestone[]
  >();
  for (const row of milestoneRows) {
    const milestone = mapDomainMilestone(row);
    const list = milestonesByOpportunityId.get(milestone.opportunityId) ?? [];
    list.push(milestone);
    milestonesByOpportunityId.set(milestone.opportunityId, list);
  }

  const ticketOpportunities: CatalogApiTicketOpportunity[] =
    opportunityRows.map((row) => {
      const milestones = [
        ...(milestonesByOpportunityId.get(row.id) ?? []),
      ].sort(compareMilestonesChronologically);
      return {
        id: row.id,
        eventId: row.event_id,
        displayName: row.display_name,
        targetScope: row.target_scope,
        targetOccurrenceIds: targetIdsByOpportunityId.get(row.id) ?? [],
        sourceUrl: row.source_url,
        officialUrl: row.official_url,
        memo: row.memo,
        isEffectivelyCanceled: row.is_effectively_canceled,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        milestones: milestones.map(serializeMilestone),
      };
    });

  return {
    ...mapEventSummary(eventRow, groupsByEventId.get(eventId) ?? []),
    occurrences,
    ticketOpportunities,
  };
}

/**
 * Fetches one shared-catalog Occurrence together with its parent Event summary
 * (used e.g. when following a Google Calendar link back to stage-tracker).
 */
export async function getCatalogOccurrenceDetail(
  runner: CatalogApiQueryRunner,
  occurrenceId: OccurrenceId,
): Promise<CatalogApiOccurrenceDetail | null> {
  const occurrenceResult = await runner.query(
    `select
       id,
       event_id,
       doors_at,
       starts_at,
       ends_at,
       canceled_at,
       is_canceled,
       is_effectively_canceled,
       created_at,
       updated_at
     from catalog_api.occurrences
     where id = $1::uuid`,
    [occurrenceId],
  );
  const occurrenceRows = parseRows(
    rawOccurrenceRowSchema,
    occurrenceResult.rows,
    "catalog_api.occurrences",
  );
  const occurrenceRow = occurrenceRows[0];
  if (occurrenceRow === undefined) {
    return null;
  }

  const [eventResult, groupsByEventId] = await Promise.all([
    runner.query(
      `select
         id,
         title,
         venue,
         source_url,
         memo,
         starts_on::text as starts_on,
         ends_on::text as ends_on,
         canceled_at,
         is_canceled,
         genre_id,
         genre_key,
         genre_display_name,
         created_at,
         updated_at
       from catalog_api.events
       where id = $1::uuid`,
      [occurrenceRow.event_id],
    ),
    listEventGroupsMap(runner, [occurrenceRow.event_id]),
  ]);

  const eventRows = parseRows(
    rawEventRowSchema,
    eventResult.rows,
    "catalog_api.events",
  );
  const eventRow = eventRows[0];
  if (eventRow === undefined) {
    return null;
  }

  return {
    ...mapOccurrence(occurrenceRow),
    event: mapEventSummary(
      eventRow,
      groupsByEventId.get(occurrenceRow.event_id) ?? [],
    ),
  };
}

export interface ListCatalogTicketDeadlinesFilter extends CatalogFilters {
  readonly from: TokyoCalendarDate | null;
  readonly to: TokyoCalendarDate | null;
  readonly includeCanceled: boolean;
  readonly milestoneType: TicketOpportunityMilestoneType | null;
}

/**
 * Lists shared-catalog TicketOpportunity milestones (deadlines) preserving
 * exact temporal precision (`date` / `datetime` / `window` — never fabricating
 * a time on date-only deadlines), together with `isEffectivelyCanceled` and
 * `officialUrl`.
 */
export async function listCatalogTicketDeadlines(
  runner: CatalogApiQueryRunner,
  filter: ListCatalogTicketDeadlinesFilter,
): Promise<readonly CatalogApiTicketDeadline[]> {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (filter.from !== null) {
    params.push(filter.from);
    conditions.push(
      `m.effective_tokyo_date >= $${String(params.length)}::date`,
    );
  }
  if (filter.to !== null) {
    params.push(filter.to);
    conditions.push(
      `m.effective_tokyo_date <= $${String(params.length)}::date`,
    );
  }
  if (!filter.includeCanceled) {
    conditions.push("not o.is_effectively_canceled");
  }
  if (filter.milestoneType !== null) {
    params.push(filter.milestoneType);
    conditions.push(`m.milestone_type = $${String(params.length)}::text`);
  }

  addFilters(filter, "deadlines", conditions, params);
  const whereClause =
    conditions.length > 0 ? `where ${conditions.join(" and ")}` : "";

  const result = await runner.query(
    `select
       m.id,
       m.opportunity_id,
       m.event_id,
       m.milestone_type,
       m.temporal_precision,
       m.date_value::text as date_value,
       m.at,
       m.starts_at,
       m.ends_at,
       m.created_at,
       m.updated_at,
       o.target_scope,
       o.display_name,
       o.source_url as opportunity_source_url,
       o.memo as opportunity_memo,
       o.official_url,
       o.is_effectively_canceled,
       o.event_title,
       o.event_venue,
       o.event_source_url,
       o.event_starts_on::text as event_starts_on,
       o.event_ends_on::text as event_ends_on,
       o.event_canceled_at
     from catalog_api.ticket_opportunity_milestones m
     join catalog_api.ticket_opportunities o on o.id = m.opportunity_id
     ${whereClause}
     order by m.effective_tokyo_date asc, m.id asc`,
    params,
  );

  const rows = parseRows(
    rawDeadlineJoinedRowSchema,
    result.rows,
    "catalog_api.ticket_opportunity_milestones",
  );
  if (rows.length === 0) {
    return [];
  }

  const uniqueOpportunityIds = [
    ...new Set(rows.map((row) => row.opportunity_id)),
  ];
  const targetIdsByOpportunityId = await listTargetOccurrenceIdsMap(
    runner,
    uniqueOpportunityIds,
  );

  const mapped = rows.map((row) => {
    const milestone = mapDomainMilestone(row);
    const common: CatalogApiDeadlineCommon = {
      milestoneId: milestone.id,
      milestoneType: milestone.milestoneType,
      isEffectivelyCanceled: row.is_effectively_canceled,
      officialUrl: row.official_url,
      opportunity: {
        id: row.opportunity_id,
        eventId: row.event_id,
        displayName: row.display_name,
        targetScope: row.target_scope,
        targetOccurrenceIds:
          targetIdsByOpportunityId.get(row.opportunity_id) ?? [],
        sourceUrl: row.opportunity_source_url,
        memo: row.opportunity_memo,
      },
      event: {
        id: row.event_id,
        title: row.event_title,
        venue: row.event_venue,
        sourceUrl: row.event_source_url,
        startsOn: row.event_starts_on,
        endsOn: row.event_ends_on,
        canceledAt: row.event_canceled_at,
        isCanceled: row.event_canceled_at !== null,
      },
    };

    let deadline: CatalogApiTicketDeadline;
    switch (milestone.temporalPrecision) {
      case "date":
        deadline = {
          ...common,
          temporalPrecision: "date",
          dateValue: milestone.dateValue,
        };
        break;
      case "datetime":
        deadline = {
          ...common,
          temporalPrecision: "datetime",
          at: milestone.at,
        };
        break;
      case "window":
        deadline = {
          ...common,
          temporalPrecision: "window",
          startsAt: milestone.startsAt,
          endsAt: milestone.endsAt,
        };
        break;
    }

    return {
      sortInstant: ticketOpportunityDeadlineSortInstant(milestone),
      deadline,
    };
  });

  mapped.sort((left, right) => {
    const instantDiff = compareInstants(left.sortInstant, right.sortInstant);
    if (instantDiff !== 0) {
      return instantDiff;
    }
    const typeDiff = left.deadline.milestoneType.localeCompare(
      right.deadline.milestoneType,
    );
    if (typeDiff !== 0) {
      return typeDiff;
    }
    return left.deadline.milestoneId.localeCompare(right.deadline.milestoneId);
  });

  return mapped.map((entry) => entry.deadline);
}

const importHealthSchema = z.object({
  sourceId: z.string(),
  displayName: z.string(),
  status: z.enum(["running", "completed", "failed"]).nullable(),
  finishedAt: rawInstantSchema.nullable(),
  failureClassification: z
    .enum([
      "source_fetch",
      "source_parse",
      "provider_unavailable",
      "validation",
      "unexpected",
    ])
    .nullable(),
  candidateCount: z.int().nonnegative(),
  heldPageCount: z.int().nonnegative(),
  hasStaleRunning: z.boolean(),
});

export type CatalogImportHealth = z.infer<typeof importHealthSchema>;

export async function listCatalogImportHealth(
  runner: CatalogApiQueryRunner,
): Promise<readonly CatalogImportHealth[]> {
  const result = await runner.query(`
    select source_id as "sourceId", display_name as "displayName", status,
           finished_at as "finishedAt", failure_classification as "failureClassification",
           candidate_count as "candidateCount", held_page_count as "heldPageCount",
           has_stale_running as "hasStaleRunning"
    from catalog_api.import_health
    order by source_id
  `);
  return z.array(importHealthSchema).parse(result.rows);
}
