import type { SupabaseClient } from "@supabase/supabase-js";
import {
  deriveCatalogFreshness,
  isTicketOpportunityMilestonePast,
  ticketOpportunityIdSchema,
  ticketOpportunityMilestoneSortInstant,
  type CatalogFreshness,
  type TicketOpportunityId,
} from "@stage-tracker/domain";
import {
  listTicketOpportunities,
  type TicketOpportunityDetail,
} from "@/lib/data";
import type { Database } from "@/lib/data/database.types";
import { classifyBlock1 } from "@/app/_lib/read-state";
import type { ScreenNow } from "@/app/_lib/now";

export type TicketSelection =
  | { readonly kind: "list" }
  | { readonly kind: "invalid" }
  | { readonly kind: "selected"; readonly id: TicketOpportunityId };

/** Presence takes precedence over view; repeated values are never guessed. */
export function parseTicketSelection(
  value: string | string[] | undefined,
): TicketSelection {
  if (value === undefined) return { kind: "list" };
  if (typeof value !== "string") return { kind: "invalid" };
  const result = ticketOpportunityIdSchema.safeParse(value.toLowerCase());
  return result.success
    ? { kind: "selected", id: result.data }
    : { kind: "invalid" };
}

export interface SelectedTicket {
  readonly detail: TicketOpportunityDetail;
  readonly pastMilestoneIds: readonly string[];
  /** Issue #1142 新着 / 更新 mark and 出典・最終確認日, evaluated at `now`. */
  readonly freshness: CatalogFreshness;
}

/** Read the public snapshot before the timeline's bounded date projection. */
export async function loadSelectedTicket(
  supabase: SupabaseClient<Database>,
  opportunityId: TicketOpportunityId,
  now: ScreenNow,
) {
  return classifyBlock1(
    await listTicketOpportunities(supabase),
    (details): SelectedTicket | null => {
      const detail = details.find(
        (entry) =>
          entry.opportunityWithTargets.opportunity.id === opportunityId,
      );
      if (detail === undefined) return null;
      const pastMilestoneIds = detail.milestones
        .filter((milestone) =>
          isTicketOpportunityMilestonePast(
            milestone,
            now.nowInstant,
            now.todayTokyoDate,
          ),
        )
        .map((milestone) => milestone.id);
      return {
        detail: {
          ...detail,
          milestones: [...detail.milestones].sort((a, b) =>
            ticketOpportunityMilestoneSortInstant(a).localeCompare(
              ticketOpportunityMilestoneSortInstant(b),
            ),
          ),
        },
        pastMilestoneIds,
        freshness: deriveCatalogFreshness(detail.freshness, now.nowInstant),
      };
    },
    (selected) => selected === null,
  );
}
