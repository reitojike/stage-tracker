import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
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
    health: vi.fn<() => Promise<unknown>>(),
    listEvents: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    getEvent: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    getOccurrence: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    listDeadlines: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  };
});

vi.mock("server-only", () => ({}));
vi.mock("@/env", () => ({ env: mocks.envState }));
vi.mock("@/lib/catalog-api/db", () => ({
  getCatalogApiQueryRunner: () => mocks.getRunner(),
}));
vi.mock("@/lib/catalog-api/queries", () => ({
  listClassifications: () => Promise.resolve({ genres: [], groups: [] }),
  listCatalogImportHealth: mocks.health,
  listCatalogEventsInRange: (...args: unknown[]) => mocks.listEvents(...args),
  getCatalogEventDetail: (...args: unknown[]) => mocks.getEvent(...args),
  getCatalogOccurrenceDetail: (...args: unknown[]) =>
    mocks.getOccurrence(...args),
  listCatalogTicketDeadlines: (...args: unknown[]) =>
    mocks.listDeadlines(...args),
}));

const { POST, GET } = await import("./route");
const { GET: restListEvents } = await import("../v1/catalog/events/route");
const { GET: restGetEvent } =
  await import("../v1/catalog/events/[eventId]/route");
const { GET: restGetOccurrence } =
  await import("../v1/catalog/occurrences/[occurrenceId]/route");
const { GET: restListDeadlines } =
  await import("../v1/catalog/ticket-deadlines/route");

const TOKEN = "t".repeat(43);
const PREVIOUS_TOKEN = "p".repeat(43);
const EVENT_ID = "00000000-0000-4000-8000-000000000001";
const OCCURRENCE_ID = "00000000-0000-4000-8000-000000000101";

const eventSummary = {
  id: EVENT_ID,
  title: "十二月大歌舞伎",
  venue: "歌舞伎座",
  sourceUrl: "https://example.test/event",
  memo: null,
  startsOn: "2027-01-10",
  endsOn: "2027-01-20",
  canceledAt: null,
  isCanceled: false,
  genre: null,
  groups: [],
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

const occurrence = {
  id: OCCURRENCE_ID,
  eventId: EVENT_ID,
  doorsAt: null,
  startsAt: "2027-01-10T02:00:00.000Z",
  endsAt: null,
  canceledAt: null,
  isCanceled: false,
  isEffectivelyCanceled: false,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

const eventDetail = {
  ...eventSummary,
  occurrences: [occurrence],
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
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      milestones: [
        {
          id: "00000000-0000-4000-8000-000000000301",
          milestoneType: "sale_start",
          temporalPrecision: "date",
          dateValue: "2026-12-16",
        },
      ],
    },
  ],
};

const deadlineOpportunity = {
  id: "00000000-0000-4000-8000-000000000201",
  eventId: EVENT_ID,
  displayName: "一般前売",
  targetScope: "event_wide",
  targetOccurrenceIds: [],
  sourceUrl: null,
  memo: null,
};

const deadlineEvent = {
  id: EVENT_ID,
  title: "十二月大歌舞伎",
  venue: "歌舞伎座",
  sourceUrl: "https://example.test/event",
  startsOn: "2027-01-10",
  endsOn: "2027-01-20",
  canceledAt: null,
  isCanceled: false,
};

const deadlines = [
  {
    milestoneId: "00000000-0000-4000-8000-000000000301",
    milestoneType: "sale_start",
    temporalPrecision: "date",
    dateValue: "2026-12-16",
    isEffectivelyCanceled: false,
    officialUrl: "https://example.test/event",
    opportunity: deadlineOpportunity,
    event: deadlineEvent,
  },
  {
    milestoneId: "00000000-0000-4000-8000-000000000302",
    milestoneType: "application_close",
    temporalPrecision: "datetime",
    at: "2026-12-17T14:59:00.000Z",
    isEffectivelyCanceled: false,
    officialUrl: "https://example.test/ticket",
    opportunity: deadlineOpportunity,
    event: deadlineEvent,
  },
  {
    milestoneId: "00000000-0000-4000-8000-000000000303",
    milestoneType: "payment_window",
    temporalPrecision: "window",
    startsAt: "2026-12-18T01:00:00.000Z",
    endsAt: "2026-12-20T14:59:00.000Z",
    isEffectivelyCanceled: true,
    officialUrl: null,
    opportunity: deadlineOpportunity,
    event: deadlineEvent,
  },
];

