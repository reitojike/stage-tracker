import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Database } from "@/lib/data/database.types";
import { server } from "@/test/msw/server";
import { resolveScreenNow } from "@/app/_lib/now";
import { loadHomeTicketDeadlines } from "./home-loader";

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

const EVENT_ID = "22222222-2222-4222-8222-222222222222";
const OPPORTUNITY_ID = "44444444-4444-4444-8444-444444444444";
const FIXTURE_STAMP = "2026-01-01T00:00:00Z";

type HomeDeadlineFixture = {
  readonly label: string;
  readonly milestoneType:
    | "application_open"
    | "application_close"
    | "result_announcement"
    | "sale_start"
    | "payment_window";
  readonly canceled?: boolean;
} & (
  | { readonly temporalPrecision: "date"; readonly value: string }
  | { readonly temporalPrecision: "datetime"; readonly value: string }
  | {
      readonly temporalPrecision: "window";
      readonly startsAt: string;
      readonly endsAt: string;
    }
);

function fixtureId(kind: "opportunity" | "milestone", index: number) {
  const prefix = {
    opportunity: "44444444-4444-4444-8444-",
    milestone: "55555555-5555-4555-8555-",
  }[kind];
  return `${prefix}${String(index + 1).padStart(12, "0")}`;
}

function useHomeDeadlineFixtures(fixtures: readonly HomeDeadlineFixture[]) {
  const milestones = fixtures.map((fixture, index) => ({
    id: fixtureId("milestone", index),
    opportunity_id: fixtureId("opportunity", index),
    milestone_type: fixture.milestoneType,
    temporal_precision: fixture.temporalPrecision,
    date_value: fixture.temporalPrecision === "date" ? fixture.value : null,
    at: fixture.temporalPrecision === "datetime" ? fixture.value : null,
    starts_at: fixture.temporalPrecision === "window" ? fixture.startsAt : null,
    ends_at: fixture.temporalPrecision === "window" ? fixture.endsAt : null,
    created_at: FIXTURE_STAMP,
    updated_at: FIXTURE_STAMP,
  }));
  const opportunities = fixtures.map((fixture, index) => ({
    id: fixtureId("opportunity", index),
    event_id: EVENT_ID,
    target_scope: "event_wide",
    display_name: fixture.label,
    source_key: `fixture-${index}`,
    source_url: null,
    memo: null,
    created_at: FIXTURE_STAMP,
    updated_at: FIXTURE_STAMP,
    events: {
      title: fixture.label,
      venue: null,
      canceled_at: fixture.canceled ? FIXTURE_STAMP : null,
    },
    ticket_opportunity_target_occurrences: [],
    ticket_opportunity_milestones: [milestones[index]],
  }));

  server.use(
    http.get(`${REST_URL}/ticket_opportunities`, () =>
      HttpResponse.json(opportunities, {
        headers: {
          "content-range":
            opportunities.length === 0
              ? "*/0"
              : `0-${opportunities.length - 1}/${opportunities.length}`,
        },
      }),
    ),
    http.get(`${REST_URL}/ticket_opportunity_milestones`, () =>
      HttpResponse.json(milestones, {
        headers: {
          "content-range":
            milestones.length === 0
              ? "*/0"
              : `0-${milestones.length - 1}/${milestones.length}`,
        },
      }),
    ),
  );
}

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
            opportunity_id: OPPORTUNITY_ID,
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

// "now" fixed well before every fixture's dates below, so nothing here is
// ever accidentally treated as already past.
const NOW = resolveScreenNow(Date.parse("2026-03-01T00:00:00Z"));

