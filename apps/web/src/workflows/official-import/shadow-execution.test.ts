import type { EventDurableCandidate } from "@stage-tracker/official-import/durable-candidate";
import { createBitfanSchedulesAdapter } from "./adapters/bitfan-schedules";
import {
  runOfficialImportShadowSource,
  runTrialShadowSource,
} from "./steps/run-shadow-source";
import { describe, expect, it, vi } from "vitest";
import {
  ProviderUnavailableFailure,
  SourceFetchFailure,
  SourceParseFailure,
  type AcquisitionDraft,
  type OfficialImportCandidatePlanner,
  type OfficialSourceAdapter,
} from "./acquisition";
import {
  executeOfficialImportShadowRun,
  OFFICIAL_IMPORT_BUSY_RETRY_AFTER_MS,
  OfficialImportAttemptRetryError,
  type OfficialImportStagingRepository,
  type RunFailureClassification,
  type RunPreparation,
} from "./shadow-execution";
import { requireEnabledShadowSource } from "./source-registry";
import {
  deriveOfficialImportScheduledRetryRunId,
  deriveOfficialImportScheduledRunId,
} from "./run-identity";

const SENTINEL = "RAW_SENTINEL_MUST_NOT_PERSIST";
const RUN_ID = "00000000-0000-4000-8000-000000000001";
const ATTEMPT_TOKEN = "a".repeat(64);

function repositoryHarness() {
  const eventCandidates: EventDurableCandidate[] = [];
  let recordedFailure: RunFailureClassification | null = null;
  const commitCandidates = vi.fn<
    OfficialImportStagingRepository["commitCandidates"]
  >(async (_runId, _sourceId, _attemptToken, candidates) => {
    for (const candidate of candidates) {
      if (candidate.candidateKind === "event") eventCandidates.push(candidate);
    }
    return candidates.length;
  });
  const releaseRun = vi.fn<OfficialImportStagingRepository["releaseRun"]>(
    async () => "released",
  );
  const failRun = vi.fn<OfficialImportStagingRepository["failRun"]>(
    async (_runId, _sourceId, _attemptToken, classification) => {
      recordedFailure = classification;
      return "failed";
    },
  );
  const prepareRun = vi.fn<OfficialImportStagingRepository["prepareRun"]>(
    async () =>
      recordedFailure === null
        ? { status: "ready" }
        : {
            status: "failed",
            failureClassification: recordedFailure,
          },
  );
  const recordSourceChecks = vi.fn<
    OfficialImportStagingRepository["recordSourceChecks"]
  >(async (_runId, _sourceId, checks) => checks.length);
  const repository: OfficialImportStagingRepository = {
    prepareRun,
    commitCandidates,
    releaseRun,
    failRun,
    recordSourceChecks,
  };
  return {
    repository,
    eventCandidates,
    prepareRun,
    commitCandidates,
    releaseRun,
    failRun,
    recordSourceChecks,
  };
}

function deferredAcquisition() {
  let finish: () => void = () => {
    throw new Error("acquisition was not started");
  };
  let fail: (error: Error) => void = () => {
    throw new Error("acquisition was not started");
  };
  const promise = new Promise<readonly AcquisitionDraft[]>(
    (resolve, reject) => {
      finish = () => resolve([]);
      fail = reject;
    },
  );
  return {
    adapter: { acquire: () => promise },
    finish: () => finish(),
    fail: (error: Error) => fail(error),
  };
}

const unusedPlanner: OfficialImportCandidatePlanner = {
  async planEvent() {
    throw new Error("not used");
  },
  async planTicketOpportunity() {
    throw new Error("not used");
  },
};

