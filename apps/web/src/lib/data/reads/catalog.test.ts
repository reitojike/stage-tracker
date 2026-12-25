import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";
import {
  eventIdSchema,
  groupIdSchema,
  tokyoCalendarDateSchema,
} from "@stage-tracker/domain";
import type { Database } from "@/lib/data/database.types";
import { server } from "@/test/msw/server";
import {
  listCatalogGenres,
  listCatalogGroups,
  listCatalogVenues,
  listEventCatalogInRange,
  listEventClassificationsByIds,
  listGroupsByIds,
  listUpcomingEventCatalog,
} from "./catalog";

const SUPABASE_URL = "https://example-project.supabase.test";
const REST_URL = `${SUPABASE_URL}/rest/v1`;

function createTestClient(): SupabaseClient<Database> {
  return createClient<Database>(SUPABASE_URL, "anon-key", {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

afterEach(() => {
  server.resetHandlers();
});

const range = {
  startsOn: tokyoCalendarDateSchema.parse("2026-03-01"),
  endsOn: tokyoCalendarDateSchema.parse("2026-03-31"),
};

describe("listEventCatalogInRange", () => {
  it("classifies a 0-row success as empty (ok with an empty array)", async () => {
    server.use(
      http.get(`${REST_URL}/events`, () =>
        HttpResponse.json([], { status: 200 }),
      ),
    );

    const result = await listEventCatalogInRange(createTestClient(), range);

    expect(result).toEqual({ ok: true, value: [] });
  });

  it("maps a populated success, including a 0-occurrence event and its classification", async () => {
    server.use(
      http.get(`${REST_URL}/events`, () =>
        HttpResponse.json(
          [
            {
              id: "11111111-1111-4111-8111-111111111111",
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
              // Event range known, no occurrences announced yet - a valid
              // state under Spec 005's Event range semantics.
              event_occurrences: [],
              genres: {
                id: "33333333-3333-4333-8333-333333333333",
                key: "takarazuka",
                display_name: "宝塚",
                sort_order: 1,
              },
              event_groups: [
                { group_id: "44444444-4444-4444-8444-444444444444" },
              ],
            },
          ],
          { status: 200 },
        ),
      ),
    );

    const result = await listEventCatalogInRange(createTestClient(), range);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toHaveLength(1);
      const entry = result.value[0];
      expect(entry?.occurrences).toEqual([]);
      expect(entry?.classification.genre?.key).toBe("takarazuka");
      expect(entry?.classification.groupIds).toEqual([
        "44444444-4444-4444-8444-444444444444",
      ]);
    }
  });

  it("maps an unclassified event (null genre, no groups) without inventing a classification", async () => {
    server.use(
      http.get(`${REST_URL}/events`, () =>
        HttpResponse.json(
          [
            {
              id: "11111111-1111-4111-8111-111111111111",
              owner_id: "22222222-2222-4222-8222-222222222222",
              title: "未分類公演",
              venue: null,
              source_url: null,
              memo: null,
              starts_on: "2026-03-05",
              ends_on: "2026-03-05",
              canceled_at: null,
              created_at: "2026-01-01T00:00:00Z",
              updated_at: "2026-01-01T00:00:00Z",
              event_occurrences: [],
              genres: null,
              event_groups: [],
            },
          ],
          { status: 200 },
        ),
      ),
    );

    const result = await listEventCatalogInRange(createTestClient(), range);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value[0]?.classification.genre).toBeNull();
      expect(result.value[0]?.classification.groupIds).toEqual([]);
    }
  });

  it("classifies a permission-denied response as unavailable (never empty)", async () => {
    server.use(
      http.get(`${REST_URL}/events`, () =>
        HttpResponse.json(
          {
            message: "permission denied",
            details: "",
            hint: "",
            code: "42501",
          },
          { status: 403 },
        ),
      ),
    );

    const result = await listEventCatalogInRange(createTestClient(), range);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe("permission-denied");
    }
  });
});

