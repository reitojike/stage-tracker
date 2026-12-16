import { PERSONAL_SCHEDULE_GOOGLE_CALENDAR_GUIDANCE_JA } from "@/lib/actions/schedule/schedule-creation-stopped";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  eventSchema,
  occurrenceSchema,
  participationSchema,
  tokyoCalendarDateSchema,
} from "@stage-tracker/domain";
import type { BlockState } from "@/app/_lib/read-state";
import type {
  CalendarOccurrenceItem,
  TokyoDateIndex,
} from "../_lib/calendar-loader";
import { CalendarView } from "./CalendarView";

const MONTH = { year: 2026, month: 3 };
const TODAY = tokyoCalendarDateSchema.parse("2026-03-05");
const EMPTY_OCCURRENCES: BlockState<TokyoDateIndex<CalendarOccurrenceItem>> = {
  variant: "empty",
};
function occurrenceIndex(
  date: string,
  {
    status = "attending",
    eventCanceledAt = null,
    occurrenceCanceledAt = null,
    venue = null,
  }: {
    readonly status?: "attending" | "considering";
    readonly eventCanceledAt?: string | null;
    readonly occurrenceCanceledAt?: string | null;
    readonly venue?: string | null;
  } = {},
): TokyoDateIndex<CalendarOccurrenceItem> {
  const item: CalendarOccurrenceItem = {
    participation: participationSchema.parse({
      id: "66666666-6666-4666-8666-666666666666",
      occurrenceId: "33333333-3333-4333-8333-333333333333",
      userId: "11111111-1111-4111-8111-111111111111",
      status,
      visibility: "private",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    }),
    occurrence: occurrenceSchema.parse({
      id: "33333333-3333-4333-8333-333333333333",
      eventId: "22222222-2222-4222-8222-222222222222",
      doorsAt: null,
      startsAt: `${date}T10:00:00.000Z`,
      endsAt: `${date}T12:00:00.000Z`,
      canceledAt: occurrenceCanceledAt,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    }),
    event: eventSchema.parse({
      id: "22222222-2222-4222-8222-222222222222",
      ownerId: "11111111-1111-4111-8111-111111111111",
      title: "テスト公演",
      venue,
      sourceUrl: null,
      memo: null,
      startsOn: "2026-03-01",
      endsOn: "2026-03-31",
      canceledAt: eventCanceledAt,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    }),
  };
  return {
    items: [item],
    byDate: new Map([[tokyoCalendarDateSchema.parse(date), [item]]]),
  };
}