describe("official import shadow execution", () => {
  it("logs only the source and allowlisted page when an unsupported format fails a run", async () => {
    const source = requireEnabledShadowSource("event.takarazuka.revue");
    const harness = repositoryHarness();
    const pageUrl =
      "https://kageki.hankyu.co.jp/sp/revue/2026/example/schedule_tokyo.html";
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const result = await executeOfficialImportShadowRun(
        RUN_ID,
        ATTEMPT_TOKEN,
        source,
        {
          async acquire() {
            throw new SourceParseFailure(pageUrl);
          },
        },
        {
          planEvent: vi.fn(),
          planTicketOpportunity: vi.fn(),
        },
        harness.repository,
      );

      expect(result).toMatchObject({
        status: "failed",
        failureClassification: "source_parse",
      });
      expect(errorLog).toHaveBeenCalledWith(
        "Official source page has unsupported format",
        { sourceId: source.id, canonicalUrl: pageUrl },
      );
    } finally {
      errorLog.mockRestore();
    }
  });

  it("stores the planner's curated Event details in the reviewed candidate", async () => {
    const source = requireEnabledShadowSource("event.takarazuka.revue");
    const sourceKey = "takarazuka:2027:thelondonway:takarazuka";
    const proposal = {
      sourceKey,
      title: "公式の長いタイトルとクレジット",
      venue: "宝塚大劇場",
      sourceUrl:
        "https://kageki.hankyu.co.jp/sp/revue/2027/thelondonway/index.html",
      startsOn: "2027-01-30",
      endsOn: "2027-03-14",
      occurrences: [],
    };
    const adapter: OfficialSourceAdapter = {
      async acquire() {
        return [
          {
            candidateKind: "event",
            canonicalUrl: proposal.sourceUrl,
            observedAt: "2026-09-27T00:00:00.000Z",
            contentHash: "a".repeat(64),
            proposal,
          },
        ];
      },
    };
    const planner: OfficialImportCandidatePlanner = {
      async planEvent() {
        return {
          proposal: {
            ...proposal,
            title: "既存の整えたタイトル",
            memo: "既存メモ",
          },
          planFingerprint: "b".repeat(64),
          plan: {
            action: "unchanged",
            detailsChanged: false,
            rangeChanged: false,
          },
        };
      },
      async planTicketOpportunity() {
        throw new Error("not used");
      },
    };
    const harness = repositoryHarness();
    await executeOfficialImportShadowRun(
      RUN_ID,
      ATTEMPT_TOKEN,
      source,
      adapter,
      planner,
      harness.repository,
    );
    expect(harness.eventCandidates[0]?.proposal).toMatchObject({
      title: "既存の整えたタイトル",
      memo: "既存メモ",
    });
  });

  it("refreshes the same attempt lease during slow acquisition", async () => {
    const source = requireEnabledShadowSource("event.kabuki-bito.schedule");
    const harness = repositoryHarness();
    const deferred = deferredAcquisition();
    const execution = executeOfficialImportShadowRun(
      RUN_ID,
      ATTEMPT_TOKEN,
      source,
      deferred.adapter,
      unusedPlanner,
      harness.repository,
      10,
    );
    await vi.waitFor(() =>
      expect(harness.prepareRun.mock.calls.length).toBeGreaterThanOrEqual(2),
    );
    deferred.finish();
    await expect(execution).resolves.toMatchObject({ status: "completed" });
  });

  it("does not publish candidates after losing a lease renewal", async () => {
    const source = requireEnabledShadowSource("event.kabuki-bito.schedule");
    const harness = repositoryHarness();
    harness.prepareRun
      .mockResolvedValueOnce({ status: "ready" })
      .mockResolvedValueOnce({ status: "busy" });
    const deferred = deferredAcquisition();
    const execution = executeOfficialImportShadowRun(
      RUN_ID,
      ATTEMPT_TOKEN,
      source,
      deferred.adapter,
      unusedPlanner,
      harness.repository,
      10,
    );
    await vi.waitFor(() =>
      expect(harness.prepareRun.mock.calls.length).toBeGreaterThanOrEqual(2),
    );
    deferred.finish();
    await expect(execution).rejects.toMatchObject({
      reason: "ownership_lost",
    });
    expect(harness.commitCandidates).not.toHaveBeenCalled();
    expect(harness.releaseRun).toHaveBeenCalledWith(
      RUN_ID,
      source.id,
      ATTEMPT_TOKEN,
    );
  });

  it("releases a still-owned lease and stops renewal after a transient heartbeat error", async () => {
    const source = requireEnabledShadowSource("event.kabuki-bito.schedule");
    const harness = repositoryHarness();
    harness.prepareRun
      .mockResolvedValueOnce({ status: "ready" })
      .mockRejectedValueOnce(new Error("temporary renewal failure"));
    const deferred = deferredAcquisition();
    const execution = executeOfficialImportShadowRun(
      RUN_ID,
      ATTEMPT_TOKEN,
      source,
      deferred.adapter,
      unusedPlanner,
      harness.repository,
      10,
    );
    await vi.waitFor(() =>
      expect(harness.prepareRun.mock.calls.length).toBeGreaterThanOrEqual(2),
    );
    deferred.finish();
    await expect(execution).rejects.toMatchObject({
      reason: "ownership_lost",
    });
    expect(harness.commitCandidates).not.toHaveBeenCalled();
    expect(harness.releaseRun).toHaveBeenCalledWith(
      RUN_ID,
      source.id,
      ATTEMPT_TOKEN,
    );
    const callsAfterRelease = harness.prepareRun.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(harness.prepareRun).toHaveBeenCalledTimes(callsAfterRelease);
  });

  it("drains an in-flight renewal before releasing a transient failure", async () => {
    const source = requireEnabledShadowSource("event.kabuki-bito.schedule");
    const harness = repositoryHarness();
    let finishRenewal: (result: RunPreparation) => void = () => {
      throw new Error("renewal was not started");
    };
    const renewal = new Promise<RunPreparation>((resolve) => {
      finishRenewal = resolve;
    });
    harness.prepareRun
      .mockResolvedValueOnce({ status: "ready" })
      .mockReturnValueOnce(renewal);
    const deferred = deferredAcquisition();
    const execution = executeOfficialImportShadowRun(
      RUN_ID,
      ATTEMPT_TOKEN,
      source,
      deferred.adapter,
      unusedPlanner,
      harness.repository,
      10,
    );
    await vi.waitFor(() =>
      expect(harness.prepareRun.mock.calls.length).toBeGreaterThanOrEqual(2),
    );
    deferred.fail(new SourceFetchFailure());
    await Promise.resolve();
    expect(harness.releaseRun).not.toHaveBeenCalled();
    finishRenewal({ status: "ready" });
    await expect(execution).rejects.toMatchObject({ reason: "source_fetch" });
    expect(harness.releaseRun).toHaveBeenCalledOnce();
    const callsAfterRelease = harness.prepareRun.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(harness.prepareRun).toHaveBeenCalledTimes(callsAfterRelease);
  });

  it("keeps synthetic raw acquisition data out of durable output and commit payload", async () => {
    const source = requireEnabledShadowSource("event.kabuki-bito.schedule");
    const adapter: OfficialSourceAdapter = {
      async acquire() {
        const rawHtml = `<html>${SENTINEL}</html>`;
        const proposal = {
          sourceKey: "kabuki:example-1",
          title: "Example Event",
          startsOn: "2026-10-01",
          endsOn: "2026-10-01",
          occurrences: [{ startsAt: "2026-10-01T13:00:00+09:00" }],
          raw_html: rawHtml,
          body: rawHtml,
          content: rawHtml,
        };
        const drafts: AcquisitionDraft[] = [
          {
            candidateKind: "event",
            canonicalUrl: "https://www.kabuki-bito.jp/schedule/example/",
            officialExternalId: "example-1",
            observedAt: "2026-09-22T00:00:00.000Z",
            contentHash: "a".repeat(64),
            proposal,
          },
        ];
        return drafts;
      },
    };
    const planner: OfficialImportCandidatePlanner = {
      async planEvent(_source, draft) {
        expect(JSON.stringify(draft)).not.toContain(SENTINEL);
        return {
          planFingerprint: "b".repeat(64),
          plan: {
            action: "create",
            detailsChanged: false,
            rangeChanged: false,
            newOccurrences: [{}],
          },
        };
      },
      async planTicketOpportunity() {
        throw new Error("not used");
      },
    };
    const harness = repositoryHarness();

    const result = await executeOfficialImportShadowRun(
      RUN_ID,
      ATTEMPT_TOKEN,
      source,
      adapter,
      planner,
      harness.repository,
    );

    expect(result).toEqual({
      status: "completed",
      runId: RUN_ID,
      sourceId: source.id,
      candidateCount: 1,
    });
    expect(JSON.stringify(result)).not.toContain(SENTINEL);
    expect(harness.eventCandidates).toHaveLength(1);
    expect(JSON.stringify(harness.eventCandidates[0])).not.toContain(SENTINEL);
    expect(harness.commitCandidates).toHaveBeenCalledOnce();
    expect(harness.failRun).not.toHaveBeenCalled();
  });

  it("commits an undated Takarazuka hold without creating a candidate", async () => {
    const source = requireEnabledShadowSource("event.takarazuka.revue");
    const held = {
      canonicalUrl:
        "https://kageki.hankyu.co.jp/sp/revue/2027/undated/index.html",
      officialExternalId: "2027:undated",
      title: "未定公演",
      startsOn: null,
      endsOn: null,
      reasonCode: "source_parse" as const,
    };
    const harness = repositoryHarness();
    const result = await executeOfficialImportShadowRun(
      RUN_ID,
      ATTEMPT_TOKEN,
      source,
      {
        async acquire(_source, reportHeldPage) {
          reportHeldPage?.(held);
          return [];
        },
      },
      unusedPlanner,
      harness.repository,
    );
    expect(result).toMatchObject({ status: "completed", candidateCount: 0 });
    expect(harness.commitCandidates).toHaveBeenCalledWith(
      RUN_ID,
      source.id,
      ATTEMPT_TOKEN,
      [],
      [held],
    );
  });

  it("commits verified candidates and a bounded held-page report together", async () => {
    const source = requireEnabledShadowSource("event.kabuki-bito.schedule");
    const held = {
      canonicalUrl: "https://www.kabuki-bito.jp/theaters/other/play/1000",
      officialExternalId: "1000",
      title: "保留公演",
      startsOn: "2026-10-01",
      endsOn: "2026-10-02",
      reasonCode: "source_parse" as const,
    };
    const adapter: OfficialSourceAdapter = {
      async acquire(_source, reportHeldPage) {
        reportHeldPage?.(held);
        return [
          {
            candidateKind: "event",
            canonicalUrl:
              "https://www.kabuki-bito.jp/theaters/kabukiza/play/986",
            officialExternalId: "986",
            observedAt: "2026-09-22T00:00:00.000Z",
            contentHash: "a".repeat(64),
            proposal: {
              sourceKey: "kabuki-bito:kabukiza:play:986",
              title: "確認済み公演",
              startsOn: "2026-10-01",
              endsOn: "2026-10-02",
              occurrences: [{ startsAt: "2026-10-01T11:00:00+09:00" }],
            },
          },
        ];
      },
    };
    const planner: OfficialImportCandidatePlanner = {
      async planEvent() {
        return {
          planFingerprint: "b".repeat(64),
          plan: {
            action: "create",
            detailsChanged: false,
            rangeChanged: false,
            newOccurrences: [{}],
          },
        };
      },
      async planTicketOpportunity() {
        throw new Error("not used");
      },
    };
    const harness = repositoryHarness();
    const result = await executeOfficialImportShadowRun(
      RUN_ID,
      ATTEMPT_TOKEN,
      source,
      adapter,
      planner,
      harness.repository,
    );
    expect(result).toMatchObject({ status: "completed", candidateCount: 1 });
    expect(harness.commitCandidates).toHaveBeenCalledWith(
      RUN_ID,
      source.id,
      ATTEMPT_TOKEN,
      [expect.objectContaining({ officialExternalId: "986" })],
      [held],
    );
  });

  it.each(["candidate and hold", "two candidates", "two holds"])(
    "rejects a Kabuki ID shared by %s on different work URLs before publication",
    async (collision) => {
      const source = requireEnabledShadowSource("event.kabuki-bito.schedule");
      const harness = repositoryHarness();
      const held = (theater: string) => ({
        canonicalUrl: `https://www.kabuki-bito.jp/theaters/${theater}/play/986`,
        officialExternalId: "986",
        title: "Held work",
        startsOn: "2026-10-01",
        endsOn: "2026-10-02",
        reasonCode: "source_parse" as const,
      });
      const draft = (theater: string) => ({
        candidateKind: "event" as const,
        canonicalUrl: `https://www.kabuki-bito.jp/theaters/${theater}/play/986`,
        officialExternalId: "986",
        observedAt: "2026-09-22T00:00:00.000Z",
        contentHash: "a".repeat(64),
        proposal: {
          sourceKey: `kabuki-bito:${theater}:play:986`,
          title: "Verified work",
          startsOn: "2026-10-01",
          endsOn: "2026-10-02",
          occurrences: [],
        },
      });
      const result = await executeOfficialImportShadowRun(
        RUN_ID,
        ATTEMPT_TOKEN,
        source,
        {
          async acquire(_source, reportHeldPage) {
            if (collision !== "two candidates") reportHeldPage?.(held("other"));
            if (collision === "two holds") {
              reportHeldPage?.(held("kyoto"));
              return [];
            }
            return collision === "two candidates"
              ? [draft("kabukiza"), draft("kyoto")]
              : [draft("kabukiza")];
          },
        },
        {
          async planEvent() {
            return {
              planFingerprint: "b".repeat(64),
              plan: {
                action: "create",
                detailsChanged: false,
                rangeChanged: false,
              },
            };
          },
          async planTicketOpportunity() {
            throw new Error("not used");
          },
        },
        harness.repository,
      );
      expect(result).toMatchObject({
        status: "failed",
        failureClassification: "validation",
      });
      expect(harness.commitCandidates).not.toHaveBeenCalled();
      expect(harness.eventCandidates).toHaveLength(0);
      expect(harness.releaseRun).not.toHaveBeenCalled();
    },
  );

  it("reports a vanished Kabuki end without staging an update for that play", async () => {
    const source = requireEnabledShadowSource("event.kabuki-bito.schedule");
    const harness = repositoryHarness();
    const url = "https://www.kabuki-bito.jp/theaters/kabukiza/play/985";
    const result = await executeOfficialImportShadowRun(
      RUN_ID,
      ATTEMPT_TOKEN,
      source,
      {
        async acquire() {
          return [
            {
              candidateKind: "event",
              canonicalUrl: url,
              officialExternalId: "985",
              observedAt: "2026-09-24T00:00:00.000Z",
              contentHash: "a".repeat(64),
              proposal: {
                sourceKey: "kabuki-bito:kabukiza:play:985",
                title: "歌舞伎座の公演",
                startsOn: "2026-10-01",
                endsOn: "2026-10-20",
                occurrences: [
                  { startsAt: "2026-10-01T11:00:00+09:00", endsAt: null },
                ],
              },
            },
          ];
        },
      },
      {
        async planEvent() {
          return {
            holdReason: "published_end_missing" as const,
            planFingerprint: "b".repeat(64),
            plan: {
              action: "unchanged" as const,
              detailsChanged: false,
              rangeChanged: false,
            },
          };
        },
        async planTicketOpportunity() {
          throw new Error("not used");
        },
      },
      harness.repository,
    );
    expect(result).toMatchObject({ status: "completed", candidateCount: 0 });
    expect(harness.commitCandidates).toHaveBeenCalledWith(
      RUN_ID,
      source.id,
      ATTEMPT_TOKEN,
      [],
      [
        {
          canonicalUrl: url,
          officialExternalId: "985",
          title: "歌舞伎座の公演",
          startsOn: "2026-10-01",
          endsOn: "2026-10-20",
          reasonCode: "published_end_missing",
        },
      ],
    );
    expect(harness.eventCandidates).toHaveLength(0);
  });

  it("does not commit a held page outside the source allowlist", async () => {
    const source = requireEnabledShadowSource("event.kabuki-bito.schedule");
    const harness = repositoryHarness();
    const result = await executeOfficialImportShadowRun(
      RUN_ID,
      ATTEMPT_TOKEN,
      source,
      {
        async acquire(_source, reportHeldPage) {
          reportHeldPage?.({
            canonicalUrl: "https://example.org/foreign",
            officialExternalId: "1000",
            title: "保留公演",
            startsOn: "2026-10-01",
            endsOn: "2026-10-02",
            reasonCode: "source_parse",
          });
          return [];
        },
      },
      unusedPlanner,
      harness.repository,
    );
    expect(result).toMatchObject({
      status: "failed",
      failureClassification: "validation",
    });
    expect(harness.commitCandidates).not.toHaveBeenCalled();
  });

  it("releases ownership and retries a transient fetch failure", async () => {
    const source = requireEnabledShadowSource("event.kabuki-bito.schedule");
    const harness = repositoryHarness();
    await expect(
      executeOfficialImportShadowRun(
        RUN_ID,
        ATTEMPT_TOKEN,
        source,
        {
          acquire() {
            throw new SourceFetchFailure();
          },
        },
        {
          planEvent: vi.fn(),
          planTicketOpportunity: vi.fn(),
        },
        harness.repository,
      ),
    ).rejects.toMatchObject({ reason: "source_fetch" });

    expect(harness.eventCandidates).toHaveLength(0);
    expect(harness.commitCandidates).not.toHaveBeenCalled();
    expect(harness.releaseRun).toHaveBeenCalledWith(
      RUN_ID,
      source.id,
      ATTEMPT_TOKEN,
    );
    expect(harness.failRun).not.toHaveBeenCalled();
  });

  it("releases ownership and retries an unavailable source provider", async () => {
    const source = requireEnabledShadowSource("event.kabuki-bito.schedule");
    const harness = repositoryHarness();

    await expect(
      executeOfficialImportShadowRun(
        RUN_ID,
        ATTEMPT_TOKEN,
        source,
        {
          acquire() {
            throw new ProviderUnavailableFailure();
          },
        },
        {
          planEvent: vi.fn(),
          planTicketOpportunity: vi.fn(),
        },
        harness.repository,
      ),
    ).rejects.toMatchObject({ reason: "provider_unavailable" });
    expect(harness.releaseRun).toHaveBeenCalledWith(
      RUN_ID,
      source.id,
      ATTEMPT_TOKEN,
    );
    expect(harness.failRun).not.toHaveBeenCalled();
  });

  it.each([
    ["source_fetch", () => new SourceFetchFailure()],
    ["provider_unavailable", () => new ProviderUnavailableFailure()],
  ] as const)(
    "records a %s failure as terminal on the final attempt instead of leaving the run running",
    async (classification, failure) => {
      const source = requireEnabledShadowSource("event.kabuki-bito.schedule");
      const harness = repositoryHarness();
      await expect(
        executeOfficialImportShadowRun(
          RUN_ID,
          ATTEMPT_TOKEN,
          source,
          {
            acquire() {
              throw failure();
            },
          },
          unusedPlanner,
          harness.repository,
          undefined,
          true,
        ),
      ).resolves.toMatchObject({
        status: "failed",
        failureClassification: classification,
        candidateCount: 0,
      });
      expect(harness.releaseRun).not.toHaveBeenCalled();
      expect(harness.commitCandidates).not.toHaveBeenCalled();
      expect(harness.failRun).toHaveBeenCalledWith(
        RUN_ID,
        source.id,
        ATTEMPT_TOKEN,
        classification,
        expect.objectContaining({
          phase: "acquisition",
          reason: classification,
        }),
      );
    },
  );

  it("rejects an arbitrary proposal source URL before staging", async () => {
    const source = requireEnabledShadowSource("event.kabuki-bito.schedule");
    const harness = repositoryHarness();
    const result = await executeOfficialImportShadowRun(
      RUN_ID,
      ATTEMPT_TOKEN,
      source,
      {
        async acquire() {
          return [
            {
              candidateKind: "event",
              canonicalUrl: source.canonicalUrl,
              observedAt: "2026-09-22T00:00:00.000Z",
              contentHash: "a".repeat(64),
              proposal: {
                sourceKey: "kabuki:example-1",
                title: "Example Event",
                sourceUrl: "https://attacker.example/source",
                startsOn: "2026-10-01",
                endsOn: "2026-10-01",
                occurrences: [],
              },
            },
          ];
        },
      },
      {
        async planEvent() {
          return {
            planFingerprint: "b".repeat(64),
            plan: {
              action: "create",
              detailsChanged: false,
              rangeChanged: false,
            },
          };
        },
        async planTicketOpportunity() {
          throw new Error("not used");
        },
      },
      harness.repository,
    );

    expect(result).toMatchObject({
      status: "failed",
      failureClassification: "validation",
    });
    expect(harness.failRun).toHaveBeenCalledWith(
      RUN_ID,
      source.id,
      ATTEMPT_TOKEN,
      "validation",
      expect.objectContaining({ phase: "planning", reason: "validation" }),
    );
    expect(harness.eventCandidates).toHaveLength(0);
  });

  it("validates the entire acquisition batch before one atomic staging call", async () => {
    const source = requireEnabledShadowSource("event.kabuki-bito.schedule");
    const harness = repositoryHarness();
    const result = await executeOfficialImportShadowRun(
      RUN_ID,
      ATTEMPT_TOKEN,
      source,
      {
        async acquire() {
          return [
            {
              candidateKind: "event" as const,
              canonicalUrl: "https://www.kabuki-bito.jp/schedule/valid-first/",
              observedAt: "2026-09-22T00:00:00.000Z",
              contentHash: "a".repeat(64),
              proposal: {
                sourceKey: "kabuki:valid-first",
                title: "Valid first draft",
                startsOn: "2026-10-01",
                endsOn: "2026-10-01",
                occurrences: [],
              },
            },
            {
              candidateKind: "event" as const,
              canonicalUrl: "https://attacker.example/invalid-second",
              observedAt: "2026-09-22T00:00:00.000Z",
              contentHash: "b".repeat(64),
              proposal: {
                sourceKey: "kabuki:invalid-second",
                title: "Invalid second draft",
                startsOn: "2026-10-02",
                endsOn: "2026-10-02",
                occurrences: [],
              },
            },
          ];
        },
      },
      {
        async planEvent() {
          return {
            planFingerprint: "c".repeat(64),
            plan: {
              action: "create",
              detailsChanged: false,
              rangeChanged: false,
            },
          };
        },
        async planTicketOpportunity() {
          throw new Error("not used");
        },
      },
      harness.repository,
    );

    expect(result).toMatchObject({
      status: "failed",
      failureClassification: "validation",
    });
    expect(harness.commitCandidates).not.toHaveBeenCalled();
    expect(harness.eventCandidates).toHaveLength(0);
    expect(harness.failRun).toHaveBeenCalledWith(
      RUN_ID,
      source.id,
      ATTEMPT_TOKEN,
      "validation",
      expect.objectContaining({ phase: "planning", reason: "validation" }),
    );
  });

  it("publishes the planner-resolved Event source key for Ticket candidates", async () => {
    const source = requireEnabledShadowSource("ticket.shochiku.schedule");
    const harness = repositoryHarness();
    const result = await executeOfficialImportShadowRun(
      RUN_ID,
      ATTEMPT_TOKEN,
      source,
      {
        async acquire() {
          return [
            {
              candidateKind: "ticket_opportunity",
              canonicalUrl:
                "https://www1.ticket-web-shochiku.com/t/info/sale_schedule_east.html",
              observedAt: "2026-09-22T00:00:00.000Z",
              contentHash: "a".repeat(64),
              eventReference: {
                title: "Example Event",
                venue: "Example Theater",
                startsOn: "2026-10-01",
                endsOn: "2026-10-02",
              },
              proposal: {
                eventSourceKey: "unresolved:example",
                sourceKey: "shochiku:example:general",
                displayName: "一般販売",
                targetScope: "event_wide",
                milestones: [],
              },
            },
          ];
        },
      },
      {
        async planEvent() {
          throw new Error("not used");
        },
        async planTicketOpportunity(_source, draft) {
          return {
            proposal: {
              ...draft.proposal,
              eventSourceKey: "kabuki-bito:example",
            },
            planFingerprint: "b".repeat(64),
            deterministicMatchStatus: "matched",
            semanticMatchStatus: "not_used",
            resolvedEventId: "event-1",
            plan: {
              action: "create",
              eventChanged: false,
              detailsChanged: false,
              occurrencesChanged: false,
              milestonesChanged: false,
            },
          };
        },
      },
      harness.repository,
    );

    expect(result.status).toBe("completed");
    const candidates = harness.commitCandidates.mock.calls[0]?.[3];
    expect(candidates?.[0]?.proposal).toMatchObject({
      eventSourceKey: "kabuki-bito:example",
    });
  });

  it("reuses a completed step-derived run without acquiring or restaging", async () => {
    const source = requireEnabledShadowSource("event.kabuki-bito.schedule");
    const harness = repositoryHarness();
    harness.repository.prepareRun = vi.fn<
      OfficialImportStagingRepository["prepareRun"]
    >(async () => ({ status: "completed", candidateCount: 2 }));
    const acquire = vi.fn<OfficialSourceAdapter["acquire"]>();

    const result = await executeOfficialImportShadowRun(
      RUN_ID,
      ATTEMPT_TOKEN,
      source,
      { acquire },
      {
        planEvent: vi.fn(),
        planTicketOpportunity: vi.fn(),
      },
      harness.repository,
    );

    expect(result).toEqual({
      status: "completed",
      runId: RUN_ID,
      sourceId: source.id,
      candidateCount: 2,
    });
    expect(acquire).not.toHaveBeenCalled();
    expect(harness.commitCandidates).not.toHaveBeenCalled();
  });

  it("backs off beyond the active lease when another attempt owns the run", async () => {
    const source = requireEnabledShadowSource("event.kabuki-bito.schedule");
    const harness = repositoryHarness();
    harness.repository.prepareRun = vi.fn<
      OfficialImportStagingRepository["prepareRun"]
    >(async () => ({ status: "busy" }));
    const acquire = vi.fn<OfficialSourceAdapter["acquire"]>();

    await expect(
      executeOfficialImportShadowRun(
        RUN_ID,
        ATTEMPT_TOKEN,
        source,
        { acquire },
        {
          planEvent: vi.fn(),
          planTicketOpportunity: vi.fn(),
        },
        harness.repository,
      ),
    ).rejects.toMatchObject({
      reason: "busy",
      retryAfterMs: OFFICIAL_IMPORT_BUSY_RETRY_AFTER_MS,
    });
    expect(acquire).not.toHaveBeenCalled();
    expect(harness.releaseRun).not.toHaveBeenCalled();
    expect(harness.failRun).not.toHaveBeenCalled();
  });

  it("does not overwrite a terminal result after losing attempt ownership", async () => {
    const source = requireEnabledShadowSource("event.kabuki-bito.schedule");
    const harness = repositoryHarness();
    harness.failRun.mockResolvedValueOnce("completed");

    await expect(
      executeOfficialImportShadowRun(
        RUN_ID,
        ATTEMPT_TOKEN,
        source,
        {
          async acquire() {
            return [
              {
                candidateKind: "event",
                canonicalUrl: source.canonicalUrl,
                observedAt: "2026-09-22T00:00:00.000Z",
                contentHash: "a".repeat(64),
                proposal: {
                  sourceKey: "kabuki:impossible-date",
                  title: "Impossible date",
                  startsOn: "2026-02-30",
                  endsOn: "2026-02-30",
                  occurrences: [],
                },
              },
            ];
          },
        },
        {
          planEvent: vi.fn(),
          planTicketOpportunity: vi.fn(),
        },
        harness.repository,
      ),
    ).rejects.toEqual(new OfficialImportAttemptRetryError("ownership_lost"));
  });

  it("returns the canonical failure recorded by the terminal owner", async () => {
    const source = requireEnabledShadowSource("event.kabuki-bito.schedule");
    const harness = repositoryHarness();
    harness.failRun.mockResolvedValueOnce("failed");
    harness.repository.prepareRun = vi
      .fn<OfficialImportStagingRepository["prepareRun"]>()
      .mockResolvedValueOnce({ status: "ready" })
      .mockResolvedValueOnce({
        status: "failed",
        failureClassification: "source_parse",
      });

    const result = await executeOfficialImportShadowRun(
      RUN_ID,
      ATTEMPT_TOKEN,
      source,
      {
        async acquire() {
          return [
            {
              candidateKind: "event",
              canonicalUrl: source.canonicalUrl,
              observedAt: "2026-09-22T00:00:00.000Z",
              contentHash: "a".repeat(64),
              proposal: {
                sourceKey: "kabuki:impossible-date",
                title: "Impossible date",
                startsOn: "2026-02-30",
                endsOn: "2026-02-30",
                occurrences: [],
              },
            },
          ];
        },
      },
      {
        planEvent: vi.fn(),
        planTicketOpportunity: vi.fn(),
      },
      harness.repository,
    );

    expect(result).toMatchObject({
      status: "failed",
      failureClassification: "source_parse",
    });
  });
});

