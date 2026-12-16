import { describe, expect, it } from "vitest";
import {
  instantSchema,
  occurrenceSchema,
  ticketOpportunityIdSchema,
  ticketOpportunityMilestoneIdSchema,
  ticketOpportunityMilestoneSchema,
  tokyoCalendarDateSchema,
} from "@stage-tracker/domain";
import {
  ticketDeadlineBadgeDisplay,
  ticketDeadlineCountdown,
  ticketPersonalStateBadgeDisplay,
  ticketStubDisplay,
  ticketStubKindTimeLabel,
  ticketTargetScopeLabel,
} from "./ticket-display";

const NOW = instantSchema.parse("2026-01-01T00:00:00Z");
const OPPORTUNITY_ID = ticketOpportunityIdSchema.parse(
  "11111111-1111-4111-8111-111111111111",
);
const MILESTONE_ID = ticketOpportunityMilestoneIdSchema.parse(
  "22222222-2222-4222-8222-222222222222",
);
const TODAY = tokyoCalendarDateSchema.parse("2026-03-10");

function deadline(dateValue: string) {
  return ticketOpportunityMilestoneSchema.parse({
    id: MILESTONE_ID,
    opportunityId: OPPORTUNITY_ID,
    milestoneType: "application_close",
    temporalPrecision: "date",
    dateValue,
    createdAt: NOW,
    updatedAt: NOW,
  });
}

function row(dateValue: string) {
  return {
    milestone: deadline(dateValue),
    myState: "planned" as const,
    isPostFinalRetainedHistory: false,
    isEffectivelyCanceled: false,
  };
}

describe("ticketDeadlineBadgeDisplay", () => {
  it("distinguishes today, urgent, and later in-window deadlines", () => {
    expect(ticketDeadlineBadgeDisplay(row("2026-03-10"), TODAY)).toEqual({
      variant: "deadline",
      label: "本日締切",
    });
    expect(ticketDeadlineBadgeDisplay(row("2026-03-13"), TODAY)).toEqual({
      variant: "deadline",
      label: "残り3日",
    });
    expect(ticketDeadlineBadgeDisplay(row("2026-03-14"), TODAY)).toEqual({
      variant: "outline",
      label: "残り4日",
    });
  });

  it("does not imply urgency outside the planned active deadline case", () => {
    expect(
      ticketDeadlineBadgeDisplay(
        { ...row("2026-03-11"), myState: "applied" },
        TODAY,
      ),
    ).toBeNull();
    expect(
      ticketDeadlineBadgeDisplay(
        { ...row("2026-03-11"), isEffectivelyCanceled: true },
        TODAY,
      ),
    ).toBeNull();
    expect(ticketDeadlineBadgeDisplay(row("2026-03-24"), TODAY)).toBeNull();
  });

  it("keeps deadline day arithmetic correct across the 0099 to 0100 year boundary", () => {
    const today = tokyoCalendarDateSchema.parse("0099-12-31");
    expect(ticketDeadlineBadgeDisplay(row("0100-01-01"), today)).toEqual({
      variant: "deadline",
      label: "残り1日",
    });
  });
});

