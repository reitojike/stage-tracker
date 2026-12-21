import type { NextResponse } from "next/server";
import { authorizeCatalogApiRequest } from "@/lib/catalog-api/auth";
import {
  catalogListOptions,
  readCatalogTicketDeadlines,
} from "@/lib/catalog-api/operations";
import { catalogApiOperationResponse } from "@/lib/catalog-api/response";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * GET /api/v1/catalog/ticket-deadlines
 *
 * Optional query parameters:
 * - `from=YYYY-MM-DD` (inclusive Asia/Tokyo effective date)
 * - `to=YYYY-MM-DD` (inclusive Asia/Tokyo effective date)
 * - `includeCanceled=true|false` (default `true`)
 * - `milestoneType=application_open|application_close|result_announcement|sale_start|payment_window`
 *
 * Returns shared-catalog ticket deadlines preserving exact temporal precision
 * (`date` / `datetime` / `window` — never synthesizing times on date-only
 * deadlines), with `isEffectivelyCanceled` and `officialUrl`.
 */
export async function GET(request: Request): Promise<NextResponse> {
  const denied = authorizeCatalogApiRequest(request);
  if (denied !== null) {
    return denied;
  }

  const url = new URL(request.url);
  return catalogApiOperationResponse(
    await readCatalogTicketDeadlines({
      ...catalogListOptions(url.searchParams),
      from: url.searchParams.get("from"),
      to: url.searchParams.get("to"),
      includeCanceled: url.searchParams.get("includeCanceled"),
      milestoneType: url.searchParams.get("milestoneType"),
    }),
  );
}
