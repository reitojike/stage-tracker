import {
  differenceTokyoCalendarDates,
  instantToTokyoCalendarDate,
  isCanceled,
  ticketOpportunityMilestoneTokyoCalendarDate,
  type Occurrence,
  type TicketOpportunityTargetScope,
  type TicketOpportunityTimelineRow,
  type TokyoCalendarDate,
  type UserTicketOpportunityStatus,
} from "@stage-tracker/domain";
import { occurrenceTimeRangeLabel } from "./format";
import { formatMilestoneWhenJa } from "./ticket-milestone-format";
import { formatTokyoCalendarDateJa, formatTokyoTime } from "@/lib/tokyo-format";

export interface TicketDeadlineBadgeDisplay {
  readonly variant: "deadline" | "outline";
  readonly label: string;
}

export interface TicketPersonalStateBadgeDisplay {
  readonly variant: "outline" | "subtle" | "done";
  readonly label: string;
}

/** Shared personal planning-state presentation for Home and Tickets. */
export function ticketPersonalStateBadgeDisplay(
  state: UserTicketOpportunityStatus | null,
  personalStateUnknown: boolean,
): TicketPersonalStateBadgeDisplay | null {
  if (personalStateUnknown) {
    return { variant: "outline", label: "不明" };
  }
  if (state === "planned") {
    return { variant: "subtle", label: "自分：申込予定" };
  }
  if (state === "applied") {
    return { variant: "done", label: "自分：申込済み" };
  }
  return null;
}

type TicketDeadlineRowInput = Pick<
  TicketOpportunityTimelineRow,
  "milestone" | "myState" | "isPostFinalRetainedHistory"
> & { readonly isEffectivelyCanceled: boolean };

/**
 * Remaining-days computation shared by the deadline badge and the ticket stub
 * (半券). The eligibility conditions and day boundaries are the single source
 * of truth for both presentations; `docs/ux-ui.md`「半券」requires the stub to
 * keep exactly this basis.
 */
export type TicketDeadlineCountdown =
  | { readonly kind: "today"; readonly deadlineTime: string | null }
  | { readonly kind: "days"; readonly days: number; readonly urgent: boolean };

export function ticketDeadlineCountdown(
  row: TicketDeadlineRowInput,
  today: TokyoCalendarDate,
): TicketDeadlineCountdown | null {
  if (
    row.myState !== "planned" ||
    row.milestone.milestoneType !== "application_close" ||
    row.isEffectivelyCanceled ||
    row.isPostFinalRetainedHistory
  ) {
    return null;
  }

  const deadlineDate = ticketOpportunityMilestoneTokyoCalendarDate(
    row.milestone,
  );
  const days = differenceTokyoCalendarDates(today, deadlineDate);
  if (days < 0 || days >= 14) {
    return null;
  }
  if (days === 0) {
    const deadlineTime =
      row.milestone.temporalPrecision === "datetime"
        ? formatTokyoTime(row.milestone.at)
        : row.milestone.temporalPrecision === "window"
          ? formatTokyoTime(row.milestone.endsAt)
          : null;
    return { kind: "today", deadlineTime };
  }
  return { kind: "days", days, urgent: days <= 3 };
}

/** Shared Home/Tickets urgency cue; it never changes timeline visibility. */
export function ticketDeadlineBadgeDisplay(
  row: TicketDeadlineRowInput,
  today: TokyoCalendarDate,
): TicketDeadlineBadgeDisplay | null {
  const countdown = ticketDeadlineCountdown(row, today);
  if (countdown === null) {
    return null;
  }
  if (countdown.kind === "today") {
    return {
      variant: "deadline",
      label:
        countdown.deadlineTime === null
          ? "本日締切"
          : `本日 ${countdown.deadlineTime}まで`,
    };
  }
  return {
    variant: countdown.urgent ? "deadline" : "outline",
    label: `残り${String(countdown.days)}日`,
  };
}

export type TicketStubTerminalLabel = "中止" | "受付終了" | "過去";

/**
 * What the left part of the ticket stub (半券) shows. See
 * `docs/ux-ui.md`「半券」for the state table.
 *
 * - `today` / `soon` / `later`: the row has a remaining-days countdown
 *   (`ticketDeadlineCountdown`). `soon` is 3 days or fewer (紅), `later` is
 *   further out (墨).
 * - `date`: the row has no countdown under the current basis; the stub shows
 *   the milestone's Tokyo calendar date in 墨.
 * - `terminal`: effective cancellation outranks retained post-final history,
 *   the same priority the Tickets badge used.
 */
export type TicketStubDisplay =
  | { readonly state: "today"; readonly deadlineTime: string | null }
  | {
      readonly state: "soon" | "later";
      readonly days: number;
      readonly date: TokyoCalendarDate;
    }
  | { readonly state: "date"; readonly date: TokyoCalendarDate }
  | {
      readonly state: "terminal";
      readonly label: TicketStubTerminalLabel;
      readonly date: TokyoCalendarDate;
    };

export function ticketStubDisplay(
  row: TicketDeadlineRowInput,
  today: TokyoCalendarDate,
): TicketStubDisplay {
  const date = ticketOpportunityMilestoneTokyoCalendarDate(row.milestone);
  if (row.isEffectivelyCanceled) {
    return { state: "terminal", label: "中止", date };
  }
  if (row.isPostFinalRetainedHistory) {
    return {
      state: "terminal",
      label:
        row.milestone.milestoneType === "application_close"
          ? "受付終了"
          : "過去",
      date,
    };
  }
  const countdown = ticketDeadlineCountdown(row, today);
  if (countdown === null) {
    return { state: "date", date };
  }
  if (countdown.kind === "today") {
    return { state: "today", deadlineTime: countdown.deadlineTime };
  }
  return {
    state: countdown.urgent ? "soon" : "later",
    days: countdown.days,
    date,
  };
}

/**
 * The milestone time that belongs on the stub's right-hand kind line
 * (`docs/ux-ui.md`「半券」: times other than the deadline shown in the stub go
 * on the kind line). A `date` milestone never gets a fabricated time; a
 * `window` keeps its full range because the stub only shows its end date.
 */
export function ticketStubKindTimeLabel(
  milestone: TicketOpportunityTimelineRow["milestone"],
  stub: TicketStubDisplay,
): string | null {
  switch (milestone.temporalPrecision) {
    case "date":
      return null;
    case "datetime":
      return stub.state === "today" ? null : formatTokyoTime(milestone.at);
    case "window":
      return formatMilestoneWhenJa(milestone);
  }
}

export function ticketTargetScopeLabel(
  targetScope: TicketOpportunityTargetScope,
  targetOccurrences: readonly Occurrence[],
): string {
  if (targetScope === "event_wide") {
    return "公演全体";
  }
  if (targetOccurrences.length === 0) {
    return "対象の公演回情報がありません";
  }
  const labels = targetOccurrences.map((occurrence) => {
    const date = formatTokyoCalendarDateJa(
      instantToTokyoCalendarDate(occurrence.startsAt),
    );
    const temporal = occurrenceTimeRangeLabel(
      occurrence.startsAt,
      occurrence.endsAt,
    );
    return `${date} ${temporal}${isCanceled(occurrence) ? "（中止）" : ""}`;
  });
  return `対象公演回: ${labels.join("、")}`;
}
