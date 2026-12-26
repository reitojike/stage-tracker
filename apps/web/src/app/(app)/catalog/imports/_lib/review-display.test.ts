import { describe, expect, it } from "vitest";
import type { OfficialImportReviewCandidate } from "@/lib/data/reads/official-import-review-types";
import {
  canBulkApprove,
  candidateKindDisplay,
  candidateRowMeta,
  candidateRowName,
  candidateRowNote,
  distinctStartTimes,
  eventClassificationLabel,
  formatProposalPeriod,
} from "./review-display";

const eventCandidate: OfficialImportReviewCandidate = {
  id: "11111111-1111-4111-8111-111111111111",
  kind: "event",
  sourceId: "event.takarazuka.revue",
  canonicalUrl: "https://example.test/revue",
  observedAt: "2026-12-14T01:00:00.000Z",
  officialExternalId: null,
  recoveryReviewRequired: false,
  recoveryHoldRunId: null,
  reviewStatus: "pending",
  applyStatus: "not_started",
  applyFailureClassification: null,
  runId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  applyLeaseExpiresAt: null,
  proposal: {
    kind: "event",
    sourceKey: "takarazuka:snow",
    title: "雪組『潮騒のワルツ』",
    venue: "東京宝塚劇場",
    memo: null,
    sourceUrl: null,
    startsOn: "2027-02-06",
    endsOn: "2027-03-15",
    occurrences: [
      { doorsAt: null, startsAt: "2027-02-06T06:30:00.000Z", endsAt: null },
      { doorsAt: null, startsAt: "2027-02-07T02:00:00.000Z", endsAt: null },
      { doorsAt: null, startsAt: "2027-02-07T06:30:00.000Z", endsAt: null },
      { doorsAt: null, startsAt: "2027-02-08T09:30:00.000Z", endsAt: null },
    ],
    genre: "takarazuka",
    groups: [{ key: "snow", displayName: "雪組" }],
  },
  currentEvent: null,
  currentTicketOpportunity: null,
  plan: { action: "create", hasChanges: true, changes: [] },
  evidence: {},
  match: {
    deterministicStatus: "unmatched",
    semanticStatus: "not_used",
    jev: null,
  },
  blockedReason: null,
};

const ticketCandidate: OfficialImportReviewCandidate = {
  ...eventCandidate,
  kind: "ticket_opportunity",
  proposal: {
    kind: "ticket_opportunity",
    eventSourceKey: "takarazuka:flower",
    sourceKey: "takarazuka:flower:general",
    displayName: "一般前売",
    sourceUrl: null,
    memo: null,
    targetScope: "event_wide",
    targetOccurrences: [],
    milestones: [],
  },
  currentEvent: {
    id: "22222222-2222-4222-8222-222222222222",
    sourceKey: "takarazuka:flower",
    title: "花組『春の灯』",
    venue: null,
    memo: null,
    sourceUrl: null,
    startsOn: "2027-01-01",
    endsOn: "2027-02-01",
    occurrences: [],
  },
};

describe("candidate row display", () => {
  it("names a new Event with its classification and occurrence count", () => {
    expect(candidateKindDisplay(eventCandidate)).toEqual({
      label: "新しいイベント",
      tone: "subtle",
    });
    expect(candidateRowMeta(eventCandidate)).toBe("宝塚・雪組・公演回 4回");
    expect(candidateRowName(eventCandidate)).toEqual({
      text: "雪組『潮騒のワルツ』",
      performance: true,
    });
    expect(candidateRowNote(eventCandidate)).toBeNull();
  });

  it("shows a single-day Event by its date and an unknown genre key as-is", () => {
    const single = {
      ...eventCandidate,
      plan: { action: "update" as const, hasChanges: true, changes: [] },
      proposal: {
        ...eventCandidate.proposal,
        kind: "event" as const,
        title: "新春ライブ",
        startsOn: "2027-01-11",
        endsOn: "2027-01-11",
        occurrences: [],
        genre: "musical",
        groups: [],
        sourceKey: "x",
        venue: null,
        memo: null,
        sourceUrl: null,
      },
    } satisfies OfficialImportReviewCandidate;
    expect(candidateKindDisplay(single)).toEqual({
      label: "イベント",
      tone: "outline",
    });
    expect(candidateRowMeta(single)).toBe("musical・1/11");
  });

  it("names a ticket candidate by its target Event and the change", () => {
    expect(candidateKindDisplay(ticketCandidate)).toEqual({
      label: "チケット受付",
      tone: "outline",
    });
    expect(candidateRowMeta(ticketCandidate)).toBe("一般前売を追加");
    expect(candidateRowName(ticketCandidate)).toEqual({
      text: "花組『春の灯』",
      performance: true,
    });
    expect(
      candidateRowName({ ...ticketCandidate, currentEvent: null }),
    ).toEqual({ text: "一般前売", performance: false });
  });

  it("gives the reason a candidate cannot be approved, else the apply state", () => {
    expect(
      candidateRowNote({
        ...eventCandidate,
        reviewStatus: "blocked_for_identity_review",
        blockedReason: "同じイベントか判定できません",
      }),
    ).toBe("同じイベントか判定できません");
    expect(
      candidateRowNote({
        ...eventCandidate,
        reviewStatus: "approved",
        applyStatus: "failed",
        applyFailureClassification: "unexpected",
      }),
    ).toBe("反映失敗");
  });
});

describe("candidate sheet summary", () => {
  it("formats the period and the distinct start times", () => {
    expect(formatProposalPeriod("2027-02-06", "2027-03-15")).toBe(
      "2027年2月6日〜3月15日",
    );
    expect(formatProposalPeriod("2026-12-20", "2027-01-05")).toBe(
      "2026年12月20日〜2027年1月5日",
    );
    expect(formatProposalPeriod("2027-01-11", "2027-01-11")).toBe(
      "2027年1月11日",
    );
    if (eventCandidate.proposal.kind !== "event") throw new Error("event");
    expect(distinctStartTimes(eventCandidate.proposal.occurrences)).toEqual([
      "11:00",
      "15:30",
      "18:30",
    ]);
    expect(eventClassificationLabel(eventCandidate.proposal)).toBe(
      "宝塚・雪組",
    );
  });
});

it("keeps annotations, end times, recovery and unresolved identities out of bulk approval", () => {
  if (eventCandidate.proposal.kind !== "event")
    throw new Error("event fixture");
  const safe = { ...eventCandidate, sourceId: "event.test" };
  expect(canBulkApprove(safe)).toBe(true);
  expect(canBulkApprove(eventCandidate)).toBe(false);
  expect(canBulkApprove({ ...safe, recoveryReviewRequired: true })).toBe(false);
  expect(
    canBulkApprove({
      ...safe,
      match: { ...safe.match, deterministicStatus: "unresolved" },
    }),
  ).toBe(false);
  expect(canBulkApprove({ ...safe, evidence: { rowLabel: "★10:00" } })).toBe(
    false,
  );
  expect(
    canBulkApprove({
      ...safe,
      proposal: { ...eventCandidate.proposal, memo: "公式日程に注記あり" },
    }),
  ).toBe(false);
  expect(
    canBulkApprove({
      ...safe,
      proposal: {
        ...eventCandidate.proposal,
        occurrences: [
          {
            doorsAt: null,
            startsAt: "2027-02-06T06:30:00Z",
            endsAt: "2027-02-06T08:30:00Z",
          },
        ],
      },
    }),
  ).toBe(false);
});
