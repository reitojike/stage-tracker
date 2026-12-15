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
    listEvents: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  };
});

vi.mock("server-only", () => ({}));
vi.mock("@/env", () => ({ env: mocks.envState }));
vi.mock("@/lib/catalog-api/db", () => ({
  getCatalogApiQueryRunner: () => mocks.getRunner(),
}));
vi.mock("@/lib/catalog-api/queries", () => ({
  listCatalogEventsInRange: (...args: unknown[]) => mocks.listEvents(...args),
}));

const { GET } = await import("./route");

function makeRequest(query: string, authorization?: string): Request {
  return new Request(
    `https://stage-tracker.com/api/v1/catalog/events${query}`,
    {
      headers: authorization === undefined ? {} : { authorization },
    },
  );
}

describe("GET /api/v1/catalog/events", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "production");
    mocks.envState.STAGE_TRACKER_CATALOG_API_TOKEN = "t".repeat(43);
    mocks.getRunner.mockReset();
    mocks.getRunner.mockReturnValue({ query: vi.fn() });
    mocks.listEvents.mockReset();
    mocks.listEvents.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns 404 with empty body outside Production", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    const response = await GET(
      makeRequest("?from=2026-12-01&to=2026-12-31", `Bearer ${"t".repeat(43)}`),
    );
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
    expect(mocks.listEvents).not.toHaveBeenCalled();
  });

  it("returns 401 with empty body when token is missing or mismatched", async () => {
    const missing = await GET(makeRequest("?from=2026-12-01&to=2026-12-31"));
    const wrong = await GET(
      makeRequest("?from=2026-12-01&to=2026-12-31", "Bearer wrong"),
    );

    expect(missing.status).toBe(401);
    expect(await missing.text()).toBe("");
    expect(wrong.status).toBe(401);
    expect(await wrong.text()).toBe("");
    expect(mocks.listEvents).not.toHaveBeenCalled();
  });

  it("validates from/to range parameters", async () => {
    const auth = `Bearer ${"t".repeat(43)}`;
    expect((await GET(makeRequest("", auth))).status).toBe(400);
    expect(
      (await GET(makeRequest("?from=2026-12-31&to=2026-12-01", auth))).status,
    ).toBe(400);
    expect(
      (await GET(makeRequest("?from=2026-02-30&to=2026-03-01", auth))).status,
    ).toBe(400);
    expect(mocks.listEvents).not.toHaveBeenCalled();
  });

  it("returns 200 JSON with overlapping shared-catalog events and no personal fields", async () => {
    mocks.listEvents.mockResolvedValue([
      {
        id: "00000000-0000-4000-8000-000000000001",
        title: "共有カタログ公演",
        venue: "歌舞伎座",
        sourceUrl: "https://example.test/event",
        memo: null,
        startsOn: "2026-12-10",
        endsOn: "2026-12-20",
        canceledAt: null,
        isCanceled: false,
        genre: null,
        groups: [],
        createdAt: "2026-11-01T00:00:00.000Z",
        updatedAt: "2026-11-01T00:00:00.000Z",
        occurrences: [],
      },
    ]);

    const response = await GET(
      makeRequest("?from=2026-12-01&to=2026-12-31", `Bearer ${"t".repeat(43)}`),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body: unknown = await response.json();
    expect(body).toEqual({
      range: { from: "2026-12-01", to: "2026-12-31" },
      events: [
        {
          id: "00000000-0000-4000-8000-000000000001",
          title: "共有カタログ公演",
          venue: "歌舞伎座",
          sourceUrl: "https://example.test/event",
          memo: null,
          startsOn: "2026-12-10",
          endsOn: "2026-12-20",
          canceledAt: null,
          isCanceled: false,
          genre: null,
          groups: [],
          createdAt: "2026-11-01T00:00:00.000Z",
          updatedAt: "2026-11-01T00:00:00.000Z",
          occurrences: [],
        },
      ],
    });
    expect(JSON.stringify(body)).not.toMatch(
      /ownerId|owner_id|userId|user_id|participation|myState|invitation|personalSchedule/i,
    );
  });

  it("returns 503 when database URL is not configured", async () => {
    mocks.getRunner.mockReturnValue(null);
    const response = await GET(
      makeRequest("?from=2026-12-01&to=2026-12-31", `Bearer ${"t".repeat(43)}`),
    );
    expect(response.status).toBe(503);
  });
});
