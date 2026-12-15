import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const envState: {
    STAGE_TRACKER_CATALOG_API_TOKEN: string | undefined;
    STAGE_TRACKER_CATALOG_API_TOKEN_PREVIOUS: string | undefined;
  } = {
    STAGE_TRACKER_CATALOG_API_TOKEN: "t".repeat(43),
    STAGE_TRACKER_CATALOG_API_TOKEN_PREVIOUS: undefined,
  };
  return { envState };
});

vi.mock("server-only", () => ({}));
vi.mock("@/env", () => ({ env: mocks.envState }));

const { authorizeCatalogApiRequest } = await import("./auth");

function makeRequest(authorization?: string): Request {
  return new Request("https://stage-tracker.com/api/v1/catalog/events", {
    headers: authorization === undefined ? {} : { authorization },
  });
}

describe("authorizeCatalogApiRequest", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "production");
    mocks.envState.STAGE_TRACKER_CATALOG_API_TOKEN = "t".repeat(43);
    mocks.envState.STAGE_TRACKER_CATALOG_API_TOKEN_PREVIOUS = undefined;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each(["preview", "development", ""])(
    "returns 404 with empty body when VERCEL_ENV=%s even with a valid token",
    async (vercelEnv) => {
      vi.stubEnv("VERCEL_ENV", vercelEnv);
      const response = authorizeCatalogApiRequest(
        makeRequest(`Bearer ${"t".repeat(43)}`),
      );
      expect(response).not.toBeNull();
      expect(response?.status).toBe(404);
      expect(response?.headers.get("cache-control")).toBe("no-store");
      expect(await response?.text()).toBe("");
    },
  );

  it("returns 401 with empty body when token is missing, malformed, or mismatched", async () => {
    const cases = [
      makeRequest(),
      makeRequest(""),
      makeRequest("Bearer "),
      makeRequest(`Basic ${"t".repeat(43)}`),
      makeRequest(`Bearer ${"x".repeat(43)}`),
      makeRequest(`bearer ${"t".repeat(43)}`),
    ];

    for (const req of cases) {
      const response = authorizeCatalogApiRequest(req);
      expect(response).not.toBeNull();
      expect(response?.status).toBe(401);
      expect(response?.headers.get("cache-control")).toBe("no-store");
      expect(await response?.text()).toBe("");
    }
  });

  it("fails closed with 401 empty body when primary token is not configured", async () => {
    mocks.envState.STAGE_TRACKER_CATALOG_API_TOKEN = undefined;
    mocks.envState.STAGE_TRACKER_CATALOG_API_TOKEN_PREVIOUS = "p".repeat(43);

    const response = authorizeCatalogApiRequest(
      makeRequest(`Bearer ${"p".repeat(43)}`),
    );
    expect(response).not.toBeNull();
    expect(response?.status).toBe(401);
    expect(await response?.text()).toBe("");
  });

  it("authorizes the configured primary Bearer token in Production", () => {
    const response = authorizeCatalogApiRequest(
      makeRequest(`Bearer ${"t".repeat(43)}`),
    );
    expect(response).toBeNull();
  });

  it("accepts the previous token alongside primary during rotation", () => {
    mocks.envState.STAGE_TRACKER_CATALOG_API_TOKEN_PREVIOUS = "p".repeat(43);

    expect(
      authorizeCatalogApiRequest(makeRequest(`Bearer ${"t".repeat(43)}`)),
    ).toBeNull();
    expect(
      authorizeCatalogApiRequest(makeRequest(`Bearer ${"p".repeat(43)}`)),
    ).toBeNull();

    const rejected = authorizeCatalogApiRequest(
      makeRequest(`Bearer ${"x".repeat(43)}`),
    );
    expect(rejected?.status).toBe(401);
  });
});
