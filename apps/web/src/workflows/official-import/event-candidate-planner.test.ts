import { describe, expect, it, vi } from "vitest";
import type { EventAcquisitionDraft } from "./acquisition";
import { deriveOfficialImportCandidateReviewStatus } from "./candidate-review";
import {
  createEventCandidatePlanner,
  type CatalogEventMatch,
  type EventAlignmentResult,
} from "./event-candidate-planner";
import { getOfficialSource } from "./source-registry";

const source = getOfficialSource("event.cynhn.calendar");
if (source === null) throw new Error("test source missing");
const kabukiSource = getOfficialSource("event.kabuki-bito.schedule");
if (kabukiSource === null) throw new Error("test Kabuki source missing");
const takarazukaSource = getOfficialSource("event.takarazuka.revue");
if (takarazukaSource === null)
  throw new Error("test Takarazuka source missing");

function draft(
  overrides: Partial<EventAcquisitionDraft["proposal"]> = {},
): EventAcquisitionDraft {
  return {
    candidateKind: "event",
    canonicalUrl: "https://cynhn.com/contents/123",
    officialExternalId: "123",
    observedAt: "2026-09-22T00:00:00.000Z",
    contentHash: "a".repeat(64),
    proposal: {
      sourceKey: "skiyaki:cynhn.com:123",
      title: "Group A presents SPECIAL LIVE",
      venue: "Spotify O-WEST",
      sourceUrl: "https://cynhn.com/contents/123",
      startsOn: "2026-10-10",
      endsOn: "2026-10-10",
      occurrences: [{ startsAt: "2026-10-10T18:00:00+09:00" }],
      ...overrides,
    },
  };
}

function event(overrides: Partial<CatalogEventMatch> = {}): CatalogEventMatch {
  return {
    id: "event-1",
    sourceKey: "skiyaki:group-b.example:987",
    title: "Group B 10th Anniversary",
    venue: "Spotify O-WEST",
    sourceUrl: "https://group-b.example/events/987",
    memo: null,
    genreId: null,
    genreKey: null,
    startsOn: "2026-10-10",
    endsOn: "2026-10-10",
    occurrences: [
      { startsAt: "2026-10-10T18:00:00+09:00", doorsAt: null, endsAt: null },
    ],
    groups: [{ key: "group-b", displayName: "Group B" }],
    ...overrides,
  };
}

function setup(
  exact: CatalogEventMatch | null,
  potential: readonly CatalogEventMatch[],
  alignment: EventAlignmentResult = { status: "unavailable" },
  aliasKeys: readonly string[] = [],
) {
  const align = vi.fn(async () => alignment);
  const planner = createEventCandidatePlanner(
    {
      findExactBySourceKey: vi.fn(async () => exact),
      findById: vi.fn(async () => exact),
      findMergeAliasKeys: vi.fn(async () => aliasKeys),
      findPotentialMatches: vi.fn(async () => potential),
    },
    { align },
  );
  return { planner, align };
}

