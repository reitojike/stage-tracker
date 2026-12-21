"use client";

import { UNKNOWN_RETRY_HINT_JA as READ_FAILURE_RETRY_HINT_JA } from "@/lib/user-facing-copy";
import Link from "next/link";

import { type TokyoCalendarDate } from "@stage-tracker/domain";
import {
  LinkButton,
  PageHeading,
  SectionHeading,
  StatePanel,
} from "@stage-tracker/ui";
import { TicketStub } from "@/app/_components/TicketStub";
import { formatMilestoneTypeJa } from "@/app/_lib/ticket-milestone-format";
import {
  ticketStubDisplay,
  ticketStubKindTimeLabel,
} from "@/app/_lib/ticket-display";
import { type BlockState } from "@/app/_lib/read-state";
import type { HomeTicketDeadlineRow } from "../_lib/home-loader";
import {
  ClassificationFilterSheet,
  ClassificationFilterSummaryRow,
  ClassificationFilterZeroState,
  UnavailableClassificationFilterButton,
  filterSummaryLabel,
  usePersistedClassificationFilter,
} from "./ClassificationFilter";
import { isCatalogFilterSelectionActive } from "../catalog/_lib/catalog-filters";
import {
  filterTicketRowsByClassification,
  type TicketClassificationFilterResult,
} from "../_lib/ticket-classification-filter";

const FILTER_STORAGE_KEY = "stage-tracker:home-deadline-filter:v1";

export interface HomeViewProps {
  readonly ticketState: BlockState<readonly HomeTicketDeadlineRow[]>;
  readonly today: TokyoCalendarDate;
  /** 申し込み期限の Spec 011 分類絞り込み（Issue #1140）。ホームに新しい
   * ブロックは足さず、既存の申し込み期限ブロックの中にだけ置く。 */
  readonly filter: TicketClassificationFilterResult;
}

export function HomeView({ ticketState, today, filter }: HomeViewProps) {
  return (
    <div className="flex flex-col gap-section">
      <PageHeading>ホーム</PageHeading>

      <TicketDeadlineSection
        state={ticketState}
        today={today}
        filter={filter}
      />
    </div>
  );
}

function TicketDeadlineSection({
  state,
  today,
  filter,
}: {
  readonly state: BlockState<readonly HomeTicketDeadlineRow[]>;
  readonly today: TokyoCalendarDate;
  readonly filter: TicketClassificationFilterResult;
}) {
  const {
    applied,
    apply: applyFilter,
    reset: resetFilter,
  } = usePersistedClassificationFilter(FILTER_STORAGE_KEY);
  const visibleRows =
    state.variant === "populated"
      ? filterTicketRowsByClassification(
          state.data,
          (deadline) => ({
            eventId: deadline.row.eventId,
            eventVenue: deadline.eventVenue,
          }),
          applied,
          filter,
        )
      : [];
  const filterActive = isCatalogFilterSelectionActive(applied);
  const filterSummary = filter.ok
    ? filterSummaryLabel(applied, filter.options)
    : null;

  return (
    <section
      aria-labelledby="home-ticket-deadlines-heading"
      className="flex flex-col gap-sm"
    >
      <div className="flex items-center justify-between gap-sm">
        <SectionHeading
          id="home-ticket-deadlines-heading"
          className="min-w-0 flex-1"
        >
          申し込み期限
        </SectionHeading>
        <LinkButton href="/tickets" variant="link" size="sm">
          すべて見る
        </LinkButton>
        {filter.ok ? (
          <ClassificationFilterSheet
            options={filter.options}
            applied={applied}
            onApply={applyFilter}
            description="申し込み期限の表示条件を選択します。"
          />
        ) : (
          <UnavailableClassificationFilterButton />
        )}
      </div>

      {filterActive && filterSummary !== null ? (
        <ClassificationFilterSummaryRow
          summary={filterSummary}
          onClear={resetFilter}
        />
      ) : null}

      {!filter.ok ? (
        <StatePanel
          variant={filter.variant}
          title="絞り込みを利用できません"
          {...(filter.variant === "error"
            ? { description: READ_FAILURE_RETRY_HINT_JA }
            : {})}
        />
      ) : null}

      {state.variant === "error" || state.variant === "unavailable" ? (
        <StatePanel
          variant={state.variant}
          title={
            state.variant === "unavailable"
              ? "申し込み期限を確認できません"
              : "申し込み期限を読み込めませんでした"
          }
          {...(state.variant === "error"
            ? { description: READ_FAILURE_RETRY_HINT_JA }
            : {})}
        />
      ) : state.variant === "populated" && visibleRows.length === 0 ? (
        <ClassificationFilterZeroState
          message="条件に合う申し込み期限はありません"
          onClear={resetFilter}
        />
      ) : state.variant === "populated" ? (
        <ul aria-label="申込期限一覧" className="flex flex-col gap-[10px]">
          {visibleRows.map((deadline) => {
            const { row } = deadline;
            const stub = ticketStubDisplay(
              {
                ...row,
                isEffectivelyCanceled: deadline.isEffectivelyCanceled,
              },
              today,
            );
            const kindTime = ticketStubKindTimeLabel(row.milestone, stub);
            return (
              <li key={`${row.opportunityId}-${row.milestone.id}`}>
                <TicketStub
                  id={`home-ticket-stub-${row.opportunityId}-${row.milestone.id}`}
                  href={`/tickets?opportunity=${row.opportunityId}`}
                  size="home"
                  stub={stub}
                  kind={
                    <>
                      {formatMilestoneTypeJa(row.milestone.milestoneType)}
                      {kindTime !== null ? ` ${kindTime}` : null}・
                      <span className="break-words">{row.displayName}</span>
                    </>
                  }
                  title={deadline.eventTitle}
                  meta={deadline.eventVenue}
                  actions={
                    <Link
                      href={`/catalog/events/${row.eventId}`}
                      className="w-fit text-body-sm text-muted-foreground underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-(length:--focus-ring-width) focus-visible:ring-ring/50"
                    >
                      公演情報
                    </Link>
                  }
                />
              </li>
            );
          })}
        </ul>
      ) : (
        <StatePanel variant="empty" title="近日中の申し込み期限はありません" />
      )}
    </section>
  );
}
