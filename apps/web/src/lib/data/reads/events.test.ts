import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";
import { eventIdSchema, instantSchema } from "@stage-tracker/domain";
import type { Database } from "../database.types";
import { server } from "@/test/msw/server";
import { getEventWithOccurrences } from "./events";

const SUPABASE_URL = "https://example-project.supabase.test";
const REST_URL = `${SUPABASE_URL}/rest/v1`;
const eventId = eventIdSchema.parse("11111111-1111-4111-8111-111111111111");

function createTestClient(): SupabaseClient<Database> {
  return createClient<Database>(SUPABASE_URL, "anon-key", {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function eventRow(overrides: Record<string, unknown> = {}) {
  return {
    id: eventId,
    owner_id: "22222222-2222-4222-8222-222222222222",
    title: "宝塚公演",
    venue: "東京宝塚劇場",
    source_url: null,
    memo: null,
    starts_on: "2026-03-05",
    ends_on: "2026-03-20",
    canceled_at: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    event_occurrences: [],
    ...overrides,
  };
}

afterEach(() => {
  server.resetHandlers();
});

describe("getEventWithOccurrences", () => {
  it("maps a valid event with zero occurrences", async () => {
    server.use(
      http.get(`${REST_URL}/events`, () =>
        HttpResponse.json([eventRow()], { status: 200 }),
      ),
    );

    const result = await getEventWithOccurrences(createTestClient(), eventId);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value[0]?.event.title).toBe("宝塚公演");
      expect(result.value[0]?.occurrences).toEqual([]);
    }
  });

  it("returns an empty successful result when the event is not found", async () => {
    server.use(
      http.get(`${REST_URL}/events`, () =>
        HttpResponse.json([], { status: 200 }),
      ),
    );

    await expect(
      getEventWithOccurrences(createTestClient(), eventId),
    ).resolves.toEqual({
      ok: true,
      value: [],
    });
  });

  // Issue #1166 (stage 4, U1): a merge source keeps `canceled_at`, so the
  // detail read must exclude it or its URL would render a 「中止」 Event that
  // never happened (Spec 005 EV-027). The handler emulates PostgREST's
  // `is.null` filter so the test fails if the read stops requesting it.
  it("reads a merged Event as not found but keeps an ordinary canceled Event", async () => {
    const rowsById = new Map<string, Record<string, unknown>>([
      [
        eventId,
        eventRow({
          canceled_at: "2026-02-02T00:00:00Z",
          merged_into_event_id: "33333333-3333-4333-8333-333333333333",
        }),
      ],
      [
        "44444444-4444-4444-8444-444444444444",
        eventRow({
          id: "44444444-4444-4444-8444-444444444444",
          canceled_at: "2026-02-01T00:00:00Z",
          merged_into_event_id: null,
        }),
      ],
    ]);
    server.use(
      http.get(`${REST_URL}/events`, ({ request }) => {
        const url = new URL(request.url);
        expect(url.searchParams.get("merged_into_event_id")).toBe("is.null");
        const id = url.searchParams.get("id")?.replace(/^eq\./, "") ?? "";
        const row = rowsById.get(id);
        return HttpResponse.json(
          row !== undefined && row.merged_into_event_id === null ? [row] : [],
          { status: 200 },
        );
      }),
    );

    await expect(
      getEventWithOccurrences(createTestClient(), eventId),
    ).resolves.toEqual({ ok: true, value: [] });

    const canceled = await getEventWithOccurrences(
      createTestClient(),
      eventIdSchema.parse("44444444-4444-4444-8444-444444444444"),
    );
    expect(canceled.ok).toBe(true);
    if (canceled.ok) {
      expect(canceled.value).toHaveLength(1);
      expect(canceled.value[0]?.event.canceledAt).toBe(
        "2026-02-01T00:00:00.000Z",
      );
    }
  });

  it("sorts occurrences chronologically after domain mapping", async () => {
    server.use(
      http.get(`${REST_URL}/events`, () =>
        HttpResponse.json(
          [
            eventRow({
              event_occurrences: [
                {
                  id: "33333333-3333-4333-8333-333333333333",
                  event_id: eventId,
                  starts_at: "2026-03-10T10:00:00Z",
                  ends_at: null,
                  doors_at: null,
                  canceled_at: null,
                  created_at: "2026-01-01T00:00:00Z",
                  updated_at: "2026-01-01T00:00:00Z",
                },
                {
                  id: "44444444-4444-4444-8444-444444444444",
                  event_id: eventId,
                  starts_at: "2026-03-05T10:00:00Z",
                  ends_at: null,
                  doors_at: null,
                  canceled_at: null,
                  created_at: "2026-01-01T00:00:00Z",
                  updated_at: "2026-01-01T00:00:00Z",
                },
              ],
            }),
          ],
          { status: 200 },
        ),
      ),
    );

    const result = await getEventWithOccurrences(createTestClient(), eventId);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(
        result.value[0]?.occurrences.map((occurrence) => occurrence.id),
      ).toEqual([
        "44444444-4444-4444-8444-444444444444",
        "33333333-3333-4333-8333-333333333333",
      ]);
    }
  });

  it("returns failure when a mapped row is malformed", async () => {
    server.use(
      http.get(`${REST_URL}/events`, () =>
        HttpResponse.json([eventRow({ title: null })], { status: 200 }),
      ),
    );

    const result = await getEventWithOccurrences(createTestClient(), eventId);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe("failure");
    }
  });

  it("returns failure when the query fails", async () => {
    server.use(
      http.get(`${REST_URL}/events`, () =>
        HttpResponse.json(
          { code: "PGRST000", message: "database unavailable" },
          { status: 500 },
        ),
      ),
    );

    const result = await getEventWithOccurrences(createTestClient(), eventId);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe("failure");
    }
  });
});