describe("terminal-only failure semantics", () => {
  const source = requireEnabledShadowSource("event.kabuki-bito.schedule");
  const page = "https://www.kabuki-bito.jp/theaters/kabukiza/play/986";
  it("a throwing draft URL accessor cannot mask the original terminal failure", async () => {
    const harness = repositoryHarness();
    const draft: AcquisitionDraft = {
      candidateKind: "event",
      get canonicalUrl(): string {
        throw new Error(SENTINEL);
      },
      observedAt: "2026-10-11T00:00:00.000Z",
      contentHash: "a".repeat(64),
      proposal: {
        sourceKey: "example",
        title: "Example",
        startsOn: "2026-10-11",
        endsOn: "2026-10-12",
        occurrences: [],
      },
    };
    await expect(
      executeOfficialImportShadowRun(
        RUN_ID,
        ATTEMPT_TOKEN,
        source,
        {
          async acquire() {
            return [draft];
          },
        },
        unusedPlanner,
        harness.repository,
      ),
    ).resolves.toMatchObject({
      status: "failed",
      failureClassification: "unexpected",
    });
    expect(harness.failRun).toHaveBeenCalledExactlyOnceWith(
      RUN_ID,
      source.id,
      ATTEMPT_TOKEN,
      "unexpected",
      { phase: "planning", reason: "unexpected", url: null },
    );
    expect(harness.commitCandidates).not.toHaveBeenCalled();
  });
  it.each(["unsupported_format", "request_limit"] as const)(
    "records terminal reason %s through the existing single transition",
    async (reason) => {
      const harness = repositoryHarness();
      const acquire = vi.fn(async () => {
        throw new SourceParseFailure(
          page + "?email=private@example.test#private",
          reason,
        );
      });
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const result = await executeOfficialImportShadowRun(
          RUN_ID,
          ATTEMPT_TOKEN,
          source,
          { acquire },
          unusedPlanner,
          harness.repository,
        );
        expect(result).toMatchObject({
          status: "failed",
          candidateCount: 0,
          failureClassification: "source_parse",
        });
        expect(harness.failRun).toHaveBeenCalledExactlyOnceWith(
          RUN_ID,
          source.id,
          ATTEMPT_TOKEN,
          "source_parse",
          { phase: "acquisition", reason, url: page },
        );
        expect(harness.prepareRun).toHaveBeenCalledTimes(2);
        expect(acquire).toHaveBeenCalledOnce();
        expect(harness.releaseRun).not.toHaveBeenCalled();
        expect(harness.commitCandidates).not.toHaveBeenCalled();
        expect(JSON.stringify(log.mock.calls)).not.toContain(
          "private@example.test",
        );
      } finally {
        log.mockRestore();
      }
    },
  );
  it.each([null, "https://evil.test/private"])(
    "missing/unsafe page clue preserves original failed result %j",
    async (url) => {
      const harness = repositoryHarness();
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        await expect(
          executeOfficialImportShadowRun(
            RUN_ID,
            ATTEMPT_TOKEN,
            source,
            {
              async acquire() {
                throw new SourceParseFailure(url);
              },
            },
            unusedPlanner,
            harness.repository,
          ),
        ).resolves.toMatchObject({
          status: "failed",
          failureClassification: "source_parse",
        });
        expect(harness.failRun).toHaveBeenCalledExactlyOnceWith(
          RUN_ID,
          source.id,
          ATTEMPT_TOKEN,
          "source_parse",
          { phase: "acquisition", reason: "unsupported_format", url: null },
        );
      } finally {
        log.mockRestore();
      }
    },
  );
  it("does not wait for diagnostics before a near-expiry failure", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const harness = repositoryHarness();
    const original = harness.failRun.getMockImplementation();
    if (original === undefined) throw new Error("Missing failure harness");
    harness.failRun.mockImplementation(async (...args) =>
      Date.now() < 1000 ? original(...args) : "not_owner",
    );
    try {
      const result = await executeOfficialImportShadowRun(
        RUN_ID,
        ATTEMPT_TOKEN,
        source,
        {
          async acquire() {
            vi.setSystemTime(999);
            throw new Error(SENTINEL);
          },
        },
        unusedPlanner,
        harness.repository,
      );
      expect(result).toMatchObject({
        status: "failed",
        failureClassification: "unexpected",
      });
      expect(Date.now()).toBe(999);
      expect(harness.failRun).toHaveBeenCalledOnce();
      expect(harness.prepareRun).toHaveBeenCalledTimes(2);
      expect(harness.releaseRun).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
  it("superseded ownership remains the existing retry without overwriting failure", async () => {
    const harness = repositoryHarness();
    harness.failRun.mockResolvedValueOnce("not_owner");
    const acquire = vi.fn(async () => {
      throw new Error(SENTINEL);
    });
    await expect(
      executeOfficialImportShadowRun(
        RUN_ID,
        ATTEMPT_TOKEN,
        source,
        { acquire },
        unusedPlanner,
        harness.repository,
      ),
    ).rejects.toMatchObject({ reason: "ownership_lost" });
    expect(harness.failRun).toHaveBeenCalledOnce();
    expect(harness.prepareRun).toHaveBeenCalledOnce();
    expect(harness.commitCandidates).not.toHaveBeenCalled();
    expect(harness.releaseRun).not.toHaveBeenCalled();
    expect(acquire).toHaveBeenCalledOnce();
  });
  it("publication failure has no previous-item URL", async () => {
    const harness = repositoryHarness();
    const original = harness.commitCandidates;
    harness.repository.commitCandidates = vi.fn(async () => {
      throw new Error(SENTINEL);
    });
    await expect(
      executeOfficialImportShadowRun(
        RUN_ID,
        ATTEMPT_TOKEN,
        source,
        {
          async acquire() {
            return [];
          },
        },
        unusedPlanner,
        harness.repository,
      ),
    ).resolves.toMatchObject({
      status: "failed",
      failureClassification: "unexpected",
    });
    expect(harness.failRun).toHaveBeenCalledExactlyOnceWith(
      RUN_ID,
      source.id,
      ATTEMPT_TOKEN,
      "unexpected",
      { phase: "publication", reason: "unexpected", url: null },
    );
    expect(harness.repository.commitCandidates).toHaveBeenCalledOnce();
    expect(original).not.toHaveBeenCalled();
  });
  it("a committed failure with a lost response replays its immutable terminal result without acquisition", async () => {
    const harness = repositoryHarness();
    const original = harness.failRun.getMockImplementation();
    if (original === undefined) throw new Error("Missing failure harness");
    harness.failRun.mockImplementationOnce(async (...args) => {
      await original(...args);
      throw new Error("LOST_RESPONSE");
    });
    const acquire = vi.fn(async () => {
      throw new Error(SENTINEL);
    });
    await expect(
      executeOfficialImportShadowRun(
        RUN_ID,
        ATTEMPT_TOKEN,
        source,
        { acquire },
        unusedPlanner,
        harness.repository,
      ),
    ).rejects.toThrow("LOST_RESPONSE");
    await expect(
      executeOfficialImportShadowRun(
        RUN_ID,
        "retry-owner",
        source,
        { acquire },
        unusedPlanner,
        harness.repository,
      ),
    ).resolves.toMatchObject({
      status: "failed",
      failureClassification: "unexpected",
      candidateCount: 0,
    });
    expect(acquire).toHaveBeenCalledOnce();
    expect(harness.failRun).toHaveBeenCalledOnce();
    expect(harness.releaseRun).not.toHaveBeenCalled();
    expect(harness.commitCandidates).not.toHaveBeenCalled();
  });
});

