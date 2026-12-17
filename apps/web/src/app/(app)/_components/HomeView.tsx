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

export interface HomeViewProps {
  readonly ticketState: BlockState<readonly HomeTicketDeadlineRow[]>;
  readonly today: TokyoCalendarDate;
}

export function HomeView({ ticketState, today }: HomeViewProps) {
  return (
    <div className="flex flex-col gap-section">
      <PageHeading>ホーム</PageHeading>

      <TicketDeadlineSection state={ticketState} today={today} />
    </div>
  );
}

function TicketDeadlineSection({
  state,
  today,
}: {
  readonly state: BlockState<readonly HomeTicketDeadlineRow[]>;
  readonly today: TokyoCalendarDate;
}) {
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
      ) : state.variant === "populated" ? (
        <ul aria-label="申込期限一覧" className="flex flex-col gap-[10px]">
          {state.data.map((deadline) => {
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
