import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Database } from "@/lib/data/database.types";
import { server } from "@/test/msw/server";
import { resolveScreenNow } from "@/app/_lib/now";
import { loadTicketsTimeline } from "./tickets-loader";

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

const NOW = resolveScreenNow(Date.parse("2026-03-01T00:00:00Z"));

beforeEach(() => {
  server.use(
    http.get(`${REST_URL}/ticket_opportunity_target_occurrences`, () =>
      HttpResponse.json([], {
        headers: { "content-range": "*/0" },
      }),
    ),
    http.get(`${REST_URL}/ticket_opportunity_milestones`, () =>
      HttpResponse.json(
        [
          {
            id: "55555555-5555-4555-8555-555555555555",
            opportunity_id: "44444444-4444-4444-8444-444444444444",
            milestone_type: "sale_start",
            temporal_precision: "datetime",
            date_value: null,
            at: "2026-03-10T10:00:00Z",
            starts_at: null,
            ends_at: null,
            created_at: "2026-01-01T00:00:00Z",
            updated_at: "2026-01-01T00:00:00Z",
          },
        ],
        { headers: { "content-range": "0-0/1" } },
      ),
    ),
  );
});

describe("loadTicketsTimeline", () => {
  it("is empty when the catalog read succeeds with 0 rows", async () => {
    server.use(
      http.get(`${REST_URL}/ticket_opportunities`, () =>
        HttpResponse.json([], { headers: { "content-range": "*/0" } }),
      ),
    );

    const state = await loadTicketsTimeline(createTestClient(), NOW);

    expect(state).toEqual({ variant: "empty" });
  });

  it("groups a populated timeline by month", async () => {
    server.use(
      http.get(`${REST_URL}/ticket_opportunities`, () =>
        HttpResponse.json(
          [
            {
              id: "44444444-4444-4444-8444-444444444444",
              event_id: "22222222-2222-4222-8222-222222222222",
              target_scope: "event_wide",
              display_name: "一般発売",
              source_key: "src-1",
              source_url: null,
              memo: null,
              created_at: "2026-01-01T00:00:00Z",
              updated_at: "2026-01-01T00:00:00Z",
              events: {
                title: "テスト公演",
                venue: "テスト劇場",
                canceled_at: null,
              },
              ticket_opportunity_target_occurrences: [],
              ticket_opportunity_milestones: [
                {
                  id: "55555555-5555-4555-8555-555555555555",
                  opportunity_id: "44444444-4444-4444-8444-444444444444",
                  milestone_type: "sale_start",
                  temporal_precision: "datetime",
                  date_value: null,
                  at: "2026-03-10T10:00:00Z",
                  starts_at: null,
                  ends_at: null,
                  created_at: "2026-01-01T00:00:00Z",
                  updated_at: "2026-01-01T00:00:00Z",
                },
              ],
            },
          ],
          { headers: { "content-range": "0-0/1" } },
        ),
      ),
    );

    const state = await loadTicketsTimeline(createTestClient(), NOW);

    expect(state.variant).toBe("populated");
    if (state.variant === "populated") {
      expect(state.data.groups).toHaveLength(1);
      expect(state.data.groups[0]?.monthKey).toBe("2026-03");
    }
  });

  it("carries effective cancellation from the shared read to timeline rows", async () => {
    server.use(
      http.get(`${REST_URL}/ticket_opportunities`, () =>
        HttpResponse.json(
          [
            {
              id: "44444444-4444-4444-8444-444444444444",
              event_id: "22222222-2222-4222-8222-222222222222",
              target_scope: "event_wide",
              display_name: "一般発売",
              source_key: "src-1",
              source_url: null,
              memo: null,
              created_at: "2026-01-01T00:00:00Z",
              updated_at: "2026-01-01T00:00:00Z",
              events: {
                title: "テスト公演",
                venue: "テスト劇場",
                canceled_at: "2026-01-01T00:00:00Z",
              },
              ticket_opportunity_target_occurrences: [],
              ticket_opportunity_milestones: [
                {
                  id: "55555555-5555-4555-8555-555555555555",
                  opportunity_id: "44444444-4444-4444-8444-444444444444",
                  milestone_type: "sale_start",
                  temporal_precision: "datetime",
                  date_value: null,
                  at: "2026-03-10T10:00:00Z",
                  starts_at: null,
                  ends_at: null,
                  created_at: "2026-01-01T00:00:00Z",
                  updated_at: "2026-01-01T00:00:00Z",
                },
              ],
            },
          ],
          { headers: { "content-range": "0-0/1" } },
        ),
      ),
    );

    const state = await loadTicketsTimeline(createTestClient(), NOW);

    expect(state.variant).toBe("populated");
    if (state.variant === "populated") {
      expect(state.data.groups[0]?.rows[0]?.isEffectivelyCanceled).toBe(true);
    }
  });

  it("is unavailable when the shared catalog read is permission-denied", async () => {
    server.use(
      http.get(`${REST_URL}/ticket_opportunities`, () =>
        HttpResponse.json(
          { message: "denied", details: "", hint: "", code: "42501" },
          { status: 403 },
        ),
      ),
    );

    const state = await loadTicketsTimeline(createTestClient(), NOW);

    expect(state.variant).toBe("unavailable");
  });
});