describe("CalendarView", () => {
  it("shows the empty panel with Google Calendar guidance when there are no occurrences", () => {
    render(
      <CalendarView
        month={MONTH}
        today={TODAY}
        selectedDate={null}
        occurrenceState={EMPTY_OCCURRENCES}
      />,
    );

    expect(screen.getByText("この月の予定はありません")).toBeInTheDocument();
    // Issue #1036: the former add-schedule action is replaced by guidance.
    expect(
      screen.getByText(PERSONAL_SCHEDULE_GOOGLE_CALENDAR_GUIDANCE_JA),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /予定を追加/ }),
    ).not.toBeInTheDocument();
  });

  it("renders the occurrence block's own error panel", () => {
    render(
      <CalendarView
        month={MONTH}
        today={TODAY}
        selectedDate={null}
        occurrenceState={{ variant: "error" }}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "参加予定を読み込めませんでした",
    );
  });

  it("renders the unavailable variant distinctly from error", () => {
    render(
      <CalendarView
        month={MONTH}
        today={TODAY}
        selectedDate={null}
        occurrenceState={{ variant: "unavailable" }}
      />,
    );

    expect(screen.getByText("参加予定を確認できません")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("groups a populated occurrence under its own date in month agenda view", () => {
    render(
      <CalendarView
        month={MONTH}
        today={TODAY}
        selectedDate={null}
        occurrenceState={{
          variant: "populated",
          data: occurrenceIndex("2026-03-15"),
        }}
      />,
    );

    expect(screen.getByText("テスト公演")).toBeInTheDocument();
    expect(screen.getByText("3月15日(日)")).toBeInTheDocument();
    expect(
      screen.getByRole("link", {
        name: /2026年3月15日.*参加する公演回1件/,
      }),
    ).toBeInTheDocument();
  });

  it("keeps a selected-day filtered empty contextual when another day has data", () => {
    render(
      <CalendarView
        month={MONTH}
        today={TODAY}
        selectedDate={tokyoCalendarDateSchema.parse("2026-03-16")}
        occurrenceState={{
          variant: "populated",
          data: occurrenceIndex("2026-03-15"),
        }}
      />,
    );

    expect(screen.getByText("この日の予定はありません")).toBeInTheDocument();
    expect(
      screen.getByText(PERSONAL_SCHEDULE_GOOGLE_CALENDAR_GUIDANCE_JA),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /予定を追加/ }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("テスト公演")).not.toBeInTheDocument();
  });

  it("keeps a month-scoped filtered empty contextual when adjacent grid days have data", () => {
    render(
      <CalendarView
        month={MONTH}
        today={TODAY}
        selectedDate={null}
        occurrenceState={{
          variant: "populated",
          data: occurrenceIndex("2026-04-01"),
        }}
      />,
    );

    expect(screen.getByText("この月の予定はありません")).toBeInTheDocument();
    expect(
      screen.getByText(PERSONAL_SCHEDULE_GOOGLE_CALENDAR_GUIDANCE_JA),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /予定を追加/ }),
    ).not.toBeInTheDocument();
  });

  it("uses aria-current only for today and avoids incomplete grid roles", () => {
    render(
      <CalendarView
        month={MONTH}
        today={TODAY}
        selectedDate={tokyoCalendarDateSchema.parse("2026-03-15")}
        occurrenceState={{
          variant: "populated",
          data: occurrenceIndex("2026-03-15"),
        }}
      />,
    );

    expect(
      screen.getByRole("link", { name: /2026年3月5日、今日/ }),
    ).toHaveAttribute("aria-current", "date");
    expect(
      screen.getByRole("link", { name: /2026年3月15日/ }),
    ).not.toHaveAttribute("aria-current");
    expect(screen.queryByRole("grid")).not.toBeInTheDocument();
  });

  it("keeps holiday and today cues together while selected styling remains separate", () => {
    render(
      <CalendarView
        month={MONTH}
        today={tokyoCalendarDateSchema.parse("2026-03-20")}
        selectedDate={tokyoCalendarDateSchema.parse("2026-03-20")}
        occurrenceState={EMPTY_OCCURRENCES}
      />,
    );

    const holiday = screen.getByRole("link", {
      name: /2026年3月20日、今日、祝日/,
    });
    expect(holiday).toHaveAttribute("aria-current", "date");
    expect(holiday.className).toContain("border-primary");
    expect(holiday.querySelector("span")?.className).toContain("font-semibold");
  });

  it("shows a month-level holiday coverage notice without per-cell unknown glyphs", () => {
    render(
      <CalendarView
        month={{ year: 2030, month: 1 }}
        today={tokyoCalendarDateSchema.parse("2030-01-01")}
        selectedDate={null}
        occurrenceState={EMPTY_OCCURRENCES}
      />,
    );

    expect(screen.getByRole("note")).toHaveTextContent(
      "この月の一部の日付は祝日データの公表範囲外です",
    );
    expect(screen.queryByText("?")).not.toBeInTheDocument();
  });

  it("renders selected-day occurrence details with their canonical fields", () => {
    render(
      <CalendarView
        month={MONTH}
        today={TODAY}
        selectedDate={tokyoCalendarDateSchema.parse("2026-03-15")}
        occurrenceState={{
          variant: "populated",
          data: occurrenceIndex("2026-03-15", {
            eventCanceledAt: "2026-02-01T00:00:00.000Z",
            venue: "東京会場",
          }),
        }}
      />,
    );

    expect(screen.getByText("19:00〜21:00")).toBeInTheDocument();
    expect(screen.getByText("テスト公演")).toBeInTheDocument();
    expect(screen.getByText("東京会場")).toBeInTheDocument();
    expect(
      screen.getByText("参加する", { selector: '[data-slot="badge"]' }),
    ).toBeInTheDocument();
    expect(screen.getByText("中止")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /テスト公演/ })).toHaveAttribute(
      "href",
      "/catalog/events/22222222-2222-4222-8222-222222222222?month=2026-03&date=2026-03-15&occurrence=33333333-3333-4333-8333-333333333333",
    );
  });

  it("shows Google Calendar guidance instead of a selected-day add action when the day is empty", () => {
    render(
      <CalendarView
        month={MONTH}
        today={TODAY}
        selectedDate={tokyoCalendarDateSchema.parse("2026-03-16")}
        occurrenceState={EMPTY_OCCURRENCES}
      />,
    );

    expect(
      screen.getByText(PERSONAL_SCHEDULE_GOOGLE_CALENDAR_GUIDANCE_JA),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /予定を追加/ }),
    ).not.toBeInTheDocument();
  });
});
