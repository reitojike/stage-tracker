import { UNKNOWN_RETRY_HINT_JA as READ_FAILURE_RETRY_HINT_JA } from "@/lib/user-facing-copy";
import {
  isEffectivelyCanceled,
  type TokyoCalendarDate,
} from "@stage-tracker/domain";
import {
  Badge,
  CompactList,
  ListRowLink,
  MonthNavigation,
  PageHeading,
  SectionHeading,
  StatePanel,
} from "@stage-tracker/ui";
import { cn } from "cn";
import {
  MonthGrid as SharedMonthGrid,
  MonthGridDayLink,
} from "@/app/_components/MonthGrid";
import {
  addMonths,
  formatMonthParam,
  tokyoYearMonthOf,
  type TokyoYearMonth,
} from "@/app/_lib/calendar-grid";
import {
  formatMonthJa,
  occurrenceTimeRangeLabel,
  participationStatusLabel,
} from "@/app/_lib/format";
import { formatTokyoCalendarDateJa } from "@/lib/tokyo-format";
import { type BlockState } from "@/app/_lib/read-state";
import { catalogEventHref } from "../../catalog/_lib/catalog-links";
import { PERSONAL_SCHEDULE_GOOGLE_CALENDAR_GUIDANCE_JA } from "@/lib/actions/schedule/schedule-creation-stopped";
import type {
  CalendarOccurrenceItem,
  TokyoDateIndex,
} from "../_lib/calendar-loader";
import {
  buildMyCalendarMonthViewModel,
  selectCalendarMonthOccurrenceGroups,
  selectCalendarOccurrenceItems,
  type CalendarMonthViewModel,
  type CalendarDayViewModel,
  type CalendarWeekViewModel,
  type CalendarOccurrenceDateGroup,
} from "../_lib/calendar-view-model";

export interface CalendarViewProps {
  readonly month: TokyoYearMonth;
  readonly today: TokyoCalendarDate;
  readonly selectedDate: TokyoCalendarDate | null;
  readonly occurrenceState: BlockState<TokyoDateIndex<CalendarOccurrenceItem>>;
}

const EMPTY_OCCURRENCE_INDEX: TokyoDateIndex<CalendarOccurrenceItem> = {
  items: [],
  byDate: new Map(),
};

function monthHref(month: TokyoYearMonth): string {
  return `/calendar?month=${formatMonthParam(month)}`;
}

function dayHref(date: TokyoCalendarDate): string {
  return `/calendar?month=${formatMonthParam(tokyoYearMonthOf(date))}&date=${date}`;
}

function selectOccurrenceGroupsForScope(
  index: TokyoDateIndex<CalendarOccurrenceItem>,
  month: TokyoYearMonth,
  selectedDate: TokyoCalendarDate | null,
): readonly CalendarOccurrenceDateGroup[] {
  if (selectedDate === null) {
    return selectCalendarMonthOccurrenceGroups(index, month);
  }

  const items = selectCalendarOccurrenceItems(index, selectedDate);
  return items.length === 0 ? [] : [{ date: selectedDate, items }];
}

/**
 * `/calendar`'s presentational layer. Read classification stays at the
 * loader's `BlockState`; this component only projects successful data into
 * the shared month-calendar primitives.
 *
 * Since the screen reduction (Issue #1038), My Calendar shows only the
 * caller's participations - personal schedule entries are no longer read
 * or rendered here.
 */
