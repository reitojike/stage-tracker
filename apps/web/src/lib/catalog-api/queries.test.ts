import { describe, expect, it, vi } from "vitest";
import {
  instantSchema,
  eventIdSchema,
  occurrenceIdSchema,
  tokyoCalendarDateSchema,
} from "@stage-tracker/domain";
import type { CatalogApiQueryRunner } from "./db";

vi.mock("server-only", () => ({}));

const {
  listClassifications,
  listCatalogImportHealth,
  getCatalogEventDetail,
  getCatalogOccurrenceDetail,
  listCatalogEventsInRange,
  listCatalogTicketDeadlines,
} = await import("./queries");

const FORBIDDEN_PERSONAL_KEYS = new Set([
  "ownerId",
  "owner_id",
  "userId",
  "user_id",
  "participation",
  "participations",
  "participationStatus",
  "myState",
  "my_state",
  "userTicketState",
  "invitation",
  "invitations",
  "personalSchedule",
  "scheduleEntry",
  "email",
  "sourceKey",
  "source_key",
]);

function collectKeys(
  value: unknown,
  keys: Set<string> = new Set(),
): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectKeys(item, keys);
    }
    return keys;
  }
  if (typeof value === "object" && value !== null) {
    for (const [key, nested] of Object.entries(value)) {
      keys.add(key);
      collectKeys(nested, keys);
    }
  }
  return keys;
}

function assertNoPersonalState(payload: unknown): void {
  const keys = collectKeys(payload);
  const forbidden = [...keys].filter((key) => FORBIDDEN_PERSONAL_KEYS.has(key));
  expect(forbidden).toEqual([]);
}

function assertQueriesOnlyCatalogApiViews(sqlList: readonly string[]): void {
  for (const sql of sqlList) {
    expect(sql).toMatch(/\bfrom\s+catalog_api\./i);
    expect(sql).not.toMatch(/\bpublic\./i);
    expect(sql).not.toMatch(/\bauth\./i);
    expect(sql).not.toMatch(/occurrence_participations/i);
    expect(sql).not.toMatch(/user_ticket_opportunity_states/i);
    expect(sql).not.toMatch(/personal_schedule/i);
  }
}

const EVENT_ID_1 = "00000000-0000-4000-8000-000000000001";
const EVENT_ID_2 = "00000000-0000-4000-8000-000000000002";
const GENRE_ID_1 = "00000000-0000-4000-8000-000000000010";
const GROUP_ID_1 = "00000000-0000-4000-8000-000000000020";
const OCC_ID_1 = "00000000-0000-4000-8000-000000000101";
const OCC_ID_2 = "00000000-0000-4000-8000-000000000102";
const OPP_ID_1 = "00000000-0000-4000-8000-000000000201";
const OPP_ID_2 = "00000000-0000-4000-8000-000000000202";
const MS_DATE_ID = "00000000-0000-4000-8000-000000000301";
const MS_DATETIME_ID = "00000000-0000-4000-8000-000000000302";
const MS_WINDOW_ID = "00000000-0000-4000-8000-000000000303";

