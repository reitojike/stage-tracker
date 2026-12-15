import { NextResponse } from "next/server";
import {
  compareTokyoCalendarDates,
  tokyoCalendarDateSchema,
} from "@stage-tracker/domain";
import {
  authorizeCatalogApiRequest,
  CATALOG_API_NO_STORE_HEADERS,
} from "@/lib/catalog-api/auth";
import { getCatalogApiQueryRunner } from "@/lib/catalog-api/db";
import { listCatalogEventsInRange } from "@/lib/catalog-api/queries";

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
  const fromParsed = tokyoCalendarDateSchema.safeParse(
    url.searchParams.get("from"),
  );
  const toParsed = tokyoCalendarDateSchema.safeParse(
    url.searchParams.get("to"),
  );
  if (
    !fromParsed.success ||
    !toParsed.success ||
    compareTokyoCalendarDates(fromParsed.data, toParsed.data) > 0
  ) {
    return NextResponse.json(
      { error: "invalid_query" },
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
    const events = await listCatalogEventsInRange(runner, {
      from: fromParsed.data,
      to: toParsed.data,
    });
    return NextResponse.json(
      {
        range: { from: fromParsed.data, to: toParsed.data },
        events,
      },
      { status: 200, headers: CATALOG_API_NO_STORE_HEADERS },
    );
  } catch {
    console.error("Catalog API v1 failed to list events in range");
    return NextResponse.json(
      { error: "query_failed" },
      { status: 500, headers: CATALOG_API_NO_STORE_HEADERS },
    );
  }
}