export function CalendarView({
  month,
  today,
  selectedDate,
  occurrenceState,
}: CalendarViewProps) {
  const occurrenceIndex =
    occurrenceState.variant === "populated"
      ? occurrenceState.data
      : EMPTY_OCCURRENCE_INDEX;
  const occurrenceGroups =
    occurrenceState.variant === "populated"
      ? selectOccurrenceGroupsForScope(occurrenceIndex, month, selectedDate)
      : [];

  return (
    <div className="flex flex-col gap-section">
      <PageHeading>カレンダー</PageHeading>

      <MonthNavigation
        label={formatMonthJa(month)}
        previousHref={monthHref(addMonths(month, -1))}
        nextHref={monthHref(addMonths(month, 1))}
      />

      <MonthGrid
        viewModel={buildMyCalendarMonthViewModel(month, occurrenceIndex)}
        today={today}
        selectedDate={selectedDate}
      />

      {selectedDate !== null ? (
        <SectionHeading className="border-b-2 border-foreground pb-card-block text-primary">
          {formatTokyoCalendarDateJa(selectedDate)}
        </SectionHeading>
      ) : null}

      {occurrenceState.variant === "empty" ? (
        <StatePanel
          variant="empty"
          title={
            selectedDate === null
              ? "この月の予定はありません"
              : "この日の予定はまだありません"
          }
          description={PERSONAL_SCHEDULE_GOOGLE_CALENDAR_GUIDANCE_JA}
        />
      ) : (
        <OccurrenceSection
          state={occurrenceState}
          month={month}
          selectedDate={selectedDate}
          groups={occurrenceGroups}
        />
      )}
    </div>
  );
}

function MonthGrid({
  viewModel,
  today,
  selectedDate,
}: {
  readonly viewModel: CalendarMonthViewModel;
  readonly today: TokyoCalendarDate;
  readonly selectedDate: TokyoCalendarDate | null;
}) {
  return (
    <SharedMonthGrid<CalendarDayViewModel, CalendarWeekViewModel>
      ariaLabel={`${formatMonthJa(viewModel.month)}のカレンダー`}
      weeks={viewModel.weeks}
      hasUnconfirmedHolidayCoverage={viewModel.hasUnconfirmedHolidayCoverage}
      renderDay={(day, columnIndex) => {
        const isToday = day.date === today;
        const isSelected = day.date === selectedDate;
        const labelParts = [
          `${formatMonthJa(tokyoYearMonthOf(day.date))}${String(Number(day.date.slice(8, 10)))}日`,
        ];
        if (isToday) labelParts.push("今日");
        if (day.role === "holiday") labelParts.push("祝日");
        else if (day.role === "saturday") labelParts.push("土曜日");
        else if (day.role === "sunday") labelParts.push("日曜日");
        if (day.attendingCount > 0) {
          labelParts.push(`参加する公演回${String(day.attendingCount)}件`);
        }
        if (day.consideringCount > 0) {
          labelParts.push(`気になる公演回${String(day.consideringCount)}件`);
        }

        return (
          <MonthGridDayLink
            key={day.date}
            date={day.date}
            inCurrentMonth={day.inCurrentMonth}
            role={day.role}
            columnIndex={columnIndex}
            href={dayHref(day.date)}
            ariaLabel={labelParts.join("、")}
            isToday={isToday}
            isSelected={isSelected}
            marker={
              day.dot !== "none" ? (
                <span
                  className="flex h-2 items-center"
                  aria-hidden="true"
                  data-marker-state={day.dot}
                >
                  <span
                    className={cn(
                      "size-1 rounded-pill",
                      day.dot === "filled"
                        ? "bg-primary"
                        : "border border-primary bg-transparent",
                    )}
                  />
                </span>
              ) : null
            }
          />
        );
      }}
      renderWeekOverlays={() => null}
      footer={
        <ul className="flex flex-wrap items-center gap-x-sm gap-y-2xs pt-xs text-caption text-muted-foreground">
          <LegendItem dot="filled" label="参加する" />
          <LegendItem dot="outline" label="気になる" />
        </ul>
      }
    />
  );
}

function LegendItem({
  dot,
  label,
}: {
  readonly dot: "filled" | "outline";
  readonly label: string;
}) {
  return (
    <li className="flex items-center gap-2xs">
      <span
        aria-hidden="true"
        className={cn(
          "size-1.5 rounded-pill",
          dot === "filled"
            ? "bg-primary"
            : "border border-primary bg-transparent",
        )}
      />
      {label}
    </li>
  );
}

