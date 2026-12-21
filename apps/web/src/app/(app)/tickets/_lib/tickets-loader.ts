import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/data/database.types";
import {
  buildTicketOpportunityTimelineRows,
  deriveCatalogFreshness,
  groupTicketOpportunityTimelineRowsByMonth,
  selectTicketOpportunityPrimaryRows,
  type CatalogFreshness,
  type TicketOpportunityTimelineRow,
  type Occurrence,
  type TicketOpportunityTargetScope,
} from "@stage-tracker/domain";
import {
  buildTicketOpportunityAggregates,
  listTicketOpportunities,
} from "@/lib/data";
import { classifyBlock1, type BlockState } from "@/app/_lib/read-state";
import type { ScreenNow } from "@/app/_lib/now";

/**
 * `/tickets`'s data layer. TicketOpportunity planning semantics are in Spec
 * 008 and milestone date/month semantics are in Spec 003; read and grouping
 * mechanics remain in this loader.
 *
 * Unlike home's "申し込み期限" block (`../../_lib/home-loader.ts`), this
 * screen is the full timeline: every Opportunity's current/next milestone
 * *and* its bounded post-final retained history
 * (`@stage-tracker/domain`'s `selectTicketOpportunityPrimaryRows` -
 * `isPostFinalRetainedHistory` rows are kept here, not filtered out), grouped
 * into month buckets for display (the runtime's month-grouped
 * timeline).
 * Cancellation is classified at the shared read boundary using the canonical
 * `isTicketOpportunityEffectivelyCanceled` domain function. The resulting
 * source-backed classification is carried onto each timeline row for the
 * View; the timeline ordering/retention algorithm itself remains cancellation-
 * agnostic.
 */
export type TicketsTimelineRow = TicketOpportunityTimelineRow & {
  readonly isEffectivelyCanceled: boolean;
  readonly eventTitle: string;
  readonly eventVenue: string | null;
  readonly targetScope: TicketOpportunityTargetScope;
  readonly targetOccurrences: readonly Occurrence[];
  readonly sourceUrl: string | null;
  /** Issue #1142: one shared derivation per Opportunity, evaluated at `now`. */
  readonly freshness: CatalogFreshness;
};

export interface TicketsTimelineMonthGroup {
  readonly monthKey: string;
  readonly rows: readonly TicketsTimelineRow[];
}

export interface TicketsTimelineState {
  readonly groups: readonly TicketsTimelineMonthGroup[];
}

export async function loadTicketsTimeline(
  supabase: SupabaseClient<Database>,
  now: ScreenNow,
): Promise<BlockState<TicketsTimelineState>> {
  return classifyBlock1(
    await listTicketOpportunities(supabase),
    (opportunities) => {
      const aggregates = buildTicketOpportunityAggregates(opportunities);
      const timelineRows = buildTicketOpportunityTimelineRows(aggregates);
      const primaryRows = selectTicketOpportunityPrimaryRows(
        timelineRows,
        now.nowInstant,
        now.todayTokyoDate,
      );
      const canceledOpportunityIds = new Set(
        opportunities
          .filter((detail) => detail.isEffectivelyCanceled)
          .map((detail) => detail.opportunityWithTargets.opportunity.id),
      );
      const detailByOpportunityId = new Map(
        opportunities.map(
          (detail) =>
            [detail.opportunityWithTargets.opportunity.id, detail] as const,
        ),
      );
      const groups = groupTicketOpportunityTimelineRowsByMonth(primaryRows);
      return {
        groups: groups.map((group) => ({
          ...group,
          rows: group.rows.map((row) => {
            const detail = detailByOpportunityId.get(row.opportunityId);
            if (detail === undefined) {
              throw new Error(
                `unreachable: timeline row has no source opportunity detail (${row.opportunityId})`,
              );
            }
            return {
              ...row,
              isEffectivelyCanceled: canceledOpportunityIds.has(
                row.opportunityId,
              ),
              eventTitle: detail.eventTitle,
              eventVenue: detail.eventVenue,
              targetScope:
                detail.opportunityWithTargets.opportunity.targetScope,
              targetOccurrences: detail.targetOccurrences,
              sourceUrl: detail.opportunityWithTargets.opportunity.sourceUrl,
              freshness: deriveCatalogFreshness(
                detail.freshness,
                now.nowInstant,
              ),
            };
          }),
        })),
      };
    },
    (data) => data.groups.length === 0,
  );
}
