import type { NextResponse } from "next/server";
import { authorizeCatalogApiRequest } from "@/lib/catalog-api/auth";
import { readCatalogImportHealth } from "@/lib/catalog-api/operations";
import { catalogApiOperationResponse } from "@/lib/catalog-api/response";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request): Promise<NextResponse> {
  const denied = authorizeCatalogApiRequest(request);
  if (denied !== null) {
    return denied;
  }

  return catalogApiOperationResponse(await readCatalogImportHealth());
}
