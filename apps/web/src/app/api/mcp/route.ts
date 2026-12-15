import type { AuthInfo } from "@modelcontextprotocol/server";
import { createMcpHandler, withMcpAuth } from "mcp-handler";
import {
  CATALOG_API_NO_STORE_HEADERS,
  evaluateCatalogApiAuthorization,
} from "@/lib/catalog-api/auth";
import { registerCatalogMcpTools } from "@/lib/catalog-api/mcp-tools";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const mcpHandler = createMcpHandler(
  (server) => {
    registerCatalogMcpTools(server);
  },
  { serverInfo: { name: "stage-tracker-catalog", version: "1.0.0" } },
);

/**
 * Same fixed Bearer token verdict as REST v1 (`evaluateCatalogApiAuthorization`
 * reads the raw `Authorization` header, so the exact `Bearer ` prefix and the
 * rotation-time previous token behave identically). The AuthInfo carries a
 * label, never the presented token.
 */
function verifyCatalogMcpToken(request: Request): AuthInfo | undefined {
  if (evaluateCatalogApiAuthorization(request) !== "authorized") {
    return undefined;
  }
  return { token: "catalog-api", clientId: "catalog-api", scopes: [] };
}

const authenticatedMcpHandler = withMcpAuth(mcpHandler, verifyCatalogMcpToken, {
  required: true,
});

/**
 * `/api/mcp` — Catalog Read API MCP server (Streamable HTTP, stateless;
 * Issue #1035). Read-only tools over the shared catalog, wrapping the same
 * operations as REST v1.
 *
 * - Outside Production: HTTP 404 with an empty body (same as REST v1).
 * - Missing/mismatched/unconfigured token: HTTP 401 from `withMcpAuth`
 *   (`WWW-Authenticate` challenge, OAuth error JSON only — no catalog data,
 *   MCP server never invoked).
 */
async function handler(request: Request): Promise<Response> {
  if (evaluateCatalogApiAuthorization(request) === "not_production") {
    return new Response(null, {
      status: 404,
      headers: CATALOG_API_NO_STORE_HEADERS,
    });
  }
  return authenticatedMcpHandler(request);
}

export { handler as DELETE, handler as GET, handler as POST };
