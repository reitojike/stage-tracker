import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/data/database.types";
import {
  buildTicketOpportunityTimelineRows,
  compareInstants,
  isTicketOpportunityDeadlineInHomeWindow,
  isTicketOpportunityMilestonePast,
  isInstantSameOrAfter,
  ticketOpportunityDeadlineSortInstant,
  type Event,
  type Instant,
  type Occurrence,
  type Participation,
  type TicketOpportunityTimelineRow,
  type TicketOpportunityTargetScope,
  type UserId,
} from "@stage-tracker/domain";
import {
  buildTicketOpportunityAggregates,
  listMyParticipations,
  listMyTicketOpportunityStates,
  listTicketOpportunities,
  type ParticipationWithOccurrence,
} from "@/lib/data";
import {
  classifyBlock1,
  classifyBlock2Optional,
  type BlockState,
  type OptionalPartBlockState,
} from "@/app/_lib/read-state";
import type { ScreenNow } from "@/app/_lib/now";

/**
 * `/` home's data layer. The cross-screen independent-read convention is
 * documented in `docs/ux-ui.md`.
 *
 * "申し込み期限" and "直近の予定" are 2 **completely independent** blocks,
 * each with its own `empty`/`error`/`unavailable`/`populated` classification.
 * A failure in one must never hide or degrade the other - this is why each
 * block below is its own exported function returning its own `BlockState`,
 * rather than one function returning a single combined page state.
 *
 * P4 also applies *within* the "申し込み期限" block, at read granularity
 * (PR #381 review finding 1): that block is backed by 2 independent reads
 * and does not use a strict "both must succeed" combinator - see
 * `loadHomeTicketDeadlines`'s `classifyBlock2Optional` (shared catalog
 * is required, personal state is optional). The "直近の予定" block is
 * backed by a single read (`listMyParticipations`) since the screen
 * reduction (Issue #1038) removed personal schedule entries from Home,
 * so it uses `classifyBlock1`.
 */

const HOME_UPCOMING_SCHEDULE_LIMIT = 5;

export interface HomeTicketDeadlineRow {
  readonly row: TicketOpportunityTimelineRow;
  readonly eventTitle: string;
  readonly eventVenue: string | null;
  readonly isEffectivelyCanceled: boolean;
  readonly targetScope: TicketOpportunityTargetScope;
}

/**
 * "申し込み期限" block: `listTicketOpportunities` (shared catalog) +
 * `listMyTicketOpportunityStates` (personal planning state), reduced to the
 * every own planned `application_close` milestone due today through 14 Tokyo
 * calendar days ahead. It filters the full timeline so an earlier sale or
 * result milestone cannot hide the application deadline; there is no row cap.
 *
 * `listTicketOpportunities` is the **required** read here and
 * `listMyTicketOpportunityStates` is **optional**
 * (`classifyBlock2Optional`, PR #381 review finding 1): if only the
 * personal-state read fails, the shared catalog remains independently
 * classified, but no deadline rows are returned because the caller's
 * `planned` state is unknown. The view exposes that failure rather than
 * treating unknown state as untracked or planned.
 *
 * The returned `optional` field (PR #381 P4 follow-up review finding 2)
 * always reflects `listMyTicketOpportunityStates`'s own real status, so
 * `../_components/HomeView.tsx` can tell "no personal state for any row"
 * apart from "the personal-state read failed" - the 2 cases that collapse to
 * the exact same `block.data` shape (`myState: null` everywhere) and would
 * otherwise be indistinguishable to a screen that only looked at `block`.
 */
export async function loadHomeTicketDeadlines(
  supabase: SupabaseClient<Database>,
  userId: UserId,
  now: ScreenNow,
): Promise<OptionalPartBlockState<readonly HomeTicketDeadlineRow[]>> {
  const [opportunitiesResult, statesResult] = await Promise.all([
    listTicketOpportunities(supabase),
    listMyTicketOpportunityStates(supabase, userId),
  ]);

  return classifyBlock2Optional(
    opportunitiesResult,
    statesResult,
    [],
    (opportunities, states) => {
      const aggregates = buildTicketOpportunityAggregates(
        opportunities,
        states,
      );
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
            row.myState === "planned" &&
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

export interface HomeUpcomingItem {
  readonly kind: "occurrence";
  readonly sortInstant: Instant;
  readonly participation: Participation;
  readonly occurrence: Occurrence;
  readonly event: Event;
}

function isUpcomingParticipation(
  entry: ParticipationWithOccurrence,
  now: ScreenNow,
): boolean {
  const relevantEnd = entry.occurrence.endsAt ?? entry.occurrence.startsAt;
  return isInstantSameOrAfter(relevantEnd, now.nowInstant);
}

function compareUpcomingItems(
  a: HomeUpcomingItem,
  b: HomeUpcomingItem,
): number {
  return compareInstants(a.sortInstant, b.sortInstant);
}

/**
 * "直近の予定" block: `listMyParticipations`, reduced to a chronological
 * list of not-yet-past occurrences the caller has a Participation for,
 * capped to `HOME_UPCOMING_SCHEDULE_LIMIT` rows (AGENT decision, see
 * `loadHomeTicketDeadlines`'s docstring for the same kind of decision on
 * the other block).
 *
 * Personal schedule entries are no longer composed into this block: the
 * screen reduction (Issue #1038) removed personal/shared schedule display
 * from Home, so this block is backed by the single participations read
 * and classified with `classifyBlock1`.
 */
export async function loadHomeUpcomingSchedule(
  supabase: SupabaseClient<Database>,
  userId: UserId,
  now: ScreenNow,
): Promise<BlockState<readonly HomeUpcomingItem[]>> {
  const participationsResult = await listMyParticipations(supabase, userId);

  return classifyBlock1(
    participationsResult,
    (participations) =>
      participations
        .filter((entry) => isUpcomingParticipation(entry, now))
        .map((entry) => ({
          kind: "occurrence" as const,
          sortInstant: entry.occurrence.startsAt,
          participation: entry.participation,
          occurrence: entry.occurrence,
          event: entry.event,
        }))
        .sort(compareUpcomingItems)
        .slice(0, HOME_UPCOMING_SCHEDULE_LIMIT),
    (data) => data.length === 0,
  );
}
