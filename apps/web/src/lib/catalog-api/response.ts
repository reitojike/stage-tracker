import { NextResponse } from "next/server";
import { CATALOG_API_NO_STORE_HEADERS } from "@/lib/catalog-api/auth";
import type { CatalogApiOperationResult } from "@/lib/catalog-api/operations";

/**
 * Maps a shared Catalog Read API operation result to the REST v1 HTTP
 * response: `200` with the body on success, otherwise the operation's status
 * with `{ "error": <code> }`. Always `cache-control: no-store`.
 */
export function catalogApiOperationResponse<TBody>(
  result: CatalogApiOperationResult<TBody>,
): NextResponse {
  if (result.ok) {
    return NextResponse.json(result.body, {
      status: 200,
      headers: CATALOG_API_NO_STORE_HEADERS,
    });
  }
  return NextResponse.json(
    { error: result.error },
    { status: result.status, headers: CATALOG_API_NO_STORE_HEADERS },
  );
}