describe("getEventWithOccurrences freshness (Issue #1142)", () => {
  it("embeds the freshness row and maps it for the shared derivation", async () => {
    let select: string | null = null;
    server.use(
      http.get(`${REST_URL}/events`, ({ request }) => {
        select = new URL(request.url).searchParams.get("select");
        return HttpResponse.json(
          [
            eventRow({
              event_freshness: {
                content_changed_at: "2026-02-01T00:00:00Z",
                source_url: "https://kageki.hankyu.co.jp/revue/2026/a.html",
                last_checked_at: "2026-02-10T00:00:00Z",
              },
            }),
          ],
          { status: 200 },
        );
      }),
    );

    const result = await getEventWithOccurrences(createTestClient(), eventId);

    expect(select).toBe(
      "*,event_occurrences(*),event_freshness(content_changed_at,source_url,last_checked_at),genres(*),event_groups(groups(*))",
    );
    expect(result.ok && result.value[0]?.freshness).toEqual({
      createdAt: instantSchema.parse("2026-01-01T00:00:00Z"),
      contentChangedAt: instantSchema.parse("2026-02-01T00:00:00Z"),
      sourceCheck: {
        sourceUrl: "https://kageki.hankyu.co.jp/revue/2026/a.html",
        checkedAt: instantSchema.parse("2026-02-10T00:00:00Z"),
      },
    });
  });

  it("keeps an Event without a freshness row readable", async () => {
    server.use(
      http.get(`${REST_URL}/events`, () =>
        HttpResponse.json([eventRow({ event_freshness: null })], {
          status: 200,
        }),
      ),
    );

    const result = await getEventWithOccurrences(createTestClient(), eventId);

    expect(result.ok && result.value[0]?.freshness).toEqual({
      createdAt: instantSchema.parse("2026-01-01T00:00:00Z"),
      contentChangedAt: null,
      sourceCheck: null,
    });
  });
});

describe("getEventWithOccurrences classification (Issue #1132)", () => {
  it("maps embedded genre and deterministically ordered groups", async () => {
    server.use(
      http.get(`${REST_URL}/events`, () =>
        HttpResponse.json(
          [
            eventRow({
              genres: {
                id: "55555555-5555-4555-8555-555555555555",
                key: "takarazuka",
                display_name: "宝塚",
                sort_order: 1,
              },
              event_groups: [
                {
                  groups: {
                    id: "66666666-6666-4666-8666-666666666666",
                    key: "hoshi",
                    display_name: "星組",
                  },
                },
                {
                  groups: {
                    id: "77777777-7777-4777-8777-777777777777",
                    key: "tsuki",
                    display_name: "月組",
                  },
                },
              ],
            }),
          ],
          { status: 200 },
        ),
      ),
    );

    const result = await getEventWithOccurrences(createTestClient(), eventId);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value[0]?.genre).toEqual({
        id: "55555555-5555-4555-8555-555555555555",
        key: "takarazuka",
        displayName: "宝塚",
        sortOrder: 1,
      });
      expect(result.value[0]?.groups).toEqual([
        {
          id: "77777777-7777-4777-8777-777777777777",
          key: "tsuki",
          displayName: "月組",
        },
        {
          id: "66666666-6666-4666-8666-666666666666",
          key: "hoshi",
          displayName: "星組",
        },
      ]);
    }
  });

  it("maps an unclassified event without fabricating genre or groups", async () => {
    server.use(
      http.get(`${REST_URL}/events`, () =>
        HttpResponse.json([eventRow({ genres: null, event_groups: [] })], {
          status: 200,
        }),
      ),
    );

    const result = await getEventWithOccurrences(createTestClient(), eventId);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value[0]?.genre).toBeNull();
      expect(result.value[0]?.groups).toEqual([]);
    }
  });

  it("fails closed when an embedded event_groups target is missing", async () => {
    server.use(
      http.get(`${REST_URL}/events`, () =>
        HttpResponse.json([eventRow({ event_groups: [{ groups: null }] })], {
          status: 200,
        }),
      ),
    );

    const result = await getEventWithOccurrences(createTestClient(), eventId);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe("failure");
    }
  });
});