describe("Event candidate planning", () => {
  it("preserves four merged groups and clean title on representative refresh", async () => {
    const arcana = { key: "arcana-project", displayName: "ARCANA PROJECT" };
    const groups = [
      arcana,
      { key: "cynhn", displayName: "CYNHN" },
      { key: "meme-tokyo", displayName: "ミームトーキョー" },
      { key: "sayostay", displayName: "さよならステイチューン" },
    ];
    const existing = event({
      sourceKey: "skiyaki:arcana.example:legend",
      title: "良イ音シヲ！LEGEND SONGS 2026",
      venue: "KANDA SQUARE HALL",
      startsOn: "2026-12-29",
      endsOn: "2026-12-29",
      occurrences: [
        { startsAt: "2026-12-29T15:00:00+09:00", doorsAt: null, endsAt: null },
      ],
      groups,
    });
    const incoming = draft({
      sourceKey: "skiyaki:arcana.example:legend",
      title: "12/29(火)『良イ音シヲ！LEGEND SONGS 2026』出演決定！",
      venue: "KANDA SQUARE HALL",
      startsOn: "2026-12-29",
      endsOn: "2026-12-29",
      occurrences: [
        {
          startsAt: "2026-12-29T15:00:00+09:00",
          doorsAt: "2026-12-29T14:00:00+09:00",
        },
      ],
      groups: [arcana],
    });
    const { planner } = setup(existing, [], { status: "unavailable" }, [
      "skiyaki:cynhn.example:legend",
      "skiyaki:meme.example:legend",
      "bitfan:sayostay:legend",
    ]);
    const result = await planner.planEvent(source, incoming);
    expect(result.resolvedEventId).toBe(existing.id);
    expect(result.proposal?.groups).toEqual(groups);
    expect(result.proposal?.title).toBe(existing.title);
    expect(result.plan.groupsPlan?.changed).toBe(false);
    expect(result.plan.doorsAtFixes).toHaveLength(1);

    const ordinary = await setup(existing, []).planner.planEvent(
      source,
      incoming,
    );
    expect(ordinary.proposal?.groups ?? incoming.proposal.groups).toEqual([
      arcana,
    ]);
    expect(ordinary.plan.groupsPlan?.changed).toBe(true);
  });

  it("plans a classification-only update for an already imported Takarazuka Event", async () => {
    const existing = event({
      sourceKey: "takarazuka:2027:abunaideka:takarazuka",
      title: "『あぶない刑事』 『PURE LOVE!!』",
      venue: "宝塚大劇場",
      sourceUrl:
        "https://kageki.hankyu.co.jp/sp/revue/2027/abunaideka/index.html",
      startsOn: "2027-05-08",
      endsOn: "2027-06-20",
      occurrences: [],
      genreKey: null,
      groups: [],
    });
    const planned = await setup(existing, []).planner.planEvent(
      takarazukaSource,
      {
        ...draft(),
        proposal: {
          sourceKey: existing.sourceKey ?? "",
          title: existing.title,
          venue: existing.venue,
          sourceUrl: existing.sourceUrl,
          startsOn: existing.startsOn,
          endsOn: existing.endsOn,
          occurrences: [],
          genre: "takarazuka",
          groups: [{ key: "takarazuka-hoshi", displayName: "星組" }],
        },
      },
    );
    expect(planned.plan).toMatchObject({
      action: "unchanged",
      detailsChanged: false,
      genrePlan: { changed: true },
      groupsPlan: { changed: true },
    });
    expect(planned.proposal).toMatchObject({
      genre: "takarazuka",
      groups: [{ key: "takarazuka-hoshi", displayName: "星組" }],
    });
  });

  it("preserves curated Takarazuka details while planning published occurrences", async () => {
    const existing = event({
      sourceKey: "takarazuka:2027:thelondonway:takarazuka",
      title: "宙組公演 『The London Way』『Ivresse Vague』",
      venue: "宝塚大劇場",
      sourceUrl:
        "https://kageki.hankyu.co.jp/revue/2027/thelondonway/index.html",
      memo: "貸切公演についての手動確認メモ",
      startsOn: "2027-01-30",
      endsOn: "2027-03-14",
      occurrences: [],
    });
    const proposal = {
      ...draft().proposal,
      sourceKey: existing.sourceKey ?? "",
      title:
        "ミュージカル・タペストリー 『The London Way』 作・演出／正塚 晴彦",
      venue: "宝塚大劇場 (兵庫県)",
      sourceUrl:
        "https://kageki.hankyu.co.jp/sp/revue/2027/thelondonway/schedule_takarazuka.html",
      startsOn: existing.startsOn,
      endsOn: existing.endsOn,
      occurrences: [{ startsAt: "2027-01-30T13:00:00+09:00" }],
    };
    const planned = await setup(existing, []).planner.planEvent(
      takarazukaSource,
      { ...draft(), proposal },
    );
    expect(planned.plan).toMatchObject({
      action: "update",
      detailsChanged: false,
      newOccurrences: [expect.any(Object)],
    });
    expect(planned.proposal).toMatchObject({
      title: existing.title,
      venue: existing.venue,
      sourceUrl: existing.sourceUrl,
      memo: existing.memo,
    });
  });

  it("does not turn an unpublished day schedule into a destructive Event update", async () => {
    const existing = event({
      sourceKey: "takarazuka:2026:ponoichizoku:takarazuka",
      title: "雪組公演 ミュージカル・ゴシック『ポーの一族』",
      venue: "宝塚大劇場",
      sourceUrl:
        "https://kageki.hankyu.co.jp/revue/2026/ponoichizoku/index.html",
      memo: "既存の公演回についての確認メモ",
      startsOn: "2026-07-11",
      endsOn: "2026-08-23",
    });
    const planned = await setup(existing, []).planner.planEvent(
      takarazukaSource,
      {
        ...draft(),
        proposal: {
          ...draft().proposal,
          sourceKey: existing.sourceKey ?? "",
          title: "『ポーの一族』",
          venue: existing.venue,
          sourceUrl: existing.sourceUrl,
          startsOn: existing.startsOn,
          endsOn: existing.endsOn,
          occurrences: [],
        },
      },
    );
    expect(planned.plan).toMatchObject({
      action: "unchanged",
      detailsChanged: false,
      newOccurrences: [],
      keptOccurrences: 1,
    });
    expect(planned.proposal?.memo).toBe(existing.memo);
  });

  it("never calls Jev on an exact official source identity", async () => {
    const { planner, align } = setup(
      event({ sourceKey: "skiyaki:cynhn.com:123" }),
      [],
    );
    const result = await planner.planEvent(source, draft());
    expect(result.deterministicMatchStatus).toBe("matched");
    expect(result.resolvedEventId).toBe("event-1");
    expect(result.semanticMatchStatus).toBe("not_used");
    expect(align).not.toHaveBeenCalled();
  });

  it("changes the fingerprint when material current Event facts drift", async () => {
    const current = event({ sourceKey: "skiyaki:cynhn.com:123" });
    const before = await setup(current, []).planner.planEvent(source, draft());
    const after = await setup(
      event({ ...current, memo: "operator changed this after review" }),
      [],
    ).planner.planEvent(source, draft());

    expect(after.plan.action).toBe(before.plan.action);
    expect(after.planFingerprint).not.toBe(before.planFingerprint);
  });

  it("surfaces every P1 Event write category in the review plan", async () => {
    const result = await setup(
      event({ sourceKey: "skiyaki:cynhn.com:123" }),
      [],
    ).planner.planEvent(
      source,
      draft({
        sourceUrl: "https://cynhn.com/contents/changed",
        memo: "new memo",
        genre: "idol",
        groups: [{ key: "cynhn", displayName: "CYNHN" }],
        occurrences: [
          {
            startsAt: "2026-10-10T18:00:00+09:00",
            doorsAt: "2026-10-10T17:30:00+09:00",
            endsAt: "2026-10-10T20:00:00+09:00",
          },
        ],
      }),
    );

    expect(result.plan).toMatchObject({
      action: "update",
      detailsChanged: true,
      endsAtFixes: [expect.any(Object)],
      doorsAtFixes: [expect.any(Object)],
      genrePlan: { changed: true },
      groupsPlan: { changed: true },
    });
  });

  it("proposes a reviewed end-time correction when the published timetable replaces an earlier estimate", async () => {
    const current = event({
      sourceKey: "skiyaki:cynhn.com:123",
      occurrences: [
        {
          startsAt: "2026-10-10T18:00:00+09:00",
          doorsAt: null,
          endsAt: "2026-10-10T20:35:00+09:00",
        },
      ],
    });
    const result = await setup(current, []).planner.planEvent(
      source,
      draft({
        occurrences: [
          {
            startsAt: "2026-10-10T18:00:00+09:00",
            endsAt: "2026-10-10T20:49:00+09:00",
          },
        ],
      }),
    );
    expect(result.plan.endsAtFixes).toEqual([
      expect.objectContaining({
        from: "2026-10-10T20:35:00+09:00",
        endsAt: "2026-10-10T20:49:00+09:00",
      }),
    ]);
  });

  it("holds a Kabuki play when a previously published end disappears", async () => {
    const sourceKey = "kabuki-bito:kabukiza:play:985";
    const current = event({
      sourceKey,
      occurrences: [
        {
          startsAt: "2026-10-10T18:00:00+09:00",
          doorsAt: null,
          endsAt: "2026-10-10T20:35:00+09:00",
        },
      ],
    });
    const proposal = draft({
      sourceKey,
      occurrences: [{ startsAt: "2026-10-10T18:00:00+09:00", endsAt: null }],
    });
    const result = await setup(current, []).planner.planEvent(
      kabukiSource,
      proposal,
    );
    expect(result.holdReason).toBe("published_end_missing");
    expect(result.plan.endsAtFixes).toEqual([]);

    const withExactEnd = await setup(current, []).planner.planEvent(
      kabukiSource,
      draft({
        sourceKey,
        occurrences: [
          {
            startsAt: "2026-10-10T18:00:00+09:00",
            endsAt: "2026-10-10T20:49:00+09:00",
          },
        ],
      }),
    );
    expect(withExactEnd.holdReason).toBeUndefined();
    expect(withExactEnd.plan.endsAtFixes).toHaveLength(1);
    const otherSource = await setup(current, []).planner.planEvent(
      source,
      proposal,
    );
    expect(otherSource.holdReason).toBeUndefined();
    const otherOfficialEvent = event({
      ...current,
      sourceKey: "another-official:985",
    });
    const crossSource = await setup(null, [
      otherOfficialEvent,
    ]).planner.planEvent(kabukiSource, proposal);
    expect(crossSource.holdReason).toBeUndefined();
  });

  it("resolves differently titled multi-group official notices by unique time and venue", async () => {
    const { planner, align } = setup(null, [event()]);
    const result = await planner.planEvent(source, draft());
    expect(result.deterministicMatchStatus).toBe("matched");
    expect(result.resolvedEventId).toBe("event-1");
    expect(align).not.toHaveBeenCalled();
  });

  it("calls Jev only after deterministic evidence remains ambiguous", async () => {
    const evidence = {
      decisionKind: "event_alignment",
      version: "v1",
      provider: "jev",
      model: "test",
      choice: "event-2",
      confidence: 0.91,
      referencedCandidateIds: ["event-1", "event-2"],
      inputFingerprint: "b".repeat(64),
    };
    const { planner, align } = setup(
      null,
      [event(), event({ id: "event-2" })],
      { status: "matched", eventId: "event-2", confidence: 0.91, evidence },
    );
    const result = await planner.planEvent(source, draft());
    expect(align).toHaveBeenCalledOnce();
    expect(result.semanticMatchStatus).toBe("matched");
    expect(result.resolvedEventId).toBe("event-2");
  });

  it("blocks a possible manual duplicate even if semantic alignment claims a match", async () => {
    const evidence = {
      decisionKind: "event_alignment",
      version: "v1",
      provider: "jev",
      model: "test",
      choice: "manual-event",
      confidence: 0.99,
      inputFingerprint: "c".repeat(64),
    };
    const { planner } = setup(
      null,
      [event({ id: "manual-event", sourceKey: null })],
      {
        status: "matched",
        eventId: "manual-event",
        confidence: 0.99,
        evidence,
      },
    );
    const result = await planner.planEvent(source, draft());
    expect(result.deterministicMatchStatus).toBe("ambiguous");
    expect(result.resolvedEventId).toBeNull();
    expect(
      deriveOfficialImportCandidateReviewStatus({
        deterministicMatchStatus:
          result.deterministicMatchStatus ?? "unresolved",
        semanticMatchStatus: result.semanticMatchStatus ?? "not_used",
      }),
    ).toBe("blocked_for_identity_review");
  });

  it("fails closed when the semantic provider is unavailable", async () => {
    const { planner } = setup(null, [event(), event({ id: "event-2" })]);
    const result = await planner.planEvent(source, draft());
    expect(result.semanticMatchStatus).toBe("low_confidence");
    expect(result.resolvedEventId).toBeNull();
    expect(
      deriveOfficialImportCandidateReviewStatus({
        deterministicMatchStatus:
          result.deterministicMatchStatus ?? "unresolved",
        semanticMatchStatus: result.semanticMatchStatus ?? "not_used",
      }),
    ).toBe("blocked_for_identity_review");
  });

  it("preserves an explicit ambiguous semantic decision", async () => {
    const evidence = {
      decisionKind: "event_alignment",
      version: "v1",
      provider: "jev",
      model: "test",
      choice: "ambiguous",
      confidence: 0.9,
      inputFingerprint: "d".repeat(64),
    };
    const { planner } = setup(null, [event(), event({ id: "event-2" })], {
      status: "ambiguous",
      evidence,
    });
    const result = await planner.planEvent(source, draft());
    expect(result.semanticMatchStatus).toBe("ambiguous");
    expect(result.jevDecisionEvidence).toEqual(evidence);
  });
});

