import { describe, expect, it } from "vitest";
import {
  assertAllowedSourceUrl,
  getOfficialSource,
  OfficialSourceRegistryError,
} from "../source-registry";
import {
  createSkiyakiCalendarAdapter,
  parseSkiyakiCalendar,
} from "./skiyaki-calendar";
import type { OfficialHtmlDocument } from "./http";

const source = getOfficialSource("event.cynhn.calendar");
if (source === null) throw new Error("test source missing");

// Synthetic markup mirroring the 2026-12 public vertical calendar shape:
// one row per day, several entries per day, multi-day entries repeated.
const dayRow = (datetime: string, entries: string) =>
  `<li class="list-group-item day-sat"><span class="time"><time datetime="${datetime}">${datetime}<small class="day-name">(土)</small></time></span>${entries}</li>`;
const entry = (id: string, tagClass: string, title: string) =>
  `<div><a href="/contents/${id}" class="btn btn-primary btn-xs category-information ${tagClass}"><span class="fc-event-inner">${title}</span></a></div>`;

// The CYNHN index links the previous, next, and current month, as observed
// on 2026-12-15 (`/vertical_calendar/2027/1`, month not zero-padded).
const monthLink = (href: string) =>
  `<a href="${href}" class="btn btn-default"><i class="fa fa-chevron-right"></i></a>`;
const monthNav = (previous: string, next: string, current: string) =>
  monthLink(previous) + monthLink(next) + monthLink(current);
const december = (rows: string) =>
  `${monthNav("/vertical_calendar/2026/11", "/vertical_calendar/2027/1", "/vertical_calendar/2026/12")}<ul>${rows}</ul>`;
const cynhnJanuaryUrl = "https://cynhn.com/vertical_calendar/2027/1";
const emptyJanuary = `<ul>${dayRow("2027-01-01", "")}</ul>`;