const PERSONAL_STATE_KEYS = [
  "participation",
  "participationStatus",
  "ticketApplication",
  "personalSchedule",
  "sharing",
  "userId",
];

let nextRequestId = 1;

function mcpRequest(
  method: string,
  params: Record<string, unknown>,
  authorization?: string,
): Request {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": "2025-06-18",
  };
  if (authorization !== undefined) {
    headers.authorization = authorization;
  }
  return new Request("https://stage-tracker.com/api/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: nextRequestId++,
      method,
      params,
    }),
  });
}

const jsonRpcResponseSchema = z.object({
  result: z.unknown().optional(),
  error: z.object({ code: z.number(), message: z.string() }).optional(),
});

const callToolResultSchema = z.object({
  isError: z.boolean().optional(),
  content: z.array(z.object({ type: z.string(), text: z.string() })),
  structuredContent: z.unknown().optional(),
});

const listToolsResultSchema = z.object({
  tools: z.array(
    z.object({
      name: z.string(),
      annotations: z
        .object({ readOnlyHint: z.boolean().optional() })
        .optional(),
    }),
  ),
});

const deadlinesBodySchema = z.object({
  deadlines: z.array(z.record(z.string(), z.unknown())),
});

async function readJsonRpc(
  response: Response,
): Promise<z.infer<typeof jsonRpcResponseSchema>> {
  const contentType = response.headers.get("content-type") ?? "";
  const text = await response.text();
  if (contentType.includes("text/event-stream")) {
    const dataLines = text
      .split("\n")
      .filter((line) => line.startsWith("data: "))
      .map((line) => line.slice("data: ".length));
    const last = dataLines.at(-1);
    if (last === undefined) {
      throw new Error(`No SSE data in MCP response: ${text}`);
    }
    return jsonRpcResponseSchema.parse(JSON.parse(last));
  }
  return jsonRpcResponseSchema.parse(JSON.parse(text));
}

async function callTool(
  name: string,
  args: Record<string, unknown>,
  authorization: string | undefined = `Bearer ${TOKEN}`,
): Promise<{
  readonly isError: boolean;
  readonly text: string;
  readonly structuredContent: unknown;
}> {
  const response = await POST(
    mcpRequest("tools/call", { name, arguments: args }, authorization),
  );
  expect(response.status).toBe(200);
  const message = await readJsonRpc(response);
  expect(message.error).toBeUndefined();
  const result = callToolResultSchema.parse(message.result);
  expect(result.content).toHaveLength(1);
  expect(result.content[0]?.type).toBe("text");
  return {
    isError: result.isError === true,
    text: result.content[0]?.text ?? "",
    structuredContent: result.structuredContent,
  };
}

function restRequest(path: string, authorization = `Bearer ${TOKEN}`): Request {
  return new Request(`https://stage-tracker.com${path}`, {
    headers: { authorization },
  });
}

function expectNoCatalogReads(): void {
  expect(mocks.getRunner).not.toHaveBeenCalled();
  expect(mocks.health).not.toHaveBeenCalled();
  expect(mocks.listEvents).not.toHaveBeenCalled();
  expect(mocks.getEvent).not.toHaveBeenCalled();
  expect(mocks.getOccurrence).not.toHaveBeenCalled();
  expect(mocks.listDeadlines).not.toHaveBeenCalled();
}

