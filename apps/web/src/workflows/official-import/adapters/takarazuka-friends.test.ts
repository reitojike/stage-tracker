import path from "node:path";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  SourceParseFailure,
  type OfficialImportCandidatePlanner,
} from "../acquisition";
import {
  executeOfficialImportShadowRun,
  type OfficialImportStagingRepository,
  type RunFailureClassification,
} from "../shadow-execution";
import { getOfficialSource } from "../source-registry";
import { takarazukaPdfProvider } from "./takarazuka-pdf";
import {
  validateTakarazukaExtraction,
  parseTakarazukaSchedulePageTexts,
} from "./takarazuka-text-parse";
import {
  createTakarazukaFriendsAdapter,
  takarazukaFriendsDrafts,
} from "./takarazuka-friends";

const fixtures = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "__fixtures__",
);
const source = getOfficialSource("ticket.takarazuka-friends.schedule-pdf");
if (source === null) throw new Error("test source missing");

const extraction = {
  productions: [
    {
      title: "Example Production",
      venue: "宝塚大劇場",
      startsOn: "2026-10-01",
      endsOn: "2026-11-10",
      opportunities: [
        {
          phase: "lottery1" as const,
          displayName: "第1抽選方式",
          applicationStartDate: "2026-08-12",
          applicationStartTime: "10:00",
          applicationEndDate: "2026-08-14",
          applicationEndTime: "23:00",
          resultAnnouncementDate: null,
          resultAnnouncementTime: null,
          saleStartDate: null,
          saleStartTime: null,
          evidencePageNumber: 1,
        },
        {
          phase: "general_sale" as const,
          displayName: "一般前売",
          applicationStartDate: null,
          applicationStartTime: null,
          applicationEndDate: null,
          applicationEndTime: null,
          resultAnnouncementDate: null,
          resultAnnouncementTime: null,
          saleStartDate: "2026-09-26",
          saleStartTime: null,
          evidencePageNumber: 1,
        },
      ],
    },
  ],
};