describe("SKIYAKI calendar parser", () => {
  it("identifies the index page when its calendar format is unreadable", async () => {
    const adapter = createSkiyakiCalendarAdapter(async (_source, url) =>
      document(
        url,
        `<li class="list-group-item tag-event"><a href="/contents/101">Unreadable row</a></li>`,
      ),
    );

    await expect(adapter.acquire(source)).rejects.toMatchObject({
      name: "SourceParseFailure",
      canonicalUrl: source.canonicalUrl,
    });
  });

  it.each([
    {
      sourceId: "event.meme-tokyo.calendar",
      rawDate: "2026年 09月 05日",
      group: { key: "idol-meme-tokyo", displayName: "ミームトーキョー" },
    },
    {
      sourceId: "event.arcana-project.calendar",
      rawDate: "2026-09-05",
      group: { key: "arcana-project", displayName: "ARCANA PROJECT" },
    },
  ])(
    "reuses the family adapter for $sourceId",
    async ({ sourceId, rawDate, group }) => {
      const additionalSource = getOfficialSource(sourceId);
      if (additionalSource === null) throw new Error("test source missing");
      const adapter = createSkiyakiCalendarAdapter(async (_source, url) =>
        document(
          url,
          url === additionalSource.canonicalUrl
            ? `<li class="list-group-item"><time datetime="${rawDate}"></time><a href="/contents/101" class="tag-event"><span class="fc-event-inner">Physical live</span></a></li>`
            : `<meta property="og:description" content="会場：Test Hall OPEN 18:00 START 19:00">`,
        ),
      );

      const [draft] = await adapter.acquire(additionalSource);
      expect(draft?.candidateKind).toBe("event");
      if (draft?.candidateKind !== "event")
        throw new Error("event draft missing");
      expect(draft.proposal.sourceKey).toBe(
        `skiyaki:${new URL(additionalSource.canonicalUrl).hostname}:101`,
      );
      expect(draft.proposal.startsOn).toBe("2026-09-05");
      expect(draft.proposal.genre).toBe("idol");
      expect(draft.proposal.groups).toEqual([group]);
      expect(draft.proposal.occurrences).toEqual([
        {
          doorsAt: "2026-09-05T18:00:00+09:00",
          startsAt: "2026-09-05T19:00:00+09:00",
          endsAt: null,
        },
      ]);
    },
  );

  it("fails closed on an invalid Japanese calendar date", () => {
    const memeSource = getOfficialSource("event.meme-tokyo.calendar");
    if (memeSource === null) throw new Error("test source missing");
    expect(() =>
      parseSkiyakiCalendar(
        memeSource,
        `<li class="list-group-item tag-event"><time datetime="2026年 02月 30日"></time><a href="/contents/101">Invalid day</a></li>`,
      ),
    ).toThrow();
  });

  it("uses the host and stable content id without inventing a missing time", async () => {
    const adapter = createSkiyakiCalendarAdapter(async (_source, url) => {
      const body =
        url === source.canonicalUrl
          ? december(
              `<li class="list-group-item tag-live"><time datetime="2026-12-10"></time><a href="/contents/101"><span class="fc-event-inner">Physical live</span></a></li>`,
            )
          : url === cynhnJanuaryUrl
            ? emptyJanuary
            : `<meta property="og:description" content="会場：Spotify O-WEST">`;
      return document(url, body);
    });
    const [draft] = await adapter.acquire(source);
    expect(draft?.candidateKind).toBe("event");
    if (draft?.candidateKind !== "event")
      throw new Error("event draft missing");
    expect(draft.proposal.sourceKey).toBe("skiyaki:cynhn.com:101");
    expect(draft.proposal.genre).toBe("idol");
    expect(draft.proposal.occurrences).toEqual([]);
  });

  it("separates physical, online, media, and release rows with stable content ids", () => {
    const facts = parseSkiyakiCalendar(
      source,
      `
      <ul>
        <li class="list-group-item tag-live"><time datetime="2026-10-10"></time><a href="/contents/101"><span class="fc-event-inner">Physical live</span></a></li>
        <li class="list-group-item tag-live_stream"><time datetime="2026-10-11"></time><a href="/contents/102"><span class="fc-event-inner">Stream</span></a></li>
        <li class="list-group-item tag-media"><time datetime="2026-10-12"></time><a href="/contents/103"><span class="fc-event-inner">Radio</span></a></li>
        <li class="list-group-item tag-release"><time datetime="2026-10-13"></time><a href="/contents/104"><span class="fc-event-inner">New release</span></a></li>
      </ul>`,
    );
    expect(
      facts.map(({ officialId, relevance }) => ({ officialId, relevance })),
    ).toEqual([
      { officialId: "101", relevance: "physical_event" },
      { officialId: "102", relevance: "online_only" },
      { officialId: "103", relevance: "media" },
      { officialId: "104", relevance: "release" },
    ]);
  });

  it("reads every entry of a day row with its own tag and title", () => {
    const facts = parseSkiyakiCalendar(
      source,
      `<ul>${dayRow("2026-12-27", entry("201", "tag-live", "Live A") + entry("202", "tag-release", "Release B") + entry("203", "", "Untagged C"))}${dayRow("2026-12-28", "")}</ul>`,
    );
    expect(facts).toEqual([
      expect.objectContaining({
        officialId: "201",
        title: "Live A",
        relevance: "physical_event",
        startsOn: "2026-12-27",
        endsOn: "2026-12-27",
      }),
      expect.objectContaining({
        officialId: "202",
        title: "Release B",
        relevance: "release",
      }),
      expect.objectContaining({
        officialId: "203",
        title: "Untagged C",
        relevance: "other",
      }),
    ]);
  });

  it("collapses a multi-day entry into one identity with a contiguous range", async () => {
    const memeSource = getOfficialSource("event.meme-tokyo.calendar");
    if (memeSource === null) throw new Error("test source missing");
    const exhibit = entry("301", "tag-event", "Exhibit");
    const requested: string[] = [];
    const adapter = createSkiyakiCalendarAdapter(async (_source, url) => {
      requested.push(url);
      return document(
        url,
        url === memeSource.canonicalUrl
          ? `<ul>${dayRow("2026年 12月 18日", exhibit)}${dayRow("2026年 12月 19日", exhibit + entry("302", "tag-event", "Same-day live"))}${dayRow("2026年 12月 20日", exhibit)}</ul>`
          : `<meta property="og:description" content="会場：Test Hall OPEN 18:00 START 19:00">`,
      );
    });

    const drafts = await adapter.acquire(memeSource);
    expect(requested).toEqual([
      memeSource.canonicalUrl,
      "https://www.memetokyo.com/contents/301",
      "https://www.memetokyo.com/contents/302",
    ]);
    const proposals = drafts.map((draft) =>
      draft.candidateKind === "event" ? draft.proposal : null,
    );
    expect(proposals).toEqual([
      expect.objectContaining({
        sourceKey: "skiyaki:www.memetokyo.com:301",
        startsOn: "2026-12-18",
        endsOn: "2026-12-20",
        occurrences: [],
      }),
      expect.objectContaining({
        sourceKey: "skiyaki:www.memetokyo.com:302",
        startsOn: "2026-12-19",
        endsOn: "2026-12-19",
        occurrences: [
          {
            doorsAt: "2026-12-19T18:00:00+09:00",
            startsAt: "2026-12-19T19:00:00+09:00",
            endsAt: null,
          },
        ],
      }),
    ]);
  });

  it.each([
    {
      name: "non-contiguous days",
      html:
        dayRow("2026-12-01", entry("401", "tag-live", "Live")) +
        dayRow("2026-12-03", entry("401", "tag-live", "Live")),
    },
    {
      name: "a title that changes between days",
      html:
        dayRow("2026-12-01", entry("401", "tag-live", "Live")) +
        dayRow("2026-12-02", entry("401", "tag-live", "Other")),
    },
    {
      name: "a tag that changes between days",
      html:
        dayRow("2026-12-01", entry("401", "tag-live", "Live")) +
        dayRow("2026-12-02", entry("401", "tag-live_stream", "Live")),
    },
  ])("fails closed on a repeated identity with $name", ({ html }) => {
    expect(() => parseSkiyakiCalendar(source, `<ul>${html}</ul>`)).toThrow();
  });

  it("fails closed before detail fetches when the listing exceeds the request cap", async () => {
    const requested: string[] = [];
    const rows = Array.from({ length: 31 }, (_, index) =>
      dayRow(
        `2026-12-${String(index + 1).padStart(2, "0")}`,
        entry(String(500 + index), "tag-live", `Live ${index}`),
      ),
    ).join("");
    const adapter = createSkiyakiCalendarAdapter(async (_source, url) => {
      requested.push(url);
      return document(url, `<ul>${rows}</ul>`);
    });

    await expect(adapter.acquire(source)).rejects.toMatchObject({
      name: "SourceParseFailure",
      reason: "request_limit",
      canonicalUrl: source.canonicalUrl,
    });
    expect(requested).toEqual([source.canonicalUrl]);
  });

  it("fetches detail pages at most two at a time", async () => {
    let inFlight = 0;
    let peak = 0;
    const rows = Array.from({ length: 5 }, (_, index) =>
      dayRow(
        `2026-12-0${index + 1}`,
        entry(String(600 + index), "tag-live", `Live ${index}`),
      ),
    ).join("");
    const adapter = createSkiyakiCalendarAdapter(async (_source, url) => {
      if (url === source.canonicalUrl) return document(url, december(rows));
      if (url === cynhnJanuaryUrl) return document(url, emptyJanuary);
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 1));
      inFlight -= 1;
      return document(url, "");
    });

    const drafts = await adapter.acquire(source);
    expect(drafts).toHaveLength(5);
    expect(peak).toBeLessThanOrEqual(2);
  });

  describe("unchanged rescans (#634 gate 3)", () => {
    // SKIYAKI embeds a fresh csrf-token in every response, observed on the
    // CYNHN index and detail pages on 2026-12-15.
    const scan = async (token: string, start = "START 17:00") => {
      const csrf = `<meta content="${token}" name="csrf-token" />`;
      const adapter = createSkiyakiCalendarAdapter(async (_source, url) => {
        const body =
          url === source.canonicalUrl
            ? `${csrf}${december(`${dayRow("2026-12-07", entry("1122506", "tag-live", "Live A"))}${dayRow("2026-12-08", entry("1115676", "tag-live", "Live B"))}${dayRow("2026-12-09", entry("1115676", "tag-live", "Live B"))}`)}`
            : url === cynhnJanuaryUrl
              ? `${csrf}${emptyJanuary}`
              : `${csrf}<meta property="og:description" content="会場：Test Hall 時間：OPEN 16:30 / ${start}">`;
        // The raw-body hash differs on every fetch, as in production.
        return { ...document(url, body), contentHash: token.repeat(64) };
      });
      return (await adapter.acquire(source)).map((draft) => {
        if (draft.candidateKind !== "event") throw new Error("event expected");
        return {
          officialExternalId: draft.officialExternalId,
          sourceKey: draft.proposal.sourceKey,
          contentHash: draft.contentHash,
          proposal: draft.proposal,
        };
      });
    };

    it("keeps identity, hash, and candidate count stable across fetches", async () => {
      const first = await scan("a");
      const second = await scan("b");
      expect(first).toHaveLength(2);
      expect(second).toEqual(first);
      expect(first.map(({ sourceKey }) => sourceKey)).toEqual([
        "skiyaki:cynhn.com:1122506",
        "skiyaki:cynhn.com:1115676",
      ]);
    });

    it("changes the hash only for the entry whose facts changed", async () => {
      const before = await scan("a");
      const after = await scan("b", "START 18:00");
      expect(after.map(({ sourceKey }) => sourceKey)).toEqual(
        before.map(({ sourceKey }) => sourceKey),
      );
      // The single-day entry gains a different start; the multi-day entry
      // carries no Occurrence, so its facts and hash are unchanged.
      expect(after[0]?.contentHash).not.toBe(before[0]?.contentHash);
      expect(after[1]?.contentHash).toBe(before[1]?.contentHash);
    });
  });

  // Flattened og:description shapes observed on CYNHN detail pages on
  // 2026-12-15 (addresses and long credits shortened).
  it.each([
    {
      shape: "English labels after the venue",
      description:
        "「MUD PARTY」 日程：2026年12月7日(月) 会場：Spotify O-WEST 時間：OPEN 16:30 / START 17:00 料金：¥3,500",
      venue: "Spotify O-WEST",
      doors: "16:30",
      start: "17:00",
    },
    {
      shape: "clock-first Japanese labels after a performer list",
      description:
        "「まとフェス2026」 日：2026年12月8日（火） 会場：浅草花劇場 出演：A / B / CYNHN 時間：17:45開場 / 18:30開演 チケット...",
      venue: "浅草花劇場",
      doors: "17:45",
      start: "18:30",
    },
    {
      shape: "label-first Japanese clocks without a venue label",
      description:
        "「定期イベント」 日：2026年12月16日（水） 時間：開場19:00 / 開演19:30 チケット：¥2,800",
      venue: null,
      doors: "19:00",
      start: "19:30",
    },
    {
      shape: "a closing time after the start",
      description:
        "「大忘年会」 日：2026年12月26日(土) 会場：大阪•心斎橋SUNHALL 時間：開場10:30/開演11:00/閉館21:30頃 チケット価格：前売3500円",
      venue: "大阪•心斎橋SUNHALL",
      doors: "10:30",
      start: "11:00",
    },
    {
      shape: "a postal address after the venue",
      description:
        "LEGEND SONGS 開催日：2026年12月29日(火) 会場：KANDA SQUARE HALL （〒101-0054 東京都千代田区） 時間：開場 14:00 / 開演 15:00 出演者： A",
      venue: "KANDA SQUARE HALL",
      doors: "14:00",
      start: "15:00",
    },
    {
      shape: "■ labels and an unlabelled time range",
      description:
        "たむちゃんず ■日時：2026年12月10日(木) ■時間：19:30〜21:30（1部制） ■場所：gallery&amp;barくらげ(東京都新宿区) ■料金：¥5,000",
      venue: "gallery&barくらげ(東京都新宿区)",
      doors: null,
      start: null,
    },
    {
      shape: "a venue list cut by the description truncation",
      description:
        "「年末感謝祭」 日程：2026年12月27日(日) 会場：Spotify O-EAST / Spotify O-WEST / duo MUSIC EXCHANGE / cl...",
      venue: null,
      doors: null,
      start: null,
    },
    {
      shape: "label-first 時・分 clocks",
      description: "会場：Test Hall 時間：開場18時00分 / 開演19時30分",
      venue: "Test Hall",
      doors: "18:00",
      start: "19:30",
    },
    {
      shape: "a 午後 start clock without minutes",
      description: "会場：Test Hall 開演：午後7時",
      venue: "Test Hall",
      doors: null,
      start: "19:00",
    },
    {
      shape: "label-first parenthesised clocks",
      description: "会場：Test Hall 時間：開場（18:00） / 開演（19:30）",
      venue: "Test Hall",
      doors: "18:00",
      start: "19:30",
    },
    {
      shape: "a label-first half-width parenthesised clock",
      description: "会場：Test Hall 開演(19:30)",
      venue: "Test Hall",
      doors: null,
      start: "19:30",
    },
    {
      shape: "clock-first 時・分 and 午後 clocks",
      description: "会場：Test Hall 時間：午後5時30分開場 / 18時開演",
      venue: "Test Hall",
      doors: "17:30",
      start: "18:00",
    },
    {
      shape: "a 午後 doors clock that must not double as the start",
      description: "会場：Test Hall 時間：開場午後6時開演 未定",
      venue: "Test Hall",
      doors: null,
      start: null,
    },
    {
      shape: "a doors clock that must not double as the start",
      description: "会場：Test Hall 時間：開場18:00開演 未定",
      venue: "Test Hall",
      doors: null,
      start: null,
    },
  ])(
    "reads only explicit detail facts for $shape",
    async ({ description, venue, doors, start }) => {
      const adapter = createSkiyakiCalendarAdapter(async (_source, url) =>
        document(
          url,
          url === source.canonicalUrl
            ? december(dayRow("2026-12-07", entry("701", "tag-live", "Live")))
            : url === cynhnJanuaryUrl
              ? emptyJanuary
              : `<meta property="og:description" content="${description}">`,
        ),
      );
      const [draft] = await adapter.acquire(source);
      if (draft?.candidateKind !== "event")
        throw new Error("event draft missing");
      expect(draft.proposal.venue).toBe(venue);
      expect(draft.proposal.occurrences).toEqual(
        start === null
          ? []
          : [
              {
                doorsAt: doors === null ? null : `2026-12-07T${doors}:00+09:00`,
                startsAt: `2026-12-07T${start}:00+09:00`,
                endsAt: null,
              },
            ],
      );
    },
  );

  it("fails closed when calendar rows exist but required identity facts are malformed", () => {
    expect(() =>
      parseSkiyakiCalendar(
        source,
        `<li class="list-group-item tag-live"><a href="/contents/nope">broken</a></li>`,
      ),
    ).toThrow();
  });
});