describe("/api/mcp Catalog Read API MCP wrapper", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "production");
    mocks.envState.STAGE_TRACKER_CATALOG_API_TOKEN = TOKEN;
    mocks.envState.STAGE_TRACKER_CATALOG_API_TOKEN_PREVIOUS = undefined;
    mocks.getRunner.mockReset();
    mocks.getRunner.mockReturnValue({ query: vi.fn() });
    mocks.health.mockReset();
    mocks.listEvents.mockReset();
    mocks.listEvents.mockResolvedValue([
      { ...eventSummary, occurrences: [occurrence] },
    ]);
    mocks.getEvent.mockReset();
    mocks.getEvent.mockResolvedValue(eventDetail);
    mocks.getOccurrence.mockReset();
    mocks.getOccurrence.mockResolvedValue({
      ...occurrence,
      event: eventSummary,
    });
    mocks.listDeadlines.mockReset();
    mocks.listDeadlines.mockResolvedValue(deadlines);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("shares filters and optional classifications across both list transports", async () => {
    const search = {
      genreKey: "play",
      groupKey: "stars",
      keyword: "100%_",
      updatedSince: "2026-01-01T00:00:00.000Z",
    };
    const range = { from: "2026-01-01", to: "2026-01-31" };
    const query = new URLSearchParams({
      ...search,
      ...range,
      includeClassifications: "true",
    });
    for (const [route, tool, list] of [
      [restListEvents, "list_catalog_events", mocks.listEvents],
      [restListDeadlines, "list_catalog_ticket_deadlines", mocks.listDeadlines],
    ] as const) {
      const rest = await route(
        restRequest(
          "/api/v1/catalog/" +
            (route === restListEvents ? "events" : "ticket-deadlines") +
            "?" +
            query.toString(),
        ),
      );
      const result = await callTool(tool, {
        ...range,
        ...search,
        includeClassifications: true,
      });
      expect(result.structuredContent).toEqual(await rest.json());
      expect(result.structuredContent).toMatchObject({
        classifications: { genres: [], groups: [] },
      });
      expect(list.mock.calls[0]?.[1]).toMatchObject(search);
      expect(list.mock.calls[1]).toEqual(list.mock.calls[0]);
    }
  });

  it("rejects ranges beyond 366 inclusive days on both transports and preserves open deadline ranges", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const args of [{}, { from: "2000-01-01" }, { to: "2099-01-01" }]) {
      expect(
        (await callTool("list_catalog_ticket_deadlines", args)).isError,
      ).toBe(false);
      expect(mocks.listDeadlines.mock.calls.at(-1)?.[1]).toMatchObject({
        from: args.from ?? null,
        to: args.to ?? null,
      });
    }
    for (const query of ["", "from=2000-01-01", "to=2099-01-01"]) {
      expect(
        (
          await restListDeadlines(
            restRequest("/api/v1/catalog/ticket-deadlines?" + query),
          )
        ).status,
      ).toBe(200);
    }
    expect(mocks.listDeadlines).toHaveBeenCalledTimes(6);
    expect(warn).not.toHaveBeenCalled();
    for (const [tool, restRoute, path, operation, list] of [
      [
        "list_catalog_events",
        restListEvents,
        "events",
        "events",
        mocks.listEvents,
      ],
      [
        "list_catalog_ticket_deadlines",
        restListDeadlines,
        "ticket-deadlines",
        "ticket-deadlines",
        mocks.listDeadlines,
      ],
    ] as const) {
      warn.mockClear();
      list.mockClear();
      const from = "2024-01-01";
      // 2024 is a leap year: 2024-01-01..2024-12-31 is exactly 366 days.
      expect((await callTool(tool, { from, to: "2024-12-31" })).isError).toBe(
        false,
      );
      expect(
        (
          await restRoute(
            restRequest(`/api/v1/catalog/${path}?from=${from}&to=2024-12-31`),
          )
        ).status,
      ).toBe(200);
      expect(list).toHaveBeenCalledTimes(2);
      expect(warn).not.toHaveBeenCalled();

      list.mockClear();
      const mcp = await callTool(tool, {
        from,
        to: "2025-01-01",
        keyword: "secret",
      });
      expect(mcp.isError).toBe(true);
      expect(JSON.parse(mcp.text)).toEqual({ error: "invalid_query" });
      expect(mcp.structuredContent).toEqual({ error: "invalid_query" });
      const rest = await restRoute(
        restRequest(
          `/api/v1/catalog/${path}?from=${from}&to=2025-01-01&keyword=secret`,
        ),
      );
      expect(rest.status).toBe(400);
      expect(await rest.json()).toEqual({ error: "invalid_query" });
      expect(list).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(2);
      expect(warn).toHaveBeenCalledWith("Catalog API v1 range exceeded", {
        operation,
        days: 367,
        maxDays: 366,
      });
      expect(JSON.stringify(warn.mock.calls)).not.toContain("secret");
    }
  });

  it("rejects invalid search values before querying", async () => {
    for (const bad of [
      "updatedSince=2026-01-01",
      "keyword=%20",
      "includeClassifications=yes",
    ]) {
      expect(
        (
          await restListDeadlines(
            restRequest("/api/v1/catalog/ticket-deadlines?" + bad),
          )
        ).status,
      ).toBe(400);
    }
    expect(mocks.listDeadlines).not.toHaveBeenCalled();
  });

  it("authenticates import health and returns identical REST and MCP summaries", async () => {
    const { GET: health } = await import("../v1/catalog/import-health/route");
    const path = "/api/v1/catalog/import-health";
    expect((await health(restRequest(path, "Bearer invalid"))).status).toBe(
      401,
    );
    expectNoCatalogReads();
    const sources = [
      {
        sourceId: "event.cynhn.calendar",
        displayName: "CYNHN",
        status: "running",
        finishedAt: null,
        failureClassification: null,
        candidateCount: 0,
        heldPageCount: 0,
        hasStaleRunning: true,
      },
    ];
    mocks.health.mockResolvedValue(sources);
    const rest = await health(restRequest(path));
    expect(rest.status).toBe(200);
    expect(await rest.json()).toEqual({ sources });
    const mcp = await callTool("get_import_health", {});
    expect(mcp.structuredContent).toEqual({ sources });
    expect(JSON.parse(mcp.text)).toEqual({ sources });
    mocks.getRunner.mockReturnValue(null);
    expect((await health(restRequest(path))).status).toBe(503);
    expect((await callTool("get_import_health", {})).structuredContent).toEqual(
      { error: "not_configured" },
    );
  });

  it("lists exactly the five read-only catalog tools over tools/list", async () => {
    const response = await POST(
      mcpRequest("tools/list", {}, `Bearer ${TOKEN}`),
    );
    expect(response.status).toBe(200);
    const message = await readJsonRpc(response);
    const { tools } = listToolsResultSchema.parse(message.result);
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "get_catalog_event",
      "get_catalog_occurrence",
      "get_import_health",
      "list_catalog_events",
      "list_catalog_ticket_deadlines",
    ]);
    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint).toBe(true);
    }
    expectNoCatalogReads();
  });

  it("returns the same events-in-range body as REST v1 via the same read function", async () => {
    const rest = await restListEvents(
      restRequest("/api/v1/catalog/events?from=2027-01-01&to=2027-01-31"),
    );
    expect(rest.status).toBe(200);
    const restBody: unknown = await rest.json();

    const mcp = await callTool("list_catalog_events", {
      from: "2027-01-01",
      to: "2027-01-31",
    });
    expect(mcp.isError).toBe(false);
    expect(JSON.parse(mcp.text)).toEqual(restBody);
    expect(mcp.structuredContent).toEqual(restBody);

    expect(mocks.listEvents).toHaveBeenCalledTimes(2);
    expect(mocks.listEvents.mock.calls[1]).toEqual(
      mocks.listEvents.mock.calls[0],
    );
  });

  it("returns the same event detail and occurrence detail bodies as REST v1", async () => {
    const restEvent = await restGetEvent(
      restRequest(`/api/v1/catalog/events/${EVENT_ID}`),
      { params: Promise.resolve({ eventId: EVENT_ID }) },
    );
    const mcpEvent = await callTool("get_catalog_event", { eventId: EVENT_ID });
    expect(mcpEvent.isError).toBe(false);
    expect(JSON.parse(mcpEvent.text)).toEqual(await restEvent.json());
    expect(mocks.getEvent.mock.calls[1]).toEqual(mocks.getEvent.mock.calls[0]);

    const restOccurrence = await restGetOccurrence(
      restRequest(`/api/v1/catalog/occurrences/${OCCURRENCE_ID}`),
      { params: Promise.resolve({ occurrenceId: OCCURRENCE_ID }) },
    );
    const mcpOccurrence = await callTool("get_catalog_occurrence", {
      occurrenceId: OCCURRENCE_ID,
    });
    expect(mcpOccurrence.isError).toBe(false);
    expect(JSON.parse(mcpOccurrence.text)).toEqual(await restOccurrence.json());
    expect(mocks.getOccurrence.mock.calls[1]).toEqual(
      mocks.getOccurrence.mock.calls[0],
    );
  });

  it("returns the same ticket deadlines as REST v1, preserving date/datetime/window precision and no personal state", async () => {
    const rest = await restListDeadlines(
      restRequest(
        "/api/v1/catalog/ticket-deadlines?from=2026-12-15&to=2026-12-31&includeCanceled=false&milestoneType=sale_start",
      ),
    );
    expect(rest.status).toBe(200);
    const restBody: unknown = await rest.json();

    const mcp = await callTool("list_catalog_ticket_deadlines", {
      from: "2026-12-15",
      to: "2026-12-31",
      includeCanceled: false,
      milestoneType: "sale_start",
    });
    expect(mcp.isError).toBe(false);
    const mcpJson: unknown = JSON.parse(mcp.text);
    expect(mcpJson).toEqual(restBody);
    const mcpBody = deadlinesBodySchema.parse(mcpJson);
    expect(mocks.listDeadlines.mock.calls[1]).toEqual(
      mocks.listDeadlines.mock.calls[0],
    );

    const [dateOnly, datetime, window] = mcpBody.deadlines;
    expect(dateOnly).toMatchObject({
      temporalPrecision: "date",
      dateValue: "2026-12-16",
    });
    expect(dateOnly).not.toHaveProperty("at");
    expect(datetime).toMatchObject({
      temporalPrecision: "datetime",
      at: "2026-12-17T14:59:00.000Z",
    });
    expect(window).toMatchObject({
      temporalPrecision: "window",
      startsAt: "2026-12-18T01:00:00.000Z",
      endsAt: "2026-12-20T14:59:00.000Z",
    });
    for (const key of PERSONAL_STATE_KEYS) {
      expect(mcp.text).not.toContain(`"${key}"`);
    }
  });

  it("applies the REST v1 defaults when optional ticket deadline filters are omitted", async () => {
    const rest = await restListDeadlines(
      restRequest("/api/v1/catalog/ticket-deadlines"),
    );
    const mcp = await callTool("list_catalog_ticket_deadlines", {});
    expect(JSON.parse(mcp.text)).toEqual(await rest.json());
    expect(mocks.listDeadlines).toHaveBeenLastCalledWith(expect.anything(), {
      from: null,
      to: null,
      includeCanceled: true,
      milestoneType: null,
    });
  });

  it("rejects invalid input with the same REST v1 error codes without reading the catalog", async () => {
    const cases: readonly [string, Record<string, unknown>, string][] = [
      [
        "list_catalog_events",
        { from: "2027-1-1", to: "2027-01-31" },
        "invalid_query",
      ],
      [
        "list_catalog_events",
        { from: "2027-02-01", to: "2027-01-31" },
        "invalid_query",
      ],
      ["get_catalog_event", { eventId: "not-a-uuid" }, "invalid_event_id"],
      [
        "get_catalog_occurrence",
        { occurrenceId: "not-a-uuid" },
        "invalid_occurrence_id",
      ],
      [
        "list_catalog_ticket_deadlines",
        { from: "2026-12-31", to: "2026-12-01" },
        "invalid_query",
      ],
      [
        "list_catalog_ticket_deadlines",
        { milestoneType: "unknown" },
        "invalid_query",
      ],
    ];
    for (const [name, args, error] of cases) {
      const result = await callTool(name, args);
      expect(result.isError).toBe(true);
      expect(JSON.parse(result.text)).toEqual({ error });
    }
    expectNoCatalogReads();
  });

  it("maps not_found, not_configured, and query_failed like REST v1", async () => {
    mocks.getEvent.mockResolvedValueOnce(null);
    const notFound = await callTool("get_catalog_event", { eventId: EVENT_ID });
    expect(notFound.isError).toBe(true);
    expect(JSON.parse(notFound.text)).toEqual({ error: "not_found" });

    mocks.listDeadlines.mockRejectedValueOnce(new Error("permission denied"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failed = await callTool("list_catalog_ticket_deadlines", {});
    expect(JSON.parse(failed.text)).toEqual({ error: "query_failed" });
    expect(failed.text).not.toContain("permission denied");

    mocks.getRunner.mockReturnValue(null);
    const notConfigured = await callTool("get_catalog_occurrence", {
      occurrenceId: OCCURRENCE_ID,
    });
    expect(JSON.parse(notConfigured.text)).toEqual({ error: "not_configured" });
  });

  it("accepts the previous token during rotation", async () => {
    mocks.envState.STAGE_TRACKER_CATALOG_API_TOKEN_PREVIOUS = PREVIOUS_TOKEN;
    const result = await callTool(
      "get_catalog_event",
      { eventId: EVENT_ID },
      `Bearer ${PREVIOUS_TOKEN}`,
    );
    expect(result.isError).toBe(false);
  });

  it("returns no catalog data and never reaches the MCP server on missing, malformed, or mismatched tokens", async () => {
    const authorizations: readonly (string | undefined)[] = [
      undefined,
      "",
      "Bearer ",
      `Basic ${TOKEN}`,
      `Bearer ${"x".repeat(43)}`,
      `bearer ${TOKEN}`,
      `Bearer ${PREVIOUS_TOKEN}`,
    ];
    for (const authorization of authorizations) {
      for (const [method, params] of [
        ["tools/list", {}],
        [
          "tools/call",
          { name: "list_catalog_ticket_deadlines", arguments: {} },
        ],
      ] as const) {
        const response = await POST(mcpRequest(method, params, authorization));
        expect(response.status).toBe(401);
        expect(response.headers.get("www-authenticate")).toMatch(/^Bearer /u);
        const text = await response.text();
        expect(text).not.toContain("tools");
        expect(text).not.toContain("deadlines");
        expect(text).not.toContain(EVENT_ID);
      }
    }
    expectNoCatalogReads();
  });

  it("fails closed with 401 when the primary token is not configured, even with the previous token", async () => {
    mocks.envState.STAGE_TRACKER_CATALOG_API_TOKEN = undefined;
    mocks.envState.STAGE_TRACKER_CATALOG_API_TOKEN_PREVIOUS = PREVIOUS_TOKEN;
    const response = await POST(
      mcpRequest(
        "tools/call",
        { name: "list_catalog_ticket_deadlines", arguments: {} },
        `Bearer ${PREVIOUS_TOKEN}`,
      ),
    );
    expect(response.status).toBe(401);
    expect(await response.text()).not.toContain("deadlines");
    expectNoCatalogReads();
  });

  it.each(["preview", "development", ""])(
    "returns 404 with an empty body when VERCEL_ENV=%s even with a valid token",
    async (vercelEnv) => {
      vi.stubEnv("VERCEL_ENV", vercelEnv);
      const post = await POST(
        mcpRequest(
          "tools/call",
          { name: "list_catalog_ticket_deadlines", arguments: {} },
          `Bearer ${TOKEN}`,
        ),
      );
      expect(post.status).toBe(404);
      expect(post.headers.get("cache-control")).toBe("no-store");
      expect(await post.text()).toBe("");

      const get = await GET(
        new Request("https://stage-tracker.com/api/mcp", {
          headers: { authorization: `Bearer ${TOKEN}` },
        }),
      );
      expect(get.status).toBe(404);
      expect(await get.text()).toBe("");
      expectNoCatalogReads();
    },
  );
});
