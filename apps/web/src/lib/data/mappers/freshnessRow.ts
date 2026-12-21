import {
  err,
  instantSchema,
  ok,
  type CatalogFreshnessFacts,
  type Instant,
  type Result,
} from "@stage-tracker/domain";

/**
 * Columns of `event_freshness` / `ticket_opportunity_freshness` that the
 * shared Issue #1142 freshness derivation consumes. Both tables have the
 * same shape, so Events (公演) and TicketOpportunities (受付) are read
 * through one mapper.
 */
export const CATALOG_FRESHNESS_COLUMNS =
  "content_changed_at, source_url, last_checked_at";

export interface CatalogFreshnessRow {
  readonly content_changed_at: string | null;
  readonly source_url: string | null;
  readonly last_checked_at: string | null;
}

/**
 * PostgREST embeds the one-to-one freshness row as an object (or `null`).
 * An array is accepted defensively so a relationship-detection change can
 * never turn a whole catalog read into a failure.
 */
export type CatalogFreshnessEmbed =
  CatalogFreshnessRow | readonly CatalogFreshnessRow[] | null | undefined;

function parseNullableInstant(
  value: string | null,
  context: string,
): Result<Instant | null, string> {
  if (value === null) return ok(null);
  const parsed = instantSchema.safeParse(value);
  return parsed.success
    ? ok(parsed.data)
    : err(`Invalid freshness timestamp (${context}): ${parsed.error.message}`);
}

function isFreshnessRowList(
  embed: CatalogFreshnessRow | readonly CatalogFreshnessRow[],
): embed is readonly CatalogFreshnessRow[] {
  return Array.isArray(embed);
}

function singleFreshnessRow(
  embed: CatalogFreshnessEmbed,
): CatalogFreshnessRow | null {
  if (embed === null || embed === undefined) return null;
  if (isFreshnessRowList(embed)) return embed[0] ?? null;
  return embed;
}

/**
 * A missing freshness row means "no recorded change and no official check":
 * the target still gets a 新着 mark from its own `createdAt`.
 */
export function mapCatalogFreshnessFacts(
  table: string,
  id: string,
  createdAt: Instant,
  embed: CatalogFreshnessEmbed,
): Result<CatalogFreshnessFacts, string> {
  const row = singleFreshnessRow(embed);
  if (row === null) {
    return ok({ createdAt, contentChangedAt: null, sourceCheck: null });
  }

  const contentChangedAt = parseNullableInstant(
    row.content_changed_at,
    `${table} id=${id} content_changed_at`,
  );
  if (!contentChangedAt.ok) return contentChangedAt;

  const checkedAt = parseNullableInstant(
    row.last_checked_at,
    `${table} id=${id} last_checked_at`,
  );
  if (!checkedAt.ok) return checkedAt;

  return ok({
    createdAt,
    contentChangedAt: contentChangedAt.value,
    sourceCheck:
      row.source_url !== null && checkedAt.value !== null
        ? { sourceUrl: row.source_url, checkedAt: checkedAt.value }
        : null,
  });
}