describe("Catalog API v1 read queries", () => {
  it("lists overlapping events (including 0-occurrence events) with ordered occurrences and zero personal fields", async () => {
    const executedSql: string[] = [];
    const runner: CatalogApiQueryRunner = {
      async query(sql) {
        executedSql.push(sql);
        if (sql.includes("from catalog_api.events")) {
          return {
            rows: [
              {
                id: EVENT_ID_1,
                title: "十二月大歌舞伎",
                venue: "歌舞伎座",
                source_url: "https://example.test/kabuki",
                memo: "共有メモ",
                starts_on: "2026-12-01",
                ends_on: "2026-12-26",
                canceled_at: null,
                is_canceled: false,
                genre_id: GENRE_ID_1,
                genre_key: "kabuki",
                genre_display_name: "歌舞伎",
                created_at: new Date("2026-11-01T00:00:00.000Z"),
                updated_at: new Date("2026-11-02T00:00:00.000Z"),
              },
              {
                id: EVENT_ID_2,
                title: "日程未公表公演",
                venue: null,
                source_url: null,
                memo: null,
                starts_on: "2026-12-10",
                ends_on: "2026-12-15",
                canceled_at: null,
                is_canceled: false,
                genre_id: null,
                genre_key: null,
                genre_display_name: null,
                created_at: "2026-11-01T00:00:00.000Z",
                updated_at: "2026-11-01T00:00:00.000Z",
              },
            ],
          };
        }
        if (sql.includes("from catalog_api.event_groups")) {
          return {
            rows: [
              {
                event_id: EVENT_ID_1,
                group_id: GROUP_ID_1,
                group_key: "group-a",
                group_display_name: "テスト組",
              },
            ],
          };
        }
        if (sql.includes("from catalog_api.occurrences")) {
          return {
            rows: [
              {
                id: OCC_ID_2,
                event_id: EVENT_ID_1,
                doors_at: null,
                starts_at: "2026-12-10T09:00:00.000Z",
                ends_at: null,
                canceled_at: "2026-12-05T00:00:00.000Z",
                is_canceled: true,
                is_effectively_canceled: true,
                created_at: "2026-11-01T00:00:00.000Z",
                updated_at: "2026-11-05T00:00:00.000Z",
              },
              {
                id: OCC_ID_1,
                event_id: EVENT_ID_1,
                doors_at: "2026-12-10T01:30:00.000Z",
                starts_at: "2026-12-10T02:00:00.000Z",
                ends_at: "2026-12-10T05:00:00.000Z",
                canceled_at: null,
                is_canceled: false,
                is_effectively_canceled: false,
                created_at: "2026-11-01T00:00:00.000Z",
                updated_at: "2026-11-01T00:00:00.000Z",
              },
            ],
          };
        }
        throw new Error(`Unexpected SQL: ${sql}`);
      },
    };

    const events = await listCatalogEventsInRange(runner, {
      from: tokyoCalendarDateSchema.parse("2026-12-01"),
      to: tokyoCalendarDateSchema.parse("2026-12-31"),
    });

    assertQueriesOnlyCatalogApiViews(executedSql);
    assertNoPersonalState(events);
    expect(events).toHaveLength(2);
    expect(events[0]?.occurrences.map((o) => o.id)).toEqual([
      OCC_ID_1,
      OCC_ID_2,
    ]);
    expect(events[0]?.groups).toEqual([
      { id: GROUP_ID_1, key: "group-a", displayName: "テスト組" },
    ]);
    expect(events[1]?.occurrences).toEqual([]);
  });

  it("reads event detail with occurrences, ticket opportunities, and precision-preserving milestones", async () => {
    const executedSql: string[] = [];
    const runner: CatalogApiQueryRunner = {
      async query(sql) {
        executedSql.push(sql);
        if (sql.includes("from catalog_api.events")) {
          return {
            rows: [
              {
                id: EVENT_ID_1,
                title: "公演詳細テスト",
                venue: "宝塚大劇場",
                source_url: "https://example.test/event",
                memo: null,
                starts_on: "2027-01-10",
                ends_on: "2027-01-20",
                canceled_at: null,
                is_canceled: false,
                genre_id: null,
                genre_key: null,
                genre_display_name: null,
                created_at: "2026-11-01T00:00:00.000Z",
                updated_at: "2026-11-01T00:00:00.000Z",
              },
            ],
          };
        }
        if (sql.includes("from catalog_api.event_groups")) {
          return { rows: [] };
        }
        if (sql.includes("from catalog_api.occurrences")) {
          return {
            rows: [
              {
                id: OCC_ID_1,
                event_id: EVENT_ID_1,
                doors_at: null,
                starts_at: "2027-01-10T04:00:00.000Z",
                ends_at: null,
                canceled_at: null,
                is_canceled: false,
                is_effectively_canceled: false,
                created_at: "2026-11-01T00:00:00.000Z",
                updated_at: "2026-11-01T00:00:00.000Z",
              },
            ],
          };
        }
        if (sql.includes("from catalog_api.ticket_opportunities")) {
          return {
            rows: [
              {
                id: OPP_ID_1,
                event_id: EVENT_ID_1,
                target_scope: "event_wide",
                display_name: "一般前売",
                source_url: null,
                memo: null,
                event_title: "公演詳細テスト",
                event_venue: "宝塚大劇場",
                event_source_url: "https://example.test/event",
                event_starts_on: "2027-01-10",
                event_ends_on: "2027-01-20",
                event_canceled_at: null,
                official_url: "https://example.test/event",
                is_effectively_canceled: false,
                created_at: "2026-11-01T00:00:00.000Z",
                updated_at: "2026-11-01T00:00:00.000Z",
              },
            ],
          };
        }
        if (sql.includes("from catalog_api.ticket_opportunity_milestones")) {
          return {
            rows: [
              {
                id: MS_DATE_ID,
                opportunity_id: OPP_ID_1,
                event_id: EVENT_ID_1,
                milestone_type: "sale_start",
                temporal_precision: "date",
                date_value: "2026-12-20",
                at: null,
                starts_at: null,
                ends_at: null,
                created_at: "2026-11-01T00:00:00.000Z",
                updated_at: "2026-11-01T00:00:00.000Z",
              },
            ],
          };
        }
        if (
          sql.includes("from catalog_api.ticket_opportunity_target_occurrences")
        ) {
          return { rows: [] };
        }
        throw new Error(`Unexpected SQL: ${sql}`);
      },
    };

    const detail = await getCatalogEventDetail(
      runner,
      eventIdSchema.parse(EVENT_ID_1),
    );
    assertQueriesOnlyCatalogApiViews(executedSql);
    assertNoPersonalState(detail);
    expect(detail?.ticketOpportunities).toHaveLength(1);
    const ms = detail?.ticketOpportunities[0]?.milestones[0];
    expect(ms).toEqual({
      id: MS_DATE_ID,
      opportunityId: OPP_ID_1,
      milestoneType: "sale_start",
      temporalPrecision: "date",
      dateValue: "2026-12-20",
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
    });
    expect(ms !== undefined && "at" in ms).toBe(false);
    expect(ms !== undefined && "startsAt" in ms).toBe(false);
    expect(ms !== undefined && "endsAt" in ms).toBe(false);
  });

  it("reads occurrence detail with parent event context and returns null when missing", async () => {
    const executedSql: string[] = [];
    const runner: CatalogApiQueryRunner = {
      async query(sql) {
        executedSql.push(sql);
        if (sql.includes("from catalog_api.occurrences")) {
          return {
            rows: [
              {
                id: OCC_ID_1,
                event_id: EVENT_ID_1,
                doors_at: null,
                starts_at: "2027-01-10T04:00:00.000Z",
                ends_at: null,
                canceled_at: null,
                is_canceled: false,
                is_effectively_canceled: true,
                created_at: "2026-11-01T00:00:00.000Z",
                updated_at: "2026-11-01T00:00:00.000Z",
              },
            ],
          };
        }
        if (sql.includes("from catalog_api.events")) {
          return {
            rows: [
              {
                id: EVENT_ID_1,
                title: "親中止公演",
                venue: "歌舞伎座",
                source_url: "https://example.test/canceled",
                memo: null,
                starts_on: "2027-01-10",
                ends_on: "2027-01-10",
                canceled_at: "2026-12-14T00:00:00.000Z",
                is_canceled: true,
                genre_id: null,
                genre_key: null,
                genre_display_name: null,
                created_at: "2026-11-01T00:00:00.000Z",
                updated_at: "2026-12-14T00:00:00.000Z",
              },
            ],
          };
        }
        if (sql.includes("from catalog_api.event_groups")) {
          return { rows: [] };
        }
        throw new Error(`Unexpected SQL: ${sql}`);
      },
    };

    const detail = await getCatalogOccurrenceDetail(
      runner,
      occurrenceIdSchema.parse(OCC_ID_1),
    );
    assertQueriesOnlyCatalogApiViews(executedSql);
    assertNoPersonalState(detail);
    expect(detail?.isEffectivelyCanceled).toBe(true);
    expect(detail?.event.title).toBe("親中止公演");

    const missingRunner: CatalogApiQueryRunner = {
      async query() {
        return { rows: [] };
      },
    };
    expect(
      await getCatalogOccurrenceDetail(
        missingRunner,
        occurrenceIdSchema.parse(OCC_ID_2),
      ),
    ).toBeNull();
  });

  it("lists ticket deadlines preserving date/datetime/window precision with effective cancellation and official URL", async () => {
    const executedSql: string[] = [];
    const runner: CatalogApiQueryRunner = {
      async query(sql) {
        executedSql.push(sql);
        if (sql.includes("from catalog_api.ticket_opportunity_milestones")) {
          return {
            rows: [
              {
                id: MS_WINDOW_ID,
                opportunity_id: OPP_ID_2,
                event_id: EVENT_ID_1,
                milestone_type: "payment_window",
                temporal_precision: "window",
                date_value: null,
                at: null,
                starts_at: "2026-12-18T01:00:00.000Z",
                ends_at: "2026-12-20T14:59:00.000Z",
                created_at: "2026-11-01T00:00:00.000Z",
                updated_at: "2026-11-01T00:00:00.000Z",
                target_scope: "selected_occurrences",
                display_name: "中止回限定先行",
                opportunity_source_url: "https://example.test/tickets/2",
                opportunity_memo: null,
                official_url: "https://example.test/tickets/2",
                is_effectively_canceled: true,
                event_title: "十二月大歌舞伎",
                event_venue: "歌舞伎座",
                event_source_url: "https://example.test/event",
                event_starts_on: "2027-01-10",
                event_ends_on: "2027-01-20",
                event_canceled_at: null,
              },
              {
                id: MS_DATE_ID,
                opportunity_id: OPP_ID_1,
                event_id: EVENT_ID_1,
                milestone_type: "sale_start",
                temporal_precision: "date",
                date_value: "2026-12-16",
                at: null,
                starts_at: null,
                ends_at: null,
                created_at: "2026-11-01T00:00:00.000Z",
                updated_at: "2026-11-01T00:00:00.000Z",
                target_scope: "event_wide",
                display_name: "一般前売",
                opportunity_source_url: null,
                opportunity_memo: null,
                official_url: "https://example.test/event",
                is_effectively_canceled: false,
                event_title: "十二月大歌舞伎",
                event_venue: "歌舞伎座",
                event_source_url: "https://example.test/event",
                event_starts_on: "2027-01-10",
                event_ends_on: "2027-01-20",
                event_canceled_at: null,
              },
              {
                id: MS_DATETIME_ID,
                opportunity_id: OPP_ID_1,
                event_id: EVENT_ID_1,
                milestone_type: "application_close",
                temporal_precision: "datetime",
                date_value: null,
                at: "2026-12-17T14:59:00.000Z",
                starts_at: null,
                ends_at: null,
                created_at: "2026-11-01T00:00:00.000Z",
                updated_at: "2026-11-01T00:00:00.000Z",
                target_scope: "event_wide",
                display_name: "一般前売",
                opportunity_source_url: null,
                opportunity_memo: null,
                official_url: "https://example.test/event",
                is_effectively_canceled: false,
                event_title: "十二月大歌舞伎",
                event_venue: "歌舞伎座",
                event_source_url: "https://example.test/event",
                event_starts_on: "2027-01-10",
                event_ends_on: "2027-01-20",
                event_canceled_at: null,
              },
            ],
          };
        }
        if (
          sql.includes("from catalog_api.ticket_opportunity_target_occurrences")
        ) {
          return {
            rows: [{ opportunity_id: OPP_ID_2, occurrence_id: OCC_ID_2 }],
          };
        }
        throw new Error(`Unexpected SQL: ${sql}`);
      },
    };

    const deadlines = await listCatalogTicketDeadlines(runner, {
      from: tokyoCalendarDateSchema.parse("2026-12-01"),
      to: tokyoCalendarDateSchema.parse("2026-12-31"),
      includeCanceled: true,
      milestoneType: null,
    });

    assertQueriesOnlyCatalogApiViews(executedSql);
    assertNoPersonalState(deadlines);
    expect(deadlines.map((d) => d.milestoneId)).toEqual([
      MS_DATE_ID,
      MS_DATETIME_ID,
      MS_WINDOW_ID,
    ]);

    const dateItem = deadlines[0];
    expect(dateItem?.temporalPrecision).toBe("date");
    if (dateItem?.temporalPrecision === "date") {
      expect(dateItem.dateValue).toBe("2026-12-16");
      expect("at" in dateItem).toBe(false);
      expect("startsAt" in dateItem).toBe(false);
      expect("endsAt" in dateItem).toBe(false);
      expect(JSON.stringify(dateItem)).not.toContain("2026-12-16T");
      expect(dateItem.isEffectivelyCanceled).toBe(false);
      expect(dateItem.officialUrl).toBe("https://example.test/event");
    }

    const datetimeItem = deadlines[1];
    expect(datetimeItem?.temporalPrecision).toBe("datetime");
    if (datetimeItem?.temporalPrecision === "datetime") {
      expect(datetimeItem.at).toBe("2026-12-17T14:59:00.000Z");
      expect("dateValue" in datetimeItem).toBe(false);
      expect("startsAt" in datetimeItem).toBe(false);
      expect("endsAt" in datetimeItem).toBe(false);
    }

    const windowItem = deadlines[2];
    expect(windowItem?.temporalPrecision).toBe("window");
    if (windowItem?.temporalPrecision === "window") {
      expect(windowItem.startsAt).toBe("2026-12-18T01:00:00.000Z");
      expect(windowItem.endsAt).toBe("2026-12-20T14:59:00.000Z");
      expect("dateValue" in windowItem).toBe(false);
      expect("at" in windowItem).toBe(false);
      expect(windowItem.isEffectivelyCanceled).toBe(true);
      expect(windowItem.officialUrl).toBe("https://example.test/tickets/2");
      expect(windowItem.opportunity.targetOccurrenceIds).toEqual([OCC_ID_2]);
    }
  });
});

