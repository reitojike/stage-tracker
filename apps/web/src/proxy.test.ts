import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(async () => ({ data: { user: null } })),
  start: vi.fn(),
  secret: {
    CRON_SECRET: "s".repeat(32),
    STAGE_TRACKER_CATALOG_API_TOKEN: "t".repeat(43),
    STAGE_TRACKER_CATALOG_API_TOKEN_PREVIOUS: undefined,
  },
}));

vi.mock("server-only", () => ({}));
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({ auth: { getUser: mocks.getUser } }),
}));
vi.mock("@/env", () => ({ env: mocks.secret }));
vi.mock("@/lib/catalog-api/db", () => ({
  getCatalogApiQueryRunner: () => null,
}));
vi.mock("workflow/api", () => ({ start: mocks.start }));
vi.mock("@/workflows/official-import/source-registry", () => ({
  listScheduledShadowSources: () => [],
}));
vi.mock("@/workflows/official-import/scheduled-shadow-workflow", () => ({
  officialImportScheduledShadowWorkflow: vi.fn(),
}));

const { config, proxy } = await import("./proxy");
const { GET } = await import("./app/api/official-import/cron/route");
const { GET: getCatalogTicketDeadlines } =
  await import("./app/api/v1/catalog/ticket-deadlines/route");

describe("Workflow reserved proxy matcher boundary", () => {
  it.each([
    "/.well-known/workflow/",
    "/.well-known/workflow/v1/flow",
    "/.well-known/workflow/v1/flow/child",
    "/.well-known/workflow/v1/webhook/example",
    "/.well-known/workflow/v1/webhook/example/child",
  ])("leaves %s to the SDK handler", (pathname) => {
    expect(
      unstable_doesMiddlewareMatch({ config, nextConfig: {}, url: pathname }),
    ).toBe(false);
  });

  it.each([
    "/.well-known/workflow",
    "/.well-known/workflowevil/v1/flow",
    "/.well-known/workflows/v1/flow",
    "/xwell-known/workflow/v1/flow",
    "/.well-known/other",
    "/events/.well-known/workflow/v1/flow",
    "/api/official-import/shadow",
    "/api/other",
    "/events/some-future-page.png",
    "/catalog",
  ])("keeps %s inside the application proxy", (pathname) => {
    expect(
      unstable_doesMiddlewareMatch({ config, nextConfig: {}, url: pathname }),
    ).toBe(true);
  });
});

function request(pathname: string, authorization?: string): NextRequest {
  return new NextRequest(`https://stage-tracker.com${pathname}`, {
    headers: authorization === undefined ? {} : { authorization },
  });
}

async function cronThroughProxy(authorization?: string) {
  const incoming = request("/api/official-import/cron", authorization);
  const proxyResponse = await proxy(incoming);
  expect(proxyResponse.headers.get("location")).toBeNull();
  expect(proxyResponse.headers.get("x-middleware-next")).toBe("1");
  return GET(incoming);
}

describe("proxy and official-import Cron request boundary", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "production");
    mocks.getUser.mockClear();
    mocks.start.mockClear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("delivers a sessionless Cron request to route-level bearer rejection", async () => {
    const missing = await cronThroughProxy();
    const wrong = await cronThroughProxy("Bearer wrong");

    expect(missing.status).toBe(401);
    expect(await missing.json()).toEqual({ error: "unauthorized" });
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toEqual({ error: "unauthorized" });
    expect(mocks.getUser).not.toHaveBeenCalled();
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it("delivers the correct bearer to the inert Cron execution path", async () => {
    const response = await cronThroughProxy(
      `Bearer ${mocks.secret.CRON_SECRET}`,
    );

    expect(response.status).toBe(204);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.getUser).not.toHaveBeenCalled();
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it("keeps the route unavailable outside Production", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");

    expect(
      (await cronThroughProxy(`Bearer ${mocks.secret.CRON_SECRET}`)).status,
    ).toBe(404);
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it.each([
    "/events",
    "/api/official-import/shadow",
    "/api/official-import/cron/child",
    "/api/other",
    "/api/v1/catalog",
    "/api/v1/catalog/other",
    "/api/v1/catalog/events/00000000-0000-4000-8000-000000000001/extra",
    "/api/v1/catalog/occurrences",
    "/api/v1/catalog/occurrences/00000000-0000-4000-8000-000000000101/extra",
    "/api/mcp/child",
    "/api/mcpx",
  ])("keeps %s behind user authentication", async (pathname) => {
    const response = await proxy(request(pathname));

    expect(response.headers.get("location")).toBe(
      "https://stage-tracker.com/sign-in",
    );
    expect(mocks.getUser).toHaveBeenCalledOnce();
  });
});

describe("proxy and Catalog Read API v1 request boundary", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "production");
    mocks.getUser.mockClear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    "/api/v1/catalog/events",
    "/api/v1/catalog/events/00000000-0000-4000-8000-000000000001",
    "/api/v1/catalog/occurrences/00000000-0000-4000-8000-000000000101",
    "/api/v1/catalog/ticket-deadlines",
    "/api/v1/catalog/import-health",
    "/api/mcp",
  ])(
    "passes exact Catalog API v1 / MCP path %s to route-level bearer enforcement without browser session lookup",
    async (pathname) => {
      const response = await proxy(request(pathname));

      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("x-middleware-next")).toBe("1");
      expect(mocks.getUser).not.toHaveBeenCalled();
    },
  );

  it("delivers sessionless Catalog API v1 requests to empty-body 401 and non-production 404", async () => {
    const unauthReq = request("/api/v1/catalog/ticket-deadlines");
    expect((await proxy(unauthReq)).headers.get("x-middleware-next")).toBe("1");
    const unauthRes = await getCatalogTicketDeadlines(unauthReq);
    expect(unauthRes.status).toBe(401);
    expect(await unauthRes.text()).toBe("");

    vi.stubEnv("VERCEL_ENV", "preview");
    const previewReq = request(
      "/api/v1/catalog/ticket-deadlines",
      `Bearer ${mocks.secret.STAGE_TRACKER_CATALOG_API_TOKEN}`,
    );
    expect((await proxy(previewReq)).headers.get("x-middleware-next")).toBe(
      "1",
    );
    const previewRes = await getCatalogTicketDeadlines(previewReq);
    expect(previewRes.status).toBe(404);
    expect(await previewRes.text()).toBe("");
    expect(mocks.getUser).not.toHaveBeenCalled();
  });
});