describe("loadHomeTicketDeadlines", () => {
  it("includes all active application closes and excludes canceled and other milestone types", async () => {
    useHomeDeadlineFixtures([
      {
        label: "close-a",
        milestoneType: "application_close",
        temporalPrecision: "datetime",
        value: "2026-03-02T00:00:00Z",
      },
      {
        label: "sale-start",
        milestoneType: "sale_start",
        temporalPrecision: "datetime",
        value: "2026-03-02T00:00:00Z",
      },
      {
        label: "result",
        milestoneType: "result_announcement",
        temporalPrecision: "datetime",
        value: "2026-03-02T00:00:00Z",
      },
      {
        label: "application-open",
        milestoneType: "application_open",
        temporalPrecision: "datetime",
        value: "2026-03-02T00:00:00Z",
      },
      {
        label: "payment-window",
        milestoneType: "payment_window",
        temporalPrecision: "window",
        startsAt: "2026-03-02T00:00:00Z",
        endsAt: "2026-03-02T02:00:00Z",
      },
      {
        label: "close-b",
        milestoneType: "application_close",
        temporalPrecision: "datetime",
        value: "2026-03-02T00:00:00Z",
      },
      {
        label: "close-c",
        milestoneType: "application_close",
        temporalPrecision: "datetime",
        value: "2026-03-02T00:00:00Z",
      },
      {
        label: "canceled-close",
        milestoneType: "application_close",
        temporalPrecision: "datetime",
        value: "2026-03-02T00:00:00Z",
        canceled: true,
      },
      {
        label: "past-same-tokyo-day-close",
        milestoneType: "application_close",
        temporalPrecision: "datetime",
        value: "2026-02-28T23:59:59Z",
      },
      {
        label: "outside-window-close",
        milestoneType: "application_close",
        temporalPrecision: "date",
        value: "2026-03-16",
      },
      {
        label: "expired-window-close",
        milestoneType: "application_close",
        temporalPrecision: "window",
        startsAt: "2026-02-28T21:00:00Z",
        endsAt: "2026-02-28T23:59:59Z",
      },
    ]);

    const state = await loadHomeTicketDeadlines(createTestClient(), NOW);

    expect(state.variant).toBe("populated");
    if (state.variant === "populated") {
      expect(state.data.map(({ eventTitle }) => eventTitle)).toEqual([
        "close-a",
        "close-b",
        "close-c",
      ]);
    }
  });

  it("keeps date, instant, and window boundaries inclusive without capping the Home list", async () => {
    useHomeDeadlineFixtures([
      {
        label: "today-date",
        milestoneType: "application_close",
        temporalPrecision: "date",
        value: "2026-03-01",
      },
      {
        label: "instant-after-now",
        milestoneType: "application_close",
        temporalPrecision: "datetime",
        value: "2026-03-01T00:00:01Z",
      },
      {
        label: "window-containing-now",
        milestoneType: "application_close",
        temporalPrecision: "window",
        startsAt: "2026-02-28T23:30:00Z",
        endsAt: "2026-03-01T01:00:00Z",
      },
      {
        label: "last-day-date",
        milestoneType: "application_close",
        temporalPrecision: "date",
        value: "2026-03-15",
      },
      {
        label: "last-day-instant",
        milestoneType: "application_close",
        temporalPrecision: "datetime",
        value: "2026-03-15T14:59:59Z",
      },
      {
        label: "last-day-window",
        milestoneType: "application_close",
        temporalPrecision: "window",
        startsAt: "2026-03-15T14:30:00Z",
        endsAt: "2026-03-15T14:45:00Z",
      },
      {
        label: "day-after-window",
        milestoneType: "application_close",
        temporalPrecision: "date",
        value: "2026-03-16",
      },
    ]);

    const state = await loadHomeTicketDeadlines(createTestClient(), NOW);

    expect(state.variant).toBe("populated");
    if (state.variant === "populated") {
      expect(state.data.map(({ eventTitle }) => eventTitle)).toEqual([
        "today-date",
        "instant-after-now",
        "window-containing-now",
        "last-day-date",
        "last-day-window",
        "last-day-instant",
      ]);
    }
  });

  it("is populated when the catalog read succeeds", async () => {
    server.use(
      http.get(`${REST_URL}/ticket_opportunities`, () =>
        HttpResponse.json(
          [
            {
              id: OPPORTUNITY_ID,
              event_id: EVENT_ID,
              target_scope: "event_wide",
              display_name: "一般発売",
              source_key: "src-1",
              source_url: null,
              memo: null,
              created_at: "2026-01-01T00:00:00Z",
              updated_at: "2026-01-01T00:00:00Z",
              events: {
                title: "テスト公演",
                venue: null,
                canceled_at: null,
              },
              ticket_opportunity_target_occurrences: [],
              ticket_opportunity_milestones: [
                {
                  id: "55555555-5555-4555-8555-555555555555",
                  opportunity_id: OPPORTUNITY_ID,
                  milestone_type: "sale_start",
                  temporal_precision: "datetime",
                  date_value: null,
                  at: "2026-03-05T10:00:00Z",
                  starts_at: null,
                  ends_at: null,
                  created_at: "2026-01-01T00:00:00Z",
                  updated_at: "2026-01-01T00:00:00Z",
                },
                {
                  id: "55555555-5555-4555-8555-555555555556",
                  opportunity_id: OPPORTUNITY_ID,
                  milestone_type: "application_close",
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
      http.get(`${REST_URL}/ticket_opportunity_milestones`, () =>
        HttpResponse.json(
          [
            {
              id: "55555555-5555-4555-8555-555555555555",
              opportunity_id: OPPORTUNITY_ID,
              milestone_type: "sale_start",
              temporal_precision: "datetime",
              date_value: null,
              at: "2026-03-05T10:00:00Z",
              starts_at: null,
              ends_at: null,
              created_at: "2026-01-01T00:00:00Z",
              updated_at: "2026-01-01T00:00:00Z",
            },
            {
              id: "55555555-5555-4555-8555-555555555556",
              opportunity_id: OPPORTUNITY_ID,
              milestone_type: "application_close",
              temporal_precision: "datetime",
              date_value: null,
              at: "2026-03-10T10:00:00Z",
              starts_at: null,
              ends_at: null,
              created_at: "2026-01-01T00:00:00Z",
              updated_at: "2026-01-01T00:00:00Z",
            },
          ],
          { headers: { "content-range": "0-1/2" } },
        ),
      ),
    );

    const state = await loadHomeTicketDeadlines(createTestClient(), NOW);

    expect(state.variant).toBe("populated");
    if (state.variant === "populated") {
      expect(state.data).toHaveLength(1);
      expect(state.data[0]?.row.opportunityId).toBe(OPPORTUNITY_ID);
      expect(state.data[0]?.row.milestone.milestoneType).toBe(
        "application_close",
      );
    }
  });

  it("is empty when the catalog read succeeds with 0 rows", async () => {
    server.use(
      http.get(`${REST_URL}/ticket_opportunities`, () =>
        HttpResponse.json([], { headers: { "content-range": "*/0" } }),
      ),
    );

    const state = await loadHomeTicketDeadlines(createTestClient(), NOW);

    expect(state).toEqual({ variant: "empty" });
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

    const state = await loadHomeTicketDeadlines(createTestClient(), NOW);

    expect(state.variant).toBe("unavailable");
  });
});
