import { DatabaseError } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CatalogApiQueryRunner } from "@/lib/catalog-api/db";

const mocks = vi.hoisted(() => ({
  getRunner: vi.fn<() => CatalogApiQueryRunner | null>(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/catalog-api/db", () => ({
  getCatalogApiQueryRunner: () => mocks.getRunner(),
}));

const {
  readCatalogEventDetail,
  readCatalogEventsInRange,
  readCatalogImportHealth,
  readCatalogOccurrenceDetail,
  readCatalogTicketDeadlines,
} = await import("./operations");

const EVENT_ID = "00000000-0000-4000-8000-000000000001";
const OCCURRENCE_ID = "00000000-0000-4000-8000-000000000101";

function makePgDatabaseError(
  message: string,
  fields: {
    readonly code?: string;
    readonly detail?: string;
    readonly where?: string;
    readonly hint?: string;
  },
): DatabaseError {
  const err = new DatabaseError(message, message.length, "error");
  if (fields.code !== undefined) {
    err.code = fields.code;
  }
  if (fields.detail !== undefined) {
    err.detail = fields.detail;
  }
  if (fields.where !== undefined) {
    err.where = fields.where;
  }
  if (fields.hint !== undefined) {
    err.hint = fields.hint;
  }
  return err;
}

function expectOperationFailureLog(
  calls: readonly (readonly unknown[])[],
  expected: {
    readonly operation: string;
    readonly errorKind: string;
    readonly errorName: string;
    readonly code: string | null;
  },
): void {
  expect(calls).toHaveLength(1);
  const firstCall = calls[0];
  expect(firstCall?.[0]).toBe("Catalog API v1 operation failed");
  const payload = firstCall?.[1];
  expect(typeof payload === "object" && payload !== null).toBe(true);
  if (typeof payload !== "object" || payload === null) {
    return;
  }
  const entries = Object.entries(payload);
  const durationEntry = entries.find(([key]) => key === "durationMs");
  expect(durationEntry).toBeDefined();
  const durationMs: unknown = durationEntry?.[1];
  expect(
    typeof durationMs === "number" &&
      Number.isFinite(durationMs) &&
      durationMs >= 0,
  ).toBe(true);
  const withoutDuration = Object.fromEntries(
    entries.filter(([key]) => key !== "durationMs"),
  );
  expect(withoutDuration).toEqual(expected);
}

describe("Catalog API v1 operation failure logging", () => {
  beforeEach(() => {
    mocks.getRunner.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("logs operation, durationMs, and pg classification for every operation while preserving 500 query_failed", async () => {
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    const timeoutErr = makePgDatabaseError(
      "canceling statement due to statement timeout",
      { code: "57014" },
    );
    const runner: CatalogApiQueryRunner = {
      query: vi.fn().mockRejectedValue(timeoutErr),
    };
    mocks.getRunner.mockReturnValue(runner);

    const cases = [
      {
        operation: "events",
        run: () =>
          readCatalogEventsInRange({
            from: "2026-12-01",
            to: "2026-12-31",
          }),
      },
      {
        operation: "event-detail",
        run: () => readCatalogEventDetail(EVENT_ID),
      },
      {
        operation: "occurrence-detail",
        run: () => readCatalogOccurrenceDetail(OCCURRENCE_ID),
      },
      {
        operation: "ticket-deadlines",
        run: () =>
          readCatalogTicketDeadlines({
            from: null,
            to: null,
            includeCanceled: null,
            milestoneType: null,
          }),
      },
      {
        operation: "import-health",
        run: () => readCatalogImportHealth(),
      },
    ] as const;

    for (const testCase of cases) {
      errorSpy.mockClear();
      const result = await testCase.run();

      expect(result).toEqual({
        ok: false,
        status: 500,
        error: "query_failed",
      });
      expectOperationFailureLog(errorSpy.mock.calls, {
        operation: testCase.operation,
        errorKind: "timeout",
        errorName: "DatabaseError",
        code: "57014",
      });
    }
  });

  it("classifies client query_timeout, connection failures, and SQL errors distinctly", async () => {
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    const scenarios = [
      {
        thrown: new Error("Query read timeout"),
        expected: {
          errorKind: "timeout",
          errorName: "Error",
          code: null,
        },
      },
      {
        thrown: Object.assign(new Error("read ECONNRESET"), {
          code: "ECONNRESET",
        }),
        expected: {
          errorKind: "connection",
          errorName: "Error",
          code: "ECONNRESET",
        },
      },
      {
        thrown: makePgDatabaseError("permission denied for view events", {
          code: "42501",
        }),
        expected: {
          errorKind: "database",
          errorName: "DatabaseError",
          code: "42501",
        },
      },
    ];

    for (const scenario of scenarios) {
      errorSpy.mockClear();
      mocks.getRunner.mockReturnValue({
        query: vi.fn().mockRejectedValue(scenario.thrown),
      });

      const result = await readCatalogImportHealth();
      expect(result).toEqual({
        ok: false,
        status: 500,
        error: "query_failed",
      });
      expectOperationFailureLog(errorSpy.mock.calls, {
        operation: "import-health",
        ...scenario.expected,
      });
    }
  });

  it("classifies row parse failures without leaking row values into logs", async () => {
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const sensitiveRowTitle = "SECRET_ROW_TITLE_DO_NOT_LOG";
    const sensitiveRowMemo = "SECRET_ROW_MEMO_12345";

    mocks.getRunner.mockReturnValue({
      query: vi.fn().mockResolvedValue({
        rows: [
          {
            id: "invalid-uuid-row-value",
            title: sensitiveRowTitle,
            memo: sensitiveRowMemo,
          },
        ],
      }),
    });

    const eventsResult = await readCatalogEventsInRange({
      from: "2026-12-01",
      to: "2026-12-31",
    });
    expect(eventsResult).toEqual({
      ok: false,
      status: 500,
      error: "query_failed",
    });
    expectOperationFailureLog(errorSpy.mock.calls, {
      operation: "events",
      errorKind: "row_parse",
      errorName: "Error",
      code: null,
    });

    const eventsSerialized = JSON.stringify(errorSpy.mock.calls);
    expect(eventsSerialized).not.toContain(sensitiveRowTitle);
    expect(eventsSerialized).not.toContain(sensitiveRowMemo);
    expect(eventsSerialized).not.toContain("invalid-uuid-row-value");

    errorSpy.mockClear();
    const sensitiveSourceId = "SECRET_SOURCE_ROW_VALUE";
    mocks.getRunner.mockReturnValue({
      query: vi.fn().mockResolvedValue({
        rows: [{ sourceId: sensitiveSourceId, status: "unexpected-status" }],
      }),
    });

    const healthResult = await readCatalogImportHealth();
    expect(healthResult).toEqual({
      ok: false,
      status: 500,
      error: "query_failed",
    });
    expectOperationFailureLog(errorSpy.mock.calls, {
      operation: "import-health",
      errorKind: "row_parse",
      errorName: "ZodError",
      code: null,
    });

    const healthSerialized = JSON.stringify(errorSpy.mock.calls);
    expect(healthSerialized).not.toContain(sensitiveSourceId);
    expect(healthSerialized).not.toContain("unexpected-status");
  });

  it("never leaks connection strings, credentials, or SQL error details into operation failure logs", async () => {
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const secretPassword = "catalog-secret-password-xyz";
    const connectionString = `postgresql://catalog_api_reader:${secretPassword}@pooler.supabase.test:6543/postgres`;
    const secretRowValue = "CONFIDENTIAL_ROW_PAYLOAD";

    const dbErr = makePgDatabaseError(
      `connection failed for ${connectionString} with row ${secretRowValue}`,
      {
        code: "08006",
        detail: `Key (memo)=(${secretRowValue}) via ${connectionString}`,
        where: `SQL statement ${secretRowValue}`,
        hint: `Check ${secretPassword}`,
      },
    );

    mocks.getRunner.mockReturnValue({
      query: vi.fn().mockRejectedValue(dbErr),
    });

    const result = await readCatalogEventDetail(EVENT_ID);
    expect(result).toEqual({
      ok: false,
      status: 500,
      error: "query_failed",
    });
    expectOperationFailureLog(errorSpy.mock.calls, {
      operation: "event-detail",
      errorKind: "connection",
      errorName: "DatabaseError",
      code: "08006",
    });

    const serialized = JSON.stringify(errorSpy.mock.calls);
    expect(serialized).not.toContain(connectionString);
    expect(serialized).not.toContain(secretPassword);
    expect(serialized).not.toContain(secretRowValue);
    expect(serialized).not.toContain("catalog_api_reader");

    // Also verify non-Error thrown strings containing secrets are never logged.
    errorSpy.mockClear();
    mocks.getRunner.mockReturnValue({
      query: vi.fn().mockRejectedValue(connectionString),
    });

    await readCatalogOccurrenceDetail(OCCURRENCE_ID);
    expectOperationFailureLog(errorSpy.mock.calls, {
      operation: "occurrence-detail",
      errorKind: "unknown",
      errorName: "NonError",
      code: null,
    });
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(connectionString);
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(secretPassword);
  });
});