describe("ticketStubDisplay", () => {
  it("keeps the remaining-days basis identical to ticketDeadlineBadgeDisplay at every boundary", () => {
    // -1 (past), 0 (today), 1, 3 (last urgent), 4 (first later), 13 (last in
    // window), 14 (outside) and non-planned / canceled / post-final rows.
    const cases = [
      row("2026-03-09"),
      row("2026-03-10"),
      row("2026-03-11"),
      row("2026-03-13"),
      row("2026-03-14"),
      row("2026-03-23"),
      row("2026-03-24"),
      { ...row("2026-03-11"), myState: "applied" as const },
      { ...row("2026-03-11"), myState: null },
      { ...row("2026-03-11"), isEffectivelyCanceled: true },
      { ...row("2026-03-11"), isPostFinalRetainedHistory: true },
    ];
    for (const input of cases) {
      const badge = ticketDeadlineBadgeDisplay(input, TODAY);
      const countdown = ticketDeadlineCountdown(input, TODAY);
      const stub = ticketStubDisplay(input, TODAY);
      expect(countdown === null).toBe(badge === null);
      if (countdown === null || badge === null) {
        expect(["date", "terminal"]).toContain(stub.state);
        continue;
      }
      if (countdown.kind === "today") {
        expect(badge.label).toBe("本日締切");
        expect(stub).toEqual({ state: "today", deadlineTime: null });
        continue;
      }
      expect(badge.label).toBe(`残り${String(countdown.days)}日`);
      expect(stub).toMatchObject({
        state: badge.variant === "deadline" ? "soon" : "later",
        days: countdown.days,
      });
    }
  });

  it("maps the state table: 3日以内 is soon, それより先 is later", () => {
    expect(ticketStubDisplay(row("2026-03-13"), TODAY)).toEqual({
      state: "soon",
      days: 3,
      date: "2026-03-13",
    });
    expect(ticketStubDisplay(row("2026-03-14"), TODAY)).toEqual({
      state: "later",
      days: 4,
      date: "2026-03-14",
    });
    expect(ticketStubDisplay(row("2026-03-24"), TODAY)).toEqual({
      state: "date",
      date: "2026-03-24",
    });
  });

  it("puts the deadline time of a same-day datetime deadline in the stub", () => {
    const milestone = ticketOpportunityMilestoneSchema.parse({
      id: MILESTONE_ID,
      opportunityId: OPPORTUNITY_ID,
      milestoneType: "application_close",
      temporalPrecision: "datetime",
      at: "2026-03-10T14:59:00Z",
      createdAt: NOW,
      updatedAt: NOW,
    });
    const input = { ...row("2026-03-10"), milestone };
    const stub = ticketStubDisplay(input, TODAY);
    expect(stub).toEqual({ state: "today", deadlineTime: "23:59" });
    expect(ticketStubKindTimeLabel(milestone, stub)).toBeNull();
    const later = ticketStubDisplay(
      input,
      tokyoCalendarDateSchema.parse("2026-03-08"),
    );
    expect(ticketStubKindTimeLabel(milestone, later)).toBe("23:59");
  });

  it("never fabricates a kind-line time for a date-precision milestone", () => {
    const input = row("2026-03-13");
    expect(
      ticketStubKindTimeLabel(input.milestone, ticketStubDisplay(input, TODAY)),
    ).toBeNull();
  });

  it("prioritizes 中止 over 受付終了, and labels retained non-close rows 過去", () => {
    expect(
      ticketStubDisplay(
        {
          ...row("2026-03-11"),
          isEffectivelyCanceled: true,
          isPostFinalRetainedHistory: true,
        },
        TODAY,
      ),
    ).toEqual({ state: "terminal", label: "中止", date: "2026-03-11" });
    expect(
      ticketStubDisplay(
        { ...row("2026-03-09"), isPostFinalRetainedHistory: true },
        TODAY,
      ),
    ).toEqual({ state: "terminal", label: "受付終了", date: "2026-03-09" });
    const saleStart = ticketOpportunityMilestoneSchema.parse({
      id: MILESTONE_ID,
      opportunityId: OPPORTUNITY_ID,
      milestoneType: "sale_start",
      temporalPrecision: "date",
      dateValue: "2026-03-09",
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(
      ticketStubDisplay(
        {
          ...row("2026-03-09"),
          milestone: saleStart,
          isPostFinalRetainedHistory: true,
        },
        TODAY,
      ),
    ).toEqual({ state: "terminal", label: "過去", date: "2026-03-09" });
  });
});

describe("ticketPersonalStateBadgeDisplay", () => {
  it("keeps Home and Tickets personal-state labels on one mapping", () => {
    expect(ticketPersonalStateBadgeDisplay(null, true)).toEqual({
      variant: "outline",
      label: "不明",
    });
    expect(ticketPersonalStateBadgeDisplay("planned", false)).toEqual({
      variant: "subtle",
      label: "自分：申込予定",
    });
    expect(ticketPersonalStateBadgeDisplay("applied", false)).toEqual({
      variant: "done",
      label: "自分：申込済み",
    });
    expect(ticketPersonalStateBadgeDisplay(null, false)).toBeNull();
  });
});

describe("ticketTargetScopeLabel", () => {
  it("keeps event-wide and selected occurrence scopes distinct", () => {
    const occurrence = occurrenceSchema.parse({
      id: "33333333-3333-4333-8333-333333333333",
      eventId: "44444444-4444-4444-8444-444444444444",
      doorsAt: null,
      startsAt: "2026-03-15T10:00:00Z",
      endsAt: "2026-03-15T12:00:00Z",
      canceledAt: null,
      createdAt: NOW,
      updatedAt: NOW,
    });

    expect(ticketTargetScopeLabel("event_wide", [])).toBe("公演全体");
    expect(
      ticketTargetScopeLabel("selected_occurrences", [occurrence]),
    ).toContain("対象公演回: 3月15日(日) 19:00〜21:00");
  });
});
