import type { NextResponse } from "next/server";
import { authorizeCatalogApiRequest } from "@/lib/catalog-api/auth";
import {
  catalogListOptions,
  readCatalogEventsInRange,
} from "@/lib/catalog-api/operations";
import { catalogApiOperationResponse } from "@/lib/catalog-api/response";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/v1/catalog/events?from=YYYY-MM-DD&to=YYYY-MM-DD
 *
 * Returns shared-catalog Events overlapping `[from, to]` (inclusive Asia/Tokyo
 * calendar dates) together with their Occurrences. Read-only, Production-only,
 * fixed Bearer token authenticated, backed by `catalog_api_reader`.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const denied = authorizeCatalogApiRequest(request);
  if (denied !== null) {
    return denied;
  }

  const url = new URL(request.url);
  return catalogApiOperationResponse(
    await readCatalogEventsInRange({
      ...catalogListOptions(url.searchParams),
      from: url.searchParams.get("from"),
      to: url.searchParams.get("to"),
    }),
  );
}
