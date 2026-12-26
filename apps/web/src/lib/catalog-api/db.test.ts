import type { PoolConfig } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface FakePoolInstance {
  readonly config: PoolConfig | undefined;
  readonly query: ReturnType<typeof vi.fn>;
  emit(eventName: string | symbol, ...args: unknown[]): boolean;
  listenerCount(eventName: string | symbol): number;
}

const mocks = vi.hoisted(() => {
  const envState: {
    STAGE_TRACKER_CATALOG_API_DATABASE_URL: string | undefined;
  } = {
    STAGE_TRACKER_CATALOG_API_DATABASE_URL: undefined,
  };
  const createdPools: FakePoolInstance[] = [];
  return { envState, createdPools };
});

vi.mock("server-only", () => ({}));
vi.mock("@/env", () => ({ env: mocks.envState }));
vi.mock("pg", async () => {
  const { EventEmitter } = await import("node:events");
  class FakePool extends EventEmitter {
    readonly config: PoolConfig | undefined;
    readonly query = vi.fn<() => Promise<{ rows: unknown[] }>>(async () => ({
      rows: [],
    }));

    constructor(config?: PoolConfig) {
      super();
      this.config = config;
      mocks.createdPools.push(this);
    }
  }
  return { Pool: FakePool };
});

const {
  CATALOG_API_QUERY_TIMEOUT_MS,
  CATALOG_API_STATEMENT_TIMEOUT_MS,
  getCatalogApiQueryRunner,
} = await import("./db");

describe("Catalog API v1 database pool", () => {
  beforeEach(() => {
    mocks.envState.STAGE_TRACKER_CATALOG_API_DATABASE_URL = undefined;
    mocks.createdPools.length = 0;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns null without creating a Pool when database URL is not configured", () => {
    expect(getCatalogApiQueryRunner()).toBeNull();
    expect(mocks.createdPools).toHaveLength(0);
  });

  it("passes explicit statement_timeout and query_timeout to Pool config", () => {
    const connectionString =
      "postgresql://catalog_api_reader:top-secret-pass@pooler.example.test:6543/postgres?case=timeouts";
    mocks.envState.STAGE_TRACKER_CATALOG_API_DATABASE_URL = connectionString;

    const runner = getCatalogApiQueryRunner();
    expect(runner).not.toBeNull();
    expect(mocks.createdPools).toHaveLength(1);

    const pool = mocks.createdPools[0];
    expect(pool?.config).toEqual({
      connectionString,
      max: 3,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 5_000,
      statement_timeout: CATALOG_API_STATEMENT_TIMEOUT_MS,
      query_timeout: CATALOG_API_QUERY_TIMEOUT_MS,
      allowExitOnIdle: true,
    });
    expect(CATALOG_API_STATEMENT_TIMEOUT_MS).toBe(5_000);
    expect(CATALOG_API_QUERY_TIMEOUT_MS).toBeGreaterThanOrEqual(
      CATALOG_API_STATEMENT_TIMEOUT_MS,
    );
  });

  it("registers an error listener so idle pool errors do not become unhandled exceptions", () => {
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const connectionString =
      "postgresql://catalog_api_reader:idle-secret-pass@pooler.example.test:6543/postgres?case=idle-error";
    mocks.envState.STAGE_TRACKER_CATALOG_API_DATABASE_URL = connectionString;

    getCatalogApiQueryRunner();
    const pool = mocks.createdPools[0];
    expect(pool).toBeDefined();
    expect(pool?.listenerCount("error")).toBe(1);

    const idleError = Object.assign(
      new Error("Connection terminated unexpectedly"),
      { code: "57P01" },
    );

    expect(() => {
      pool?.emit("error", idleError);
    }).not.toThrow();

    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledWith(
      "Catalog API v1 database pool error",
      {
        errorKind: "connection",
        errorName: "Error",
        code: "57P01",
      },
    );
  });

  it("never logs connection strings, credentials, or attached client objects on idle pool errors", () => {
    const errorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const secretPassword = "super-secret-password-98765";
    const secretHost = "aws-0-ap-northeast-1.pooler.supabase.test";
    const connectionString = `postgresql://catalog_api_reader:${secretPassword}@${secretHost}:6543/postgres?case=redact`;
    mocks.envState.STAGE_TRACKER_CATALOG_API_DATABASE_URL = connectionString;

    getCatalogApiQueryRunner();
    const pool = mocks.createdPools[0];
    expect(pool).toBeDefined();

    // pg-pool attaches `err.client = client` before emitting on the pool;
    // ensure neither client metadata nor poisoned error fields ever leak.
    const fakeClient = {
      connectionParameters: {
        connectionString,
        password: secretPassword,
        host: secretHost,
        user: "catalog_api_reader",
      },
    };
    const poisonedError = Object.assign(
      new Error(`fatal connection error for ${connectionString}`),
      {
        name: connectionString,
        code: connectionString,
        detail: `credentials=${secretPassword}`,
        client: fakeClient,
      },
    );

    pool?.emit("error", poisonedError, fakeClient);

    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledWith(
      "Catalog API v1 database pool error",
      {
        errorKind: "unknown",
        errorName: "Error",
        code: null,
      },
    );

    const serializedCalls = JSON.stringify(errorSpy.mock.calls);
    expect(serializedCalls).not.toContain(connectionString);
    expect(serializedCalls).not.toContain(secretPassword);
    expect(serializedCalls).not.toContain(secretHost);
    expect(serializedCalls).not.toContain("catalog_api_reader");
  });

  it("reuses the cached Pool for the same connection string without duplicating listeners", () => {
    const connectionString =
      "postgresql://catalog_api_reader:reuse-secret@pooler.example.test:6543/postgres?case=reuse";
    mocks.envState.STAGE_TRACKER_CATALOG_API_DATABASE_URL = connectionString;

    getCatalogApiQueryRunner();
    getCatalogApiQueryRunner();

    expect(mocks.createdPools).toHaveLength(1);
    expect(mocks.createdPools[0]?.listenerCount("error")).toBe(1);
  });
});
