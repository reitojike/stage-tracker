import { NextResponse } from "next/server";
import { occurrenceIdSchema } from "@stage-tracker/domain";
import {
  authorizeCatalogApiRequest,
  CATALOG_API_NO_STORE_HEADERS,
} from "@/lib/catalog-api/auth";
import { getCatalogApiQueryRunner } from "@/lib/catalog-api/db";
import { getCatalogOccurrenceDetail } from "@/lib/catalog-api/queries";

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

  const { occurrenceId: rawOccurrenceId } = await context.params;
  const parsedOccurrenceId = occurrenceIdSchema.safeParse(rawOccurrenceId);
  if (!parsedOccurrenceId.success) {
    return NextResponse.json(
      { error: "invalid_occurrence_id" },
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
    const occurrence = await getCatalogOccurrenceDetail(
      runner,
      parsedOccurrenceId.data,
    );
    if (occurrence === null) {
      return NextResponse.json(
        { error: "not_found" },
        { status: 404, headers: CATALOG_API_NO_STORE_HEADERS },
      );
    }
    return NextResponse.json(
      { occurrence },
      { status: 200, headers: CATALOG_API_NO_STORE_HEADERS },
    );
  } catch {
    console.error("Catalog API v1 failed to read occurrence detail");
    return NextResponse.json(
      { error: "query_failed" },
      { status: 500, headers: CATALOG_API_NO_STORE_HEADERS },
    );
  }
}
