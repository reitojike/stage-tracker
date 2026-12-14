import { NextResponse } from "next/server";
import { eventIdSchema } from "@stage-tracker/domain";
import {
  authorizeCatalogApiRequest,
  CATALOG_API_NO_STORE_HEADERS,
} from "@/lib/catalog-api/auth";
import { getCatalogApiQueryRunner } from "@/lib/catalog-api/db";
import { getCatalogEventDetail } from "@/lib/catalog-api/queries";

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

  const { eventId: rawEventId } = await context.params;
  const parsedEventId = eventIdSchema.safeParse(rawEventId);
  if (!parsedEventId.success) {
    return NextResponse.json(
      { error: "invalid_event_id" },
      { status: 400, headers: CATALOG_API_NO_STORE_HEADERS },
    );
  }

  const runner = getCatalogApiQueryRunner();
  if (runner === null) {
    return NextResponse.json(
      { error: "not_configured" },
      { status: 503, headers: CATALOG_API_NO_STORE_HEADERS },
    );
  }

  try {
    const event = await getCatalogEventDetail(runner, parsedEventId.data);
    if (event === null) {
      return NextResponse.json(
        { error: "not_found" },
        { status: 404, headers: CATALOG_API_NO_STORE_HEADERS },
      );
    }
    return NextResponse.json(
      { event },
      { status: 200, headers: CATALOG_API_NO_STORE_HEADERS },
    );
  } catch {
    console.error("Catalog API v1 failed to read event detail");
    return NextResponse.json(
      { error: "query_failed" },
      { status: 500, headers: CATALOG_API_NO_STORE_HEADERS },
    );
  }
}