const step = vi.hoisted(() => ({
  metadata: vi.fn(),
  adapter: vi.fn(),
  repository: vi.fn(),
}));
vi.mock("workflow", () => ({
  getStepMetadata: step.metadata,
  RetryableError: Error,
}));
vi.mock("./adapter-registry", () => ({
  getSourceFamilyAdapter: step.adapter,
  createFoundationCandidatePlanner: () => unusedPlanner,
}));
vi.mock("./privileged/staging-repository", () => ({
  createOfficialImportStagingRepository: step.repository,
}));

describe("Bitfan manual shadow step", () => {
  it.each([
    ["listing failure", 1, 500],
    ["invalid JWT", 1, 200],
    ["unauthorized", 2, 401],
    ["forbidden", 2, 403],
    ["redirect", 3, 302],
    ["server error", 4, 500],
    ["timeout", 4, 0],
  ] as const)("stops after %s even on replay", async (_, count, status) => {
    const source = requireEnabledShadowSource("event.sayostay.schedule");
    const harness = repositoryHarness();
    const transport = vi.fn<typeof fetch>();
    if (count > 1) {
      const claims = Buffer.from(
        JSON.stringify({ sub: null, exp: Date.now() / 1000 + 3600 }),
      ).toString("base64url");
      transport.mockResolvedValueOnce(
        new Response(
          `<meta name="jwt-token" content="eyJhbGciOiJSUzI1NiJ9.${claims}.ZHVtbXk">`,
          {
            headers: { "Content-Type": "text/html" },
          },
        ),
      );
      for (let i = 2; i < count; i++) {
        transport.mockResolvedValueOnce(Response.json({ schedules: [] }));
      }
    }
    if (status === 0) {
      transport.mockRejectedValueOnce(
        new DOMException("timeout", "TimeoutError"),
      );
    } else {
      transport.mockResolvedValueOnce(
        new Response(SENTINEL, {
          status,
          headers: {
            "Content-Type": "text/html",
            Location: source.canonicalUrl,
          },
        }),
      );
    }
    step.adapter.mockReturnValue(
      createBitfanSchedulesAdapter(transport, async () => {}),
    );
    step.repository.mockReturnValue(harness.repository);
    for (const attempt of [1, 2]) {
      step.metadata.mockReturnValue({ stepId: "bitfan", attempt });
      await expect(
        runOfficialImportShadowSource(source.id),
      ).resolves.toMatchObject({
        status: "failed",
        failureClassification: "source_fetch",
        candidateCount: 0,
      });
    }
    expect(harness.releaseRun).not.toHaveBeenCalled();
    expect(harness.commitCandidates).not.toHaveBeenCalled();
    expect(harness.failRun).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(harness.failRun.mock.calls)).not.toContain(SENTINEL);
    expect(transport).toHaveBeenCalledTimes(count);
    expect(
      transport.mock.calls.filter(
        ([url]) => String(url) === source.canonicalUrl,
      ),
    ).toHaveLength(1);
  });
});

