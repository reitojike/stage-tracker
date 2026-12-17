import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/data/database.types";
import {
  buildTicketOpportunityTimelineRows,
  compareInstants,
  isTicketOpportunityDeadlineInHomeWindow,
  isTicketOpportunityMilestonePast,
  ticketOpportunityDeadlineSortInstant,
  type TicketOpportunityTimelineRow,
  type TicketOpportunityTargetScope,
} from "@stage-tracker/domain";
import {
  buildTicketOpportunityAggregates,
  listTicketOpportunities,
} from "@/lib/data";
import { classifyBlock1, type BlockState } from "@/app/_lib/read-state";
import type { ScreenNow } from "@/app/_lib/now";

export interface HomeTicketDeadlineRow {
  readonly row: TicketOpportunityTimelineRow;
  readonly eventTitle: string;
  readonly eventVenue: string | null;
  readonly isEffectivelyCanceled: boolean;
  readonly targetScope: TicketOpportunityTargetScope;
}

export async function loadHomeTicketDeadlines(
  supabase: SupabaseClient<Database>,
  now: ScreenNow,
): Promise<BlockState<readonly HomeTicketDeadlineRow[]>> {
  return classifyBlock1(
    await listTicketOpportunities(supabase),
    (opportunities) => {
      const aggregates = buildTicketOpportunityAggregates(opportunities);
      const timelineRows = buildTicketOpportunityTimelineRows(aggregates);
      const detailByOpportunityId = new Map(
        opportunities.map(
          (detail) =>
            [detail.opportunityWithTargets.opportunity.id, detail] as const,
        ),
      );
      const deadlineRows = timelineRows
        .filter(
          (row) =>
            row.milestone.milestoneType === "application_close" &&
            !isTicketOpportunityMilestonePast(
              row.milestone,
              now.nowInstant,
              now.todayTokyoDate,
            ) &&
            isTicketOpportunityDeadlineInHomeWindow(
              row.milestone,
              now.todayTokyoDate,
            ) &&
            detailByOpportunityId.get(row.opportunityId)
              ?.isEffectivelyCanceled !== true,
        )
        .sort(
          (a, b) =>
            compareInstants(
              ticketOpportunityDeadlineSortInstant(a.milestone),
              ticketOpportunityDeadlineSortInstant(b.milestone),
            ) || a.milestone.id.localeCompare(b.milestone.id),
        );
      return deadlineRows.map((row) => {
        const detail = detailByOpportunityId.get(row.opportunityId);
        if (detail === undefined) {
          throw new Error(
            `unreachable: timeline row has no source opportunity detail (${row.opportunityId})`,
          );
        }
        return {
          row,
          eventTitle: detail.eventTitle,
          eventVenue: detail.eventVenue,
          isEffectivelyCanceled: detail.isEffectivelyCanceled,
          targetScope: detail.opportunityWithTargets.opportunity.targetScope,
        };
      });
    },
    (data) => data.length === 0,
  );
}
