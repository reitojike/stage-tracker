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
    getOccurrenceDetail: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  };
});

vi.mock("server-only", () => ({}));
vi.mock("@/env", () => ({ env: mocks.envState }));
vi.mock("@/lib/catalog-api/db", () => ({
  getCatalogApiQueryRunner: () => mocks.getRunner(),
}));
vi.mock("@/lib/catalog-api/queries", () => ({
  getCatalogOccurrenceDetail: (...args: unknown[]) =>
    mocks.getOccurrenceDetail(...args),
}));

const { GET } = await import("./route");

const OCC_ID = "00000000-0000-4000-8000-000000000101";

function makeRequest(occurrenceId: string, authorization?: string): Request {
  return new Request(
    `https://stage-tracker.com/api/v1/catalog/occurrences/${occurrenceId}`,
    {
      headers: authorization === undefined ? {} : { authorization },
    },
  );
}

describe("GET /api/v1/catalog/occurrences/[occurrenceId]", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "production");
    mocks.envState.STAGE_TRACKER_CATALOG_API_TOKEN = "t".repeat(43);
    mocks.getRunner.mockReset();
    mocks.getRunner.mockReturnValue({ query: vi.fn() });
    mocks.getOccurrenceDetail.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns 404 empty body outside Production and 401 empty body on missing/wrong token", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    const nonProd = await GET(makeRequest(OCC_ID, `Bearer ${"t".repeat(43)}`), {
      params: Promise.resolve({ occurrenceId: OCC_ID }),
    });
    expect(nonProd.status).toBe(404);
    expect(await nonProd.text()).toBe("");

    vi.stubEnv("VERCEL_ENV", "production");
    const unauth = await GET(makeRequest(OCC_ID), {
      params: Promise.resolve({ occurrenceId: OCC_ID }),
    });
    expect(unauth.status).toBe(401);
    expect(await unauth.text()).toBe("");

    const wrong = await GET(makeRequest(OCC_ID, "Bearer nope"), {
      params: Promise.resolve({ occurrenceId: OCC_ID }),
    });
    expect(wrong.status).toBe(401);
    expect(await wrong.text()).toBe("");
    expect(mocks.getOccurrenceDetail).not.toHaveBeenCalled();
  });

  it("returns 400 on invalid UUID and 404 when occurrence does not exist", async () => {
    const auth = `Bearer ${"t".repeat(43)}`;
    expect(
      (
        await GET(makeRequest("bad-id", auth), {
          params: Promise.resolve({ occurrenceId: "bad-id" }),
        })
      ).status,
    ).toBe(400);

    mocks.getOccurrenceDetail.mockResolvedValue(null);
    expect(
      (
        await GET(makeRequest(OCC_ID, auth), {
          params: Promise.resolve({ occurrenceId: OCC_ID }),
        })
      ).status,
    ).toBe(404);
  });

  it("returns 200 occurrence with parent event and zero personal fields", async () => {
    const fixture = {
      id: OCC_ID,
      eventId: "00000000-0000-4000-8000-000000000001",
      doorsAt: null,
      startsAt: "2027-01-10T09:00:00.000Z",
      endsAt: null,
      canceledAt: null,
      isCanceled: false,
      isEffectivelyCanceled: false,
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
      event: {
        id: "00000000-0000-4000-8000-000000000001",
        title: "Google 予定から辿る公演",
        venue: "歌舞伎座",
        sourceUrl: "https://example.test/event",
        memo: null,
        startsOn: "2027-01-10",
        endsOn: "2027-01-20",
        canceledAt: null,
        isCanceled: false,
        genre: null,
        groups: [],
        createdAt: "2026-11-01T00:00:00.000Z",
        updatedAt: "2026-11-01T00:00:00.000Z",
      },
    };
    mocks.getOccurrenceDetail.mockResolvedValue(fixture);

    const response = await GET(
      makeRequest(OCC_ID, `Bearer ${"t".repeat(43)}`),
      { params: Promise.resolve({ occurrenceId: OCC_ID }) },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body: unknown = await response.json();
    expect(body).toEqual({ occurrence: fixture });
    expect(JSON.stringify(body)).not.toMatch(
      /ownerId|owner_id|userId|user_id|participation|myState|invitation|personalSchedule/i,
    );
  });
});
