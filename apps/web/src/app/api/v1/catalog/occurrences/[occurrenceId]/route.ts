import type { NextResponse } from "next/server";
import { authorizeCatalogApiRequest } from "@/lib/catalog-api/auth";
import { readCatalogOccurrenceDetail } from "@/lib/catalog-api/operations";
import { catalogApiOperationResponse } from "@/lib/catalog-api/response";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteContext {
  readonly params: Promise<{ readonly occurrenceId: string }>;
}

/**
 * GET /api/v1/catalog/occurrences/[occurrenceId]
 *
 * Returns one shared-catalog Occurrence together with its parent Event summary
 * (for tracing back from synced Google Calendar entries). Read-only,
 * Production-only, fixed Bearer token authenticated, backed by
 * `catalog_api_reader`.
 */
export async function GET(
  request: Request,
  context: RouteContext,
): Promise<NextResponse> {
  const denied = authorizeCatalogApiRequest(request);
  if (denied !== null) {
    return denied;
  }

  const { occurrenceId } = await context.params;
  return catalogApiOperationResponse(
    await readCatalogOccurrenceDetail(occurrenceId),
  );
}