describe("listUpcomingEventCatalog", () => {
  const today = tokyoCalendarDateSchema.parse("2026-03-15");

  it("queries ends_on >= today ordered by starts_on asc and maps summary rows", async () => {
    server.use(
      http.get(`${REST_URL}/events`, ({ request }) => {
        const url = new URL(request.url);
        expect(url.searchParams.get("ends_on")).toBe("gte.2026-03-15");
        expect(url.searchParams.get("order")).toBe(
          "starts_on.asc,ends_on.asc,id.asc",
        );
        expect(url.searchParams.get("select")).not.toContain(
          "event_occurrences",
        );
        return HttpResponse.json(
          [
            {
              id: "11111111-1111-4111-8111-111111111111",
              owner_id: "22222222-2222-4222-8222-222222222222",
              title: "開催中の公演",
              venue: "東京宝塚劇場",
              source_url: null,
              memo: null,
              starts_on: "2026-03-01",
              ends_on: "2026-03-20",
              canceled_at: null,
              created_at: "2026-01-01T00:00:00Z",
              updated_at: "2026-01-01T00:00:00Z",
              genres: {
                id: "33333333-3333-4333-8333-333333333333",
                key: "takarazuka",
                display_name: "宝塚",
                sort_order: 1,
              },
              event_groups: [
                { group_id: "44444444-4444-4444-8444-444444444444" },
              ],
            },
          ],
          { status: 200, headers: { "content-range": "0-0/1" } },
        );
      }),
    );

    const result = await listUpcomingEventCatalog(createTestClient(), today);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toHaveLength(1);
      expect(result.value[0]?.event.title).toBe("開催中の公演");
      expect(result.value[0]?.occurrences).toEqual([]);
      expect(result.value[0]?.classification.genre?.key).toBe("takarazuka");
      expect(result.value[0]?.classification.groupIds).toEqual([
        "44444444-4444-4444-8444-444444444444",
      ]);
    }
  });

  it("returns an empty array on 0-row success", async () => {
    server.use(
      http.get(`${REST_URL}/events`, () =>
        HttpResponse.json([], {
          status: 200,
          headers: { "content-range": "*/0" },
        }),
      ),
    );

    const result = await listUpcomingEventCatalog(createTestClient(), today);

    expect(result).toEqual({ ok: true, value: [] });
  });

  it("pages through more than PAGE_SIZE (500) upcoming events without silent truncation", async () => {
    let requestCount = 0;
    server.use(
      http.get(`${REST_URL}/events`, ({ request }) => {
        requestCount += 1;
        const url = new URL(request.url);
        const offset = url.searchParams.get("offset");
        if (offset === "0") {
          const rows = Array.from({ length: 500 }, (_, i) => ({
            id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
            owner_id: "22222222-2222-4222-8222-222222222222",
            title: `公演 ${i}`,
            venue: null,
            source_url: null,
            memo: null,
            starts_on: "2026-04-01",
            ends_on: "2026-04-01",
            canceled_at: null,
            created_at: "2026-01-01T00:00:00Z",
            updated_at: "2026-01-01T00:00:00Z",
            genres: null,
            event_groups: [],
          }));
          return HttpResponse.json(rows, {
            status: 200,
            headers: { "content-range": "0-499/501" },
          });
        }
        return HttpResponse.json(
          [
            {
              id: "11111111-1111-4111-8111-111111111111",
              owner_id: "22222222-2222-4222-8222-222222222222",
              title: "最後の公演",
              venue: null,
              source_url: null,
              memo: null,
              starts_on: "2026-12-01",
              ends_on: "2026-12-01",
              canceled_at: null,
              created_at: "2026-01-01T00:00:00Z",
              updated_at: "2026-01-01T00:00:00Z",
              genres: null,
              event_groups: [],
            },
          ],
          { status: 200, headers: { "content-range": "500-500/501" } },
        );
      }),
    );

    const result = await listUpcomingEventCatalog(createTestClient(), today);

    expect(requestCount).toBe(2);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toHaveLength(501);
      expect(result.value.at(-1)?.event.title).toBe("最後の公演");
    }
  });

  it("classifies a permission-denied response as permission-denied", async () => {
    server.use(
      http.get(`${REST_URL}/events`, () =>
        HttpResponse.json(
          {
            message: "permission denied",
            details: "",
            hint: "",
            code: "42501",
          },
          { status: 403 },
        ),
      ),
    );

    const result = await listUpcomingEventCatalog(createTestClient(), today);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe("permission-denied");
    }
  });
});