function blockPanelCopy(
  variant: "empty" | "error" | "unavailable",
  emptyTitle: string,
  unavailableTitle: string,
  errorTitle: string,
): string {
  if (variant === "empty") return emptyTitle;
  if (variant === "unavailable") return unavailableTitle;
  return errorTitle;
}

function OccurrenceSection({
  state,
  month,
  selectedDate,
  groups,
}: {
  readonly state: BlockState<TokyoDateIndex<CalendarOccurrenceItem>>;
  readonly month: TokyoYearMonth;
  readonly selectedDate: TokyoCalendarDate | null;
  readonly groups: readonly CalendarOccurrenceDateGroup[];
}) {
  return (
    <section
      aria-labelledby="calendar-occurrences-heading"
      className="flex flex-col gap-sm"
    >
      <SectionHeading id="calendar-occurrences-heading">
        参加予定
      </SectionHeading>
      {state.variant === "populated" ? (
        <OccurrenceList
          month={month}
          selectedDate={selectedDate}
          groups={groups}
        />
      ) : (
        <StatePanel
          variant={state.variant}
          title={blockPanelCopy(
            state.variant,
            "参加予定はありません",
            "参加予定を確認できません",
            "参加予定を読み込めませんでした",
          )}
          {...(state.variant === "error"
            ? { description: READ_FAILURE_RETRY_HINT_JA }
            : {})}
        />
      )}
    </section>
  );
}

function OccurrenceList({
  month,
  selectedDate,
  groups,
}: {
  readonly month: TokyoYearMonth;
  readonly selectedDate: TokyoCalendarDate | null;
  readonly groups: readonly CalendarOccurrenceDateGroup[];
}) {
  if (groups.length === 0) {
    return (
      <StatePanel
        variant="empty"
        title={
          selectedDate !== null
            ? "この日の予定はありません"
            : "この月の予定はありません"
        }
        description={PERSONAL_SCHEDULE_GOOGLE_CALENDAR_GUIDANCE_JA}
      />
    );
  }

  return (
    <ul className="flex flex-col gap-sm">
      {groups.map((group) => (
        <li key={group.date} className="flex flex-col gap-2xs">
          {selectedDate === null ? (
            <span className="text-body-sm font-medium text-muted-foreground">
              {formatTokyoCalendarDateJa(group.date)}
            </span>
          ) : null}
          <CompactList>
            {group.items.map((item) => (
              <li key={item.occurrence.id}>
                <OccurrenceRow item={item} month={month} date={group.date} />
              </li>
            ))}
          </CompactList>
        </li>
      ))}
    </ul>
  );
}

function OccurrenceRow({
  item,
  month,
  date,
}: {
  readonly item: CalendarOccurrenceItem;
  readonly month: TokyoYearMonth;
  readonly date: TokyoCalendarDate;
}) {
  const canceled = isEffectivelyCanceled(item.event, item.occurrence);

  return (
    <ListRowLink
      href={catalogEventHref(item.event.id, month, date, item.occurrence.id)}
      data-occurrence-id={item.occurrence.id}
    >
      <span className="flex flex-col gap-2xs">
        <span className="text-body-sm text-muted-foreground">
          {occurrenceTimeRangeLabel(
            item.occurrence.startsAt,
            item.occurrence.endsAt,
          )}
        </span>
        <span className="font-performance text-title font-medium text-foreground">
          {item.event.title}
        </span>
        {item.event.venue !== null ? (
          <span className="text-body-sm text-muted-foreground">
            {item.event.venue}
          </span>
        ) : null}
        <span className="flex flex-wrap gap-2xs">
          <Badge variant="subtle">
            {participationStatusLabel(item.participation.status)}
          </Badge>
          {canceled ? <Badge variant="terminal">中止</Badge> : null}
        </span>
      </span>
    </ListRowLink>
  );
}
