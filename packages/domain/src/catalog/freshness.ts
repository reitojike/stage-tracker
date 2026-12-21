import { isRenderableHttpUrl } from '../event/url';
import { instantToEpochMs, type Instant } from '../time/instant';

/**
 * Catalog freshness signals shared by Events (公演) and TicketOpportunities
 * (受付). One derivation serves every screen so the 新着 / 更新 marks and the
 * 出典・最終確認日 line mean the same thing everywhere.
 *
 * - `createdAt` is the target's own creation instant (新着).
 * - `contentChangedAt` is the database-recorded commit time of the last
 *   post-creation change to the target's main content, i.e. the same fields
 *   the official-import planner compares (更新). `null` means unchanged.
 * - `sourceCheck` is the latest official comparison: the official page and
 *   the time a completed import run compared the catalog with it. It advances
 *   even when nothing changed, so it is a "checked" time, never a "changed"
 *   time.
 */
export interface CatalogSourceCheck {
  readonly sourceUrl: string;
  readonly checkedAt: Instant;
}

export interface CatalogFreshnessFacts {
  readonly createdAt: Instant;
  readonly contentChangedAt: Instant | null;
  readonly sourceCheck: CatalogSourceCheck | null;
}

export type CatalogFreshnessMark = 'new' | 'updated';

export interface CatalogFreshness {
  /** At most one mark; 新着 takes precedence over 更新. */
  readonly mark: CatalogFreshnessMark | null;
  /** Only a source that is safe to render as a link is exposed. */
  readonly sourceCheck: CatalogSourceCheck | null;
}

/**
 * Marks stay visible for two weekly import cycles, so an item added or changed
 * by one Saturday run is still marked when it is first looked at the next
 * week.
 */
export const CATALOG_FRESHNESS_WINDOW_DAYS = 14;

const WINDOW_MS = CATALOG_FRESHNESS_WINDOW_DAYS * 24 * 60 * 60 * 1000;

function isWithinWindow(instant: Instant, now: Instant): boolean {
  return instantToEpochMs(now) - instantToEpochMs(instant) <= WINDOW_MS;
}

export function deriveCatalogFreshness(
  facts: CatalogFreshnessFacts,
  now: Instant,
): CatalogFreshness {
  const sourceCheck =
    facts.sourceCheck !== null && isRenderableHttpUrl(facts.sourceCheck.sourceUrl)
      ? facts.sourceCheck
      : null;

  if (isWithinWindow(facts.createdAt, now)) {
    return { mark: 'new', sourceCheck };
  }

  const changedAt = facts.contentChangedAt;
  if (
    changedAt !== null &&
    instantToEpochMs(changedAt) > instantToEpochMs(facts.createdAt) &&
    isWithinWindow(changedAt, now)
  ) {
    return { mark: 'updated', sourceCheck };
  }

  return { mark: null, sourceCheck };
}