describe("SKIYAKI calendar next-month read (CYNHN)", () => {
  const detailHtml = `<meta property="og:description" content="会場：Test Hall OPEN 18:00 START 19:00">`;
  const pages = (index: string, january: string, requested: string[] = []) =>
    createSkiyakiCalendarAdapter(async (_source, url) => {
      requested.push(url);
      if (url === source.canonicalUrl) return document(url, index);
      if (url === cynhnJanuaryUrl) return document(url, january);
      return document(url, detailHtml);
    });
  const proposalsOf = (
    drafts: Awaited<ReturnType<ReturnType<typeof pages>["acquire"]>>,
  ) =>
    drafts.map((draft) => {
      if (draft.candidateKind !== "event") throw new Error("event expected");
      return draft.proposal;
    });

  it("follows the index's next-month link and imports that month's entries", async () => {
    const requested: string[] = [];
    const adapter = pages(
      december(dayRow("2026-12-20", entry("801", "tag-live", "December live"))),
      `<ul>${dayRow("2027-01-01", "")}${dayRow("2027-01-10", entry("802", "tag-live", "January live"))}</ul>`,
      requested,
    );

    const proposals = proposalsOf(await adapter.acquire(source));
    expect(requested).toEqual([
      source.canonicalUrl,
      cynhnJanuaryUrl,
      "https://cynhn.com/contents/801",
      "https://cynhn.com/contents/802",
    ]);
    expect(proposals).toEqual([
      expect.objectContaining({
        sourceKey: "skiyaki:cynhn.com:801",
        startsOn: "2026-12-20",
        endsOn: "2026-12-20",
      }),
      expect.objectContaining({
        sourceKey: "skiyaki:cynhn.com:802",
        title: "January live",
        startsOn: "2027-01-10",
        endsOn: "2027-01-10",
        genre: "idol",
        groups: [{ key: "idol-cynhn", displayName: "CYNHN" }],
        occurrences: [
          {
            doorsAt: "2027-01-10T18:00:00+09:00",
            startsAt: "2027-01-10T19:00:00+09:00",
            endsAt: null,
          },
        ],
      }),
    ]);
  });

  it("merges a month-spanning entry listed on both pages into one identity fetched once", async () => {
    const requested: string[] = [];
    const span = entry("901", "tag-event", "Countdown");
    const adapter = pages(
      december(
        dayRow("2026-12-30", span) +
          dayRow("2026-12-31", span + entry("902", "tag-live", "Eve live")),
      ),
      `<ul>${dayRow("2027-01-01", span)}${dayRow("2027-01-02", span + entry("903", "tag-live", "New year live"))}</ul>`,
      requested,
    );

    const proposals = proposalsOf(await adapter.acquire(source));
    expect(proposals.map(({ sourceKey }) => sourceKey)).toEqual([
      "skiyaki:cynhn.com:901",
      "skiyaki:cynhn.com:902",
      "skiyaki:cynhn.com:903",
    ]);
    expect(proposals[0]).toEqual(
      expect.objectContaining({
        title: "Countdown",
        startsOn: "2026-12-30",
        endsOn: "2027-01-02",
        occurrences: [],
      }),
    );
    expect(
      requested.filter((url) => url === "https://cynhn.com/contents/901"),
    ).toHaveLength(1);
    expect(requested).toHaveLength(2 + 3);
  });

  it.each([
    {
      name: "a gap between the two months",
      december: dayRow("2026-12-30", entry("911", "tag-live", "Live")),
      january: dayRow("2027-01-01", entry("911", "tag-live", "Live")),
    },
    {
      name: "a title that changes on the next-month page",
      december: dayRow("2026-12-31", entry("911", "tag-live", "Live")),
      january: dayRow("2027-01-01", entry("911", "tag-live", "Other")),
    },
    {
      name: "a tag that changes on the next-month page",
      december: dayRow("2026-12-31", entry("911", "tag-live", "Live")),
      january: dayRow("2027-01-01", entry("911", "tag-live_stream", "Live")),
    },
  ])(
    "fails closed before detail fetches on a merged identity with $name",
    async ({ december: decemberRows, january }) => {
      const requested: string[] = [];
      const adapter = pages(
        december(decemberRows),
        `<ul>${january}</ul>`,
        requested,
      );
      await expect(adapter.acquire(source)).rejects.toMatchObject({
        name: "SourceParseFailure",
        reason: "unsupported_format",
      });
      expect(requested).toEqual([source.canonicalUrl, cynhnJanuaryUrl]);
    },
  );

  it.each([
    {
      name: "no next-month link",
      index: `${monthLink("/vertical_calendar/2026/11")}<ul>${dayRow("2026-12-01", "")}</ul>`,
    },
    {
      name: "a monthly link with an unexpected shape",
      index: `${monthNav("/vertical_calendar/2026/11", "/vertical_calendar/2027/01/extra", "/vertical_calendar/2026/12")}<ul>${dayRow("2026-12-01", "")}</ul>`,
    },
    {
      name: "a monthly link with an impossible month",
      index: `${monthNav("/vertical_calendar/2026/11", "/vertical_calendar/2026/13", "/vertical_calendar/2026/12")}<ul>${dayRow("2026-12-01", "")}</ul>`,
    },
    {
      name: "a next link that skips a month",
      index: `${monthNav("/vertical_calendar/2026/11", "/vertical_calendar/2027/2", "/vertical_calendar/2026/12")}<ul>${dayRow("2026-12-01", "")}</ul>`,
    },
    {
      name: "index rows spanning two months",
      index: december(dayRow("2026-12-31", "") + dayRow("2027-01-01", "")),
    },
  ])("fails closed on the index page with $name", async ({ index }) => {
    const requested: string[] = [];
    await expect(
      pages(index, emptyJanuary, requested).acquire(source),
    ).rejects.toMatchObject({
      name: "SourceParseFailure",
      reason: "unsupported_format",
      canonicalUrl: source.canonicalUrl,
    });
    expect(requested).toEqual([source.canonicalUrl]);
  });

  it("accepts a zero-padded next-month link", async () => {
    const requested: string[] = [];
    const adapter = pages(
      `${monthNav("/vertical_calendar/2026/11", "/vertical_calendar/2027/01", "/vertical_calendar/2026/12")}<ul>${dayRow("2026-12-01", "")}</ul>`,
      emptyJanuary,
      requested,
    );
    // The stub serves January only at the unpadded URL, so the padded URL
    // returns a detail-shaped page without day rows and must fail closed.
    await expect(adapter.acquire(source)).rejects.toMatchObject({
      name: "SourceParseFailure",
      canonicalUrl: "https://cynhn.com/vertical_calendar/2027/01",
    });
    expect(requested).toEqual([
      source.canonicalUrl,
      "https://cynhn.com/vertical_calendar/2027/01",
    ]);
  });

  it("fails closed when the next-month page shows another month", async () => {
    const requested: string[] = [];
    // e.g. a redirect back to the default current-month index.
    const adapter = pages(
      december(dayRow("2026-12-01", entry("921", "tag-live", "Live"))),
      december(dayRow("2026-12-01", entry("921", "tag-live", "Live"))),
      requested,
    );
    await expect(adapter.acquire(source)).rejects.toMatchObject({
      name: "SourceParseFailure",
      reason: "unsupported_format",
      canonicalUrl: cynhnJanuaryUrl,
    });
    expect(requested).toEqual([source.canonicalUrl, cynhnJanuaryUrl]);
  });

  it("lets only CYNHN's next-month page through the allowlist", () => {
    expect(assertAllowedSourceUrl(source, cynhnJanuaryUrl)).toBe(
      cynhnJanuaryUrl,
    );
    expect(assertAllowedSourceUrl(source, source.canonicalUrl)).toBe(
      source.canonicalUrl,
    );
    expect(
      assertAllowedSourceUrl(source, "https://cynhn.com/contents/101"),
    ).toBe("https://cynhn.com/contents/101");
    for (const [sourceId, monthUrl] of [
      [
        "event.meme-tokyo.calendar",
        "https://www.memetokyo.com/vertical_calendar/2027/1",
      ],
      [
        "event.arcana-project.calendar",
        "https://arcana-project.com/calendar/2027/1",
      ],
    ] as const) {
      const other = getOfficialSource(sourceId);
      if (other === null) throw new Error("test source missing");
      expect(() => assertAllowedSourceUrl(other, monthUrl)).toThrow(
        OfficialSourceRegistryError,
      );
      expect(assertAllowedSourceUrl(other, other.canonicalUrl)).toBe(
        other.canonicalUrl,
      );
    }
  });

  it("applies the 30-detail cap to both months combined", async () => {
    const requested: string[] = [];
    const rows = (month: string, base: number, count: number) =>
      Array.from({ length: count }, (_, index) =>
        dayRow(
          `${month}-${String(index + 1).padStart(2, "0")}`,
          entry(String(base + index), "tag-live", `Live ${base + index}`),
        ),
      ).join("");
    const adapter = pages(
      december(rows("2026-12", 1000, 20)),
      `<ul>${rows("2027-01", 2000, 11)}</ul>`,
      requested,
    );

    await expect(adapter.acquire(source)).rejects.toMatchObject({
      name: "SourceParseFailure",
      reason: "request_limit",
      canonicalUrl: source.canonicalUrl,
    });
    expect(requested).toEqual([source.canonicalUrl, cynhnJanuaryUrl]);

    const atCap = pages(
      december(rows("2026-12", 1000, 20)),
      `<ul>${rows("2027-01", 2000, 10)}</ul>`,
    );
    await expect(atCap.acquire(source)).resolves.toHaveLength(30);
  });

  it.each(["event.meme-tokyo.calendar", "event.arcana-project.calendar"])(
    "keeps %s on its single index page even when it links a next month",
    async (sourceId) => {
      const other = getOfficialSource(sourceId);
      if (other === null) throw new Error("test source missing");
      const origin = new URL(other.canonicalUrl).origin;
      const requested: string[] = [];
      const adapter = createSkiyakiCalendarAdapter(async (_source, url) => {
        requested.push(url);
        return document(
          url,
          url === other.canonicalUrl
            ? december(dayRow("2026-12-20", entry("931", "tag-live", "Live")))
            : detailHtml,
        );
      });

      const drafts = await adapter.acquire(other);
      expect(requested).toEqual([other.canonicalUrl, `${origin}/contents/931`]);
      expect(drafts).toHaveLength(1);
    },
  );
});

