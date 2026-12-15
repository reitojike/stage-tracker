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
    listDeadlines: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  };
});

vi.mock("server-only", () => ({}));
vi.mock("@/env", () => ({ env: mocks.envState }));
vi.mock("@/lib/catalog-api/db", () => ({
  getCatalogApiQueryRunner: () => mocks.getRunner(),
}));
vi.mock("@/lib/catalog-api/queries", () => ({
  listCatalogTicketDeadlines: (...args: unknown[]) =>
    mocks.listDeadlines(...args),
}));

const { GET } = await import("./route");

function makeRequest(query = "", authorization?: string): Request {
  return new Request(
    `https://stage-tracker.com/api/v1/catalog/ticket-deadlines${query}`,
    {
      headers: authorization === undefined ? {} : { authorization },
    },
  );
}

describe("GET /api/v1/catalog/ticket-deadlines", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "production");
    mocks.envState.STAGE_TRACKER_CATALOG_API_TOKEN = "t".repeat(43);
    mocks.getRunner.mockReset();
    mocks.getRunner.mockReturnValue({ query: vi.fn() });
    mocks.listDeadlines.mockReset();
    mocks.listDeadlines.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns 404 empty body outside Production and 401 empty body on missing/wrong token", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    const nonProd = await GET(makeRequest("", `Bearer ${"t".repeat(43)}`));
    expect(nonProd.status).toBe(404);
    expect(await nonProd.text()).toBe("");

    vi.stubEnv("VERCEL_ENV", "production");
    const unauth = await GET(makeRequest());
    expect(unauth.status).toBe(401);
    expect(await unauth.text()).toBe("");

    const wrong = await GET(makeRequest("", "Bearer wrong"));
    expect(wrong.status).toBe(401);
    expect(await wrong.text()).toBe("");
    expect(mocks.listDeadlines).not.toHaveBeenCalled();
  });

  it("rejects invalid filter query parameters with 400", async () => {
    const auth = `Bearer ${"t".repeat(43)}`;
    expect((await GET(makeRequest("?from=invalid", auth))).status).toBe(400);
    expect(
      (await GET(makeRequest("?from=2026-12-31&to=2026-12-01", auth))).status,
    ).toBe(400);
    expect(
      (await GET(makeRequest("?includeCanceled=maybe", auth))).status,
    ).toBe(400);
    expect(
      (await GET(makeRequest("?milestoneType=unknown", auth))).status,
    ).toBe(400);
    expect(mocks.listDeadlines).not.toHaveBeenCalled();
  });

  it("returns deadlines preserving date/datetime/window precision with effective cancellation, officialUrl, and zero personal state", async () => {
    const deadlines = [
      {
        milestoneId: "00000000-0000-4000-8000-000000000301",
        milestoneType: "sale_start",
        temporalPrecision: "date",
        dateValue: "2026-12-16",
        isEffectivelyCanceled: false,
        officialUrl: "https://example.test/event",
        opportunity: {
          id: "00000000-0000-4000-8000-000000000201",
          eventId: "00000000-0000-4000-8000-000000000001",
          displayName: "一般前売",
          targetScope: "event_wide",
          targetOccurrenceIds: [],
          sourceUrl: null,
          memo: null,
        },
        event: {
          id: "00000000-0000-4000-8000-000000000001",
          title: "十二月大歌舞伎",
          venue: "歌舞伎座",
          sourceUrl: "https://example.test/event",
          startsOn: "2027-01-10",
          endsOn: "2027-01-20",
          canceledAt: null,
          isCanceled: false,
        },
      },
      {
        milestoneId: "00000000-0000-4000-8000-000000000302",
        milestoneType: "application_close",
        temporalPrecision: "datetime",
        at: "2026-12-17T14:59:00.000Z",
        isEffectivelyCanceled: false,
        officialUrl: "https://example.test/ticket",
        opportunity: {
          id: "00000000-0000-4000-8000-000000000202",
          eventId: "00000000-0000-4000-8000-000000000001",
          displayName: "先行抽選",
          targetScope: "event_wide",
          targetOccurrenceIds: [],
          sourceUrl: "https://example.test/ticket",
          memo: null,
        },
        event: {
          id: "00000000-0000-4000-8000-000000000001",
          title: "十二月大歌舞伎",
          venue: "歌舞伎座",
          sourceUrl: "https://example.test/event",
          startsOn: "2027-01-10",
          endsOn: "2027-01-20",
          canceledAt: null,
          isCanceled: false,
        },
      },
      {
        milestoneId: "00000000-0000-4000-8000-000000000303",
        milestoneType: "payment_window",
        temporalPrecision: "window",
        startsAt: "2026-12-18T01:00:00.000Z",
        endsAt: "2026-12-20T14:59:00.000Z",
        isEffectivelyCanceled: true,
        officialUrl: "https://example.test/canceled-ticket",
        opportunity: {
          id: "00000000-0000-4000-8000-000000000203",
          eventId: "00000000-0000-4000-8000-000000000002",
          displayName: "中止公演先行",
          targetScope: "event_wide",
          targetOccurrenceIds: [],
          sourceUrl: "https://example.test/canceled-ticket",
          memo: null,
        },
        event: {
          id: "00000000-0000-4000-8000-000000000002",
          title: "中止公演",
          venue: null,
          sourceUrl: "https://example.test/canceled-event",
          startsOn: "2027-02-01",
          endsOn: "2027-02-05",
          canceledAt: "2026-12-14T00:00:00.000Z",
          isCanceled: true,
        },
      },
    ];
    mocks.listDeadlines.mockResolvedValue(deadlines);

    const response = await GET(
      makeRequest(
        "?from=2026-12-01&to=2026-12-31&includeCanceled=true",
        `Bearer ${"t".repeat(43)}`,
      ),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const rawText = await response.text();
    expect(rawText).not.toContain("2026-12-16T");
    expect(rawText).not.toMatch(
      /ownerId|owner_id|userId|user_id|participation|myState|invitation|personalSchedule/i,
    );
    const parsed: unknown = JSON.parse(rawText);
    expect(parsed).toEqual({
      filters: {
        from: "2026-12-01",
        to: "2026-12-31",
        includeCanceled: true,
        milestoneType: null,
      },
      deadlines,
    });
  });
});