it("binds literal search values to both list queries", async () => {
  const query = vi
    .fn<CatalogApiQueryRunner["query"]>()
    .mockResolvedValue({ rows: [] });
  const filters = {
    updatedSince: instantSchema.parse("2026-01-01T00:00:00Z"),
    genreKey: "play",
    groupKey: "stars",
    keyword: "100%_'",
  };
  const date = tokyoCalendarDateSchema.parse("2026-01-01");
  await listCatalogEventsInRange(
    { query },
    { from: date, to: date, ...filters },
  );
  await listCatalogTicketDeadlines(
    { query },
    {
      from: null,
      to: null,
      includeCanceled: true,
      milestoneType: null,
      ...filters,
    },
  );
  expect(query).toHaveBeenCalledTimes(2);
  for (const [index, [sql, params]] of query.mock.calls.entries()) {
    expect(params?.slice(-4)).toEqual(Object.values(filters));
    expect(sql).toContain(index === 0 ? "e.updated_at >=" : "m.updated_at >=");
    expect(sql).toContain("e.genre_key =");
    expect(sql).toContain("g.group_key =");
    expect(sql).toContain(
      index === 0 ? "strpos(lower(e.title)" : "strpos(lower(o.display_name)",
    );
    expect(sql).not.toContain(filters.keyword);
  }
});

