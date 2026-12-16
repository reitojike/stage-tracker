import { UNKNOWN_RETRY_HINT_JA as READ_FAILURE_RETRY_HINT_JA } from "@/lib/user-facing-copy";
import Link from "next/link";
import type { ReactNode } from "react";
import {
  instantToTokyoCalendarDate,
  isEffectivelyCanceled,
  type TokyoCalendarDate,
} from "@stage-tracker/domain";
import {
  Badge,
  LinkButton,
  CompactList,
  ListRowLink,
  PageHeading,
  SectionHeading,
  StatePanel,
} from "@stage-tracker/ui";
import { ScheduleEntryBadges } from "@/app/_components/ScheduleEntryBadges";
import {
  formatMilestoneTypeJa,
  formatMilestoneWhenJa,
} from "@/app/_lib/ticket-milestone-format";
import {
  occurrenceTimeRangeLabel,
  participationStatusLabel,
} from "@/app/_lib/format";
import { formatTokyoCalendarDateJa } from "@/lib/tokyo-format";
import {
  ticketDeadlineBadgeDisplay,
  ticketPersonalStateBadgeDisplay,
} from "@/app/_lib/ticket-display";
import {
  type MergedListBlockState,
  type OptionalPartBlockState,
  type PartState,
} from "@/app/_lib/read-state";
import type {
  HomeTicketDeadlineRow,
  HomeUpcomingItem,
} from "../_lib/home-loader";
import { formatScheduleEntryTemporal } from "../schedule/_components/formatScheduleEntryTemporal";

export interface HomeViewProps {
  readonly isSharedScheduleUnknown?: boolean;
  readonly ticketState: OptionalPartBlockState<
    readonly HomeTicketDeadlineRow[]
  >;
  readonly scheduleState: MergedListBlockState<readonly HomeUpcomingItem[]>;
  readonly today: TokyoCalendarDate;
}

/**
 * `/` home's presentational layer. The cross-screen independent-read
 * convention is documented in `docs/ux-ui.md`; this component takes both
 * blocks' already-classified state as props - it
 * component makes no `empty`/RLS judgment of its own, it only chooses which
 * `StatePanel` variant/copy to show for a variant it is handed
 * (that judgment belongs to `../_lib/home-loader.ts`, already made before this
 * component ever runs).
 *
 * The 2 blocks are rendered independently: a
 * failure in one never prevents the other from rendering its own state. The
 * *only* place the 2 blocks' states are compared against each other is the
 * "both empty -> 1 merged empty panel" rule below - `unavailable`/`error` is
 * deliberately never folded into that merge (unavailable はこの統合に絶対に
 * 含めない). `ticketState.block`/`scheduleState` are compared
 * for that merge, never `ticketState.optional`/`scheduleState`'s `a`/`b`
 * parts - a failed non-backbone read must never turn a genuinely-populated
 * block into part of the "both empty" merge (PR #381 P4 follow-up review
 * finding).
 *
 * P4 applies *within* each block too (PR #381 P4 follow-up review finding):
 * `ticketState.optional` and `scheduleState`'s `"partial"` variant each
 * carry a non-backbone read's own failure status, kept visible next to
 * whatever data the surviving read(s) produced, instead of that failure
 * silently collapsing into the same "no data"/"0 rows" shape a caller would
 * see with no failure at all.
 */
export function HomeView({
  ticketState,
  scheduleState,
  today,
  isSharedScheduleUnknown = false,
}: HomeViewProps) {
  const bothEmpty =
    ticketState.optional.ok &&
    ticketState.block.variant === "empty" &&
    scheduleState.variant === "empty";

  return (
    <div className="flex flex-col gap-section">
      <PageHeading>ホーム</PageHeading>

      {bothEmpty ? (
        <StatePanel
          variant="empty"
          title={
            isSharedScheduleUnknown
              ? "期限が近い申し込みや、自分の予定・参加予定はありません"
              : "期限が近い申し込みも、直近の予定もありません"
          }
        />
      ) : (
        <>
          <TicketDeadlineSection state={ticketState} today={today} />
          <UpcomingScheduleSection
            state={scheduleState}
            isSharedScheduleUnknown={isSharedScheduleUnknown}
          />
        </>
      )}
    </div>
  );
}

/**
 * Compact, non-blocking inline note for a single failed non-backbone read
 * (PR #381 P4 follow-up review finding). Deliberately not a `StatePanel` -
 * `StatePanel` replaces a block's *entire* content, but this renders
 * alongside a sibling read's real data, so it needs to stay small. Mirrors
 * `StatePanel`'s own `role="alert"` rule (only for `error`, never
 * `unavailable`) for the same reason: a raw fetch failure is more actionable
 * ("retry") than a permission denial.
 */
