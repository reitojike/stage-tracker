const CATALOG_API_EVENT_DETAIL_PATTERN = /^\/api\/v1\/catalog\/events\/[^/]+$/u;
const CATALOG_API_OCCURRENCE_DETAIL_PATTERN =
  /^\/api\/v1\/catalog\/occurrences\/[^/]+$/u;

/**
 * Bounded exact route matcher for Catalog Read API v1 machine-auth endpoints.
 *
 * Only these five GET-only routes bypass the browser-session redirect in
 * `src/proxy.ts`; each route handler enforces Production-only (`VERCEL_ENV`)
 * and fixed Bearer token authentication itself. Sibling or descendant paths
 * remain behind default-deny user authentication.
 */
export function isCatalogApiV1Path(pathname: string): boolean {
  return (
    pathname === "/api/v1/catalog/events" ||
    pathname === "/api/v1/catalog/ticket-deadlines" ||
    pathname === "/api/v1/catalog/import-health" ||
    CATALOG_API_EVENT_DETAIL_PATTERN.test(pathname) ||
    CATALOG_API_OCCURRENCE_DETAIL_PATTERN.test(pathname)
  );
}

export const CATALOG_MCP_PATH = "/api/mcp";

/**
 * Exact matcher for the Catalog Read API MCP endpoint (Issue #1035). Like the
 * REST v1 paths, it bypasses the browser-session redirect in `src/proxy.ts`
 * and the route handler enforces Production-only and the same fixed Bearer
 * token itself. Sibling or descendant paths stay behind user authentication.
 */
export function isCatalogMcpPath(pathname: string): boolean {
  return pathname === CATALOG_MCP_PATH;
}
