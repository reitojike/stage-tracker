import Link from "next/link";

import {
  isRenderableHttpUrl,
  type TokyoCalendarDate,
} from "@stage-tracker/domain";
import {
  AnchorButton,
  PageHeading,
  SectionHeading,
  StatePanel,
} from "@stage-tracker/ui";
import { TicketStub } from "@/app/_components/TicketStub";
import {
  CatalogFreshnessBadge,
  CatalogSourceCheckCaption,
} from "@/app/_components/CatalogFreshness";
import { formatMilestoneTypeJa } from "@/app/_lib/ticket-milestone-format";
import { formatMonthJa } from "@/app/_lib/format";
import {
  ticketStubDisplay,
  ticketStubKindTimeLabel,
  ticketTargetScopeLabel,
} from "@/app/_lib/ticket-display";
import {
  READ_FAILURE_RETRY_HINT_JA,
  type BlockState,
} from "@/app/_lib/read-state";
import type {
  TicketsTimelineRow,
  TicketsTimelineState,
} from "../_lib/tickets-loader";
import {
  filterTicketsTimelineGroups,
  type TicketsView as TicketsViewFilter,
} from "../_lib/tickets-view";

export interface TicketsViewProps {
  readonly state: BlockState<TicketsTimelineState>;
  readonly today: TokyoCalendarDate;
  readonly view?: TicketsViewFilter;
}

function ticketTimelineMonthGroupKey(
  group: TicketsTimelineState["groups"][number],
): string {
  const firstRow = group.rows[0];
  if (firstRow === undefined) {
    throw new Error(
      "unreachable: a populated TicketOpportunity month group has no rows",
    );
  }
  return `${group.monthKey}-${firstRow.opportunityId}-${firstRow.milestone.id}`;
}

/**
 * `/tickets`'s presentational layer. TicketOpportunity planning semantics are
 * defined by Spec 008 and timeline date/month semantics by Spec 003. The
 * shared read boundary supplies the canonical effective-cancellation result,
 * while the component applies the exact presentation priority owned by this
 * runtime component.
 *
 */
export function TicketsView({
  state,
  today,
  view = "upcoming",
}: TicketsViewProps) {
  const visibleGroups =
    state.variant === "populated"
      ? filterTicketsTimelineGroups(state.data.groups, view)
      : [];

  return (
    <div className="flex flex-col gap-section">
      <PageHeading>チケット</PageHeading>
      <TicketsViewFilters view={view} />

      {state.variant !== "populated" ? (
        <StatePanel
          variant={state.variant}
          title={
            state.variant === "empty"
              ? emptyTitle(view)
              : state.variant === "unavailable"
                ? "チケット情報を確認できません"
                : "チケット情報を読み込めませんでした"
          }
          {...(state.variant === "error"
            ? { description: READ_FAILURE_RETRY_HINT_JA }
            : {})}
        />
      ) : visibleGroups.length === 0 ? (
        <StatePanel variant="empty" title={emptyTitle(view)} />
      ) : (
        <div className="flex flex-col gap-lg">
          {visibleGroups.map((group) => (
            <section
              key={ticketTimelineMonthGroupKey(group)}
              aria-label={formatMonthJa(group.monthKey)}
              className="flex flex-col gap-sm"
            >
              <SectionHeading>{formatMonthJa(group.monthKey)}</SectionHeading>
              <ul className="flex flex-col gap-[12px]">
                {group.rows.map((row) => (
                  <li
                    key={`${row.opportunityId}-${row.milestone.id}`}
                    id={`ticket-opportunity-${row.opportunityId}`}
                  >
                    <TicketTimelineRow row={row} today={today} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

const TICKET_VIEW_FILTERS: readonly {
  readonly value: TicketsViewFilter;
  readonly label: string;
}[] = [
  { value: "upcoming", label: "今後" },
  { value: "past", label: "過去（7日）" },
];

function TicketsViewFilters({ view }: { readonly view: TicketsViewFilter }) {
  return (
    <nav aria-label="チケット一覧の絞り込み">
      <ul className="flex flex-wrap gap-2xs">
        {TICKET_VIEW_FILTERS.map((filter) => (
          <li key={filter.value}>
            <Link
              href={`/tickets?view=${filter.value}`}
              aria-current={view === filter.value ? "page" : undefined}
              className={`inline-flex rounded-md border border-border px-sm py-xs text-body-sm focus-visible:outline-none focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-ring/50 ${view === filter.value ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground"}`}
            >
              {filter.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function emptyTitle(view: TicketsViewFilter): string {
  switch (view) {
    case "upcoming":
      return "今後の抽選・販売スケジュールはありません";
    case "past":
      return "直近7日以内に表示できる過去の日程はありません";
  }
}

function TicketTimelineRow({
  row,
  today,
}: {
  readonly row: TicketsTimelineRow;
  readonly today: TokyoCalendarDate;
}) {
  const stub = ticketStubDisplay(row, today);
  const kindTime = ticketStubKindTimeLabel(row.milestone, stub);
  const showOfficialLink =
    row.sourceUrl !== null && isRenderableHttpUrl(row.sourceUrl);
  const sourceHost =
    row.sourceUrl !== null && showOfficialLink
      ? new URL(row.sourceUrl).hostname
      : null;
  return (
    <TicketStub
      id={`ticket-stub-${row.opportunityId}-${row.milestone.id}`}
      href={`/catalog/events/${row.eventId}`}
      size="list"
      stub={stub}
      kind={
        <>
          <span>{formatMilestoneTypeJa(row.milestone.milestoneType)}</span>
          {kindTime !== null ? ` ${kindTime}` : null}・
          <span className="break-words">{row.displayName}</span>
        </>
      }
      title={row.eventTitle}
      meta={row.eventVenue}
      details={
        <>
          <CatalogFreshnessBadge mark={row.freshness.mark} />
          {sourceHost !== null ? (
            <span className="text-caption text-muted-foreground break-words">
              公式サイト：{sourceHost}
            </span>
          ) : null}
          {row.targetScope === "selected_occurrences" ? (
            <span className="text-caption text-muted-foreground">
              {ticketTargetScopeLabel(row.targetScope, row.targetOccurrences)}
            </span>
          ) : null}
          <CatalogSourceCheckCaption sourceCheck={row.freshness.sourceCheck} />
        </>
      }
      actions={
        showOfficialLink ? (
          <AnchorButton
            href={row.sourceUrl ?? undefined}
            target="_blank"
            rel="noreferrer noopener"
            variant="link"
            size="xs"
          >
            公式情報
          </AnchorButton>
        ) : null
      }
    />
  );
}
