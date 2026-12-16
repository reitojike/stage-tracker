import {
  eventSchema,
  occurrenceSchema,
  instantToTokyoCalendarDate,
  participationSchema,
  tokyoCalendarDateSchema,
  userIdSchema,
  type TokyoCalendarDate,
} from "@stage-tracker/domain";
import { describe, expect, it } from "vitest";
import { calendarDayRole } from "@/app/_lib/calendar-day-role";
import type { CalendarOccurrenceItem, TokyoDateIndex } from "./calendar-loader";
import {
  buildMyCalendarMonthViewModel,
  selectCalendarOccurrenceItems,
} from "./calendar-view-model";

const USER_ID = userIdSchema.parse("11111111-1111-4111-8111-111111111111");
const DATE = (value: string): TokyoCalendarDate =>
  tokyoCalendarDateSchema.parse(value);

function occurrenceItem({
  id = "33333333-3333-4333-8333-333333333333",
  date = "2026-03-05",
  status = "attending",
  eventCanceledAt = null,
  occurrenceCanceledAt = null,
}: {
  readonly id?: string;
  readonly date?: string;
  readonly status?: "attending" | "considering";
  readonly eventCanceledAt?: string | null;
  readonly occurrenceCanceledAt?: string | null;
} = {}): CalendarOccurrenceItem {
  return {
    participation: participationSchema.parse({
      id: `66666666-6666-4666-8666-${id.slice(-12)}`,
      occurrenceId: id,
      userId: USER_ID,
      status,
      visibility: "private",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    }),
    occurrence: occurrenceSchema.parse({
      id,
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
      ownerId: USER_ID,
      title: "テスト公演",
      venue: "テスト会場",
      sourceUrl: null,
      memo: null,
      startsOn: "2026-03-01",
      endsOn: "2026-03-31",
      canceledAt: eventCanceledAt,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    }),
  };
}

function occurrenceIndex(
  items: readonly CalendarOccurrenceItem[],
): TokyoDateIndex<CalendarOccurrenceItem> {
  const byDate = new Map<TokyoCalendarDate, CalendarOccurrenceItem[]>();
  for (const item of items) {
    const date = instantToTokyoCalendarDate(item.occurrence.startsAt);
    const bucket = byDate.get(date);
    if (bucket === undefined) {
      byDate.set(date, [item]);
    } else {
      bucket.push(item);
    }
  }
  return { items, byDate };
}

const EMPTY_OCCURRENCE_INDEX: TokyoDateIndex<CalendarOccurrenceItem> = {
  items: [],
  byDate: new Map(),
};

function dayAt(
  month: { readonly year: number; readonly month: number },
  date: string,
  occurrences: readonly CalendarOccurrenceItem[] = [],
) {
  const viewModel = buildMyCalendarMonthViewModel(
    month,
    occurrenceIndex(occurrences),
  );
  return viewModel.weeks
    .flatMap((week) => week.days)
    .find((day) => day.date === date);
}

describe("My Calendar marker projection", () => {
  it.each([
    ["active attending occurrence", "filled", [occurrenceItem()]],
    [
      "considering occurrence only",
      "outline",
      [occurrenceItem({ status: "considering" })],
    ],
    [
      "attending and considering occurrences",
      "filled",
      [
        occurrenceItem({ id: "33333333-3333-4333-8333-333333333333" }),
        occurrenceItem({
          id: "44444444-4444-4444-8444-444444444444",
          status: "considering",
        }),
      ],
    ],
  ])("uses %s -> %s", (_caseName, expected, items) => {
    expect(dayAt({ year: 2026, month: 3 }, "2026-03-05", items)?.dot).toBe(
      expected,
    );
  });

  it("excludes event-level and occurrence-level canceled occurrences from dots and counts", () => {
    const items = [
      occurrenceItem({
        id: "33333333-3333-4333-8333-333333333333",
        eventCanceledAt: "2026-02-01T00:00:00.000Z",
      }),
      occurrenceItem({
        id: "44444444-4444-4444-8444-444444444444",
        status: "considering",
        occurrenceCanceledAt: "2026-02-01T00:00:00.000Z",
      }),
    ];
    const day = dayAt({ year: 2026, month: 3 }, "2026-03-05", items);
    expect(day).toMatchObject({
      dot: "none",
      attendingCount: 0,
      consideringCount: 0,
    });
  });

  it("keeps canceled occurrences available to selected-day detail selection", () => {
    const canceled = occurrenceItem({
      eventCanceledAt: "2026-02-01T00:00:00.000Z",
    });
    expect(
      selectCalendarOccurrenceItems(
        occurrenceIndex([canceled]),
        DATE("2026-03-05"),
      ),
    ).toEqual([canceled]);
  });
});

describe("My Calendar calendar-day roles", () => {
  it("distinguishes Saturday, Sunday, holiday, and holiday-over-Saturday", () => {
    expect(calendarDayRole(DATE("2026-03-21"))).toBe("saturday");
    expect(calendarDayRole(DATE("2026-03-22"))).toBe("sunday");
    expect(calendarDayRole(DATE("2026-03-20"))).toBe("holiday");
    // 1955-01-01 is both a Saturday and a snapshot-backed holiday.
    expect(calendarDayRole(DATE("1955-01-01"))).toBe("holiday");
  });

  it("uses a month-level notice when the holiday snapshot does not cover the month", () => {
    expect(
      buildMyCalendarMonthViewModel(
        { year: 2030, month: 1 },
        EMPTY_OCCURRENCE_INDEX,
      ).hasUnconfirmedHolidayCoverage,
    ).toBe(true);
    expect(
      buildMyCalendarMonthViewModel(
        { year: 2026, month: 3 },
        EMPTY_OCCURRENCE_INDEX,
      ).hasUnconfirmedHolidayCoverage,
    ).toBe(false);
  });
});
