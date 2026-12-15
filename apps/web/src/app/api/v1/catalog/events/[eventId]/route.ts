import type { NextResponse } from "next/server";
import { authorizeCatalogApiRequest } from "@/lib/catalog-api/auth";
import { readCatalogEventDetail } from "@/lib/catalog-api/operations";
import { catalogApiOperationResponse } from "@/lib/catalog-api/response";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

interface RouteContext {
  readonly params: Promise<{ readonly eventId: string }>;
}

/**
 * GET /api/v1/catalog/events/[eventId]
 *
 * Returns one shared-catalog Event with its Occurrences, TicketOpportunities,
 * and precision-preserving milestones. Read-only, Production-only, fixed Bearer
 * token authenticated, backed by `catalog_api_reader`.
 */
export async function GET(
  request: Request,
  context: RouteContext,
): Promise<NextResponse> {
  const denied = authorizeCatalogApiRequest(request);
  if (denied !== null) {
    return denied;
  }

  const { eventId } = await context.params;
  return catalogApiOperationResponse(await readCatalogEventDetail(eventId));
}