describe("listCatalogGenres / listCatalogGroups / listCatalogVenues", () => {
  it("reads the catalog-wide genre lookup", async () => {
    server.use(
      http.get(`${REST_URL}/genres`, () =>
        HttpResponse.json(
          [
            {
              id: "11111111-1111-4111-8111-111111111111",
              key: "takarazuka",
              display_name: "宝塚",
              sort_order: 1,
            },
            {
              id: "22222222-2222-4222-8222-222222222222",
              key: "kabuki",
              display_name: "歌舞伎",
              sort_order: 2,
            },
          ],
          { status: 200 },
        ),
      ),
    );

    const result = await listCatalogGenres(createTestClient());

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.map((g) => g.key)).toEqual(["takarazuka", "kabuki"]);
    }
  });

  const TAKARAZUKA_GENRE_ID = "99999999-9999-4999-8999-999999999999";

  it("reads only the groups associated (via event_groups) with the given genre's events", async () => {
    server.use(
      http.get(`${REST_URL}/event_groups`, ({ request }) => {
        const url = new URL(request.url);
        // M8 で確定した v2 の不具合の regression test: genre でスコープした
        // query であることを確認する（旧実装は `groups` を genre 抜きで
        // 全件読んでいた）。
        expect(url.searchParams.get("events.genre_id")).toBe(
          `eq.${TAKARAZUKA_GENRE_ID}`,
        );
        return HttpResponse.json(
          [
            {
              groups: {
                id: "11111111-1111-4111-8111-111111111111",
                key: "hoshigumi",
                display_name: "星組",
              },
              events: { genre_id: TAKARAZUKA_GENRE_ID },
            },
          ],
          // `content-range` は `runPagedSupabaseSelect` が全ページ読み切った
          // ことを判定するために必須（`count: "exact"` を要求する query の
          // 応答は、この header が無いと supabase-js 側で `count: null` に
          // なる）。
          { status: 200, headers: { "content-range": "0-0/1" } },
        );
      }),
    );

    const result = await listCatalogGroups(
      createTestClient(),
      TAKARAZUKA_GENRE_ID,
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toHaveLength(1);
      expect(result.value[0]?.key).toBe("hoshigumi");
    }
  });

  it("de-duplicates venue values client-side, scoped to the given genre (no DISTINCT in PostgREST)", async () => {
    server.use(
      http.get(`${REST_URL}/events`, ({ request }) => {
        const url = new URL(request.url);
        expect(url.searchParams.get("genre_id")).toBe(
          `eq.${TAKARAZUKA_GENRE_ID}`,
        );
        return HttpResponse.json(
          [
            { venue: "東京宝塚劇場" },
            { venue: "東京宝塚劇場" },
            { venue: "南座" },
          ],
          { status: 200, headers: { "content-range": "0-2/3" } },
        );
      }),
    );

    const result = await listCatalogVenues(
      createTestClient(),
      TAKARAZUKA_GENRE_ID,
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      // Locale collation order for Japanese strings isn't asserted here
      // (varies by ICU build) - only that duplicates are removed.
      expect(result.value).toHaveLength(2);
      expect(new Set(result.value)).toEqual(new Set(["南座", "東京宝塚劇場"]));
    }
  });

  it("classifies a failure response as failure for the venue read too", async () => {
    server.use(
      http.get(`${REST_URL}/events`, () =>
        HttpResponse.json(
          { message: "internal error", details: "", hint: "", code: "XX000" },
          { status: 500 },
        ),
      ),
    );

    const result = await listCatalogVenues(
      createTestClient(),
      TAKARAZUKA_GENRE_ID,
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe("failure");
    }
  });

  /**
   * PR #402 review finding 1 の regression test: `event_groups` の該当行数が
   * PostgREST の `api.max_rows`（既定 1000、`PAGE_SIZE` の 500 と別軸）を
   * 超えると、`.range()` によるページングが無ければ後続 group が黙って
   * 欠落する。500 行ちょうどの1ページ目 + 1行の2ページ目、という実際の
   * HTTP request 2 回を経由させて、末尾の group が失われないことを確認する
   * （`paged-select.test.ts` は helper 自体の loop ロジックを検証済みだが、
   * ここでは実際の query の wiring - `Range` header・`content-range`
   * 応答の解釈まで含めて確認する）。
   */
  it("pages through more than PAGE_SIZE (500) event_groups rows without dropping the last group", async () => {
    let requestCount = 0;
    server.use(
      http.get(`${REST_URL}/event_groups`, ({ request }) => {
        requestCount += 1;
        const url = new URL(request.url);
        const offset = url.searchParams.get("offset");
        if (offset === "0") {
          const rows = Array.from({ length: 500 }, (_, i) => ({
            groups: {
              id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
              key: `group-${i}`,
              display_name: `Group ${i}`,
            },
            events: { genre_id: TAKARAZUKA_GENRE_ID },
          }));
          return HttpResponse.json(rows, {
            status: 200,
            headers: { "content-range": "0-499/501" },
          });
        }
        // 2ページ目 (500-999): 末尾の1行だけが残っている。
        return HttpResponse.json(
          [
            {
              groups: {
                id: "11111111-1111-4111-8111-111111111111",
                key: "last-group",
                display_name: "最後の組",
              },
              events: { genre_id: TAKARAZUKA_GENRE_ID },
            },
          ],
          { status: 200, headers: { "content-range": "500-500/501" } },
        );
      }),
    );

    const result = await listCatalogGroups(
      createTestClient(),
      TAKARAZUKA_GENRE_ID,
    );

    expect(requestCount).toBe(2);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toHaveLength(501);
      expect(result.value.some((group) => group.key === "last-group")).toBe(
        true,
      );
    }
  });
});

