import "server-only";
import { z } from "zod";
import {
  compareTokyoCalendarDates,
  differenceTokyoCalendarDates,
  eventIdSchema,
  instantSchema,
  occurrenceIdSchema,
  ticketOpportunityMilestoneTypeSchema,
  tokyoCalendarDateSchema,
  type TicketOpportunityMilestoneType,
  type TokyoCalendarDate,
} from "@stage-tracker/domain";
import { getCatalogApiQueryRunner } from "@/lib/catalog-api/db";
import { classifyCatalogApiError } from "@/lib/catalog-api/error-classification";
import {
  getCatalogEventDetail,
  listCatalogImportHealth,
  type CatalogImportHealth,
  getCatalogOccurrenceDetail,
  listCatalogEventsInRange,
  listClassifications,
  listCatalogTicketDeadlines,
  type CatalogApiEventDetail,
  type CatalogApiEventWithOccurrences,
  type CatalogApiOccurrenceDetail,
  type CatalogApiTicketDeadline,
} from "@/lib/catalog-api/queries";

/**
 * Shared Catalog Read API operations (Issues #1029 / #1035).
 *
 * Both the REST v1 route handlers (`/api/v1/catalog/**`) and the MCP wrapper
 * (`/api/mcp`) call these functions after authorization, so input validation,
 * the read functions in `queries.ts`, and the response bodies stay identical
 * between the two transports. Raw inputs are the same strings (or `null` when
 * absent) that REST v1 receives as path segments / query parameters.
 */

export type CatalogApiErrorCode =
  | "invalid_query"
  | "invalid_event_id"
  | "invalid_occurrence_id"
  | "not_found"
  | "not_configured"
  | "query_failed";

export interface CatalogApiOperationFailure {
  readonly ok: false;
  readonly status: 400 | 404 | 500 | 503;
  readonly error: CatalogApiErrorCode;
}

export type CatalogApiOperationResult<TBody> =
  { readonly ok: true; readonly body: TBody } | CatalogApiOperationFailure;

function failure(
  status: CatalogApiOperationFailure["status"],
  error: CatalogApiErrorCode,
): CatalogApiOperationFailure {
  return { ok: false, status, error };
}

type OptionalParse<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false };

function parseOptionalDate(
  raw: string | null,
): OptionalParse<TokyoCalendarDate | null> {
  if (raw === null) {
    return { ok: true, value: null };
  }
  const parsed = tokyoCalendarDateSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false };
  }
  return { ok: true, value: parsed.data };
}

function parseOptionalIncludeCanceled(
  raw: string | null,
): OptionalParse<boolean> {
  if (raw === null || raw === "true") {
    return { ok: true, value: true };
  }
  if (raw === "false") {
    return { ok: true, value: false };
  }
  return { ok: false };
}

function parseOptionalMilestoneType(
  raw: string | null,
): OptionalParse<TicketOpportunityMilestoneType | null> {
  if (raw === null) {
    return { ok: true, value: null };
  }
  const parsed = ticketOpportunityMilestoneTypeSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false };
  }
  return { ok: true, value: parsed.data };
}

const MAX_RANGE_DAYS = 366;
export type CatalogApiOperationName =
  | "events"
  | "event-detail"
  | "occurrence-detail"
  | "ticket-deadlines"
  | "import-health";

function logCatalogApiOperationFailure(
  operation: CatalogApiOperationName,
  startedAt: number,
  error: unknown,
): void {
  const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
  console.error("Catalog API v1 operation failed", {
    operation,
    durationMs,
    ...classifyCatalogApiError(error),
  });
}

/**
 * Returns `true` when both bounds are present and the inclusive Asia/Tokyo
 * day count exceeds {@link MAX_RANGE_DAYS}; callers reject it as
 * `400 invalid_query` before reading the catalog (#1139 enablement stage).
 *
 * A missing bound (ticket deadlines only: one-sided or fully open ranges)
 * has no defined day count, so it is never limited here and keeps the
 * existing behavior. The warning stays so rejected callers remain
 * observable in production logs, since `invalid_query` is otherwise unlogged.
 */