it("selects distinct used classifications and strips extra fields", async () => {
  const item = {
    id: "11111111-1111-4111-8111-111111111111",
    key: "stage",
    displayName: "舞台",
  };
  const query = vi
    .fn<CatalogApiQueryRunner["query"]>()
    .mockResolvedValue({ rows: [{ ...item, ownerId: "private" }] });
  expect(await listClassifications({ query })).toEqual({
    genres: [item],
    groups: [item],
  });
  expect(query.mock.calls[0]?.[0]).toMatch(
    /select distinct genre_id[\s\S]*catalog_api.events where genre_id is not null/,
  );
  expect(query.mock.calls[1]?.[0]).toMatch(
    /select distinct group_id[\s\S]*catalog_api.event_groups/,
  );
});

it("reads only import summaries, including failed and stale runs", async () => {
  const base = {
    sourceId: "event.cynhn.calendar",
    displayName: "CYNHN",
    status: "completed",
    finishedAt: "2026-12-19T00:00:00.000Z",
    failureClassification: null,
    candidateCount: 3,
    heldPageCount: 2,
    hasStaleRunning: false,
  };
  const rows = [
    base,
    {
      ...base,
      status: "failed",
      failureClassification: "source_parse",
      candidateCount: 0,
      heldPageCount: 0,
    },
    { ...base, status: "running", finishedAt: null, hasStaleRunning: true },
  ];
  const query = vi.fn().mockResolvedValue({
    rows: rows.map((row) => ({
      ...row,
      failure_reason: "private",
      failure_url: "private",
    })),
  });
  expect(await listCatalogImportHealth({ query })).toEqual(rows);
  expect(query).toHaveBeenCalledWith(
    expect.stringContaining("from catalog_api.import_health"),
  );
});
