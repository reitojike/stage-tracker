import { describe, expect, it } from "vitest";
import {
  eventIdSchema,
  instantSchema,
  ticketOpportunityIdSchema,
  ticketOpportunityMilestoneIdSchema,
  ticketOpportunityMilestoneSchema,
  ticketOpportunitySchema,
  type TicketOpportunityMilestone,
} from "@stage-tracker/domain";
import type { TicketOpportunityDetail } from "@/lib/data";
import { resolveScreenNow } from "@/app/_lib/now";
import { buildEventTicketItems } from "./eventTickets";

const EVENT_ID = eventIdSchema.parse("11111111-1111-4111-8111-111111111111");
const NOW = resolveScreenNow(Date.parse("2026-12-20T03:00:00Z")); // 2026-12-20 12:00 JST

function makeDetail(options: {
  readonly id: string;
  readonly displayName: string;
  readonly milestones?: readonly TicketOpportunityMilestone[];
  readonly isEffectivelyCanceled?: boolean;
  readonly officialUrl?: string | null;
  readonly createdAt?: string;
}): TicketOpportunityDetail {
  const id = ticketOpportunityIdSchema.parse(options.id);
  const createdAt = instantSchema.parse(
    options.createdAt ?? "2026-10-01T00:00:00Z",
  );
  const opportunity = ticketOpportunitySchema.parse({
    id,
    eventId: EVENT_ID,
    targetScope: "event_wide",
    displayName: options.displayName,
    sourceKey: `key-${options.id}`,
    sourceUrl: options.officialUrl ?? null,
    memo: null,
    createdAt,
    updatedAt: createdAt,
  });

  return {
    opportunityWithTargets: {
      opportunity,
      targetOccurrenceIds: [],
    },
    milestones: options.milestones ?? [],
    cancellationScope: {
      eventCanceled: options.isEffectivelyCanceled ?? false,
      targetScope: "event_wide",
      resolvedTargetOccurrences: [],
      targetOccurrenceIdCount: 0,
    },
    isEffectivelyCanceled: options.isEffectivelyCanceled ?? false,
    eventTitle: "宝塚公演",
    eventVenue: "宝塚大劇場",
    officialUrl: options.officialUrl ?? null,
    targetOccurrences: [],
    freshness: {
      createdAt,
      contentChangedAt: null,
      sourceCheck: null,
    },
  };
}

function makeMilestone(
  opportunityId: string,
  id: string,
  rest:
    | {
        readonly milestoneType: TicketOpportunityMilestone["milestoneType"];
        readonly temporalPrecision: "date";
        readonly dateValue: string;
      }
    | {
        readonly milestoneType: TicketOpportunityMilestone["milestoneType"];
        readonly temporalPrecision: "datetime";
        readonly at: string;
      }
    | {
        readonly milestoneType: TicketOpportunityMilestone["milestoneType"];
        readonly temporalPrecision: "window";
        readonly startsAt: string;
        readonly endsAt: string;
      },
): TicketOpportunityMilestone {
  return ticketOpportunityMilestoneSchema.parse({
    id: ticketOpportunityMilestoneIdSchema.parse(id),
    opportunityId: ticketOpportunityIdSchema.parse(opportunityId),
    createdAt: "2026-10-01T00:00:00Z",
    updatedAt: "2026-10-01T00:00:00Z",
    ...rest,
  });
}

describe("buildEventTicketItems", () => {
  it("orders active upcoming opportunities before past, canceled, and unscheduled ones", () => {
    const pastId = "22222222-2222-4222-8222-222222222201";
    const soonId = "22222222-2222-4222-8222-222222222202";
    const laterId = "22222222-2222-4222-8222-222222222203";
    const zeroId = "22222222-2222-4222-8222-222222222204";

    const items = buildEventTicketItems(
      [
        makeDetail({
          id: zeroId,
          displayName: "日程未定先行",
          milestones: [],
        }),
        makeDetail({
          id: pastId,
          displayName: "友の会 1次抽選",
          milestones: [
            makeMilestone(pastId, "33333333-3333-4333-8333-333333333301", {
              milestoneType: "application_close",
              temporalPrecision: "date",
              dateValue: "2026-12-01",
            }),
          ],
        }),
        makeDetail({
          id: laterId,
          displayName: "一般前売",
          milestones: [
            makeMilestone(laterId, "33333333-3333-4333-8333-333333333302", {
              milestoneType: "sale_start",
              temporalPrecision: "datetime",
              at: "2027-01-10T01:00:00Z",
            }),
          ],
        }),
        makeDetail({
          id: soonId,
          displayName: "友の会 2次抽選",
          officialUrl: "https://ticket.example.test/second",
          milestones: [
            makeMilestone(soonId, "33333333-3333-4333-8333-333333333303", {
              milestoneType: "application_open",
              temporalPrecision: "datetime",
              at: "2026-12-18T01:00:00Z",
            }),
            makeMilestone(soonId, "33333333-3333-4333-8333-333333333304", {
              milestoneType: "application_close",
              temporalPrecision: "datetime",
              at: "2026-12-22T14:59:00Z",
            }),
          ],
        }),
      ],
      NOW,
    );

    expect(items.map((item) => item.displayName)).toEqual([
      "友の会 2次抽選",
      "一般前売",
      "友の会 1次抽選",
      "日程未定先行",
    ]);

    expect(items[0]).toMatchObject({
      href: `/tickets?opportunity=${soonId}`,
      officialUrl: "https://ticket.example.test/second",
      officialHost: "ticket.example.test",
      statusBadge: { variant: "deadline", label: "残り2日" },
    });
    expect(items[0]?.keyMilestones.map((m) => m.milestoneType)).toEqual([
      "application_close",
    ]);

    expect(items[2]?.statusBadge).toEqual({
      variant: "terminal",
      label: "受付終了",
    });
    expect(items[3]?.keyMilestones).toEqual([]);
    expect(items[3]?.statusBadge).toBeNull();
  });

  it("prioritizes effective cancellation over ended status and drops non-renderable official URLs", () => {
    const canceledId = "22222222-2222-4222-8222-222222222210";
    const items = buildEventTicketItems(
      [
        makeDetail({
          id: canceledId,
          displayName: "中止公演先行",
          isEffectivelyCanceled: true,
          officialUrl: "javascript:alert(1)",
          milestones: [
            makeMilestone(canceledId, "33333333-3333-4333-8333-333333333310", {
              milestoneType: "application_close",
              temporalPrecision: "date",
              dateValue: "2026-12-01",
            }),
          ],
        }),
      ],
      NOW,
    );

    expect(items[0]?.statusBadge).toEqual({
      variant: "terminal",
      label: "中止",
    });
    expect(items[0]?.officialUrl).toBeNull();
    expect(items[0]?.officialHost).toBeNull();
  });
});
