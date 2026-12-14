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
