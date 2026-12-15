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

/**
 * Enforces Production-only availability and fixed Bearer token authentication
 * for Catalog Read API v1 (Issue #1029).
 *
 * - Outside Production (`VERCEL_ENV !== "production"`): returns HTTP 404 with
 *   an empty body.
 * - Missing token, mismatched token, or unconfigured primary token: returns
 *   HTTP 401 with an empty body (never discloses catalog data or server
 *   configuration state).
 * - During zero-downtime token rotation, `STAGE_TRACKER_CATALOG_API_TOKEN_PREVIOUS`
 *   is accepted alongside `STAGE_TRACKER_CATALOG_API_TOKEN` only while the
 *   primary token is configured.
 *
 * Returns `null` when the request is authorized, or the rejection `NextResponse`.
 */
export function authorizeCatalogApiRequest(
  request: Request,
): NextResponse | null {
  if (process.env.VERCEL_ENV !== "production") {
    return new NextResponse(null, {
      status: 404,
      headers: CATALOG_API_NO_STORE_HEADERS,
    });
  }

  const primaryToken = env.STAGE_TRACKER_CATALOG_API_TOKEN;
  if (primaryToken === undefined) {
    return new NextResponse(null, {
      status: 401,
      headers: CATALOG_API_NO_STORE_HEADERS,
    });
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

  if (!primaryMatched && !previousMatched) {
    return new NextResponse(null, {
      status: 401,
      headers: CATALOG_API_NO_STORE_HEADERS,
    });
  }

  return null;
}