describe("cross-route merge of one multi-group performance (Issue #1166)", () => {
  const memeSource = getOfficialSource("event.meme-tokyo.calendar");
  const bitfanSource = getOfficialSource("event.sayostay.schedule");
  if (memeSource === null || bitfanSource === null)
    throw new Error("test merge sources missing");

  const LEGEND_TITLE = "良イ音シヲ！LEGEND SONGS 2026";
  const KSH = "KANDA SQUARE HALL";
  const AT_1500 = "2026-12-29T15:00:00+09:00";

  function legendDraft(
    proposal: EventAcquisitionDraft["proposal"],
  ): EventAcquisitionDraft {
    return { ...draft(), canonicalUrl: proposal.sourceUrl ?? "", proposal };
  }

  // 設計メモ §1 の確定実例（2026-12-29、4経路）。
  const routes = {
    meme: legendDraft({
      sourceKey: "skiyaki:memetokyo.jp:legend",
      title: "12/29(火)『良イ音シヲ！LEGEND SONGS 2026』 出演決定！",
      venue: null,
      sourceUrl: "https://memetokyo.jp/contents/legend",
      startsOn: "2026-12-29",
      endsOn: "2026-12-29",
      occurrences: [{ startsAt: AT_1500 }],
      groups: [{ key: "meme-tokyo", displayName: "ミームトーキョー" }],
    }),
    arcana: legendDraft({
      sourceKey: "skiyaki:arcana-project.jp:legend",
      title:
        "12/29(火)『良イ音シヲ！LEGEND SONGS 2026』天野ひかる・吉乃 桜出演決定！",
      venue: null,
      sourceUrl: "https://arcana-project.jp/contents/legend",
      startsOn: "2026-12-29",
      endsOn: "2026-12-29",
      occurrences: [{ startsAt: AT_1500 }],
      groups: [{ key: "arcana-project", displayName: "ARCANA PROJECT" }],
    }),
    cynhn: legendDraft({
      sourceKey: "skiyaki:cynhn.com:legend",
      title:
        "2026.12.29(火)『良イ音シヲ！LEGEND SONGS 2026』＠KANDA SQUARE HALLに出演いたします。",
      venue: KSH,
      sourceUrl: "https://cynhn.com/contents/legend",
      startsOn: "2026-12-29",
      endsOn: "2026-12-29",
      occurrences: [{ startsAt: AT_1500 }],
      groups: [{ key: "cynhn", displayName: "CYNHN" }],
    }),
    bitfan: legendDraft({
      sourceKey: "bitfan:sayostay:legend",
      title: LEGEND_TITLE,
      venue: KSH,
      sourceUrl: "https://sayonarastaytune.example/schedules/legend",
      startsOn: "2026-12-29",
      endsOn: "2026-12-29",
      occurrences: [],
      groups: [{ key: "sayostay", displayName: "さよならステイチューン" }],
    }),
  } as const;

  const bitfanEvent = event({
    id: "event-bitfan",
    sourceKey: "bitfan:sayostay:legend",
    title: LEGEND_TITLE,
    venue: KSH,
    sourceUrl: "https://sayonarastaytune.example/schedules/legend",
    memo: "bitfan memo",
    genreKey: "idol",
    startsOn: "2026-12-29",
    endsOn: "2026-12-29",
    occurrences: [],
    groups: [{ key: "sayostay", displayName: "さよならステイチューン" }],
  });

  function reviewStatus(result: {
    deterministicMatchStatus?:
      "unresolved" | "matched" | "unmatched" | "ambiguous";
    semanticMatchStatus?:
      "not_used" | "matched" | "unmatched" | "ambiguous" | "low_confidence";
  }) {
    return deriveOfficialImportCandidateReviewStatus({
      deterministicMatchStatus: result.deterministicMatchStatus ?? "unresolved",
      semanticMatchStatus: result.semanticMatchStatus ?? "not_used",
    });
  }

  function startsAtOf(occurrences: readonly unknown[] | undefined): string[] {
    return (occurrences ?? []).flatMap((occurrence) =>
      typeof occurrence === "object" &&
      occurrence !== null &&
      "startsAt" in occurrence &&
      typeof occurrence.startsAt === "string"
        ? [occurrence.startsAt]
        : [],
    );
  }

  const jevEvidence = {
    decisionKind: "event_alignment",
    version: "v1",
    provider: "jev",
    model: "test",
    choice: "event-bitfan",
    confidence: 0.93,
    referencedCandidateIds: ["event-bitfan"],
    inputFingerprint: "e".repeat(64),
  };

  it("K3: a notice without venue reaches semantic matching against an Event without occurrences", async () => {
    const { planner, align } = setup(null, [bitfanEvent]);
    const result = await planner.planEvent(memeSource, routes.meme);
    expect(align).toHaveBeenCalledOnce();
    expect(result.deterministicMatchStatus).toBe("unresolved");
    expect(result.semanticMatchStatus).toBe("low_confidence");
    expect(result.resolvedEventId).toBeNull();
    expect(reviewStatus(result)).toBe("blocked_for_identity_review");
  });

  it("K3: arcana's notice with performer names after the core is also a candidate", async () => {
    const { planner, align } = setup(null, [bitfanEvent]);
    await planner.planEvent(memeSource, routes.arcana);
    expect(align).toHaveBeenCalledWith(routes.arcana, [bitfanEvent]);
  });

  it("LLM matched only proposes the merge target and previews the merged result", async () => {
    const { planner } = setup(null, [bitfanEvent], {
      status: "matched",
      eventId: "event-bitfan",
      confidence: 0.93,
      evidence: jevEvidence,
    });
    const result = await planner.planEvent(memeSource, routes.meme);
    expect(result.semanticMatchStatus).toBe("matched");
    expect(result.deterministicMatchStatus).toBe("unresolved");
    expect(result.resolvedEventId).toBe("event-bitfan");
    expect(result.jevDecisionEvidence).toEqual(jevEvidence);
    expect(reviewStatus(result)).toBe("blocked_for_identity_review");
    expect(result.proposal).toMatchObject({
      sourceKey: "skiyaki:memetokyo.jp:legend",
      title: LEGEND_TITLE,
      venue: KSH,
      groups: [
        { key: "sayostay", displayName: "さよならステイチューン" },
        { key: "meme-tokyo", displayName: "ミームトーキョー" },
      ],
    });
  });

  it("K2: core title + same day + same venue proposes the target but never auto-resolves", async () => {
    const { planner, align } = setup(null, [bitfanEvent]);
    const result = await planner.planEvent(memeSource, routes.cynhn);
    expect(align).toHaveBeenCalledOnce();
    expect(result.deterministicMatchStatus).toBe("unresolved");
    expect(result.semanticMatchStatus).toBe("low_confidence");
    expect(result.resolvedEventId).toBe("event-bitfan");
    expect(reviewStatus(result)).toBe("blocked_for_identity_review");
  });

  it("K2: a non-unique core title + venue match proposes no target", async () => {
    const { planner } = setup(null, [
      bitfanEvent,
      event({ ...bitfanEvent, id: "event-other", sourceKey: "tribe:x:1" }),
    ]);
    const result = await planner.planEvent(memeSource, routes.cynhn);
    expect(result.resolvedEventId).toBeNull();
    expect(reviewStatus(result)).toBe("blocked_for_identity_review");
  });

  it("K2 does not override an explicit semantic no_match", async () => {
    const { planner } = setup(null, [bitfanEvent], {
      status: "unmatched",
      evidence: { ...jevEvidence, choice: "no_match" },
    });
    const result = await planner.planEvent(memeSource, routes.cynhn);
    expect(result.semanticMatchStatus).toBe("unmatched");
    expect(result.resolvedEventId).toBeNull();
  });

  it("K4 stays automatic and applies the merge field rules", async () => {
    const cynhnEvent = event({
      id: "event-cynhn",
      sourceKey: "skiyaki:cynhn.com:legend",
      title: routes.cynhn.proposal.title,
      venue: KSH,
      sourceUrl: "https://cynhn.com/contents/legend",
      memo: "cynhn memo",
      genreKey: "idol",
      startsOn: "2026-12-29",
      endsOn: "2026-12-29",
      occurrences: [{ startsAt: AT_1500, doorsAt: null, endsAt: null }],
      groups: [{ key: "cynhn", displayName: "CYNHN" }],
    });
    const bitfanWithTime = legendDraft({
      ...routes.bitfan.proposal,
      occurrences: [{ startsAt: AT_1500 }],
      genre: "music",
    });
    const { planner, align } = setup(null, [cynhnEvent]);
    const result = await planner.planEvent(bitfanSource, bitfanWithTime);
    expect(align).not.toHaveBeenCalled();
    expect(result.deterministicMatchStatus).toBe("matched");
    expect(result.resolvedEventId).toBe("event-cynhn");
    expect(reviewStatus(result)).toBe("pending");
    // Schedule-route title replaces the notice title; groups are a union;
    // the target's genre, source URL and memo are kept.
    expect(result.proposal?.title).toBe(LEGEND_TITLE);
    expect(result.proposal?.groups).toEqual([
      { key: "cynhn", displayName: "CYNHN" },
      { key: "sayostay", displayName: "さよならステイチューン" },
    ]);
    expect(result.proposal).not.toHaveProperty("genre");
    expect(result.plan).toMatchObject({
      action: "update",
      detailsChanged: true,
      genrePlan: { changed: false },
      groupsPlan: { changed: true },
    });
  });

  it("alias (K1): a confirmed merge resolves deterministically to the target", async () => {
    const { planner, align } = setup(bitfanEvent, []);
    const result = await planner.planEvent(memeSource, routes.meme);
    expect(align).not.toHaveBeenCalled();
    expect(result.deterministicMatchStatus).toBe("matched");
    expect(result.semanticMatchStatus).toBe("not_used");
    expect(result.resolvedEventId).toBe("event-bitfan");
    expect(reviewStatus(result)).toBe("pending");
    expect(result.proposal).toMatchObject({
      sourceKey: "skiyaki:memetokyo.jp:legend",
      // The notice title is not adopted; the target keeps its title.
      title: LEGEND_TITLE,
      // The target's venue fills the notice's missing venue.
      venue: KSH,
      // Source URL stays the route's own (allow-listed); the import core keeps
      // the target's source URL and memo at write time.
      sourceUrl: "https://memetokyo.jp/contents/legend",
      groups: [
        { key: "sayostay", displayName: "さよならステイチューン" },
        { key: "meme-tokyo", displayName: "ミームトーキョー" },
      ],
    });
    expect(result.plan).toMatchObject({
      action: "update",
      detailsChanged: false,
      rangeChanged: false,
      newOccurrences: [{ startsAt: AT_1500 }],
      genrePlan: { changed: false },
      groupsPlan: { changed: true },
    });
  });

  it("alias (K1): re-planning the stored merged proposal is stable", async () => {
    const { planner } = setup(bitfanEvent, []);
    const first = await planner.planEvent(memeSource, routes.meme);
    const replanned = await planner.planEvent(memeSource, {
      ...routes.meme,
      proposal: first.proposal ?? routes.meme.proposal,
    });
    expect(replanned.proposal).toEqual(first.proposal);
    expect(replanned.planFingerprint).toBe(first.planFingerprint);
  });

  describe("re-import after an existing-Event merge (stage 4)", () => {
    // The notice Event that has the occurrence is the merge target and holds
    // the union of the merged groups. The schedule route's own Event was
    // canceled, and its source key resolves to the target through an alias.
    const mergedNoticeTarget = event({
      id: "event-arcana",
      sourceKey: "skiyaki:arcana-project.jp:legend",
      title: routes.arcana.proposal.title,
      venue: KSH,
      sourceUrl: "https://arcana-project.jp/contents/legend",
      memo: "arcana memo",
      genreKey: "idol",
      startsOn: "2026-12-29",
      endsOn: "2026-12-29",
      occurrences: [{ startsAt: AT_1500, doorsAt: null, endsAt: null }],
      groups: [
        { key: "arcana-project", displayName: "ARCANA PROJECT" },
        { key: "cynhn", displayName: "CYNHN" },
        { key: "meme-tokyo", displayName: "ミームトーキョー" },
        { key: "sayostay", displayName: "さよならステイチューン" },
      ],
    });

    it("plans the schedule route as a cross-route update with its title and the group union", async () => {
      const { planner, align } = setup(mergedNoticeTarget, []);
      const result = await planner.planEvent(bitfanSource, routes.bitfan);
      expect(align).not.toHaveBeenCalled();
      expect(result.deterministicMatchStatus).toBe("matched");
      expect(result.semanticMatchStatus).toBe("not_used");
      expect(result.resolvedEventId).toBe("event-arcana");
      expect(reviewStatus(result)).toBe("pending");
      expect(result.proposal).toMatchObject({
        sourceKey: "bitfan:sayostay:legend",
        // The schedule route's title replaces the notice announcement title.
        title: LEGEND_TITLE,
        venue: KSH,
        // Groups merged into the target are kept; nothing is removed.
        groups: mergedNoticeTarget.groups,
      });
      expect(result.proposal).not.toHaveProperty("genre");
      expect(result.plan).toMatchObject({
        action: "update",
        detailsChanged: true,
        rangeChanged: false,
        genrePlan: { changed: false },
        groupsPlan: { changed: false },
      });
    });

    it("plans another notice route as a cross-route update that keeps the target title", async () => {
      const { planner } = setup(mergedNoticeTarget, []);
      const result = await planner.planEvent(memeSource, {
        ...routes.meme,
        proposal: {
          ...routes.meme.proposal,
          groups: [
            { key: "meme-tokyo", displayName: "ミームトーキョー" },
            { key: "new-unit", displayName: "New Unit" },
          ],
        },
      });
      expect(result.deterministicMatchStatus).toBe("matched");
      expect(result.resolvedEventId).toBe("event-arcana");
      expect(result.proposal?.title).toBe(routes.arcana.proposal.title);
      expect(result.proposal?.groups).toEqual([
        ...mergedNoticeTarget.groups,
        { key: "new-unit", displayName: "New Unit" },
      ]);
      expect(result.plan).toMatchObject({ groupsPlan: { changed: true } });
    });
  });

  it("all four routes end on one Event with every group (sequential union)", async () => {
    let target = bitfanEvent;
    for (const route of [routes.meme, routes.arcana, routes.cynhn]) {
      const { planner } = setup(target, []);
      const result = await planner.planEvent(memeSource, route);
      expect(result.resolvedEventId).toBe("event-bitfan");
      target = {
        ...target,
        title: result.proposal?.title ?? target.title,
        venue: result.proposal?.venue ?? target.venue,
        occurrences: [
          ...target.occurrences,
          ...startsAtOf(result.plan.newOccurrences).map((startsAt) => ({
            startsAt,
            doorsAt: null,
            endsAt: null,
          })),
        ],
        groups: (result.proposal?.groups ?? []).map((group) => ({
          key: group.key,
          displayName: group.displayName,
        })),
      };
    }
    expect(target.title).toBe(LEGEND_TITLE);
    expect(target.venue).toBe(KSH);
    expect(target.occurrences.map((occurrence) => occurrence.startsAt)).toEqual(
      [AT_1500],
    );
    expect(target.groups.map((group) => group.displayName)).toEqual([
      "さよならステイチューン",
      "ミームトーキョー",
      "ARCANA PROJECT",
      "CYNHN",
    ]);
  });

  it("title priority: a schedule route replaces a notice title, an equal route keeps the target", async () => {
    const noticeTarget = event({
      ...bitfanEvent,
      id: "event-meme",
      sourceKey: "skiyaki:memetokyo.jp:legend",
      title: routes.meme.proposal.title,
    });
    const fromSchedule = await setup(noticeTarget, []).planner.planEvent(
      bitfanSource,
      routes.bitfan,
    );
    expect(fromSchedule.proposal?.title).toBe(LEGEND_TITLE);

    const scheduleTarget = event({
      ...bitfanEvent,
      id: "event-tribe",
      sourceKey: "tribe:chumtoto.example:9",
      title: "LEGEND SONGS 2026（tribe表記）",
    });
    const fromEqual = await setup(scheduleTarget, []).planner.planEvent(
      bitfanSource,
      routes.bitfan,
    );
    expect(fromEqual.proposal?.title).toBe("LEGEND SONGS 2026（tribe表記）");
  });

  it("merge keeps the union of Event ranges", async () => {
    const longer = event({
      ...bitfanEvent,
      startsOn: "2026-12-28",
      endsOn: "2026-12-30",
    });
    const result = await setup(longer, []).planner.planEvent(
      memeSource,
      routes.meme,
    );
    expect(result.proposal).toMatchObject({
      startsOn: "2026-12-28",
      endsOn: "2026-12-30",
    });
    expect(result.plan.rangeChanged).toBe(false);
  });

  it("same-route updates still replace groups (current semantics)", async () => {
    const sameRoute = event({
      ...bitfanEvent,
      groups: [
        { key: "sayostay", displayName: "さよならステイチューン" },
        { key: "old-guest", displayName: "Old Guest" },
      ],
    });
    const result = await setup(sameRoute, []).planner.planEvent(
      bitfanSource,
      routes.bitfan,
    );
    expect(result.proposal).toBeUndefined();
    expect(result.plan.groupsPlan).toEqual({ changed: true });
  });

  it("clearly different start times on the same day are not merge candidates", async () => {
    const evening = event({
      ...bitfanEvent,
      occurrences: [
        {
          startsAt: "2026-12-29T18:00:00+09:00",
          doorsAt: null,
          endsAt: null,
        },
      ],
      venue: null,
    });
    const { planner, align } = setup(null, [evening]);
    const result = await planner.planEvent(memeSource, routes.meme);
    expect(align).not.toHaveBeenCalled();
    expect(result.deterministicMatchStatus).toBe("unmatched");
  });

  it("explicitly different venues are not merge candidates", async () => {
    const elsewhere = event({ ...bitfanEvent, venue: "Zepp Shinjuku" });
    const { planner, align } = setup(null, [elsewhere]);
    const result = await planner.planEvent(memeSource, routes.cynhn);
    expect(align).not.toHaveBeenCalled();
    expect(result.deterministicMatchStatus).toBe("unmatched");
  });

  it("a different start date is not a core-title candidate", async () => {
    const nextDay = event({
      ...bitfanEvent,
      startsOn: "2026-12-30",
      endsOn: "2026-12-30",
    });
    const { planner, align } = setup(null, [nextDay]);
    const result = await planner.planEvent(memeSource, routes.meme);
    expect(align).not.toHaveBeenCalled();
    expect(result.deterministicMatchStatus).toBe("unmatched");
  });

  it("a manual Event with the same core title keeps the manual-duplicate guard", async () => {
    const manual = event({ ...bitfanEvent, id: "manual", sourceKey: null });
    const { planner } = setup(null, [manual], {
      status: "matched",
      eventId: "manual",
      confidence: 0.99,
      evidence: { ...jevEvidence, choice: "manual" },
    });
    const result = await planner.planEvent(memeSource, routes.cynhn);
    expect(result.deterministicMatchStatus).toBe("ambiguous");
    expect(result.resolvedEventId).toBeNull();
    expect(reviewStatus(result)).toBe("blocked_for_identity_review");
  });
});
