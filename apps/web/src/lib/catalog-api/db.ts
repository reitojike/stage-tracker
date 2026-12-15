import "server-only";
import { Pool } from "pg";
import { env } from "@/env";

export interface CatalogApiQueryResult {
  readonly rows: readonly unknown[];
}

export interface CatalogApiQueryRunner {
  query(
    sql: string,
    params?: readonly unknown[],
  ): Promise<CatalogApiQueryResult>;
}

interface CachedPool {
  readonly connectionString: string;
  readonly pool: Pool;
}

let cachedPool: CachedPool | null = null;

function getOrCreatePool(connectionString: string): Pool {
  if (cachedPool !== null && cachedPool.connectionString === connectionString) {
    return cachedPool.pool;
  }
  const pool = new Pool({
    connectionString,
    max: 3,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 5_000,
    allowExitOnIdle: true,
  });
  cachedPool = { connectionString, pool };
  return pool;
}

/**
 * Returns a read-only Postgres query runner backed by the dedicated
 * `catalog_api_reader` connection string (`STAGE_TRACKER_CATALOG_API_DATABASE_URL`),
 * or `null` when the credential is not configured (caller must fail closed).
 *
 * The underlying DB role holds SELECT only on `catalog_api.*` views and
 * defaults sessions to `default_transaction_read_only = on`.
 */
export function getCatalogApiQueryRunner(): CatalogApiQueryRunner | null {
  const connectionString = env.STAGE_TRACKER_CATALOG_API_DATABASE_URL;
  if (connectionString === undefined) {
    return null;
  }
  const pool = getOrCreatePool(connectionString);
  return {
    async query(
      sql: string,
      params: readonly unknown[] = [],
    ): Promise<CatalogApiQueryResult> {
      const result = await pool.query(sql, [...params]);
      return { rows: result.rows };
    },
  };
}
