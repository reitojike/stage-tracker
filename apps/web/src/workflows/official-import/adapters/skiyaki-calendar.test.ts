import { describe, expect, it } from "vitest";
import { getOfficialSource } from "../source-registry";
import {
  createSkiyakiCalendarAdapter,
  parseSkiyakiCalendar,
} from "./skiyaki-calendar";
import type { OfficialHtmlDocument } from "./http";

const source = getOfficialSource("event.cynhn.calendar");
if (source === null) throw new Error("test source missing");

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
      group: { key: "meme-tokyo", displayName: "MEME TOKYO." },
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
          ? `<li class="list-group-item tag-live"><time datetime="2026-10-10"></time><a href="/contents/101"><span class="fc-event-inner">Physical live</span></a></li>`
          : `<meta property="og:description" content="会場：Spotify O-WEST">`;
      return document(url, body);
    });
    const [draft] = await adapter.acquire(source);
    expect(draft?.candidateKind).toBe("event");
    if (draft?.candidateKind !== "event")
      throw new Error("event draft missing");
    expect(draft.proposal.sourceKey).toBe("skiyaki:cynhn.com:101");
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

  // Synthetic markup mirroring the 2026-12 public vertical calendar shape:
  // one row per day, several entries per day, multi-day entries repeated.
  const dayRow = (datetime: string, entries: string) =>
    `<li class="list-group-item day-sat"><span class="time"><time datetime="${datetime}">${datetime}<small class="day-name">(土)</small></time></span>${entries}</li>`;
  const entry = (id: string, tagClass: string, title: string) =>
    `<div><a href="/contents/${id}" class="btn btn-primary btn-xs category-information ${tagClass}"><span class="fc-event-inner">${title}</span></a></div>`;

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
      if (url === source.canonicalUrl) return document(url, `<ul>${rows}</ul>`);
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
            ? `${csrf}<ul>${dayRow("2026-12-07", entry("1122506", "tag-live", "Live A"))}${dayRow("2026-12-08", entry("1115676", "tag-live", "Live B"))}${dayRow("2026-12-09", entry("1115676", "tag-live", "Live B"))}</ul>`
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
            ? `<ul>${dayRow("2026-12-07", entry("701", "tag-live", "Live"))}</ul>`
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