describe("Takarazuka Friends PDF adapter", () => {
  it("identifies the PDF when the provider rejects its parsed response", async () => {
    const adapter = createTakarazukaFriendsAdapter(
      {
        async extractTakarazukaFriends() {
          throw new SourceParseFailure();
        },
      },
      async (_source, url) => ({
        url,
        body: new Uint8Array(),
        observedAt: "2026-09-27T00:00:00.000Z",
        contentHash: "a".repeat(64),
        etag: null,
        lastModified: null,
      }),
    );

    await expect(adapter.acquire(source)).rejects.toMatchObject({
      name: "SourceParseFailure",
      canonicalUrl: source.canonicalUrl,
    });
  });

  it("separates phases and maps date-only facts without inventing times", () => {
    const drafts = takarazukaFriendsDrafts(extraction, {
      url: source.canonicalUrl,
      observedAt: "2026-09-22T00:00:00.000Z",
      contentHash: "a".repeat(64),
      etag: null,
      lastModified: null,
    });
    expect(drafts).toHaveLength(2);
    expect(drafts[0]?.proposal).toMatchObject({
      displayName: "第1抽選方式",
      milestones: [
        {
          type: "application_open",
          precision: "datetime",
          at: "2026-08-12T10:00:00+09:00",
        },
        {
          type: "application_close",
          precision: "datetime",
          at: "2026-08-14T23:00:00+09:00",
        },
      ],
    });
    expect(JSON.stringify(drafts[1]?.proposal.milestones)).not.toContain(
      "T00:00",
    );
    expect(drafts[1]?.proposal).toMatchObject({
      displayName: "一般前売",
      milestones: [
        {
          type: "sale_start",
          precision: "date",
          date: "2026-09-26",
        },
      ],
    });
    expect(drafts[0]?.proposal.sourceKey).not.toBe(
      drafts[1]?.proposal.sourceKey,
    );
  });

  it("accepts only strict schema-shaped provider output", () => {
    expect(validateTakarazukaExtraction(extraction)).toEqual(extraction);
    expect(() =>
      validateTakarazukaExtraction({
        ...extraction,
        productions: [{ ...extraction.productions[0], inventedTime: "10:00" }],
      }),
    ).toThrow(SourceParseFailure);
    expect(() =>
      validateTakarazukaExtraction({
        productions: [
          {
            ...extraction.productions[0],
            opportunities: [
              {
                ...extraction.productions[0]?.opportunities[0],
                evidencePageNumber: 51,
              },
            ],
          },
        ],
      }),
    ).toThrow(SourceParseFailure);
    expect(() =>
      validateTakarazukaExtraction({
        productions: [
          {
            ...extraction.productions[0],
            startsOn: "2027-12-19",
            endsOn: "2027-02-07",
          },
        ],
      }),
    ).toThrow(SourceParseFailure);
  });

  it("reads the synthetic schedule directly from PDF bytes", async () => {
    const fixture = path.join(fixtures, "takarazuka-synthetic");
    const result = await takarazukaPdfProvider.extractTakarazukaFriends(
      readFileSync(path.join(fixture, "schedule.pdf")),
    );
    expect(result).toEqual(
      parseTakarazukaSchedulePageTexts(
        Array.from({ length: 14 }, (_, i) =>
          readFileSync(path.join(fixture, `p${i + 1}.txt`), "utf8"),
        ),
      ),
    );
  });

  it.each([
    [
      new TypeError("PDF initialization failed"),
      "TypeError",
      "PDF initialization failed",
    ],
    ["worker unavailable", "string", "worker unavailable"],
    [{ name: "PDFError", message: "invalid data" }, "PDFError", "invalid data"],
    [{ toString: null }, "object", "Unprintable PDF error"],
  ] as const)(
    "logs the original PDF failure (case %#) before wrapping it",
    async (error, name, message) => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      vi.doMock("pdfjs-dist/legacy/build/pdf.mjs", () => ({
        getDocument() {
          throw error;
        },
      }));
      try {
        const result = takarazukaPdfProvider.extractTakarazukaFriends(
          new Uint8Array(),
        );
        await expect(result).rejects.toBeInstanceOf(SourceParseFailure);
        await expect(result).rejects.toMatchObject({
          reason: "unsupported_format",
        });
        expect(log).toHaveBeenCalledWith(
          "Official Takarazuka Friends PDF extraction failed",
          { name, message },
        );
      } finally {
        vi.doUnmock("pdfjs-dist/legacy/build/pdf.mjs");
        log.mockRestore();
      }
    },
  );

  it("rejects unreadable PDF bytes", async () => {
    await expect(
      takarazukaPdfProvider.extractTakarazukaFriends(
        new TextEncoder().encode("%PDF-1.7 broken"),
      ),
    ).rejects.toBeInstanceOf(SourceParseFailure);
  });

  it("rejects a valid page with no extractable text", async () => {
    const blank = readFileSync(path.join(fixtures, "blank.pdf"));
    await expect(
      takarazukaPdfProvider.extractTakarazukaFriends(blank),
    ).rejects.toBeInstanceOf(SourceParseFailure);
  });

  it("rejects non-existent calendar dates while accepting real leap days", () => {
    const baseProduction = extraction.productions[0];
    const baseOpportunity = baseProduction?.opportunities[0];
    if (baseProduction === undefined || baseOpportunity === undefined) {
      throw new Error("test fixture missing");
    }
    const document = {
      url: source.canonicalUrl,
      observedAt: "2026-09-22T00:00:00.000Z",
      contentHash: "a".repeat(64),
      etag: null,
      lastModified: null,
    };

    for (const invalidDate of [
      "2026-02-30",
      "2026-02-29",
      "2026-04-31",
      "2026-13-01",
    ]) {
      const withInvalidOpportunityDate = {
        productions: [
          {
            ...baseProduction,
            opportunities: [
              {
                ...baseOpportunity,
                applicationStartDate: invalidDate,
                applicationStartTime: null,
              },
            ],
          },
        ],
      };
      expect(() =>
        validateTakarazukaExtraction(withInvalidOpportunityDate),
      ).toThrow(SourceParseFailure);
      expect(() =>
        takarazukaFriendsDrafts(withInvalidOpportunityDate, document),
      ).toThrow(SourceParseFailure);

      const withInvalidProductionDate = {
        productions: [{ ...baseProduction, startsOn: invalidDate }],
      };
      expect(() =>
        validateTakarazukaExtraction(withInvalidProductionDate),
      ).toThrow(SourceParseFailure);
      expect(() =>
        takarazukaFriendsDrafts(withInvalidProductionDate, document),
      ).toThrow(SourceParseFailure);
    }

    const withInvalidDateTime = {
      productions: [
        {
          ...baseProduction,
          opportunities: [
            {
              ...baseOpportunity,
              applicationStartDate: "2026-02-30",
              applicationStartTime: "10:00",
            },
          ],
        },
      ],
    };
    expect(() => validateTakarazukaExtraction(withInvalidDateTime)).toThrow(
      SourceParseFailure,
    );
    expect(() =>
      takarazukaFriendsDrafts(withInvalidDateTime, document),
    ).toThrow(SourceParseFailure);

    const leapDayExtraction = {
      productions: [
        {
          ...baseProduction,
          startsOn: "2028-02-29",
          endsOn: "2028-03-31",
          opportunities: [
            {
              ...baseOpportunity,
              applicationStartDate: "2028-02-29",
              applicationStartTime: "10:00",
              applicationEndDate: "2028-03-02",
              applicationEndTime: "23:00",
            },
          ],
        },
      ],
    };
    const parsedLeap = validateTakarazukaExtraction(leapDayExtraction);
    const leapDrafts = takarazukaFriendsDrafts(parsedLeap, document);
    expect(leapDrafts).toHaveLength(1);
    expect(leapDrafts[0]?.proposal.milestones?.[0]).toEqual({
      type: "application_open",
      precision: "datetime",
      at: "2028-02-29T10:00:00+09:00",
    });
  });

  it("fails closed on empty extractions instead of succeeding with zero drafts", async () => {
    const document = {
      url: source.canonicalUrl,
      observedAt: "2026-09-22T00:00:00.000Z",
      contentHash: "a".repeat(64),
      etag: null,
      lastModified: null,
    };

    expect(() => validateTakarazukaExtraction({ productions: [] })).toThrow(
      SourceParseFailure,
    );
    expect(() =>
      takarazukaFriendsDrafts({ productions: [] }, document),
    ).toThrow(SourceParseFailure);

    const adapter = createTakarazukaFriendsAdapter(
      {
        async extractTakarazukaFriends() {
          return { productions: [] };
        },
      },
      async (_source, url) => ({
        url,
        body: new TextEncoder().encode("%PDF-1.7"),
        observedAt: document.observedAt,
        contentHash: document.contentHash,
        etag: null,
        lastModified: null,
      }),
    );

    await expect(adapter.acquire(source)).rejects.toMatchObject({
      name: "SourceParseFailure",
      canonicalUrl: source.canonicalUrl,
    });
  });

  it("re-evaluates the previous six synthetic boundary cases", () => {
    const opportunity = {
      phase: "lottery1" as const,
      displayName: "第1抽選方式",
      applicationStartDate: null,
      applicationStartTime: null,
      applicationEndDate: null,
      applicationEndTime: null,
      resultAnnouncementDate: null,
      resultAnnouncementTime: null,
      saleStartDate: null,
      saleStartTime: null,
      evidencePageNumber: 2,
    };
    const production = {
      title: "Example",
      venue: "宝塚大劇場",
      startsOn: "2026-10-01",
      endsOn: "2026-11-10",
      opportunities: [opportunity],
    };
    const document = {
      url: "https://example.com",
      observedAt: "",
      contentHash: "a".repeat(64),
      etag: null,
      lastModified: null,
    };

    const run = (productions: unknown) =>
      takarazukaFriendsDrafts(
        validateTakarazukaExtraction({ productions }),
        document,
      );

    expect(() => run([])).toThrow(SourceParseFailure);
    expect(() =>
      run([
        {
          ...production,
          opportunities: [{ ...opportunity, phase: "first_come" }],
        },
      ]),
    ).toThrow(SourceParseFailure);
    expect(() =>
      run([
        {
          ...production,
          opportunities: [
            { ...opportunity, applicationStartDate: "2026-02-30" },
          ],
        },
      ]),
    ).toThrow(SourceParseFailure);
    expect(() =>
      run([
        {
          ...production,
          opportunities: [{ ...opportunity, applicationStartTime: "10:00" }],
        },
      ]),
    ).toThrow(SourceParseFailure);
    expect(() =>
      run([{ ...production, opportunities: [opportunity, opportunity] }]),
    ).toThrow(SourceParseFailure);

    const allNullDrafts = run([production]);
    expect(allNullDrafts).toHaveLength(1);
    expect(allNullDrafts[0]?.proposal.milestones).toEqual([]);
    expect(allNullDrafts[0]?.evidenceLocator?.pdfPageNumber).toBe(2);
  });

  it("fails the shadow run as source_parse on empty or invalid-date PDF responses", async () => {
    const unusedPlanner: OfficialImportCandidatePlanner = {
      async planEvent() {
        throw new Error("not used");
      },
      async planTicketOpportunity() {
        throw new Error("not used");
      },
    };
    const baseProduction = extraction.productions[0];
    const baseOpportunity = baseProduction?.opportunities[0];
    if (baseProduction === undefined || baseOpportunity === undefined) {
      throw new Error("test fixture missing");
    }

    const payloads = [
      { productions: [] },
      {
        productions: [
          {
            ...baseProduction,
            opportunities: [
              {
                ...baseOpportunity,
                applicationStartDate: "2026-02-30",
                applicationStartTime: null,
              },
            ],
          },
        ],
      },
    ];

    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      for (const [index, json] of payloads.entries()) {
        let recordedFailure: RunFailureClassification | null = null;
        const commitCandidates = vi.fn<
          OfficialImportStagingRepository["commitCandidates"]
        >(async () => 0);
        const failRun = vi.fn<OfficialImportStagingRepository["failRun"]>(
          async (_runId, _sourceId, _attemptToken, classification) => {
            recordedFailure = classification;
            return "failed";
          },
        );
        const repository: OfficialImportStagingRepository = {
          prepareRun: vi.fn(async () =>
            recordedFailure === null
              ? { status: "ready" as const }
              : {
                  status: "failed" as const,
                  failureClassification: recordedFailure,
                },
          ),
          commitCandidates,
          releaseRun: vi.fn(async () => "released" as const),
          failRun,
          recordSourceChecks: vi.fn(async () => 0),
        };
        const provider = {
          async extractTakarazukaFriends() {
            return validateTakarazukaExtraction(json);
          },
        };
        const adapter = createTakarazukaFriendsAdapter(
          provider,
          async (_source, url) => ({
            url,
            body: new TextEncoder().encode("%PDF-1.7"),
            observedAt: "2026-09-27T00:00:00.000Z",
            contentHash: "a".repeat(64),
            etag: null,
            lastModified: null,
          }),
        );

        const result = await executeOfficialImportShadowRun(
          `00000000-0000-4000-8000-00000000000${index + 1}`,
          "b".repeat(64),
          source,
          adapter,
          unusedPlanner,
          repository,
        );

        expect(result).toEqual({
          status: "failed",
          runId: `00000000-0000-4000-8000-00000000000${index + 1}`,
          sourceId: source.id,
          candidateCount: 0,
          failureClassification: "source_parse",
        });
        expect(commitCandidates).not.toHaveBeenCalled();
        expect(failRun).toHaveBeenCalledWith(
          `00000000-0000-4000-8000-00000000000${index + 1}`,
          source.id,
          "b".repeat(64),
          "source_parse",
          // #1186: the registry PDF itself is a safe official locator.
          {
            phase: "acquisition",
            reason: "unsupported_format",
            url: "https://kageki.hankyu.co.jp/friends/pdf/schedule.pdf",
          },
        );
      }
    } finally {
      errorLog.mockRestore();
    }
  });
});