describe("listGroupsByIds", () => {
  it("returns an empty result without a request when given no ids", async () => {
    server.use(
      http.get(`${REST_URL}/groups`, () => {
        throw new Error("should not be called");
      }),
    );

    const result = await listGroupsByIds(createTestClient(), []);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual([]);
    }
  });

  it("classifies a failure response as failure", async () => {
    server.use(
      http.get(`${REST_URL}/groups`, () =>
        HttpResponse.json(
          { message: "internal error", details: "", hint: "", code: "XX000" },
          { status: 500 },
        ),
      ),
    );

    const result = await listGroupsByIds(createTestClient(), [
      groupIdSchema.parse("11111111-1111-4111-8111-111111111111"),
    ]);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe("failure");
    }
  });

  /**
   * codex review 指摘の regression test: `groupIds` の件数（1 event に
   * associate される group 数の上限が無い - Spec 011's group-association
   * semantics）が
   * `api.max_rows` を超えると、`.range()` によるページングが無ければ
   * 後続 group が黙って欠落する。500 行ちょうどの1ページ目 + 1行の2ページ
   * 目、という実際の HTTP request 2 回を経由させて末尾の group が失われ
   * ないことを確認する（`listCatalogGroups`の同名テストと同じ手法）。
   */
  it("pages through more than PAGE_SIZE (500) groups without dropping the last one", async () => {
    let requestCount = 0;
    server.use(
      http.get(`${REST_URL}/groups`, ({ request }) => {
        requestCount += 1;
        const url = new URL(request.url);
        const offset = url.searchParams.get("offset");
        if (offset === "0") {
          const rows = Array.from({ length: 500 }, (_, i) => ({
            id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
            key: `group-${i}`,
            display_name: `Group ${i}`,
          }));
          return HttpResponse.json(rows, {
            status: 200,
            headers: { "content-range": "0-499/501" },
          });
        }
        return HttpResponse.json(
          [
            {
              id: "11111111-1111-4111-8111-111111111111",
              key: "last-group",
              display_name: "最後の組",
            },
          ],
          { status: 200, headers: { "content-range": "500-500/501" } },
        );
      }),
    );

    const groupIds = Array.from({ length: 501 }, (_, i) =>
      groupIdSchema.parse(
        `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      ),
    );
    const result = await listGroupsByIds(createTestClient(), groupIds);

    expect(requestCount).toBe(2);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toHaveLength(501);
      expect(result.value.some((group) => group.key === "last-group")).toBe(
        true,
      );
    }
  });
});

describe("listEventClassificationsByIds", () => {
  const EVENT_A = eventIdSchema.parse("11111111-1111-4111-8111-111111111111");
  const EVENT_B = eventIdSchema.parse("22222222-2222-4222-8222-222222222222");

  it("returns an empty result without a request when given no ids", async () => {
    server.use(
      http.get(`${REST_URL}/events`, () => {
        throw new Error("should not be called");
      }),
    );

    const result = await listEventClassificationsByIds(createTestClient(), []);

    expect(result).toEqual({ ok: true, value: [] });
  });

  it("maps explicit genre / group classification and keeps unclassified events unclassified", async () => {
    let requestedUrl: URL | null = null;
    server.use(
      http.get(`${REST_URL}/events`, ({ request }) => {
        requestedUrl = new URL(request.url);
        return HttpResponse.json(
          [
            {
              id: EVENT_A,
              genres: {
                id: "33333333-3333-4333-8333-333333333333",
                key: "takarazuka",
                display_name: "宝塚",
                sort_order: 1,
              },
              event_groups: [
                { group_id: "44444444-4444-4444-8444-444444444444" },
              ],
            },
            { id: EVENT_B, genres: null, event_groups: [] },
          ],
          { status: 200, headers: { "content-range": "0-1/2" } },
        );
      }),
    );

    const result = await listEventClassificationsByIds(createTestClient(), [
      EVENT_A,
      EVENT_B,
    ]);

    expect(requestedUrl).not.toBeNull();
    if (requestedUrl === null) {
      throw new Error("events request was not captured");
    }
    const url: URL = requestedUrl;
    expect(url.searchParams.get("id")).toBe(`in.(${EVENT_A},${EVENT_B})`);
    expect(url.searchParams.get("select")).toBe(
      "id,genres(*),event_groups(group_id)",
    );
    expect(result).toEqual({
      ok: true,
      value: [
        {
          eventId: EVENT_A,
          genre: {
            id: "33333333-3333-4333-8333-333333333333",
            key: "takarazuka",
            displayName: "宝塚",
            sortOrder: 1,
          },
          groupIds: ["44444444-4444-4444-8444-444444444444"],
        },
        { eventId: EVENT_B, genre: null, groupIds: [] },
      ],
    });
  });

  it("classifies a failure response as failure instead of empty", async () => {
    server.use(
      http.get(`${REST_URL}/events`, () =>
        HttpResponse.json(
          { message: "internal error", details: "", hint: "", code: "XX000" },
          { status: 500 },
        ),
      ),
    );

    const result = await listEventClassificationsByIds(createTestClient(), [
      EVENT_A,
    ]);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe("failure");
    }
  });

  it("fails closed on an invalid group id instead of dropping it", async () => {
    server.use(
      http.get(`${REST_URL}/events`, () =>
        HttpResponse.json(
          [{ id: EVENT_A, genres: null, event_groups: [{ group_id: "bad" }] }],
          { status: 200, headers: { "content-range": "0-0/1" } },
        ),
      ),
    );

    const result = await listEventClassificationsByIds(createTestClient(), [
      EVENT_A,
    ]);

    expect(result.ok).toBe(false);
  });
});

// Issue #1166 (stage 4, U1): an Event merged into another Event keeps
// `canceled_at` set, but must never reach users as a 「中止」 Event (Spec 005
// EV-027). The handlers below emulate PostgREST's `is.null` filter on the
// fixture rows, so these tests fail if a read stops requesting the filter.
describe("merged Events are excluded from user-facing catalog reads", () => {
  const ACTIVE_ID = "11111111-1111-4111-8111-111111111111";
  const CANCELED_ID = "55555555-5555-4555-8555-555555555555";
  const MERGED_ID = "66666666-6666-4666-8666-666666666666";
  const GROUP_ID = "44444444-4444-4444-8444-444444444444";
  const MERGED_ONLY_GROUP_ID = "77777777-7777-4777-8777-777777777777";
  const GENRE_ID = "33333333-3333-4333-8333-333333333333";

  function catalogRow(
    id: string,
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> {
    return {
      id,
      owner_id: "22222222-2222-4222-8222-222222222222",
      title: `公演 ${id.slice(0, 4)}`,
      venue: "KANDA SQUARE HALL",
      source_url: null,
      memo: null,
      starts_on: "2026-03-05",
      ends_on: "2026-03-05",
      canceled_at: null,
      merged_into_event_id: null,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      event_occurrences: [],
      genres: {
        id: GENRE_ID,
        key: "idol",
        display_name: "アイドル",
        sort_order: 2,
      },
      event_groups: [{ group_id: GROUP_ID }],
      ...overrides,
    };
  }

  const fixtureRows = [
    catalogRow(ACTIVE_ID),
    // Ordinary cancellation: still listed, still rendered as 「中止」.
    catalogRow(CANCELED_ID, { canceled_at: "2026-02-01T00:00:00Z" }),
    // Merge source: canceled by the merge and marked with its target.
    catalogRow(MERGED_ID, {
      canceled_at: "2026-02-02T00:00:00Z",
      merged_into_event_id: ACTIVE_ID,
      venue: "統合元だけの会場",
      event_groups: [{ group_id: MERGED_ONLY_GROUP_ID }],
    }),
  ];

  function applyMergedFilter<Row>(
    url: URL,
    param: string,
    rows: readonly Row[],
    mergedOf: (row: Row) => unknown,
  ): readonly Row[] {
    expect(url.searchParams.get(param)).toBe("is.null");
    return rows.filter((row) => mergedOf(row) === null);
  }

  it("listEventCatalogInRange drops merged Events and keeps ordinary canceled Events canceled", async () => {
    server.use(
      http.get(`${REST_URL}/events`, ({ request }) =>
        HttpResponse.json(
          applyMergedFilter(
            new URL(request.url),
            "merged_into_event_id",
            fixtureRows,
            (row) => row.merged_into_event_id,
          ),
          { status: 200 },
        ),
      ),
    );

    const result = await listEventCatalogInRange(createTestClient(), range);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.map((entry) => entry.event.id)).toEqual([
        ACTIVE_ID,
        CANCELED_ID,
      ]);
      expect(result.value[0]?.event.canceledAt).toBeNull();
      expect(result.value[1]?.event.canceledAt).toBe(
        "2026-02-01T00:00:00.000Z",
      );
    }
  });

  it("listUpcomingEventCatalog drops merged Events and keeps ordinary canceled Events canceled", async () => {
    server.use(
      http.get(`${REST_URL}/events`, ({ request }) => {
        const rows = applyMergedFilter(
          new URL(request.url),
          "merged_into_event_id",
          fixtureRows,
          (row) => row.merged_into_event_id,
        );
        return HttpResponse.json(rows, {
          status: 200,
          headers: {
            "content-range": `0-${rows.length - 1}/${rows.length}`,
          },
        });
      }),
    );

    const result = await listUpcomingEventCatalog(
      createTestClient(),
      tokyoCalendarDateSchema.parse("2026-03-01"),
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.map((entry) => entry.event.id)).toEqual([
        ACTIVE_ID,
        CANCELED_ID,
      ]);
      expect(result.value[1]?.event.canceledAt).toBe(
        "2026-02-01T00:00:00.000Z",
      );
    }
  });

  it("listCatalogGroups does not offer a group that only a merged Event carries", async () => {
    const groupRows = [
      {
        groups: { id: GROUP_ID, key: "idol-cynhn", display_name: "CYNHN" },
        events: { genre_id: GENRE_ID, merged_into_event_id: null },
      },
      {
        groups: {
          id: MERGED_ONLY_GROUP_ID,
          key: "idol-merged-only",
          display_name: "統合元だけのグループ",
        },
        events: { genre_id: GENRE_ID, merged_into_event_id: ACTIVE_ID },
      },
    ];
    server.use(
      http.get(`${REST_URL}/event_groups`, ({ request }) => {
        const rows = applyMergedFilter(
          new URL(request.url),
          "events.merged_into_event_id",
          groupRows,
          (row) => row.events.merged_into_event_id,
        );
        return HttpResponse.json(rows, {
          status: 200,
          headers: {
            "content-range": `0-${rows.length - 1}/${rows.length}`,
          },
        });
      }),
    );

    const result = await listCatalogGroups(createTestClient(), GENRE_ID);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.map((group) => group.id)).toEqual([GROUP_ID]);
    }
  });

  it("listCatalogVenues does not offer a venue that only a merged Event carries", async () => {
    server.use(
      http.get(`${REST_URL}/events`, ({ request }) => {
        const rows = applyMergedFilter(
          new URL(request.url),
          "merged_into_event_id",
          fixtureRows,
          (row) => row.merged_into_event_id,
        ).map((row) => ({ venue: row.venue }));
        return HttpResponse.json(rows, {
          status: 200,
          headers: {
            "content-range": `0-${rows.length - 1}/${rows.length}`,
          },
        });
      }),
    );

    const result = await listCatalogVenues(createTestClient(), GENRE_ID);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual(["KANDA SQUARE HALL"]);
    }
  });
});