describe("scheduled shadow step attempts (Issue #1136)", () => {
  const source = requireEnabledShadowSource("event.kabuki-bito.schedule");
  const failingAdapter = {
    acquire() {
      throw new SourceFetchFailure();
    },
  };

  it("releases and retries a transient failure before the final attempt", async () => {
    const harness = repositoryHarness();
    step.repository.mockReturnValue(harness.repository);
    step.adapter.mockReturnValue(failingAdapter);
    step.metadata.mockReturnValue({
      stepId: "scheduled",
      attempt: 3,
      maxAttempts: 4,
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      await expect(
        runOfficialImportShadowSource(source.id, "2026-10-17"),
      ).rejects.toThrow("Official import shadow attempt will retry");
    } finally {
      warn.mockRestore();
    }
    expect(harness.releaseRun).toHaveBeenCalledOnce();
    expect(harness.failRun).not.toHaveBeenCalled();
  });

  it("records the transient failure on the final attempt so the run ends failed", async () => {
    const harness = repositoryHarness();
    step.repository.mockReturnValue(harness.repository);
    step.adapter.mockReturnValue(failingAdapter);
    step.metadata.mockReturnValue({
      stepId: "scheduled",
      attempt: 4,
      maxAttempts: 4,
    });
    await expect(
      runOfficialImportShadowSource(source.id, "2026-10-17"),
    ).resolves.toMatchObject({
      status: "failed",
      failureClassification: "source_fetch",
      runId: deriveOfficialImportScheduledRunId(source.id, "2026-10-17"),
    });
    expect(harness.releaseRun).not.toHaveBeenCalled();
    expect(harness.failRun).toHaveBeenCalledOnce();
  });

  it("runs the next-day retry under its own identity, distinct from the slot run", async () => {
    const harness = repositoryHarness();
    step.repository.mockReturnValue(harness.repository);
    step.adapter.mockReturnValue({ acquire: async () => [] });
    step.metadata.mockReturnValue({
      stepId: "retry",
      attempt: 1,
      maxAttempts: 4,
    });
    await expect(
      runOfficialImportShadowSource(source.id, "2026-10-18", true),
    ).resolves.toMatchObject({
      status: "completed",
      runId: deriveOfficialImportScheduledRetryRunId(source.id, "2026-10-18"),
    });
    expect(harness.prepareRun).toHaveBeenCalledWith(
      deriveOfficialImportScheduledRetryRunId(source.id, "2026-10-18"),
      source.id,
      expect.any(String),
    );
    expect(
      deriveOfficialImportScheduledRetryRunId(source.id, "2026-10-18"),
    ).not.toBe(deriveOfficialImportScheduledRunId(source.id, "2026-10-18"));
  });
});

it.each([
  ["ticket.vpass.takarazuka-east", "vpass-east"],
  ["ticket.vpass.takarazuka-west", "vpass-west"],
] as const)(
  "refuses the trial path for the enabled %s before preparing a run and commits its standard shadow run through staging",
  async (sourceId, stepId) => {
    const harness = repositoryHarness();
    step.metadata.mockReturnValue({ stepId, attempt: 1 });
    step.repository.mockReturnValue(harness.repository);
    step.adapter.mockReturnValue({ acquire: async () => [] });
    // A registered source outside the trial allowlist is still refused.
    await expect(
      runTrialShadowSource("event.kabuki-bito.schedule"),
    ).rejects.toThrow();
    // Vpass cleared its policy gate (2026-12-24), so the trial allowlist,
    // which admits only held sources, now refuses it as well.
    await expect(runTrialShadowSource(sourceId)).rejects.toThrow();
    expect(harness.prepareRun).not.toHaveBeenCalled();
    await expect(
      runOfficialImportShadowSource(sourceId),
    ).resolves.toMatchObject({
      sourceId,
      status: "completed",
      candidateCount: 0,
    });
    expect(step.adapter).toHaveBeenCalledWith("ticket_foundation");
    expect(harness.commitCandidates).toHaveBeenCalledWith(
      expect.any(String),
      sourceId,
      expect.any(String),
      [],
    );
  },
);

describe("official source checks after a completed run (Issue #1142)", () => {
  const source = requireEnabledShadowSource("event.kabuki-bito.schedule");
  const workUrl = (id: string) =>
    `https://www.kabuki-bito.jp/theaters/kabukiza/play/${id}`;
  const draft = (id: string): AcquisitionDraft => ({
    candidateKind: "event",
    canonicalUrl: workUrl(id),
    officialExternalId: id,
    observedAt: "2026-12-19T00:00:00.000Z",
    contentHash: "a".repeat(64),
    proposal: {
      sourceKey: `kabuki-bito:kabukiza:play:${id}`,
      title: `公演${id}`,
      startsOn: "2027-01-02",
      endsOn: "2027-01-03",
      occurrences: [{ startsAt: "2027-01-02T11:00:00+09:00" }],
    },
  });
  type EventPlanning = Awaited<
    ReturnType<OfficialImportCandidatePlanner["planEvent"]>
  >;
  const planningById: Record<string, EventPlanning> = {
    "1": {
      planFingerprint: "1".repeat(64),
      deterministicMatchStatus: "matched",
      semanticMatchStatus: "not_used",
      resolvedEventId: "event-unchanged",
      plan: { action: "unchanged", detailsChanged: false, rangeChanged: false },
    },
    "2": {
      planFingerprint: "2".repeat(64),
      deterministicMatchStatus: "matched",
      semanticMatchStatus: "not_used",
      resolvedEventId: "event-updated",
      plan: { action: "update", detailsChanged: true, rangeChanged: false },
    },
    "3": {
      planFingerprint: "3".repeat(64),
      deterministicMatchStatus: "unresolved",
      semanticMatchStatus: "matched",
      resolvedEventId: "event-semantic",
      plan: { action: "unchanged", detailsChanged: false, rangeChanged: false },
    },
    "4": {
      planFingerprint: "4".repeat(64),
      deterministicMatchStatus: "unmatched",
      semanticMatchStatus: "not_used",
      resolvedEventId: null,
      plan: { action: "create", detailsChanged: false, rangeChanged: false },
    },
  };
  const planner: OfficialImportCandidatePlanner = {
    async planEvent(_source, planned) {
      const planning = planningById[planned.officialExternalId ?? ""];
      if (planning === undefined) throw new Error("unexpected draft");
      return planning;
    },
    async planTicketOpportunity() {
      throw new Error("not used");
    },
  };

  it("records only deterministic unchanged matches, after the batch commit", async () => {
    const harness = repositoryHarness();
    const result = await executeOfficialImportShadowRun(
      RUN_ID,
      ATTEMPT_TOKEN,
      source,
      { acquire: async () => ["1", "2", "3", "4"].map(draft) },
      planner,
      harness.repository,
    );

    expect(result).toMatchObject({ status: "completed", candidateCount: 4 });
    expect(harness.recordSourceChecks).toHaveBeenCalledExactlyOnceWith(
      RUN_ID,
      source.id,
      [
        {
          candidateKind: "event",
          targetId: "event-unchanged",
          canonicalUrl: workUrl("1"),
        },
      ],
    );
    expect(
      harness.commitCandidates.mock.invocationCallOrder[0] ?? Infinity,
    ).toBeLessThan(
      harness.recordSourceChecks.mock.invocationCallOrder[0] ?? -Infinity,
    );
  });

  it("does not call the RPC when no target was confirmed unchanged", async () => {
    const harness = repositoryHarness();
    await executeOfficialImportShadowRun(
      RUN_ID,
      ATTEMPT_TOKEN,
      source,
      { acquire: async () => ["2", "4"].map(draft) },
      planner,
      harness.repository,
    );
    expect(harness.commitCandidates).toHaveBeenCalledOnce();
    expect(harness.recordSourceChecks).not.toHaveBeenCalled();
  });

  it("keeps the committed run completed when recording the checks fails", async () => {
    const harness = repositoryHarness();
    harness.recordSourceChecks.mockRejectedValueOnce(new Error("rpc down"));
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const result = await executeOfficialImportShadowRun(
        RUN_ID,
        ATTEMPT_TOKEN,
        source,
        { acquire: async () => [draft("1")] },
        planner,
        harness.repository,
      );
      expect(result).toMatchObject({ status: "completed", candidateCount: 1 });
      expect(harness.failRun).not.toHaveBeenCalled();
      expect(harness.releaseRun).not.toHaveBeenCalled();
      expect(errorLog).toHaveBeenCalledWith(
        "Failed to record official import source checks",
        { sourceId: source.id, checkCount: 1 },
      );
    } finally {
      errorLog.mockRestore();
    }
  });

  it("records an unchanged TicketOpportunity by its resolved opportunity", async () => {
    const ticketSource = requireEnabledShadowSource("ticket.shochiku.schedule");
    const canonicalUrl =
      "https://www1.ticket-web-shochiku.com/t/info/sale_schedule_east.html";
    const harness = repositoryHarness();
    await executeOfficialImportShadowRun(
      RUN_ID,
      ATTEMPT_TOKEN,
      ticketSource,
      {
        async acquire() {
          return [
            {
              candidateKind: "ticket_opportunity",
              canonicalUrl,
              observedAt: "2026-12-19T00:00:00.000Z",
              contentHash: "a".repeat(64),
              proposal: {
                eventSourceKey: "kabuki-bito:example",
                sourceKey: "shochiku:example:general",
                displayName: "一般販売",
                targetScope: "event_wide",
                milestones: [],
              },
            },
          ];
        },
      },
      {
        async planEvent() {
          throw new Error("not used");
        },
        async planTicketOpportunity() {
          return {
            planFingerprint: "b".repeat(64),
            deterministicMatchStatus: "matched",
            semanticMatchStatus: "not_used",
            resolvedEventId: "event-1",
            resolvedTicketOpportunityId: "opportunity-1",
            plan: {
              action: "unchanged",
              eventChanged: false,
              detailsChanged: false,
              occurrencesChanged: false,
              milestonesChanged: false,
            },
          };
        },
      },
      harness.repository,
    );
    expect(harness.recordSourceChecks).toHaveBeenCalledExactlyOnceWith(
      RUN_ID,
      ticketSource.id,
      [
        {
          candidateKind: "ticket_opportunity",
          targetId: "opportunity-1",
          canonicalUrl,
        },
      ],
    );
  });

  it("does not record anything when the run was already completed by another attempt", async () => {
    const harness = repositoryHarness();
    harness.repository.prepareRun = vi.fn<
      OfficialImportStagingRepository["prepareRun"]
    >(async () => ({ status: "completed", candidateCount: 1 }));
    await executeOfficialImportShadowRun(
      RUN_ID,
      ATTEMPT_TOKEN,
      source,
      { acquire: async () => [draft("1")] },
      planner,
      harness.repository,
    );
    expect(harness.recordSourceChecks).not.toHaveBeenCalled();
  });
});