function exceedsMaxRange(
  operation: "events" | "ticket-deadlines",
  from: TokyoCalendarDate | null,
  to: TokyoCalendarDate | null,
): boolean {
  if (from === null || to === null) return false;
  const days = differenceTokyoCalendarDates(from, to) + 1;
  if (days <= MAX_RANGE_DAYS) return false;
  console.warn("Catalog API v1 range exceeded", {
    operation,
    days,
    maxDays: MAX_RANGE_DAYS,
  });
  return true;
}

const term = z
  .string()
  .trim()
  .min(1)
  .refine((value) => !value.includes("\0"))
  .optional();
const options = z.object({
  updatedSince: instantSchema.optional(),
  genreKey: term,
  groupKey: term,
  keyword: term,
  includeClassifications: z.enum(["true", "false"]).optional(),
});

type ListOptions = Partial<
  Record<keyof typeof options.shape, string | undefined>
>;

export function catalogListOptions(params: URLSearchParams): ListOptions {
  const result: ListOptions = {};
  for (const key of options.keyof().options) {
    const value = params.get(key);
    if (value !== null) result[key] = value;
  }
  return result;
}

interface ClassificationBody {
  readonly classifications?: Awaited<ReturnType<typeof listClassifications>>;
}

export interface CatalogEventsInRangeBody extends ClassificationBody {
  readonly range: {
    readonly from: TokyoCalendarDate;
    readonly to: TokyoCalendarDate;
  };
  readonly events: readonly CatalogApiEventWithOccurrences[];
}

/**
 * Events overlapping `[from, to]` (both required, inclusive Asia/Tokyo
 * calendar dates, `from <= to`, at most 366 inclusive days; longer ranges
 * are rejected as `400 invalid_query`).
 */
export async function readCatalogEventsInRange(
  input: ListOptions & {
    readonly from: string | null;
    readonly to: string | null;
  },
): Promise<CatalogApiOperationResult<CatalogEventsInRangeBody>> {
  const fromParsed = tokyoCalendarDateSchema.safeParse(input.from);
  const toParsed = tokyoCalendarDateSchema.safeParse(input.to);
  if (
    !fromParsed.success ||
    !toParsed.success ||
    compareTokyoCalendarDates(fromParsed.data, toParsed.data) > 0
  ) {
    return failure(400, "invalid_query");
  }

  const parsed = options.safeParse(input);
  if (!parsed.success) return failure(400, "invalid_query");
  const { includeClassifications, ...search } = parsed.data;
  if (exceedsMaxRange("events", fromParsed.data, toParsed.data)) {
    return failure(400, "invalid_query");
  }
  const runner = getCatalogApiQueryRunner();
  if (runner === null) {
    return failure(503, "not_configured");
  }

  const startedAt = performance.now();
  try {
    const events = await listCatalogEventsInRange(runner, {
      ...search,
      from: fromParsed.data,
      to: toParsed.data,
    });
    return {
      ok: true,
      body: {
        range: { from: fromParsed.data, to: toParsed.data },
        events,
        ...(includeClassifications === "true"
          ? { classifications: await listClassifications(runner) }
          : {}),
      },
    };
  } catch (error) {
    logCatalogApiOperationFailure("events", startedAt, error);
    return failure(500, "query_failed");
  }
}

export interface CatalogEventDetailBody {
  readonly event: CatalogApiEventDetail;
}

/** One Event with Occurrences, TicketOpportunities, and milestones. */
export async function readCatalogEventDetail(
  rawEventId: string,
): Promise<CatalogApiOperationResult<CatalogEventDetailBody>> {
  const parsedEventId = eventIdSchema.safeParse(rawEventId);
  if (!parsedEventId.success) {
    return failure(400, "invalid_event_id");
  }

  const runner = getCatalogApiQueryRunner();
  if (runner === null) {
    return failure(503, "not_configured");
  }

  const startedAt = performance.now();
  try {
    const event = await getCatalogEventDetail(runner, parsedEventId.data);
    if (event === null) {
      return failure(404, "not_found");
    }
    return { ok: true, body: { event } };
  } catch (error) {
    logCatalogApiOperationFailure("event-detail", startedAt, error);
    return failure(500, "query_failed");
  }
}

export interface CatalogOccurrenceDetailBody {
  readonly occurrence: CatalogApiOccurrenceDetail;
}