function PartFailureNote({
  variant,
  children,
}: {
  readonly variant: "unavailable" | "error";
  readonly children: ReactNode;
}) {
  return (
    <p
      role={variant === "error" ? "alert" : undefined}
      className="text-body-sm text-muted-foreground"
    >
      {children}
    </p>
  );
}

function TicketDeadlineSection({
  state,
  today,
}: {
  readonly state: OptionalPartBlockState<readonly HomeTicketDeadlineRow[]>;
  readonly today: TokyoCalendarDate;
}) {
  const { block, optional } = state;

  return (
    <section
      aria-labelledby="home-ticket-deadlines-heading"
      className="flex flex-col gap-sm"
    >
      <div className="flex items-baseline justify-between">
        <SectionHeading id="home-ticket-deadlines-heading">
          申し込み期限
        </SectionHeading>
        <LinkButton href="/tickets" variant="link" size="sm">
          すべて見る
        </LinkButton>
      </div>

      {block.variant === "error" || block.variant === "unavailable" ? (
        <>
          {optional.ok === false ? (
            <PartFailureNote variant={optional.variant}>
              {optional.variant === "unavailable"
                ? "申し込み状態を確認できません"
                : "申し込み状態を取得できませんでした"}
            </PartFailureNote>
          ) : null}
          <StatePanel
            variant={block.variant}
            title={
              block.variant === "unavailable"
                ? "申し込み期限を確認できません"
                : "申し込み期限を読み込めませんでした"
            }
            {...(block.variant === "error"
              ? { description: READ_FAILURE_RETRY_HINT_JA }
              : {})}
          />
        </>
      ) : optional.ok === false ? (
        <StatePanel
          variant={optional.variant}
          title={
            optional.variant === "unavailable"
              ? "申し込み状態を確認できないため、期限を表示できません"
              : "申し込み状態を読み込めないため、期限を表示できません"
          }
          {...(optional.variant === "error"
            ? { description: READ_FAILURE_RETRY_HINT_JA }
            : {})}
        />
      ) : block.variant === "populated" ? (
        <>
          {block.data.length > 1 ? (
            <p
              id="home-ticket-deadlines-scroll-hint"
              className="text-body-sm text-muted-foreground"
            >
              横にスクロールできます
            </p>
          ) : null}
          <ul
            aria-label="申込期限一覧"
            aria-describedby={
              block.data.length > 1
                ? "home-ticket-deadlines-scroll-hint"
                : undefined
            }
            tabIndex={block.data.length > 1 ? 0 : undefined}
            className="-mr-md flex w-[calc(100%+var(--spacing-md))] snap-x snap-proximity overflow-x-auto [scrollbar-width:thin] gap-xs"
          >
            {block.data.map((deadline) => {
              const { row } = deadline;
              const deadlineBadge = ticketDeadlineBadgeDisplay(
                {
                  ...row,
                  isEffectivelyCanceled: deadline.isEffectivelyCanceled,
                },
                today,
              );
              const personalStateBadge = ticketPersonalStateBadgeDisplay(
                row.myState,
                false,
              );
              return (
                <li
                  key={`${row.opportunityId}-${row.milestone.id}`}
                  className="w-[min(80vw,18rem)] shrink-0 snap-start rounded-md border border-border p-sm"
                >
                  <div className="flex flex-col gap-xs">
                    <Link
                      href={`/tickets?opportunity=${row.opportunityId}`}
                      className="flex flex-col gap-2xs text-foreground hover:opacity-80 focus-visible:outline-none focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-ring/50"
                    >
                      {deadlineBadge !== null || personalStateBadge !== null ? (
                        <span className="flex flex-wrap items-center gap-2xs">
                          {deadlineBadge !== null ? (
                            <Badge variant={deadlineBadge.variant}>
                              {deadlineBadge.label}
                            </Badge>
                          ) : null}
                          {personalStateBadge !== null ? (
                            <Badge variant={personalStateBadge.variant}>
                              {personalStateBadge.label}
                            </Badge>
                          ) : null}
                        </span>
                      ) : null}
                      <span className="font-performance text-title font-semibold leading-title break-words">
                        {deadline.eventTitle}
                      </span>
                      <span className="text-body-sm font-medium break-words">
                        {row.displayName}
                      </span>
                      <span className="text-body-sm text-muted-foreground">
                        {formatMilestoneTypeJa(row.milestone.milestoneType)}・
                        {formatMilestoneWhenJa(row.milestone)}
                      </span>
                    </Link>
                    <Link
                      href={`/catalog/events/${row.eventId}`}
                      className="w-fit text-body-sm text-muted-foreground underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-ring/50"
                    >
                      公演情報
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <StatePanel variant="empty" title="近日中の申し込み期限はありません" />
      )}
    </section>
  );
}

function UpcomingSchedulePartialNotes({
  participations,
  schedule,
}: {
  readonly participations: PartState;
  readonly schedule: PartState;
}) {
  return (
    <>
      {participations.ok === false ? (
        <PartFailureNote variant={participations.variant}>
          {participations.variant === "unavailable"
            ? "参加予定を確認できません"
            : "参加予定を読み込めませんでした"}
        </PartFailureNote>
      ) : null}
      {schedule.ok === false ? (
        <PartFailureNote variant={schedule.variant}>
          {schedule.variant === "unavailable"
            ? "個人の予定を確認できません"
            : "個人の予定を読み込めませんでした"}
        </PartFailureNote>
      ) : null}
    </>
  );
}

function UpcomingScheduleSection({
  state,
  isSharedScheduleUnknown,
}: {
  readonly state: MergedListBlockState<readonly HomeUpcomingItem[]>;
  readonly isSharedScheduleUnknown: boolean;
}) {
  return (
    <section
      aria-labelledby="home-upcoming-schedule-heading"
      className="flex flex-col gap-sm"
    >
      <SectionHeading id="home-upcoming-schedule-heading">
        直近の予定
      </SectionHeading>

      {state.variant === "populated" || state.variant === "partial" ? (
        <>
          {state.variant === "partial" ? (
            <UpcomingSchedulePartialNotes
              participations={state.a}
              schedule={state.b}
            />
          ) : null}
          {state.data.length > 0 ? (
            <CompactList>
              {state.data.map((item) => (
                <li
                  key={
                    item.kind === "occurrence"
                      ? item.participation.id
                      : item.entry.id
                  }
                >
                  <UpcomingScheduleRow item={item} />
                </li>
              ))}
            </CompactList>
          ) : null}
        </>
      ) : (
        <StatePanel
          variant={state.variant}
          title={
            state.variant === "empty"
              ? isSharedScheduleUnknown
                ? "直近の自分の予定・参加予定はありません"
                : "直近の予定はありません"
              : state.variant === "unavailable"
                ? "予定を確認できません"
                : "予定を読み込めませんでした"
          }
          {...(state.variant === "error"
            ? { description: READ_FAILURE_RETRY_HINT_JA }
            : {})}
        />
      )}
    </section>
  );
}

function UpcomingScheduleRow({ item }: { readonly item: HomeUpcomingItem }) {
  if (item.kind === "occurrence") {
    const canceled = isEffectivelyCanceled(item.event, item.occurrence);
    return (
      <ListRowLink
        href={`/catalog/events/${item.event.id}?occurrence=${item.occurrence.id}`}
      >
        <span className="flex flex-col gap-2xs">
          <span className="flex flex-wrap items-center gap-2xs text-body-sm text-muted-foreground">
            {formatTokyoCalendarDateJa(
              instantToTokyoCalendarDate(item.occurrence.startsAt),
            )}{" "}
            {occurrenceTimeRangeLabel(
              item.occurrence.startsAt,
              item.occurrence.endsAt,
            )}
            <Badge variant="subtle">
              {participationStatusLabel(item.participation.status)}
            </Badge>
            {canceled ? <Badge variant="terminal">中止</Badge> : null}
          </span>
          <span className="font-performance text-title font-medium text-foreground">
            {item.event.title}
          </span>
          {item.event.venue !== null ? (
            <span className="text-body-sm text-muted-foreground">
              {item.event.venue}
            </span>
          ) : null}
        </span>
      </ListRowLink>
    );
  }

  return (
    <ListRowLink href={`/schedule/${item.entry.id}`}>
      <span className="flex flex-col gap-2xs">
        <span className="flex flex-wrap gap-2xs">
          <ScheduleEntryBadges
            isOwner={item.isOwner}
            blocking={item.entry.blocking}
          />
        </span>
        <span className="text-title font-medium text-foreground">
          {item.entry.title}
        </span>
        <span className="text-body-sm text-muted-foreground">
          {formatScheduleEntryTemporal(item.entry.temporal)}
        </span>
      </span>
    </ListRowLink>
  );
}
