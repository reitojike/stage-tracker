import { describe, expect, it } from "vitest";
import { SourceFetchFailure, SourceParseFailure } from "../acquisition";
import { getOfficialSource } from "../source-registry";
import type { OfficialHtmlDocument } from "./http";
import { createWordpressTribeEventsAdapter } from "./wordpress-tribe-events";

const kyurushite = getOfficialSource("event.kyurushite.schedule");
const chumtoto = getOfficialSource("event.chumtoto.schedule");
if (kyurushite === null || chumtoto === null)
  throw new Error("test source missing");

function event(origin: string, id: number) {
  return {
    id,
    status: "publish",
    url: `${origin}/event/${id}/`,
    title: "Physical &amp; live",
    all_day: true,
    start_date: "2026-10-10 00:00:00",
    end_date: "2026-10-10 23:59:59",
    timezone: "Asia/Tokyo",
    hide_from_listings: false,
    venue: { venue: "Test Hall" },
  };
}

function document(url: string, body: unknown): OfficialHtmlDocument {
  return {
    url,
    body: JSON.stringify(body),
    observedAt: "2026-09-23T00:00:00.000Z",
    contentHash: "a".repeat(64),
    etag: null,
    lastModified: null,
  };
}

describe("WordPress Tribe Events family adapter", () => {
  it.each([
    [kyurushite, "kyurushite", "きゅるりんってしてみて"],
    [chumtoto, "idol-chumtoto", "ChumToto"],
  ] as const)(
    "reuses the public API for %s without inventing all-day occurrence times",
    async (source, groupKey, groupName) => {
      const adapter = createWordpressTribeEventsAdapter(async (_source, url) =>
        document(url, {
          events: [event(source.allowedOrigin, 101)],
          total: 1,
          total_pages: 1,
        }),
      );

      const [draft] = await adapter.acquire(source);
      expect(draft?.candidateKind).toBe("event");
      if (draft?.candidateKind !== "event")
        throw new Error("event draft missing");
      expect(draft.officialExternalId).toBe("101");
      expect(draft.proposal).toMatchObject({
        sourceKey: `tribe:${new URL(source.canonicalUrl).hostname}:101`,
        title: "Physical & live",
        venue: "Test Hall",
        startsOn: "2026-10-10",
        endsOn: "2026-10-10",
        occurrences: [],
        genre: "idol",
        groups: [{ key: groupKey, displayName: groupName }],
      });
    },
  );

  it("preserves explicit Tokyo time and paginates without duplicate IDs", async () => {
    const requests: string[] = [];
    const timed = {
      ...event(chumtoto.allowedOrigin, 102),
      all_day: false,
      start_date: "2026-10-11 18:30:00",
      end_date: "2026-10-11 20:00:00",
      venue: [],
    };
    const adapter = createWordpressTribeEventsAdapter(async (_source, url) => {
      requests.push(url);
      return document(url, {
        events: [
          requests.length === 1 ? event(chumtoto.allowedOrigin, 101) : timed,
        ],
        total: 2,
        total_pages: 2,
        next_rest_url:
          requests.length === 1
            ? `${chumtoto.allowedOrigin}/wp-json/tribe/events/v1/events/?page=2`
            : null,
      });
    });

    const drafts = await adapter.acquire(chumtoto);
    expect(requests).toHaveLength(2);
    expect(drafts).toHaveLength(2);
    expect(drafts[1]?.proposal).toMatchObject({
      venue: null,
      occurrences: [
        {
          doorsAt: null,
          startsAt: "2026-10-11T18:30:00+09:00",
          endsAt: "2026-10-11T20:00:00+09:00",
        },
      ],
    });
  });

  it("keeps an event hash stable when another API event changes", async () => {
    const acquire = async (otherTitle: string) => {
      const adapter = createWordpressTribeEventsAdapter(async (_source, url) =>
        document(url, {
          events: [
            event(kyurushite.allowedOrigin, 101),
            { ...event(kyurushite.allowedOrigin, 102), title: otherTitle },
          ],
          total: 2,
          total_pages: 1,
        }),
      );
      return adapter.acquire(kyurushite);
    };
    const first = await acquire("Another show");
    const second = await acquire("Updated show");
    expect(first[0]?.contentHash).toBe(second[0]?.contentHash);
    expect(first[1]?.contentHash).not.toBe(second[1]?.contentHash);
  });

  it.each([kyurushite, chumtoto])(
    "derives the same identity and hash for unchanged content on a later $id scan",
    async (source) => {
      const acquireAt = async (observedAt: string) => {
        const adapter = createWordpressTribeEventsAdapter(
          async (_source, url) => ({
            ...document(url, {
              events: [
                event(source.allowedOrigin, 101),
                {
                  ...event(source.allowedOrigin, 102),
                  all_day: false,
                  start_date: "2026-10-11 18:30:00",
                  end_date: "2026-10-11 20:00:00",
                  venue: [],
                },
              ],
              total: 2,
              total_pages: 1,
            }),
            observedAt,
          }),
        );
        return adapter.acquire(source);
      };
      const identity = (drafts: Awaited<ReturnType<typeof acquireAt>>) =>
        drafts.map((draft) => ({
          canonicalUrl: draft.canonicalUrl,
          officialExternalId: draft.officialExternalId,
          sourceKey: draft.proposal.sourceKey,
          contentHash: draft.contentHash,
          evidenceLocator: draft.evidenceLocator,
        }));

      const first = await acquireAt("2026-09-23T00:00:00.000Z");
      const second = await acquireAt("2026-09-30T00:00:00.000Z");
      expect(first.map((draft) => draft.observedAt)).not.toEqual(
        second.map((draft) => draft.observedAt),
      );
      expect(identity(second)).toEqual(identity(first));
      expect(new Set(first.map((draft) => draft.contentHash)).size).toBe(2);
    },
  );

  it("changes only the edited event hash when its schedule changes", async () => {
    const acquire = async (startDate: string) => {
      const adapter = createWordpressTribeEventsAdapter(async (_source, url) =>
        document(url, {
          events: [
            {
              ...event(chumtoto.allowedOrigin, 101),
              all_day: false,
              start_date: startDate,
              end_date: "2026-10-10 21:00:00",
            },
          ],
          total: 1,
          total_pages: 1,
        }),
      );
      return adapter.acquire(chumtoto);
    };
    const [before] = await acquire("2026-10-10 18:00:00");
    const [after] = await acquire("2026-10-10 18:30:00");
    expect(after?.officialExternalId).toBe(before?.officialExternalId);
    expect(after?.proposal.sourceKey).toBe(before?.proposal.sourceKey);
    expect(after?.contentHash).not.toBe(before?.contentHash);
  });

  it("tolerates additional public Tribe fields without changing the candidate", async () => {
    const plain = createWordpressTribeEventsAdapter(async (_source, url) =>
      document(url, {
        events: [event(kyurushite.allowedOrigin, 101)],
        total: 1,
        total_pages: 1,
      }),
    );
    const decorated = createWordpressTribeEventsAdapter(async (_source, url) =>
      document(url, {
        events: [
          {
            ...event(kyurushite.allowedOrigin, 101),
            utc_start_date: "2026-10-09 15:00:00",
            description: "<p>Not retained</p>",
            categories: [],
            venue: { id: 7, venue: "Test Hall", city: "Tokyo" },
          },
        ],
        rest_url: `${kyurushite.allowedOrigin}/wp-json/tribe/events/v1/events/?per_page=50`,
        total: 1,
        total_pages: 1,
      }),
    );
    const [expected] = await plain.acquire(kyurushite);
    const [actual] = await decorated.acquire(kyurushite);
    expect(actual?.contentHash).toBe(expected?.contentHash);
    expect(actual?.proposal).toEqual(expected?.proposal);
  });

  it("uses the API ID even when the public event permalink is a slug", async () => {
    const adapter = createWordpressTribeEventsAdapter(async (_source, url) =>
      document(url, {
        events: [
          {
            ...event(kyurushite.allowedOrigin, 101),
            url: `${kyurushite.allowedOrigin}/event/physical-live/`,
          },
        ],
        total: 1,
        total_pages: 1,
      }),
    );
    const [draft] = await adapter.acquire(kyurushite);
    expect(draft?.officialExternalId).toBe("101");
    expect(draft?.proposal.sourceKey).toBe("tribe:www.kyurushite.com:101");
    expect(draft?.canonicalUrl).toBe(
      `${kyurushite.allowedOrigin}/event/physical-live/`,
    );
  });

  it("fails closed on a duplicate event ID across pages", async () => {
    let page = 0;
    const adapter = createWordpressTribeEventsAdapter(async (_source, url) => {
      page += 1;
      return document(url, {
        events: [event(chumtoto.allowedOrigin, 101)],
        total: 2,
        total_pages: 2,
        next_rest_url:
          page === 1
            ? `${chumtoto.allowedOrigin}/wp-json/tribe/events/v1/events/?page=2`
            : null,
      });
    });
    await expect(adapter.acquire(chumtoto)).rejects.toThrow();
  });

  it.each([
    {
      name: "foreign event URL",
      changed: { url: "https://attacker.example/event/101/" },
    },
    { name: "unknown timezone", changed: { timezone: "UTC" } },
    {
      name: "unrelated permalink path",
      changed: { url: `${kyurushite.allowedOrigin}/schedule/202/` },
    },
    { name: "invalid date", changed: { start_date: "2026-02-30 00:00:00" } },
    { name: "unpublished event", changed: { status: "draft" } },
  ])("fails closed on $name", async ({ changed }) => {
    const adapter = createWordpressTribeEventsAdapter(async (_source, url) =>
      document(url, {
        events: [{ ...event(kyurushite.allowedOrigin, 101), ...changed }],
        total: 1,
        total_pages: 1,
        next_rest_url: null,
      }),
    );
    await expect(adapter.acquire(kyurushite)).rejects.toThrow();
  });

  it("propagates a provider fetch failure without returning drafts", async () => {
    const adapter = createWordpressTribeEventsAdapter(async () => {
      throw new SourceFetchFailure();
    });
    await expect(adapter.acquire(kyurushite)).rejects.toBeInstanceOf(
      SourceFetchFailure,
    );
  });

  it("fails the whole scan when a later page fails after an earlier page parsed", async () => {
    let page = 0;
    const adapter = createWordpressTribeEventsAdapter(async (_source, url) => {
      page += 1;
      if (page === 2) throw new SourceFetchFailure();
      return document(url, {
        events: [event(chumtoto.allowedOrigin, 101)],
        total: 2,
        total_pages: 2,
        next_rest_url: `${chumtoto.allowedOrigin}/wp-json/tribe/events/v1/events/?page=2`,
      });
    });
    await expect(adapter.acquire(chumtoto)).rejects.toBeInstanceOf(
      SourceFetchFailure,
    );
    expect(page).toBe(2);
  });

  it.each([
    { name: "a non-JSON body", body: "<html>maintenance</html>" },
    {
      name: "an error object instead of a collection",
      body: JSON.stringify({ code: "rest_no_route", message: "No route" }),
    },
    {
      name: "a collection without totals",
      body: JSON.stringify({ events: [] }),
    },
  ])("fails closed with a parse failure on $name", async ({ body }) => {
    const adapter = createWordpressTribeEventsAdapter(async (_source, url) => ({
      ...document(url, {}),
      body,
    }));
    await expect(adapter.acquire(kyurushite)).rejects.toBeInstanceOf(
      SourceParseFailure,
    );
  });

  it("fails closed if pagination claims more events but has no next page", async () => {
    const adapter = createWordpressTribeEventsAdapter(async (_source, url) =>
      document(url, {
        events: [event(kyurushite.allowedOrigin, 101)],
        total: 2,
        total_pages: 2,
        next_rest_url: null,
      }),
    );
    await expect(adapter.acquire(kyurushite)).rejects.toThrow();
  });

  it("rejects an API-provided next URL outside the collection path", async () => {
    const adapter = createWordpressTribeEventsAdapter(async (_source, url) =>
      document(url, {
        events: [event(kyurushite.allowedOrigin, 101)],
        total: 2,
        total_pages: 2,
        next_rest_url: `${kyurushite.allowedOrigin}/wp-json/tribe/events/v1/events/101/`,
      }),
    );
    await expect(adapter.acquire(kyurushite)).rejects.toThrow();
  });

  describe("detail-page body enrichment for all-day events", () => {
    const acquireWith = async (changed: Record<string, unknown>) => {
      const adapter = createWordpressTribeEventsAdapter(async (_source, url) =>
        document(url, {
          events: [{ ...event(kyurushite.allowedOrigin, 1368), ...changed }],
          total: 1,
          total_pages: 1,
        }),
      );
      const [draft] = await adapter.acquire(kyurushite);
      if (draft?.candidateKind !== "event")
        throw new Error("event draft missing");
      return draft;
    };

    it("creates an occurrence from the body overview (Idol Xmas Fes 2026 shape)", async () => {
      const draft = await acquireWith({
        start_date: "2026-12-24 00:00:00",
        end_date: "2026-12-24 23:59:59",
        venue: { venue: "横浜アリーナ" },
        description:
          "<p>日程：12月24日（木）</p>" +
          "<p>場所：横浜アリーナ</p>" +
          "<p>場所：開場13:30/ 開演15:00</p>" +
          "<p>出演：きゅるりんってしてみて</p>" +
          "<p>チケット：指定席 ¥6,000円</p>" +
          "<p>受付期間：9/20(日)19:00～9/27(日)23:59</p>",
      });
      expect(draft.proposal).toMatchObject({
        venue: "横浜アリーナ",
        startsOn: "2026-12-24",
        endsOn: "2026-12-24",
        occurrences: [
          {
            doorsAt: "2026-12-24T13:30:00+09:00",
            startsAt: "2026-12-24T15:00:00+09:00",
            endsAt: null,
          },
        ],
      });
    });

    it("keeps the event date-only when the body names no performance time", async () => {
      const draft = await acquireWith({
        description:
          "<p>日程：10月10日（土）</p><p>場所：Test Hall</p>" +
          "<p>詳細は後日発表します。</p>",
      });
      expect(draft.proposal.occurrences).toEqual([]);
      expect(draft.proposal.venue).toBe("Test Hall");
    });

    it("keeps the event date-only when the body start time is tentative", async () => {
      const draft = await acquireWith({
        description:
          "<p>日程：10月10日（土） 場所：Test Hall 開場13:30 開演15:00（予定）</p>",
      });
      expect(draft.proposal.occurrences).toEqual([]);
    });

    it("keeps the event date-only when the body names two different start times", async () => {
      const draft = await acquireWith({
        description:
          "<p>日程：10月10日（土） 場所：Test Hall 開場13:30 開演15:00 開演18:00</p>",
      });
      expect(draft.proposal.occurrences).toEqual([]);
    });

    it("never reads a later clock back into an unreadable start label", async () => {
      const draft = await acquireWith({
        description: "<p>日程：10月10日（土） 開演未定 終演20:00</p>",
      });
      expect(draft.proposal.occurrences).toEqual([]);
    });

    it("still binds a clock written before its label", async () => {
      const draft = await acquireWith({
        description: "<p>日程：10月10日（土） 13:30開場／15:00開演</p>",
      });
      expect(draft.proposal.occurrences).toEqual([
        {
          doorsAt: "2026-10-10T13:30:00+09:00",
          startsAt: "2026-10-10T15:00:00+09:00",
          endsAt: null,
        },
      ]);
    });

    it.each([
      "開演15:00/18:00",
      "開演15:00／18:00",
      "開演15:00 または18:00",
      "開演15:00、18:00",
      "15:00/18:00開演",
      "開場/開演 13:30/15:00/18:00",
    ])(
      "keeps the event date-only when one start label lists several clocks (%s)",
      async (times) => {
        const draft = await acquireWith({
          description: `<p>日程：10月10日（土） 場所：Test Hall ${times}</p>`,
        });
        expect(draft.proposal.occurrences).toEqual([]);
      },
    );

    it.each([
      "日程：10月10日（土）／11日（日） 開演15:00",
      "日程：10月10日（土）/11日（日） 開演15:00",
      "日程：10/10（土）／10/11（日） 開演15:00",
    ])(
      "keeps a multi-day event date-only when the body lists days with a slash (%s)",
      async (overview) => {
        const draft = await acquireWith({
          end_date: "2026-10-11 23:59:59",
          description: `<p>${overview}</p>`,
        });
        expect(draft.proposal.occurrences).toEqual([]);
      },
    );

    it("does not mistake a slash before a clock for a second day", async () => {
      const draft = await acquireWith({
        description: "<p>日程：10月10日（土）／15:00開演</p>",
      });
      expect(draft.proposal.occurrences).toEqual([
        { doorsAt: null, startsAt: "2026-10-10T15:00:00+09:00", endsAt: null },
      ]);
    });

    it.each([
      "開場13:30 開演15:00（未定）",
      "開場13:30（未定） 開演15:00",
      "開場/開演 13:30/15:00（未定）",
      "開場/開演 13:30（予定）/15:00",
    ])(
      "keeps the event date-only when a clock is marked undecided (%s)",
      async (times) => {
        const draft = await acquireWith({
          description: `<p>日程：10月10日（土） 場所：Test Hall ${times}</p>`,
        });
        expect(draft.proposal.occurrences).toEqual([]);
      },
    );

    it.each([
      "開場13:30／15:00開演",
      "開場13:30/15:00開演",
      "開場13:30 ／ 15:00開演",
    ])(
      "binds a clock after a slash to its own label, not to the previous label (%s)",
      async (times) => {
        const draft = await acquireWith({
          description: `<p>日程：10月10日（土） 場所：Test Hall ${times}</p>`,
        });
        expect(draft.proposal.occurrences).toEqual([
          {
            doorsAt: "2026-10-10T13:30:00+09:00",
            startsAt: "2026-10-10T15:00:00+09:00",
            endsAt: null,
          },
        ]);
      },
    );

    it.each([
      "開演15:00 / 18:00終演",
      "開演15:00／18:00終演",
      "開場13:30 開演15:00 / 18:00終演",
      "開場/開演 13:30/15:00 / 18:00終演",
    ])(
      "does not treat a closing time as an extra start candidate (%s)",
      async (times) => {
        const draft = await acquireWith({
          description: `<p>日程：10月10日（土） 場所：Test Hall ${times}</p>`,
        });
        expect(draft.proposal.occurrences).toEqual([
          {
            doorsAt: times.includes("13:30")
              ? "2026-10-10T13:30:00+09:00"
              : null,
            startsAt: "2026-10-10T15:00:00+09:00",
            endsAt: null,
          },
        ]);
      },
    );

    it.each([
      ["15:00開演 18:00終演", null],
      ["15:00開演 18:00終了", null],
      ["13:30開場 15:00開演", "2026-10-10T13:30:00+09:00"],
      ["13:30 開場 15:00 開演", "2026-10-10T13:30:00+09:00"],
      ["13:30開場 15:00開演 18:00終演", "2026-10-10T13:30:00+09:00"],
      ["開場13:30 開演15:00 終演18:00", "2026-10-10T13:30:00+09:00"],
      ["開演15:00 終演18:00", null],
      ["開演15:00 終演", null],
    ])(
      "binds each clock to the label written on its own side (%s)",
      async (times, doorsAt) => {
        const draft = await acquireWith({
          description: `<p>日程：10月10日（土） ${times}</p>`,
        });
        expect(draft.proposal.occurrences).toEqual([
          { doorsAt, startsAt: "2026-10-10T15:00:00+09:00", endsAt: null },
        ]);
      },
    );

    it.each([
      "15:00開演 18:00",
      "開場13:30 開演",
      "13:30開場 15:00開演（予定）",
    ])(
      "keeps the event date-only when a label run is ambiguous or tentative (%s)",
      async (times) => {
        const draft = await acquireWith({
          description: `<p>日程：10月10日（土） ${times}</p>`,
        });
        expect(draft.proposal.occurrences).toEqual([]);
      },
    );

    it("reads paired doors and start clocks", async () => {
      const draft = await acquireWith({
        description: "<p>日程：10月10日（土） 開場/開演 13:30/15:00</p>",
      });
      expect(draft.proposal.occurrences).toEqual([
        {
          doorsAt: "2026-10-10T13:30:00+09:00",
          startsAt: "2026-10-10T15:00:00+09:00",
          endsAt: null,
        },
      ]);
    });

    it("fills a missing API venue from the body and still reads the times", async () => {
      const draft = await acquireWith({
        venue: [],
        description:
          "<p>日程：10月10日（土） 場所：Body Hall 開場13:30 開演15:00</p>",
      });
      expect(draft.proposal.venue).toBe("Body Hall");
      expect(draft.proposal.occurrences).toEqual([
        {
          doorsAt: "2026-10-10T13:30:00+09:00",
          startsAt: "2026-10-10T15:00:00+09:00",
          endsAt: null,
        },
      ]);
    });

    it("never overrides an API venue with the body venue", async () => {
      const draft = await acquireWith({
        description:
          "<p>日程：10月10日（土） 場所：Body Hall 開場13:30 開演15:00</p>",
      });
      expect(draft.proposal.venue).toBe("Test Hall");
      expect(draft.proposal.occurrences).toHaveLength(1);
    });

    it("places the occurrence on the single body-named day of a multi-day event", async () => {
      const draft = await acquireWith({
        end_date: "2026-10-11 23:59:59",
        description:
          "<p>日程：10月11日（日） 場所：Test Hall 開場13:30 開演15:00</p>",
      });
      expect(draft.proposal.occurrences).toEqual([
        {
          doorsAt: "2026-10-11T13:30:00+09:00",
          startsAt: "2026-10-11T15:00:00+09:00",
          endsAt: null,
        },
      ]);
    });

    it("keeps a multi-day event date-only when the body names several days", async () => {
      const draft = await acquireWith({
        end_date: "2026-10-11 23:59:59",
        description:
          "<p>日程：10月10日（土）・11日（日） 場所：Test Hall 開場13:30 開演15:00</p>",
      });
      expect(draft.proposal.occurrences).toEqual([]);
    });

    it("keeps the event date-only when the body names a day outside the event", async () => {
      const draft = await acquireWith({
        description:
          "<p>日程：10月12日（月） 場所：Test Hall 開場13:30 開演15:00</p>",
      });
      expect(draft.proposal.occurrences).toEqual([]);
    });

    it.each([
      [
        "2026-10-11",
        "日程：10月10日（土） 開演15:00、10月11日（日） 開演15:00",
      ],
      [
        "2026-10-11",
        "日程：10月10日（土） 開場13:30 開演15:00 10月11日（日） 開場13:30 開演15:00",
      ],
      ["2026-10-11", "日程：10/10（土） 開演15:00 10/11（日） 開演15:00"],
      ["2026-10-11", "日程：10月10日（土） 開演15:00 10.11（日） 開演15:00"],
      [
        "2026-10-10",
        "日程：10月10日（土） 開演15:00、10月11日（日） 開演15:00",
      ],
      [
        "2026-10-11",
        "日程：10月10日（土） 開演15:00 ／ 10月11日（日） 開演15:00",
      ],
      [
        "2026-10-11",
        "日程：10月10日（土） 開演15:00</p><p>10月11日（日） 開演15:00",
      ],
      ["2026-10-11", "日程：10月10日（土） 開演15:00、11日（日） 開演15:00"],
      [
        "2026-10-11",
        "日程：10月10日（土） 開場13:30 開演15:00 11日（日） 開場13:30 開演15:00",
      ],
      ["2026-10-11", "日程：10月10日（土） 開演15:00、11（日） 開演15:00"],
      ["2026-10-10", "日程：10月10日（土） 開演15:00、11日（日） 開演15:00"],
    ])(
      "keeps the event date-only when another day follows the start label (until %s: %s)",
      async (endsOn, overview) => {
        const draft = await acquireWith({
          end_date: `${endsOn} 23:59:59`,
          description: `<p>${overview}</p>`,
        });
        expect(draft.proposal.occurrences).toEqual([]);
      },
    );

    it.each([
      "日程：10月10日（土） 開演15:00 場所：渋谷区道玄坂2-14-8",
      "日程：10月10日（土） 開演15:00、10月10日（土） 終演18:00",
      "日程：10月10日（土） 開演15:00 ※10日（土）は物販あり",
    ])(
      "still reads the overview when nothing after the start label names another day (%s)",
      async (overview) => {
        const draft = await acquireWith({ description: `<p>${overview}</p>` });
        expect(draft.proposal.occurrences).toEqual([
          {
            doorsAt: null,
            startsAt: "2026-10-10T15:00:00+09:00",
            endsAt: null,
          },
        ]);
      },
    );

    it.each([
      ["開演15時半", null, "2026-10-10T15:30:00+09:00"],
      [
        "開場13時半 開演15時半",
        "2026-10-10T13:30:00+09:00",
        "2026-10-10T15:30:00+09:00",
      ],
      ["午後3時半開演", null, "2026-10-10T15:30:00+09:00"],
      [
        "開場/開演 13時半/15時半",
        "2026-10-10T13:30:00+09:00",
        "2026-10-10T15:30:00+09:00",
      ],
      ["開演15時 半", null, "2026-10-10T15:30:00+09:00"],
      ["開演15時<span>半</span>", null, "2026-10-10T15:30:00+09:00"],
      [
        "開場13時 半 開演15時 半",
        "2026-10-10T13:30:00+09:00",
        "2026-10-10T15:30:00+09:00",
      ],
      [
        "開場/開演 13時<span>半</span>/15時<span>半</span>",
        "2026-10-10T13:30:00+09:00",
        "2026-10-10T15:30:00+09:00",
      ],
    ])(
      "reads 時半 as half past the hour, never as the full hour (%s)",
      async (times, doorsAt, startsAt) => {
        const draft = await acquireWith({
          description: `<p>日程：10月10日（土） ${times}</p>`,
        });
        expect(draft.proposal.occurrences).toEqual(
          startsAt === null ? [] : [{ doorsAt, startsAt, endsAt: null }],
        );
      },
    );

    it.each([
      ["午後3:00開演", null, "2026-10-10T15:00:00+09:00"],
      ["開演 午後3:00", null, "2026-10-10T15:00:00+09:00"],
      ["開演午後 3：00", null, "2026-10-10T15:00:00+09:00"],
      ["午前11:00開演", null, "2026-10-10T11:00:00+09:00"],
      [
        "開場午前10:30 開演午前11:00",
        "2026-10-10T10:30:00+09:00",
        "2026-10-10T11:00:00+09:00",
      ],
      [
        "開場/開演 午後1:30/午後3:00",
        "2026-10-10T13:30:00+09:00",
        "2026-10-10T15:00:00+09:00",
      ],
      ["午後12:30開演", null, "2026-10-10T12:30:00+09:00"],
      ["午前12:30開演", null, "2026-10-10T00:30:00+09:00"],
    ])(
      "reads 午前/午後 before a colon clock as part of the clock (%s)",
      async (times, doorsAt, startsAt) => {
        const draft = await acquireWith({
          description: `<p>日程：10月10日（土） ${times}</p>`,
        });
        expect(draft.proposal.occurrences).toEqual([
          { doorsAt, startsAt, endsAt: null },
        ]);
      },
    );

    it.each(["3:00午後開演", "開演3:00午後", "開場/開演 1:30/3:00午後"])(
      "never registers a clock whose 午前/午後 it cannot read (%s)",
      async (times) => {
        const draft = await acquireWith({
          description: `<p>日程：10月10日（土） ${times}</p>`,
        });
        expect(draft.proposal.occurrences).toEqual([]);
      },
    );

    it("ignores a malformed description instead of failing the scan", async () => {
      const draft = await acquireWith({ description: 42 });
      expect(draft.proposal.occurrences).toEqual([]);
      expect(draft.proposal.venue).toBe("Test Hall");
    });
  });
});