describe("SKIYAKI detail page body", () => {
  const acquireWithDetail = async (
    sourceId: string,
    rows: string,
    detailBody: string,
  ) => {
    const src = getOfficialSource(sourceId);
    if (src === null) throw new Error("test source missing");
    const adapter = createSkiyakiCalendarAdapter(async (_source, url) =>
      document(
        url,
        url === src.canonicalUrl
          ? rows
          : url === cynhnJanuaryUrl
            ? emptyJanuary
            : detailBody,
      ),
    );
    return (await adapter.acquire(src)).map((draft) => {
      if (draft.candidateKind !== "event") throw new Error("event expected");
      return draft.proposal;
    });
  };

  it("reads venue and times from a 【…】 overview body (arcana-project)", async () => {
    const proposals = await acquireWithDetail(
      "event.arcana-project.calendar",
      `<ul>${dayRow("2026-12-30", entry("111", "tag-live", "ASTROTRONIC"))}</ul>`,
      `<div><p>【日時】2026年12月30日(水)</p><p>【会場】渋谷音楽堂</p><p>【時間】OPEN 11:40 / START 12:00</p></div>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({
        venue: "渋谷音楽堂",
        occurrences: [
          {
            doorsAt: "2026-12-30T11:40:00+09:00",
            startsAt: "2026-12-30T12:00:00+09:00",
            endsAt: null,
          },
        ],
      }),
    ]);
  });

  it("reads venue and times from a ■-headed body (memetokyo)", async () => {
    const proposals = await acquireWithDetail(
      "event.meme-tokyo.calendar",
      `<ul>${dayRow("2026-12-29", entry("112", "tag-event", "LEGEND SONGS"))}</ul>`,
      `<div><p>■開催日時 2026年12月29日(火) 開場 14:00 / 開演 15:00</p><p>■会場 KANDA SQUARE HALL</p><p>■出演 A / B</p></div>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({
        venue: "KANDA SQUARE HALL",
        occurrences: [
          {
            doorsAt: "2026-12-29T14:00:00+09:00",
            startsAt: "2026-12-29T15:00:00+09:00",
            endsAt: null,
          },
        ],
      }),
    ]);
  });

  it("reads venue and clock-first times from a labelled body (cynhn)", async () => {
    const proposals = await acquireWithDetail(
      "event.cynhn.calendar",
      december(dayRow("2026-12-07", entry("113", "tag-live", "DIALOGUE"))),
      `<div><p>会場：ヒューリックホール東京</p><p>時刻：13:00開場／13:45開演</p></div>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({
        venue: "ヒューリックホール東京",
        occurrences: [
          {
            doorsAt: "2026-12-07T13:00:00+09:00",
            startsAt: "2026-12-07T13:45:00+09:00",
            endsAt: null,
          },
        ],
      }),
    ]);
  });

  it("falls back to og:description when the body has no schedule section", async () => {
    const proposals = await acquireWithDetail(
      "event.cynhn.calendar",
      december(dayRow("2026-12-07", entry("114", "tag-live", "Live"))),
      `<meta property="og:description" content="会場：Test Hall OPEN 18:00 START 19:00"><div><p>お知らせ本文です。詳細は後日発表します。</p></div>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({
        venue: "Test Hall",
        occurrences: [
          {
            doorsAt: "2026-12-07T18:00:00+09:00",
            startsAt: "2026-12-07T19:00:00+09:00",
            endsAt: null,
          },
        ],
      }),
    ]);
  });

  it("keeps the venue but makes no occurrence for an undecided body time", async () => {
    const proposals = await acquireWithDetail(
      "event.cynhn.calendar",
      december(dayRow("2026-12-07", entry("115", "tag-live", "Live"))),
      `<div><p>【会場】Test Hall</p><p>【時間】開演 未定</p></div>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({ venue: "Test Hall", occurrences: [] }),
    ]);
  });

  it("fails closed when two body sections state different starts", async () => {
    const proposals = await acquireWithDetail(
      "event.cynhn.calendar",
      december(dayRow("2026-12-07", entry("116", "tag-live", "Live"))),
      `<div><p>【時間】OPEN 11:40 / START 12:00</p><p>■時間 START 13:00</p></div>`,
    );
    expect(proposals).toEqual([expect.objectContaining({ occurrences: [] })]);
  });

  it("reads two occurrences from a part-labelled body", async () => {
    const proposals = await acquireWithDetail(
      "event.cynhn.calendar",
      december(dayRow("2026-12-07", entry("117", "tag-live", "Live"))),
      `<div><p>【会場】Test Hall</p><p>【時間】第1部 開場 13:00 / 開演 14:00 第2部 開場 17:00 / 開演 18:00</p></div>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({
        venue: "Test Hall",
        occurrences: [
          {
            doorsAt: "2026-12-07T13:00:00+09:00",
            startsAt: "2026-12-07T14:00:00+09:00",
            endsAt: null,
          },
          {
            doorsAt: "2026-12-07T17:00:00+09:00",
            startsAt: "2026-12-07T18:00:00+09:00",
            endsAt: null,
          },
        ],
      }),
    ]);
  });

  it("fails closed when one part of a part-labelled body is unreadable", async () => {
    const proposals = await acquireWithDetail(
      "event.cynhn.calendar",
      december(dayRow("2026-12-07", entry("118", "tag-live", "Live"))),
      `<div><p>【時間】第1部 開場 13:00 / 開演 14:00 第2部 開演 未定</p></div>`,
    );
    expect(proposals).toEqual([expect.objectContaining({ occurrences: [] })]);
  });

  it.each([
    { name: "two start clocks", time: "開演 14:00 / 開演 18:00" },
    { name: "two doors clocks", time: "開場 13:00 / 開場 17:00 / 開演 18:00" },
    {
      name: "a label-first and a clock-first start",
      time: "開演 14:00 / 18:00開演",
    },
  ])("fails closed when one body section states $name", async ({ time }) => {
    const proposals = await acquireWithDetail(
      "event.cynhn.calendar",
      december(dayRow("2026-12-07", entry("121", "tag-live", "Live"))),
      `<div><p>【会場】Test Hall</p><p>【時間】${time}</p></div>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({ venue: "Test Hall", occurrences: [] }),
    ]);
  });

  it.each([
    { name: "a readable and an undecided start", time: "開演19:00 / 開演未定" },
    {
      name: "an undecided start before the part labels",
      time: "開演 未定 第1部 開演 14:00",
    },
  ])("fails closed when one body section states $name", async ({ time }) => {
    const proposals = await acquireWithDetail(
      "event.cynhn.calendar",
      december(dayRow("2026-12-07", entry("123", "tag-live", "Live"))),
      `<div><p>【会場】Test Hall</p><p>【時間】${time}</p></div>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({ venue: "Test Hall", occurrences: [] }),
    ]);
  });

  it("fails closed when a colon time section runs past the read limit", async () => {
    const notice = "ご来場の際は公共交通機関をご利用ください。".repeat(8);
    const proposals = await acquireWithDetail(
      "event.cynhn.calendar",
      december(dayRow("2026-12-07", entry("124", "tag-live", "Live"))),
      `<div><p>会場：Test Hall</p><p>時間：第1部 開演14:00 ${notice} 第2部 開演18:00</p></div>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({ venue: "Test Hall", occurrences: [] }),
    ]);
  });

  it("does not read a duration after the start label as a second start", async () => {
    const proposals = await acquireWithDetail(
      "event.cynhn.calendar",
      december(dayRow("2026-12-07", entry("122", "tag-live", "Live"))),
      `<div><p>【時間】開演1時間前より物販 / 開場 18:00 / 開演 19:00</p></div>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({
        occurrences: [
          {
            doorsAt: "2026-12-07T18:00:00+09:00",
            startsAt: "2026-12-07T19:00:00+09:00",
            endsAt: null,
          },
        ],
      }),
    ]);
  });

  it.each([
    {
      name: "in one section",
      time: "<p>【時間】第1部 開演14:00 第1部 開演18:00</p>",
    },
    {
      name: "across sections",
      time: "<p>【時間】第1部 開演14:00</p><p>■時間 第1部 開演18:00</p>",
    },
    {
      name: "under two spellings of the same part",
      time: "<p>【時間】第1部 開演14:00 第2部 開演18:00</p><p>■時間 1部 開演15:00</p>",
    },
  ])(
    "fails closed when the same part states different starts $name",
    async ({ time }) => {
      const proposals = await acquireWithDetail(
        "event.cynhn.calendar",
        december(dayRow("2026-12-07", entry("123", "tag-live", "Live"))),
        `<div>${time}</div>`,
      );
      expect(proposals).toEqual([expect.objectContaining({ occurrences: [] })]);
    },
  );

  it("reads a part repeated with the same times across sections once", async () => {
    const proposals = await acquireWithDetail(
      "event.cynhn.calendar",
      december(dayRow("2026-12-07", entry("124", "tag-live", "Live"))),
      `<div><p>【時間】第1部 開演14:00 第2部 開演18:00</p><p>■時間 1部 開演14:00</p></div>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({
        occurrences: [
          {
            doorsAt: null,
            startsAt: "2026-12-07T14:00:00+09:00",
            endsAt: null,
          },
          {
            doorsAt: null,
            startsAt: "2026-12-07T18:00:00+09:00",
            endsAt: null,
          },
        ],
      }),
    ]);
  });

  it("makes no occurrence for a single-day event whose body names another day without the year", async () => {
    const proposals = await acquireWithDetail(
      "event.cynhn.calendar",
      december(dayRow("2026-12-07", entry("125", "tag-live", "Live"))),
      `<div><p>【日時】12月25日(金)</p><p>【時間】開演19:00</p></div>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({
        startsOn: "2026-12-07",
        endsOn: "2026-12-07",
        occurrences: [],
      }),
    ]);
  });

  it("reads a single-day event whose body names its own day without the year", async () => {
    const proposals = await acquireWithDetail(
      "event.cynhn.calendar",
      december(dayRow("2026-12-07", entry("126", "tag-live", "Live"))),
      `<div><p>【日時】12月7日(月)</p><p>【時間】開演19:00</p></div>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({
        occurrences: [
          {
            doorsAt: null,
            startsAt: "2026-12-07T19:00:00+09:00",
            endsAt: null,
          },
        ],
      }),
    ]);
  });

  const exhibitRows = `<ul>${dayRow("2026年 12月 18日", entry("301", "tag-event", "Exhibit"))}${dayRow("2026年 12月 19日", entry("301", "tag-event", "Exhibit"))}${dayRow("2026年 12月 20日", entry("301", "tag-event", "Exhibit"))}</ul>`;

  it("places a multi-day event's body times on the day the body names", async () => {
    const proposals = await acquireWithDetail(
      "event.meme-tokyo.calendar",
      exhibitRows,
      `<div><p>■開催日時 2026年12月19日(土) 開場 18:00 / 開演 19:00</p><p>■会場 Test Hall</p></div>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({
        startsOn: "2026-12-18",
        endsOn: "2026-12-20",
        venue: "Test Hall",
        occurrences: [
          {
            doorsAt: "2026-12-19T18:00:00+09:00",
            startsAt: "2026-12-19T19:00:00+09:00",
            endsAt: null,
          },
        ],
      }),
    ]);
  });

  it("makes no occurrence for a multi-day event whose body names a day outside the range", async () => {
    const proposals = await acquireWithDetail(
      "event.meme-tokyo.calendar",
      exhibitRows,
      `<div><p>■開催日時 2026年12月25日(金) 開場 18:00 / 開演 19:00</p></div>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({
        startsOn: "2026-12-18",
        endsOn: "2026-12-20",
        occurrences: [],
      }),
    ]);
  });

  it.each([
    {
      name: "a dated start and a yearless end",
      dates: "2026年12月18日〜12月20日",
    },
    { name: "a yearless period", dates: "12月18日(金)〜20日(日)" },
    {
      name: "a dated day and a yearless other day",
      dates: "2026年12月18日(金)・12月19日(土)",
    },
  ])(
    "makes no occurrence for a multi-day event whose body states $name",
    async ({ dates }) => {
      const proposals = await acquireWithDetail(
        "event.meme-tokyo.calendar",
        exhibitRows,
        `<div><p>【日時】${dates}</p><p>【時間】開場18:00 開演19:00</p></div>`,
      );
      expect(proposals).toEqual([
        expect.objectContaining({
          startsOn: "2026-12-18",
          endsOn: "2026-12-20",
          occurrences: [],
        }),
      ]);
    },
  );

  it.each([
    {
      name: "a dated day and a day without month",
      dates: "2026年12月18日・19日",
    },
    { name: "a yearless day and a day without month", dates: "12月18日・19日" },
    { name: "days joined by a comma", dates: "2026年12月18日、19日" },
    {
      name: "days with weekdays and no month",
      dates: "2026年12月18日(金)・19日(土)",
    },
  ])(
    "makes no occurrence for a multi-day event whose body lists $name",
    async ({ dates }) => {
      const proposals = await acquireWithDetail(
        "event.meme-tokyo.calendar",
        exhibitRows,
        `<div><p>【日時】${dates}</p><p>【時間】開場18:00 開演19:00</p></div>`,
      );
      expect(proposals).toEqual([
        expect.objectContaining({
          startsOn: "2026-12-18",
          endsOn: "2026-12-20",
          occurrences: [],
        }),
      ]);
    },
  );

  it("makes no occurrence for a single-day event whose body lists a second day without month", async () => {
    const proposals = await acquireWithDetail(
      "event.cynhn.calendar",
      december(dayRow("2026-12-07", entry("127", "tag-live", "Live"))),
      `<div><p>【日時】2026年12月7日・8日</p><p>【時間】開演19:00</p></div>`,
    );
    expect(proposals).toEqual([expect.objectContaining({ occurrences: [] })]);
  });

  it.each([
    {
      name: "日程： without the year",
      body: "<p>日程：12月25日</p><p>会場：Test Hall</p><p>時間：開演19:00</p>",
    },
    {
      name: "開催日時： with the year",
      body: "<p>開催日時：2026年12月25日(金)</p><p>会場：Test Hall</p><p>時刻：18:00開場／19:00開演</p>",
    },
    {
      name: "日時： carrying its own times",
      body: "<p>会場：Test Hall</p><p>日時：12月25日 開場18:00／開演19:00</p>",
    },
  ])(
    "makes no occurrence when a colon heading $name names another day",
    async ({ body }) => {
      const proposals = await acquireWithDetail(
        "event.cynhn.calendar",
        december(dayRow("2026-12-07", entry("128", "tag-live", "Live"))),
        `<div>${body}</div>`,
      );
      expect(proposals).toEqual([
        expect.objectContaining({
          startsOn: "2026-12-07",
          endsOn: "2026-12-07",
          venue: "Test Hall",
          occurrences: [],
        }),
      ]);
    },
  );

  it("makes no occurrence for a multi-day event whose colon heading names a day outside the range", async () => {
    const proposals = await acquireWithDetail(
      "event.meme-tokyo.calendar",
      exhibitRows,
      `<div><p>日時：2026年12月25日(金)</p><p>時間：開演19:00</p></div>`,
    );
    expect(proposals).toEqual([expect.objectContaining({ occurrences: [] })]);
  });

  it("reads a single-day event whose colon heading names its own day", async () => {
    const proposals = await acquireWithDetail(
      "event.cynhn.calendar",
      december(dayRow("2026-12-07", entry("129", "tag-live", "Live"))),
      `<div><p>日程：2026年12月7日(月) 会場：Test Hall 時間：OPEN 18:00 / START 19:00</p></div>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({
        venue: "Test Hall",
        occurrences: [
          {
            doorsAt: "2026-12-07T18:00:00+09:00",
            startsAt: "2026-12-07T19:00:00+09:00",
            endsAt: null,
          },
        ],
      }),
    ]);
  });

  it.each([
    {
      name: "a slash date without the year naming another day",
      body: "<p>日程：12/25 会場：Test Hall 時間：開演19:00</p>",
    },
    {
      name: "a slash date listed with a second day",
      body: "<p>日程：12/7・8 会場：Test Hall 時間：開演19:00</p>",
    },
    {
      name: "a dotted date",
      body: "<p>日程：12.7 会場：Test Hall 時間：開演19:00</p>",
    },
    {
      name: "an undecided date",
      body: "<p>日程：未定 会場：Test Hall 時間：開演19:00</p>",
    },
    {
      name: "a month without its day",
      body: "<p>【日時】2026年12月 開演19:00</p><p>会場：Test Hall</p>",
    },
  ])(
    "makes no occurrence for a single-day event whose date heading has $name",
    async ({ body }) => {
      const proposals = await acquireWithDetail(
        "event.cynhn.calendar",
        december(dayRow("2026-12-07", entry("130", "tag-live", "Live"))),
        `<div>${body}</div>`,
      );
      expect(proposals).toEqual([
        expect.objectContaining({
          startsOn: "2026-12-07",
          endsOn: "2026-12-07",
          venue: "Test Hall",
          occurrences: [],
        }),
      ]);
    },
  );

  it.each([
    {
      name: "a slash date without the year",
      body: "<p>日程：12/7 会場：Test Hall 時間：開演19:00</p>",
    },
    {
      name: "a slash date with the year and weekday",
      body: "<p>日時：2026/12/7(月) 開場18:00／開演19:00</p><p>会場：Test Hall</p>",
    },
  ])(
    "reads a single-day event whose date heading names its own day as $name",
    async ({ body }) => {
      const proposals = await acquireWithDetail(
        "event.cynhn.calendar",
        december(dayRow("2026-12-07", entry("131", "tag-live", "Live"))),
        `<div>${body}</div>`,
      );
      expect(proposals).toEqual([
        expect.objectContaining({
          venue: "Test Hall",
          occurrences: [
            expect.objectContaining({
              startsAt: "2026-12-07T19:00:00+09:00",
              endsAt: null,
            }),
          ],
        }),
      ]);
    },
  );

  it.each([
    {
      name: "its own day and an undecided doors time",
      body: "<p>【日時】12月7日 開場未定 開演19:00</p><p>会場：Test Hall</p>",
      startsAt: "2026-12-07T19:00:00+09:00",
    },
    {
      name: "no day and an undecided doors time",
      body: "<p>【日時】開場未定 開演19:00</p><p>会場：Test Hall</p>",
      startsAt: "2026-12-07T19:00:00+09:00",
    },
    {
      name: "a slash date followed by a Japanese clock",
      body: "<p>日時：12/7・19時開演</p><p>会場：Test Hall</p>",
      startsAt: "2026-12-07T19:00:00+09:00",
    },
    {
      name: "a slash date followed by a Japanese clock with minutes",
      body: "<p>日時：12/7・19時30分開演</p><p>会場：Test Hall</p>",
      startsAt: "2026-12-07T19:30:00+09:00",
    },
  ])(
    "reads a single-day event whose date heading states $name",
    async ({ body, startsAt }) => {
      const proposals = await acquireWithDetail(
        "event.cynhn.calendar",
        december(dayRow("2026-12-07", entry("132", "tag-live", "Live"))),
        `<div>${body}</div>`,
      );
      expect(proposals).toEqual([
        expect.objectContaining({
          venue: "Test Hall",
          occurrences: [{ doorsAt: null, startsAt, endsAt: null }],
        }),
      ]);
    },
  );

  it.each([
    {
      name: "an undecided date under 日時",
      body: "<p>日時：調整中 会場：Test Hall 時間：開演19:00</p>",
    },
    {
      name: "an undecided date beside an undecided doors time",
      body: "<p>【日時】日程未定 開場未定 開演19:00</p><p>会場：Test Hall</p>",
    },
  ])(
    "makes no occurrence for a single-day event whose date heading still has $name",
    async ({ body }) => {
      const proposals = await acquireWithDetail(
        "event.cynhn.calendar",
        december(dayRow("2026-12-07", entry("133", "tag-live", "Live"))),
        `<div>${body}</div>`,
      );
      expect(proposals).toEqual([
        expect.objectContaining({ venue: "Test Hall", occurrences: [] }),
      ]);
    },
  );

  it("places a multi-day event's times on the slash date its heading names", async () => {
    const proposals = await acquireWithDetail(
      "event.meme-tokyo.calendar",
      exhibitRows,
      `<div><p>日程：12/19(土) 会場：Test Hall 時間：開場18:00 / 開演19:00</p></div>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({
        venue: "Test Hall",
        occurrences: [
          {
            doorsAt: "2026-12-19T18:00:00+09:00",
            startsAt: "2026-12-19T19:00:00+09:00",
            endsAt: null,
          },
        ],
      }),
    ]);
  });

  it.each([
    {
      name: "a colon heading carrying its own times",
      body: "<p>日時：12月19日(土) 開場18:00 / 開演19:00</p><p>会場：Test Hall</p>",
    },
    {
      name: "a ■ colon heading read as both section shapes",
      body: "<p>■ 日時：2026年12月19日(土) 開場 18:00 / 開演 19:00</p><p>■会場 Test Hall</p>",
    },
    {
      name: "a colon heading and a separate time label",
      body: "<p>日程：12月19日(土)</p><p>会場：Test Hall</p><p>時間：開場18:00 / 開演19:00</p>",
    },
  ])(
    "places a multi-day event's times on the day $name names",
    async ({ body }) => {
      const proposals = await acquireWithDetail(
        "event.meme-tokyo.calendar",
        exhibitRows,
        `<div>${body}</div>`,
      );
      expect(proposals).toEqual([
        expect.objectContaining({
          venue: "Test Hall",
          occurrences: [
            {
              doorsAt: "2026-12-19T18:00:00+09:00",
              startsAt: "2026-12-19T19:00:00+09:00",
              endsAt: null,
            },
          ],
        }),
      ]);
    },
  );

  it("makes no occurrence for a multi-day event whose body names no day", async () => {
    const proposals = await acquireWithDetail(
      "event.meme-tokyo.calendar",
      exhibitRows,
      `<div><p>【時間】OPEN 18:00 / START 19:00</p></div>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({
        startsOn: "2026-12-18",
        endsOn: "2026-12-20",
        occurrences: [],
      }),
    ]);
  });

  it.each([
    {
      name: "a ticket sale date after the time label",
      body: "<p>会場：Test Hall</p><p>時間：開場18:00 開演19:00 チケット：12月1日発売</p>",
    },
    {
      name: "a ticket sale date in the same paragraph as the time label",
      body: "<p>会場：Test Hall 時間：開場18:00 / 開演19:00 チケット：12/1(火)より発売</p>",
    },
  ])("does not read $name as the performance day", async ({ body }) => {
    const proposals = await acquireWithDetail(
      "event.cynhn.calendar",
      december(dayRow("2026-12-07", entry("134", "tag-live", "Live"))),
      `<div>${body}</div>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({
        venue: "Test Hall",
        occurrences: [
          {
            doorsAt: "2026-12-07T18:00:00+09:00",
            startsAt: "2026-12-07T19:00:00+09:00",
            endsAt: null,
          },
        ],
      }),
    ]);
  });

  it("keeps a bare time label's later part labels in its section", async () => {
    const proposals = await acquireWithDetail(
      "event.cynhn.calendar",
      december(dayRow("2026-12-07", entry("135", "tag-live", "Live"))),
      `<div><p>会場：Test Hall 時間：第1部：開場13:00 開演14:00 第2部：開場17:00 開演18:00 チケット：12月1日発売</p></div>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({
        venue: "Test Hall",
        occurrences: [
          {
            doorsAt: "2026-12-07T13:00:00+09:00",
            startsAt: "2026-12-07T14:00:00+09:00",
            endsAt: null,
          },
          {
            doorsAt: "2026-12-07T17:00:00+09:00",
            startsAt: "2026-12-07T18:00:00+09:00",
            endsAt: null,
          },
        ],
      }),
    ]);
  });

  it("keeps a part label with a space inside it in a bare time label's section", async () => {
    const proposals = await acquireWithDetail(
      "event.cynhn.calendar",
      december(dayRow("2026-12-07", entry("137", "tag-live", "Live"))),
      `<div><p>会場：Test Hall 時間：第1部：開演14:00 第2 部：開演18:00</p></div>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({
        venue: "Test Hall",
        occurrences: [
          {
            doorsAt: null,
            startsAt: "2026-12-07T14:00:00+09:00",
            endsAt: null,
          },
          {
            doorsAt: null,
            startsAt: "2026-12-07T18:00:00+09:00",
            endsAt: null,
          },
        ],
      }),
    ]);
  });

  it("reads a bracketed venue wrapped across source lines in one paragraph as one name", async () => {
    const proposals = await acquireWithDetail(
      "event.cynhn.calendar",
      december(dayRow("2026-12-07", entry("138", "tag-live", "Live"))),
      `<html><head><meta property="og:description" content="会場：Spotify O-WEST"></head><body><div><p>【会場】Spotify\n    O-WEST</p><p>【時間】開演19:00</p></div></body></html>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({
        venue: "Spotify O-WEST",
        occurrences: [
          {
            doorsAt: null,
            startsAt: "2026-12-07T19:00:00+09:00",
            endsAt: null,
          },
        ],
      }),
    ]);
  });

  it("reads a clock wrapped in an inline element next to the start label outside it", async () => {
    const proposals = await acquireWithDetail(
      "event.cynhn.calendar",
      december(dayRow("2026-12-07", entry("139", "tag-live", "Live"))),
      `<html><body><div><p>会場：Test Hall</p><p>時間：<span>19:00</span>開演</p></div></body></html>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({
        venue: "Test Hall",
        occurrences: [
          {
            doorsAt: null,
            startsAt: "2026-12-07T19:00:00+09:00",
            endsAt: null,
          },
        ],
      }),
    ]);
  });

  it("reads doors and start clocks split across inline elements", async () => {
    const proposals = await acquireWithDetail(
      "event.cynhn.calendar",
      december(dayRow("2026-12-07", entry("140", "tag-live", "Live"))),
      `<html><body><div><p>時刻：<strong>13:00</strong>開場／<span><b>13:45</b></span>開演</p></div></body></html>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({
        occurrences: [
          {
            doorsAt: "2026-12-07T13:00:00+09:00",
            startsAt: "2026-12-07T13:45:00+09:00",
            endsAt: null,
          },
        ],
      }),
    ]);
  });

  it("does not join a clock to a start label in the next block element", async () => {
    const proposals = await acquireWithDetail(
      "event.cynhn.calendar",
      december(dayRow("2026-12-07", entry("141", "tag-live", "Live"))),
      `<html><body><div><p>時間：<span>19:00</span></p><p>開演</p></div></body></html>`,
    );
    expect(proposals).toEqual([expect.objectContaining({ occurrences: [] })]);
  });

  it("reads a bracketed venue split across inline elements as one name", async () => {
    const proposals = await acquireWithDetail(
      "event.cynhn.calendar",
      december(dayRow("2026-12-07", entry("142", "tag-live", "Live"))),
      `<html><body><div><p>【会場】<span>渋谷</span>音楽堂</p><p>【時間】開演19:00</p></div></body></html>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({
        venue: "渋谷音楽堂",
        occurrences: [
          {
            doorsAt: null,
            startsAt: "2026-12-07T19:00:00+09:00",
            endsAt: null,
          },
        ],
      }),
    ]);
  });

  it("keeps venue and times apart across <center> blocks", async () => {
    const proposals = await acquireWithDetail(
      "event.cynhn.calendar",
      december(dayRow("2026-12-07", entry("143", "tag-live", "Live"))),
      `<html><body><center>会場：Test Hall</center><center>時間：開演19:00</center></body></html>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({
        venue: "Test Hall",
        occurrences: [
          {
            doorsAt: null,
            startsAt: "2026-12-07T19:00:00+09:00",
            endsAt: null,
          },
        ],
      }),
    ]);
  });

  it.each([
    { name: "nav", open: "<nav>", close: "</nav>" },
    { name: "figure", open: "<figure>", close: "</figure>" },
    { name: "form", open: "<form>", close: "</form>" },
    { name: "fieldset", open: "<fieldset>", close: "</fieldset>" },
    { name: "details", open: "<details>", close: "</details>" },
    {
      name: "summary",
      open: "<details><summary>",
      close: "</summary></details>",
    },
    { name: "dialog", open: "<dialog open>", close: "</dialog>" },
    { name: "caption", open: "<table><caption>", close: "</caption></table>" },
    { name: "an unknown element", open: "<x-block>", close: "</x-block>" },
  ])(
    "keeps venue and times apart across $name blocks",
    async ({ open, close }) => {
      const proposals = await acquireWithDetail(
        "event.cynhn.calendar",
        december(dayRow("2026-12-07", entry("144", "tag-live", "Live"))),
        `<html><body>${open}会場：Test Hall${close}${open}時間：開演19:00${close}</body></html>`,
      );
      expect(proposals).toEqual([
        expect.objectContaining({
          venue: "Test Hall",
          occurrences: [
            {
              doorsAt: null,
              startsAt: "2026-12-07T19:00:00+09:00",
              endsAt: null,
            },
          ],
        }),
      ]);
    },
  );

  it.each(["a", "em", "font", "u", "small", "time", "mark", "ruby"])(
    "keeps a clock flush with a start label across <%s>",
    async (tag) => {
      const proposals = await acquireWithDetail(
        "event.cynhn.calendar",
        december(dayRow("2026-12-07", entry("145", "tag-live", "Live"))),
        `<html><body><p>時間：<${tag}>19:00</${tag}>開演</p></body></html>`,
      );
      expect(proposals).toEqual([
        expect.objectContaining({
          occurrences: [
            {
              doorsAt: null,
              startsAt: "2026-12-07T19:00:00+09:00",
              endsAt: null,
            },
          ],
        }),
      ]);
    },
  );

  it("keeps only the venue before a full-width ticket schedule heading", async () => {
    const proposals = await acquireWithDetail(
      "event.cynhn.calendar",
      december(dayRow("2026-12-07", entry("136", "tag-live", "Live"))),
      `<html><body><p>会場：Test Studio</p><p>＜チケットスケジュール＞</p><p>1次抽選販売受付</p><p>抽選：12/1 21:00〜12/6 23:59</p><p>■ 特典会実施時間</p><p>19:00〜19:30 (集合時間:18:55)</p><p>19:30〜20:00 (集合時間:19:25)</p></body></html>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({ venue: "Test Studio", occurrences: [] }),
    ]);
  });

  it("does not trim an unrelated angle-bracketed part of the venue name", async () => {
    const proposals = await acquireWithDetail(
      "event.cynhn.calendar",
      december(dayRow("2026-12-07", entry("136", "tag-live", "Live"))),
      `<html><body><p>会場：Test Studio ＜Annex＞</p><p>時間：開演19:00</p></body></html>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({
        venue: "Test Studio ＜Annex＞",
        occurrences: [
          {
            doorsAt: null,
            startsAt: "2026-12-07T19:00:00+09:00",
            endsAt: null,
          },
        ],
      }),
    ]);
  });

  it.each([
    {
      name: "a colon-labelled field in the next paragraph",
      body: "<p>【会場】Test Hall</p><p>チケット：¥3,000</p>",
      venue: "Test Hall",
    },
    {
      name: "ordinary text in the next paragraph",
      body: "<p>【会場】Spotify O-WEST</p><p>皆様のご来場をお待ちしております。</p>",
      venue: "Spotify O-WEST",
    },
    {
      name: "a colon-labelled field in the same paragraph",
      body: "<p>【会場】Spotify O-WEST 料金：¥3,500</p>",
      venue: "Spotify O-WEST",
    },
    {
      name: "the value in the paragraph after the marker",
      body: "<p>【会場】</p><p>Spotify O-WEST</p><p>チケット：¥3,000</p>",
      venue: "Spotify O-WEST",
    },
    {
      name: "a ■ marker followed by another paragraph",
      body: "<p>■会場 Test Hall</p><p>チケット：¥3,000</p>",
      venue: "Test Hall",
    },
  ])("ends a bracketed venue before $name", async ({ body, venue }) => {
    const proposals = await acquireWithDetail(
      "event.cynhn.calendar",
      december(dayRow("2026-12-07", entry("136", "tag-live", "Live"))),
      `<html><head><meta property="og:description" content="会場：${venue}"></head><body><div>${body}<p>【時間】開演19:00</p></div></body></html>`,
    );
    expect(proposals).toEqual([
      expect.objectContaining({
        venue,
        occurrences: [
          {
            doorsAt: null,
            startsAt: "2026-12-07T19:00:00+09:00",
            endsAt: null,
          },
        ],
      }),
    ]);
  });
});

function document(url: string, body: string): OfficialHtmlDocument {
  return {
    url,
    body,
    observedAt: "2026-09-22T00:00:00.000Z",
    contentHash: "c".repeat(64),
    etag: null,
    lastModified: null,
  };
}
