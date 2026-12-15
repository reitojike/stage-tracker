import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { env } from "@/env";

export const CATALOG_API_NO_STORE_HEADERS = {
  "cache-control": "no-store",
} as const;

function digestBearerToken(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function bearerHeaderMatchesToken(
  authorizationHeader: string | null,
  token: string,
): boolean {
  if (
    authorizationHeader === null ||
    !authorizationHeader.startsWith("Bearer ")
  ) {
    return false;
  }
  const actual = digestBearerToken(authorizationHeader);
  const expected = digestBearerToken(`Bearer ${token}`);
  return timingSafeEqual(actual, expected);
}

export type CatalogApiAuthorizationVerdict =
  "authorized" | "not_production" | "unauthorized";

/**
 * Shared Production-only + fixed Bearer token verdict for the Catalog Read API
 * (REST v1 route handlers and the `/api/mcp` MCP wrapper, Issues #1029 / #1035).
 *
 * - Outside Production (`VERCEL_ENV !== "production"`): `not_production`.
 * - Missing token, malformed/mismatched `Authorization: Bearer <token>`, or
 *   unconfigured primary token: `unauthorized`.
 * - During zero-downtime token rotation, `STAGE_TRACKER_CATALOG_API_TOKEN_PREVIOUS`
 *   is accepted alongside `STAGE_TRACKER_CATALOG_API_TOKEN` only while the
 *   primary token is configured.
 */
export function evaluateCatalogApiAuthorization(
  request: Request,
): CatalogApiAuthorizationVerdict {
  if (process.env.VERCEL_ENV !== "production") {
    return "not_production";
  }

  const primaryToken = env.STAGE_TRACKER_CATALOG_API_TOKEN;
  if (primaryToken === undefined) {
    return "unauthorized";
  }

  const authorizationHeader = request.headers.get("authorization");
  const primaryMatched = bearerHeaderMatchesToken(
    authorizationHeader,
    primaryToken,
  );

  const previousToken = env.STAGE_TRACKER_CATALOG_API_TOKEN_PREVIOUS;
  const previousMatched =
    previousToken !== undefined
      ? bearerHeaderMatchesToken(authorizationHeader, previousToken)
      : false;

  return primaryMatched || previousMatched ? "authorized" : "unauthorized";
}

/**
 * Enforces Production-only availability and fixed Bearer token authentication
 * for Catalog Read API v1 (Issue #1029), based on
 * {@link evaluateCatalogApiAuthorization}.
 *
 * - Outside Production: returns HTTP 404 with an empty body.
 * - Unauthorized (missing/mismatched/unconfigured token): returns HTTP 401
 *   with an empty body (never discloses catalog data or server configuration
 *   state).
 *
 * Returns `null` when the request is authorized, or the rejection `NextResponse`.
 */
export function authorizeCatalogApiRequest(
  request: Request,
): NextResponse | null {
  switch (evaluateCatalogApiAuthorization(request)) {
    case "authorized":
      return null;
    case "not_production":
      return new NextResponse(null, {
        status: 404,
        headers: CATALOG_API_NO_STORE_HEADERS,
      });
    case "unauthorized":
      return new NextResponse(null, {
        status: 401,
        headers: CATALOG_API_NO_STORE_HEADERS,
      });
  }
}
