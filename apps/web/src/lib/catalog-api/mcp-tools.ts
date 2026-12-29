import "server-only";
import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import {
  readCatalogEventDetail,
  readCatalogImportHealth,
  readCatalogEventsInRange,
  readCatalogOccurrenceDetail,
  readCatalogTicketDeadlines,
  type CatalogApiOperationResult,
} from "@/lib/catalog-api/operations";

/**
 * Catalog Read API MCP tools (Issue #1035).
 *
 * Thin wrappers over the same shared operations as REST v1
 * (`src/lib/catalog-api/operations.ts`): no MCP-specific SQL, validation, or
 * shaping. A successful tool result carries exactly the REST v1 `200` JSON body
 * (as text and `structuredContent`); a failed one carries the REST v1 error body
 * `{ "error": <code> }` with `isError: true`. Shared catalog only — no personal
 * state. Authorization happens before these tools run (`/api/mcp` route).
 */

export const CATALOG_MCP_TOOL_NAMES = {
  listEvents: "list_catalog_events",
  importHealth: "get_import_health",
  getEvent: "get_catalog_event",
  getOccurrence: "get_catalog_occurrence",
  listTicketDeadlines: "list_catalog_ticket_deadlines",
} as const;

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const MILESTONE_TYPES_TEXT =
  "application_open | application_close | result_announcement | sale_start | payment_window";

function toToolResult<TBody extends object>(
  result: CatalogApiOperationResult<TBody>,
): CallToolResult {
  if (result.ok) {
    return {
      content: [{ type: "text", text: JSON.stringify(result.body) }],
      structuredContent: { ...result.body },
    };
  }
  const errorBody = { error: result.error };
  return {
    isError: true,
    content: [{ type: "text", text: JSON.stringify(errorBody) }],
    structuredContent: errorBody,
  };
}

function includeCanceledToRaw(value: boolean | undefined): string | null {
  if (value === undefined) {
    return null;
  }
  return value ? "true" : "false";
}

const listOptions = {
  updatedSince: z
    .string()
    .optional()
    .describe("Inclusive Event or milestone update timestamp with offset"),
  genreKey: z.string().optional(),
  groupKey: z.string().optional(),
  keyword: z
    .string()
    .optional()
    .describe(
      "Literal substring in event title, venue or ticket opportunity name",
    ),
  includeClassifications: z
    .boolean()
    .optional()
    .describe("Return all used genre and group keys and names"),
};

export function registerCatalogMcpTools(server: McpServer): void {
  server.registerTool(
    CATALOG_MCP_TOOL_NAMES.importHealth,
    {
      title: "Get import health",
      description:
        "Latest run and pending candidate and held page counts per source. Alert on failed status or hasStaleRunning (expired or released lease).",
      inputSchema: z.object({}),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async () => toToolResult(await readCatalogImportHealth()),
  );
  server.registerTool(
    CATALOG_MCP_TOOL_NAMES.listEvents,
    {
      title: "List catalog events in a date range",
      description:
        "Shared-catalog Events overlapping [from, to] (inclusive Asia/Tokyo calendar dates, from <= to, at most 366 inclusive days; longer ranges return invalid_query), each with its Occurrences. Same response body as GET /api/v1/catalog/events.",
      inputSchema: z.object({
        ...listOptions,
        from: z
          .string()
          .describe("Inclusive start date, YYYY-MM-DD (Asia/Tokyo)"),
        to: z.string().describe("Inclusive end date, YYYY-MM-DD (Asia/Tokyo)"),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ from, to, includeClassifications, ...search }) =>
      toToolResult(
        await readCatalogEventsInRange({
          from,
          to,
          ...search,
          includeClassifications: includeClassifications?.toString(),
        }),
      ),
  );

  server.registerTool(
    CATALOG_MCP_TOOL_NAMES.getEvent,
    {
      title: "Get catalog event detail",
      description:
        "One shared-catalog Event with its Occurrences, TicketOpportunities, and precision-preserving milestones. Same response body as GET /api/v1/catalog/events/{eventId}.",
      inputSchema: z.object({
        eventId: z.string().describe("Event ID (UUID)"),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ eventId }) => toToolResult(await readCatalogEventDetail(eventId)),
  );

  server.registerTool(
    CATALOG_MCP_TOOL_NAMES.getOccurrence,
    {
      title: "Get catalog occurrence detail",
      description:
        "One shared-catalog Occurrence with its parent Event summary. Same response body as GET /api/v1/catalog/occurrences/{occurrenceId}.",
      inputSchema: z.object({
        occurrenceId: z.string().describe("Occurrence ID (UUID)"),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({ occurrenceId }) =>
      toToolResult(await readCatalogOccurrenceDetail(occurrenceId)),
  );

  server.registerTool(
    CATALOG_MCP_TOOL_NAMES.listTicketDeadlines,
    {
      title: "List catalog ticket deadlines",
      description: `Shared-catalog ticket deadlines preserving exact temporal precision (date / datetime / window; date-only deadlines never get a synthesized time), with isEffectivelyCanceled and officialUrl. Same response body as GET /api/v1/catalog/ticket-deadlines. When both from and to are given, the range must be at most 366 inclusive days (longer ranges return invalid_query); one-sided or omitted ranges are not limited. milestoneType: ${MILESTONE_TYPES_TEXT}.`,
      inputSchema: z.object({
        ...listOptions,
        from: z
          .string()
          .optional()
          .describe("Inclusive start effective date, YYYY-MM-DD (Asia/Tokyo)"),
        to: z
          .string()
          .optional()
          .describe("Inclusive end effective date, YYYY-MM-DD (Asia/Tokyo)"),
        includeCanceled: z
          .boolean()
          .optional()
          .describe("Include effectively canceled deadlines (default true)"),
        milestoneType: z
          .string()
          .optional()
          .describe(`Milestone type filter: ${MILESTONE_TYPES_TEXT}`),
      }),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    async ({
      from,
      to,
      includeCanceled,
      milestoneType,
      includeClassifications,
      ...search
    }) =>
      toToolResult(
        await readCatalogTicketDeadlines({
          ...search,
          includeClassifications: includeClassifications?.toString(),
          from: from ?? null,
          to: to ?? null,
          includeCanceled: includeCanceledToRaw(includeCanceled),
          milestoneType: milestoneType ?? null,
        }),
      ),
  );
}
