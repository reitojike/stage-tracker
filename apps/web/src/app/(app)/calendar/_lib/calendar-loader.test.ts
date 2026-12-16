import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";
import { tokyoCalendarDateSchema, userIdSchema } from "@stage-tracker/domain";
import type { Database } from "@/lib/data/database.types";
import { server } from "@/test/msw/server";
import { loadCalendarOccurrences } from "./calendar-loader";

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

const USER_ID = userIdSchema.parse("11111111-1111-4111-8111-111111111111");
const GRID_START = tokyoCalendarDateSchema.parse("2026-02-22");
const GRID_END = tokyoCalendarDateSchema.parse("2026-04-04");

function eventRow() {
  return {
    id: "22222222-2222-4222-8222-222222222222",
    owner_id: USER_ID,
    title: "テスト公演",
    venue: null,
    source_url: null,
    memo: null,
    starts_on: "2026-03-01",
    ends_on: "2026-03-31",
    canceled_at: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };
}

function occurrenceRow(startsAt: string) {
  return {
    id: "33333333-3333-4333-8333-333333333333",
    event_id: "22222222-2222-4222-8222-222222222222",
    starts_at: startsAt,
    ends_at: null,
    doors_at: null,
    canceled_at: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };
}

describe("loadCalendarOccurrences", () => {
  it("indexes an occurrence within the grid range by its Tokyo calendar date", async () => {
    server.use(
      http.get(`${REST_URL}/occurrence_participations`, () =>
        HttpResponse.json(
          [
            {
              id: "66666666-6666-4666-8666-666666666666",
              occurrence_id: "33333333-3333-4333-8333-333333333333",
              user_id: USER_ID,
              status: "attending",
              visibility: "private",
              created_at: "2026-01-01T00:00:00Z",
              updated_at: "2026-01-01T00:00:00Z",
              event_occurrences: {
                ...occurrenceRow("2026-03-15T10:00:00Z"),
                events: eventRow(),
              },
            },
          ],
          { headers: { "content-range": "0-0/1" } },
        ),
      ),
    );

    const state = await loadCalendarOccurrences(
      createTestClient(),
      USER_ID,
      GRID_START,
      GRID_END,
    );

    expect(state.variant).toBe("populated");
    if (state.variant === "populated") {
      expect(
        state.data.byDate.get(tokyoCalendarDateSchema.parse("2026-03-15")),
      ).toHaveLength(1);
    }
  });

  it("excludes an occurrence outside the grid range", async () => {
    server.use(
      http.get(`${REST_URL}/occurrence_participations`, () =>
        HttpResponse.json(
          [
            {
              id: "66666666-6666-4666-8666-666666666666",
              occurrence_id: "33333333-3333-4333-8333-333333333333",
              user_id: USER_ID,
              status: "attending",
              visibility: "private",
              created_at: "2026-01-01T00:00:00Z",
              updated_at: "2026-01-01T00:00:00Z",
              event_occurrences: {
                ...occurrenceRow("2026-01-01T10:00:00Z"),
                events: eventRow(),
              },
            },
          ],
          { headers: { "content-range": "0-0/1" } },
        ),
      ),
    );

    const state = await loadCalendarOccurrences(
      createTestClient(),
      USER_ID,
      GRID_START,
      GRID_END,
    );

    expect(state).toEqual({ variant: "empty" });
  });

  it("classifies a permission-denied response as unavailable", async () => {
    server.use(
      http.get(`${REST_URL}/occurrence_participations`, () =>
        HttpResponse.json(
          { message: "denied", details: "", hint: "", code: "42501" },
          { status: 403 },
        ),
      ),
    );

    const state = await loadCalendarOccurrences(
      createTestClient(),
      USER_ID,
      GRID_START,
      GRID_END,
    );

    expect(state.variant).toBe("unavailable");
  });
});

describe("calendar reads with no participations", () => {
  it("returns an empty state without reading other tables", async () => {
    const unexpectedReads: string[] = [];
    server.use(
      http.get(`${REST_URL}/occurrence_participations`, () =>
        HttpResponse.json([], { headers: { "content-range": "*/0" } }),
      ),
      http.get(`${REST_URL}/*`, ({ request }) => {
        unexpectedReads.push(request.url);
        return HttpResponse.json([], { headers: { "content-range": "*/0" } });
      }),
    );

    const state = await loadCalendarOccurrences(
      createTestClient(),
      USER_ID,
      GRID_START,
      GRID_END,
    );

    expect(state).toEqual({ variant: "empty" });
    expect(unexpectedReads).toEqual([]);
  });
});
