import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CatalogApiQueryRunner } from "@/lib/catalog-api/db";

const mocks = vi.hoisted(() => {
  const envState: {
    STAGE_TRACKER_CATALOG_API_TOKEN: string | undefined;
    STAGE_TRACKER_CATALOG_API_TOKEN_PREVIOUS: string | undefined;
  } = {
    STAGE_TRACKER_CATALOG_API_TOKEN: "t".repeat(43),
    STAGE_TRACKER_CATALOG_API_TOKEN_PREVIOUS: undefined,
  };
  return {
    envState,
    getRunner: vi.fn<() => CatalogApiQueryRunner | null>(),
    getEventDetail: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  };
});

vi.mock("server-only", () => ({}));
vi.mock("@/env", () => ({ env: mocks.envState }));
vi.mock("@/lib/catalog-api/db", () => ({
  getCatalogApiQueryRunner: () => mocks.getRunner(),
}));
vi.mock("@/lib/catalog-api/queries", () => ({
  getCatalogEventDetail: (...args: unknown[]) => mocks.getEventDetail(...args),
}));

const { GET } = await import("./route");

const EVENT_ID = "00000000-0000-4000-8000-000000000001";

function makeRequest(eventId: string, authorization?: string): Request {
  return new Request(
    `https://stage-tracker.com/api/v1/catalog/events/${eventId}`,
    {
      headers: authorization === undefined ? {} : { authorization },
    },
  );
}

describe("GET /api/v1/catalog/events/[eventId]", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "production");
    mocks.envState.STAGE_TRACKER_CATALOG_API_TOKEN = "t".repeat(43);
    mocks.getRunner.mockReset();
    mocks.getRunner.mockReturnValue({ query: vi.fn() });
    mocks.getEventDetail.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns 404 empty body outside Production and 401 empty body on bad auth", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    const nonProd = await GET(
      makeRequest(EVENT_ID, `Bearer ${"t".repeat(43)}`),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(nonProd.status).toBe(404);
    expect(await nonProd.text()).toBe("");

    vi.stubEnv("VERCEL_ENV", "production");
    const unauth = await GET(makeRequest(EVENT_ID), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(unauth.status).toBe(401);
    expect(await unauth.text()).toBe("");

    const wrong = await GET(makeRequest(EVENT_ID, "Bearer wrong"), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(wrong.status).toBe(401);
    expect(await wrong.text()).toBe("");
    expect(mocks.getEventDetail).not.toHaveBeenCalled();
  });

  it("returns 400 on invalid UUID and 404 when event does not exist", async () => {
    const auth = `Bearer ${"t".repeat(43)}`;
    const invalid = await GET(makeRequest("not-a-uuid", auth), {
      params: Promise.resolve({ eventId: "not-a-uuid" }),
    });
    expect(invalid.status).toBe(400);

    mocks.getEventDetail.mockResolvedValue(null);
    const missing = await GET(makeRequest(EVENT_ID, auth), {
      params: Promise.resolve({ eventId: EVENT_ID }),
    });
    expect(missing.status).toBe(404);
  });

  it("returns 200 event detail with occurrences, ticket opportunities, and milestones", async () => {
    const fixture = {
      id: EVENT_ID,
      title: "詳細テスト公演",
      venue: "宝塚大劇場",
      sourceUrl: "https://example.test/event",
      memo: null,
      startsOn: "2027-01-10",
      endsOn: "2027-01-20",
      canceledAt: null,
      isCanceled: false,
      genre: {
        id: "00000000-0000-4000-8000-000000000010",
        key: "takarazuka",
        displayName: "宝塚",
      },
      groups: [],
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
      occurrences: [],
      ticketOpportunities: [
        {
          id: "00000000-0000-4000-8000-000000000201",
          eventId: EVENT_ID,
          displayName: "一般前売",
          targetScope: "event_wide",
          targetOccurrenceIds: [],
          sourceUrl: null,
          officialUrl: "https://example.test/event",
          memo: null,
          isEffectivelyCanceled: false,
          createdAt: "2026-11-01T00:00:00.000Z",
          updatedAt: "2026-11-01T00:00:00.000Z",
          milestones: [
            {
              id: "00000000-0000-4000-8000-000000000301",
              opportunityId: "00000000-0000-4000-8000-000000000201",
              milestoneType: "sale_start",
              temporalPrecision: "date",
              dateValue: "2026-12-20",
              createdAt: "2026-11-01T00:00:00.000Z",
              updatedAt: "2026-11-01T00:00:00.000Z",
            },
          ],
        },
      ],
    };
    mocks.getEventDetail.mockResolvedValue(fixture);

    const response = await GET(
      makeRequest(EVENT_ID, `Bearer ${"t".repeat(43)}`),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body: unknown = await response.json();
    expect(body).toEqual({ event: fixture });
    expect(JSON.stringify(body)).not.toMatch(
      /ownerId|owner_id|userId|user_id|participation|myState|invitation|personalSchedule/i,
    );
  });
});