/** One Occurrence with its parent Event summary. */
export async function readCatalogOccurrenceDetail(
  rawOccurrenceId: string,
): Promise<CatalogApiOperationResult<CatalogOccurrenceDetailBody>> {
  const parsedOccurrenceId = occurrenceIdSchema.safeParse(rawOccurrenceId);
  if (!parsedOccurrenceId.success) {
    return failure(400, "invalid_occurrence_id");
  }

  const runner = getCatalogApiQueryRunner();
  if (runner === null) {
    return failure(503, "not_configured");
  }

  const startedAt = performance.now();
  try {
    const occurrence = await getCatalogOccurrenceDetail(
      runner,
      parsedOccurrenceId.data,
    );
    if (occurrence === null) {
      return failure(404, "not_found");
    }
    return { ok: true, body: { occurrence } };
  } catch (error) {
    logCatalogApiOperationFailure("occurrence-detail", startedAt, error);
    return failure(500, "query_failed");
  }
}

export interface CatalogTicketDeadlinesBody extends ClassificationBody {
  readonly filters: {
    readonly from: TokyoCalendarDate | null;
    readonly to: TokyoCalendarDate | null;
    readonly includeCanceled: boolean;
    readonly milestoneType: TicketOpportunityMilestoneType | null;
  };
  readonly deadlines: readonly CatalogApiTicketDeadline[];
}

/**
 * Ticket deadlines preserving exact temporal precision. All filters are
 * optional: `from` / `to` (inclusive Asia/Tokyo effective dates, `from <= to`
 * and at most 366 inclusive days when both are present; one-sided or omitted
 * ranges are not limited), `includeCanceled` (`"true"` | `"false"`, default
 * `true`), and `milestoneType`.
 */
export async function readCatalogTicketDeadlines(
  input: ListOptions & {
    readonly from: string | null;
    readonly to: string | null;
    readonly includeCanceled: string | null;
    readonly milestoneType: string | null;
  },
): Promise<CatalogApiOperationResult<CatalogTicketDeadlinesBody>> {
  const from = parseOptionalDate(input.from);
  const to = parseOptionalDate(input.to);
  const includeCanceled = parseOptionalIncludeCanceled(input.includeCanceled);
  const milestoneType = parseOptionalMilestoneType(input.milestoneType);

  if (
    !from.ok ||
    !to.ok ||
    !includeCanceled.ok ||
    !milestoneType.ok ||
    (from.value !== null &&
      to.value !== null &&
      compareTokyoCalendarDates(from.value, to.value) > 0)
  ) {
    return failure(400, "invalid_query");
  }

  const parsed = options.safeParse(input);
  if (!parsed.success) return failure(400, "invalid_query");
  const { includeClassifications, ...search } = parsed.data;
  if (exceedsMaxRange("ticket-deadlines", from.value, to.value)) {
    return failure(400, "invalid_query");
  }
  const runner = getCatalogApiQueryRunner();
  if (runner === null) {
    return failure(503, "not_configured");
  }

  const filters = {
    ...search,
    from: from.value,
    to: to.value,
    includeCanceled: includeCanceled.value,
    milestoneType: milestoneType.value,
  };

  const startedAt = performance.now();
  try {
    const deadlines = await listCatalogTicketDeadlines(runner, filters);
    return {
      ok: true,
      body: {
        filters,
        deadlines,
        ...(includeClassifications === "true"
          ? { classifications: await listClassifications(runner) }
          : {}),
      },
    };
  } catch (error) {
    logCatalogApiOperationFailure("ticket-deadlines", startedAt, error);
    return failure(500, "query_failed");
  }
}

export async function readCatalogImportHealth(): Promise<
  CatalogApiOperationResult<{
    readonly sources: readonly CatalogImportHealth[];
  }>
> {
  const runner = getCatalogApiQueryRunner();
  if (runner === null) return failure(503, "not_configured");
  const startedAt = performance.now();
  try {
    return {
      ok: true,
      body: { sources: await listCatalogImportHealth(runner) },
    };
  } catch (error) {
    logCatalogApiOperationFailure("import-health", startedAt, error);
    return failure(500, "query_failed");
  }
}
