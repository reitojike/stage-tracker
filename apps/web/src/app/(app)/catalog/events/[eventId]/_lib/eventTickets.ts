import {
  compareInstants,
  compareTokyoCalendarDates,
  deriveCatalogFreshness,
  isRenderableHttpUrl,
  isTicketOpportunityMilestonePast,
  ticketOpportunityMilestoneSortInstant,
  ticketOpportunityMilestoneTokyoCalendarDate,
  type CatalogFreshness,
  type TicketOpportunityId,
  type TicketOpportunityMilestone,
} from "@stage-tracker/domain";
import type { TicketOpportunityDetail } from "@/lib/data";
import type { ScreenNow } from "@/app/_lib/now";
import {
  ticketDeadlineBadgeDisplay,
  ticketTargetScopeLabel,
} from "@/app/_lib/ticket-display";

export interface EventTicketStatusBadge {
  readonly variant: "deadline" | "outline" | "terminal";
  readonly label: string;
}

export interface EventTicketItem {
  readonly id: TicketOpportunityId;
  readonly displayName: string;
  readonly href: string;
  readonly officialUrl: string | null;
  readonly officialHost: string | null;
  readonly isEffectivelyCanceled: boolean;
  readonly keyMilestones: readonly TicketOpportunityMilestone[];
  readonly statusBadge: EventTicketStatusBadge | null;
  readonly targetScopeLabel: string | null;
  readonly freshness: CatalogFreshness;
}

function compareMilestones(
  left: TicketOpportunityMilestone,
  right: TicketOpportunityMilestone,
): number {
  const instantDiff = compareInstants(
    ticketOpportunityMilestoneSortInstant(left),
    ticketOpportunityMilestoneSortInstant(right),
  );
  if (instantDiff !== 0) {
    return instantDiff;
  }
  const typeDiff = left.milestoneType.localeCompare(right.milestoneType);
  if (typeDiff !== 0) {
    return typeDiff;
  }
  return left.id.localeCompare(right.id);
}

function selectFinalMilestone(
  sortedMilestones: readonly TicketOpportunityMilestone[],
): TicketOpportunityMilestone | null {
  let finalMilestone: TicketOpportunityMilestone | null = null;
  for (const milestone of sortedMilestones) {
    if (
      finalMilestone === null ||
      compareTokyoCalendarDates(
        ticketOpportunityMilestoneTokyoCalendarDate(milestone),
        ticketOpportunityMilestoneTokyoCalendarDate(finalMilestone),
      ) >= 0
    ) {
      finalMilestone = milestone;
    }
  }
  return finalMilestone;
}

interface RankedEventTicketItem {
  readonly item: EventTicketItem;
  readonly bucket: 0 | 1 | 2;
  readonly primaryMilestone: TicketOpportunityMilestone | null;
  readonly createdAt: TicketOpportunityDetail["opportunityWithTargets"]["opportunity"]["createdAt"];
}

/**
 * Pure presentation projection for the Event detail "チケット販売情報" section.
 *
 * Keeps every TicketOpportunity attached to the Event (including past and
 * 0-milestone opportunities, matching `getCatalogEventDetail`), preserves
 * source milestone precision, prioritizes effective cancellation over ended
 * status (Spec 008 FR-015/FR-032), and orders actionable upcoming items before
 * past/canceled/unscheduled items.
 */
export function buildEventTicketItems(
  opportunities: readonly TicketOpportunityDetail[],
  now: ScreenNow,
): readonly EventTicketItem[] {
  const ranked: RankedEventTicketItem[] = opportunities.map((detail) => {
    const { opportunity } = detail.opportunityWithTargets;
    const sortedMilestones = [...detail.milestones].sort(compareMilestones);
    const nonPastMilestones = sortedMilestones.filter(
      (milestone) =>
        !isTicketOpportunityMilestonePast(
          milestone,
          now.nowInstant,
          now.todayTokyoDate,
        ),
    );

    let keyMilestones: readonly TicketOpportunityMilestone[];
    let primaryMilestone: TicketOpportunityMilestone | null;
    let isAllPast = false;

    if (sortedMilestones.length === 0) {
      keyMilestones = [];
      primaryMilestone = null;
    } else if (nonPastMilestones.length > 0) {
      keyMilestones = nonPastMilestones;
      primaryMilestone = nonPastMilestones[0] ?? null;
    } else {
      const finalMilestone = selectFinalMilestone(sortedMilestones);
      keyMilestones = finalMilestone === null ? [] : [finalMilestone];
      primaryMilestone = finalMilestone;
      isAllPast = finalMilestone !== null;
    }

    let statusBadge: EventTicketStatusBadge | null = null;
    if (detail.isEffectivelyCanceled) {
      statusBadge = { variant: "terminal", label: "中止" };
    } else if (isAllPast && primaryMilestone !== null) {
      statusBadge = {
        variant: "terminal",
        label:
          primaryMilestone.milestoneType === "application_close"
            ? "受付終了"
            : "過去",
      };
    } else {
      const upcomingClose = nonPastMilestones.find(
        (milestone) => milestone.milestoneType === "application_close",
      );
      if (upcomingClose !== undefined) {
        statusBadge = ticketDeadlineBadgeDisplay(
          {
            milestone: upcomingClose,
            isEffectivelyCanceled: false,
            isPostFinalRetainedHistory: false,
          },
          now.todayTokyoDate,
        );
      }
    }

    const officialUrl =
      detail.officialUrl !== null && isRenderableHttpUrl(detail.officialUrl)
        ? detail.officialUrl
        : null;
    const officialHost =
      officialUrl !== null ? new URL(officialUrl).hostname : null;

    const bucket: 0 | 1 | 2 =
      !detail.isEffectivelyCanceled && !isAllPast && primaryMilestone !== null
        ? 0
        : primaryMilestone !== null
          ? 1
          : 2;

    return {
      bucket,
      primaryMilestone,
      createdAt: opportunity.createdAt,
      item: {
        id: opportunity.id,
        displayName: opportunity.displayName,
        href: `/tickets?opportunity=${opportunity.id}`,
        officialUrl,
        officialHost,
        isEffectivelyCanceled: detail.isEffectivelyCanceled,
        keyMilestones,
        statusBadge,
        targetScopeLabel:
          opportunity.targetScope === "selected_occurrences"
            ? ticketTargetScopeLabel(
                opportunity.targetScope,
                detail.targetOccurrences,
              )
            : null,
        freshness: deriveCatalogFreshness(detail.freshness, now.nowInstant),
      },
    };
  });

  ranked.sort((left, right) => {
    if (left.bucket !== right.bucket) {
      return left.bucket - right.bucket;
    }
    if (left.primaryMilestone !== null && right.primaryMilestone !== null) {
      const instantDiff = compareInstants(
        ticketOpportunityMilestoneSortInstant(left.primaryMilestone),
        ticketOpportunityMilestoneSortInstant(right.primaryMilestone),
      );
      if (instantDiff !== 0) {
        return instantDiff;
      }
    }
    const createdDiff = compareInstants(left.createdAt, right.createdAt);
    if (createdDiff !== 0) {
      return createdDiff;
    }
    return left.item.id.localeCompare(right.item.id);
  });

  return ranked.map((entry) => entry.item);
}
