import { NextResponse } from "next/server";
import {
  compareTokyoCalendarDates,
  ticketOpportunityMilestoneTypeSchema,
  tokyoCalendarDateSchema,
  type TicketOpportunityMilestoneType,
  type TokyoCalendarDate,
} from "@stage-tracker/domain";
import {
  authorizeCatalogApiRequest,
  CATALOG_API_NO_STORE_HEADERS,
} from "@/lib/catalog-api/auth";
import { getCatalogApiQueryRunner } from "@/lib/catalog-api/db";
import { listCatalogTicketDeadlines } from "@/lib/catalog-api/queries";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function parseOptionalDate(
  raw: string | null,
):
  | { readonly ok: true; readonly value: TokyoCalendarDate | null }
  | { readonly ok: false } {
  if (raw === null) {
    return { ok: true, value: null };
  }
  const parsed = tokyoCalendarDateSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false };
  }
  return { ok: true, value: parsed.data };
}

function parseOptionalIncludeCanceled(
  raw: string | null,
): { readonly ok: true; readonly value: boolean } | { readonly ok: false } {
  if (raw === null || raw === "true") {
    return { ok: true, value: true };
  }
  if (raw === "false") {
    return { ok: true, value: false };
  }
  return { ok: false };
}

function parseOptionalMilestoneType(
  raw: string | null,
):
  | { readonly ok: true; readonly value: TicketOpportunityMilestoneType | null }
  | { readonly ok: false } {
  if (raw === null) {
    return { ok: true, value: null };
  }
  const parsed = ticketOpportunityMilestoneTypeSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false };
  }
  return { ok: true, value: parsed.data };
}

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
  const from = parseOptionalDate(url.searchParams.get("from"));
  const to = parseOptionalDate(url.searchParams.get("to"));
  const includeCanceled = parseOptionalIncludeCanceled(
    url.searchParams.get("includeCanceled"),
  );
  const milestoneType = parseOptionalMilestoneType(
    url.searchParams.get("milestoneType"),
  );

  if (
    !from.ok ||
    !to.ok ||
    !includeCanceled.ok ||
    !milestoneType.ok ||
    (from.value !== null &&
      to.value !== null &&
      compareTokyoCalendarDates(from.value, to.value) > 0)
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
    const deadlines = await listCatalogTicketDeadlines(runner, {
      from: from.value,
      to: to.value,
      includeCanceled: includeCanceled.value,
      milestoneType: milestoneType.value,
    });
    return NextResponse.json(
      {
        filters: {
          from: from.value,
          to: to.value,
          includeCanceled: includeCanceled.value,
          milestoneType: milestoneType.value,
        },
        deadlines,
      },
      { status: 200, headers: CATALOG_API_NO_STORE_HEADERS },
    );
  } catch {
    console.error("Catalog API v1 failed to list ticket deadlines");
    return NextResponse.json(
      { error: "query_failed" },
      { status: 500, headers: CATALOG_API_NO_STORE_HEADERS },
    );
  }
}
