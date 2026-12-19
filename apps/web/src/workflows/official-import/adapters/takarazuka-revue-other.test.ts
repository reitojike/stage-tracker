import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SourceFetchFailure,
  type EventAcquisitionDraft,
  type HeldSourcePage,
} from "../acquisition";
import { getOfficialSource } from "../source-registry";
import { createTakarazukaGeneralSaleAdapter } from "./takarazuka-general-sale";
import {
  createTakarazukaRevueAdapter,
  parseTakarazukaIndex,
  parseTakarazukaOtherIndex,
} from "./takarazuka-revue";
import type { OfficialHtmlDocument, OfficialHtmlFetcher } from "./http";

const source = getOfficialSource("event.takarazuka.revue");
const generalSaleSource = getOfficialSource(
  "ticket.takarazuka.revue-general-sale",
);
if (source === null || generalSaleSource === null)
  throw new Error("test source missing");

const ORIGIN = "https://kageki.hankyu.co.jp";
const OTHER_URL = `${ORIGIN}/sp/revue/other.html`;
// Official pages observed on 2026-12-19, trimmed to <title> and #contents.
const FIXTURES = path.join(
  __dirname,
  "__fixtures__",
  "takarazuka-other-20261219",
);

function fixture(url: string): string | undefined {
  const pathname = new URL(url).pathname;
  if (!pathname.startsWith("/sp/revue/")) return undefined;
  const name = pathname.slice("/sp/revue/".length).replaceAll("/", "-");
  try {
    return readFileSync(path.join(FIXTURES, name), "utf8");
  } catch {
    return undefined;
  }
}

function document(url: string, body: string): OfficialHtmlDocument {
  return {
    url,
    body,
    observedAt: "2026-12-19T00:00:00.000Z",
    contentHash: "c".repeat(64),
    etag: null,
    lastModified: null,
  };
}

const MAIN_DETAIL = `${ORIGIN}/sp/revue/2026/ponoichizoku/index.html`;
const MAIN_SCHEDULE = `${ORIGIN}/sp/revue/2026/ponoichizoku/schedule_tokyo.html`;
const OTHER_TAB = `<nav class="menu04">
  <a href="/sp/revue/index.html" class="active"><span>宝塚大劇場・<br/>東京宝塚劇場</span></a>
  <a href="/sp/revue/other.html" class=""><span>その他の劇場</span></a>
</nav>`;
const MAIN_PAGES = new Map<string, string>([
  [
    MAIN_DETAIL,
    `<title>雪組公演 『ポーの一族』</title><a href="schedule_tokyo.html">東京公演日程</a>`,
  ],
  [
    MAIN_SCHEDULE,
    `<div id="contents"><article><div><h1>公演日程</h1></div>
    <section class="article02"><div class="table03"><div class="table01 list">
    <table><tr><th>9/12</th><td>13:30</td></tr></table></div></div></section></article></div>`,
  ],
]);

function mainIndex(tab = OTHER_TAB): string {
  return `${tab}<div class="item"><a href="/sp/revue/2026/ponoichizoku/index.html"><p class="title">『ポーの一族』</p></a>
  <dl><dt>東京宝塚劇場</dt><dd>2026年9月12日～13日</dd></dl></div>`;
}

function acquire(
  overrides: ReadonlyMap<string, string> = new Map(),
  index = mainIndex(),
  unavailable: ReadonlySet<string> = new Set(),
) {
  const requests: string[] = [];
  const held: HeldSourcePage[] = [];
  const fetcher: OfficialHtmlFetcher = async (_source, url) => {
    requests.push(url);
    // What fetchOfficialHtml throws for a 404, a timeout, or a wrong type.
    if (unavailable.has(url)) throw new SourceFetchFailure();
    const body =
      url === source?.canonicalUrl
        ? index
        : (overrides.get(url) ?? MAIN_PAGES.get(url) ?? fixture(url));
    if (body === undefined) throw new Error(`unexpected URL ${url}`);
    return document(url, body);
  };
  const adapter = createTakarazukaRevueAdapter(fetcher);
  if (source === null) throw new Error("test source missing");
  return {
    requests,
    held,
    run: async (): Promise<readonly EventAcquisitionDraft[]> => {
      const drafts = await adapter.acquire(source, (page) => {
        held.push(page);
      });
      return drafts.map((draft) => {
        if (draft.candidateKind !== "event")
          throw new Error("unexpected draft kind");
        return draft;
      });
    },
  };
}

// The four productions and eight venue rows of the 2026-12-19 investigation
// (§3), with the venue names and periods exactly as published.
const TARGET_ROWS = [
  [
    "takarazuka:2027:ooku:forum",
    "東京国際フォーラム ホールC",
    "2027-02-07",
    "2027-02-19",
  ],
  [
    "takarazuka:2027:ooku:umeda",
    "梅田芸術劇場メインホール",
    "2027-02-27",
    "2027-03-07",
  ],
  [
    "takarazuka:2027:iamheathcliff:brillia",
    "東京建物 Brillia HALL（豊島区立芸術文化劇場）",
    "2027-02-09",
    "2027-02-18",
  ],
  [
    "takarazuka:2027:iamheathcliff:umegei",
    "梅田芸術劇場シアター・ドラマシティ",
    "2027-02-25",
    "2027-03-06",
  ],
  [
    "takarazuka:2027:avemare:kanadeviahall",
    "Kanadevia Hall",
    "2027-04-11",
    "2027-04-17",
  ],
  [
    "takarazuka:2027:avemare:umeda",
    "梅田芸術劇場メインホール",
    "2027-04-24",
    "2027-04-29",
  ],
  [
    "takarazuka:2027:nigitatsunoumi:seinenkan",
    "日本青年館ホール",
    "2027-04-05",
    "2027-04-14",
  ],
  [
    "takarazuka:2027:nigitatsunoumi:umegei",
    "梅田芸術劇場シアター・ドラマシティ",
    "2027-04-21",
    "2027-04-29",
  ],
] as const;

describe("Takarazuka other-theaters index (observed 2026-12-19)", () => {
  it("reads the four target productions with official venue names and periods", () => {
    const html = fixture(OTHER_URL);
    if (html === undefined) throw new Error("fixture missing");
    const { productions, held } = parseTakarazukaOtherIndex(source, html);
    const rows = productions.flatMap((production) =>
      production.venues.map((venue) => [
        `takarazuka:${production.year}:${production.workSlug}:${venue.venueSlug}`,
        venue.venue,
        venue.startsOn,
        venue.endsOn,
      ]),
    );
    for (const row of TARGET_ROWS) expect(rows).toContainEqual([...row]);
    expect(rows.map(([key]) => key)).toEqual([
      "takarazuka:2026:montecristo:umeda",
      "takarazuka:2026:montecristo:forum",
      "takarazuka:2027:snowing:bow",
      "takarazuka:2027:ooku:forum",
      "takarazuka:2027:ooku:umeda",
      "takarazuka:2027:iamheathcliff:brillia",
      "takarazuka:2027:iamheathcliff:umegei",
      "takarazuka:2027:avemare:kanadeviahall",
      "takarazuka:2027:avemare:umeda",
      "takarazuka:2027:nigitatsunoumi:seinenkan",
      "takarazuka:2027:nigitatsunoumi:umegei",
      "takarazuka:2027:canaria:bow",
    ]);
    expect(held).toEqual([]);
    expect(productions.find((p) => p.workSlug === "ooku")).toMatchObject({
      title: "『大奥』",
      canonicalUrl: `${ORIGIN}/sp/revue/2027/ooku/index.html`,
    });
  });

  it("skips the national-tour item explicitly instead of failing or holding it", () => {
    const html = fixture(OTHER_URL);
    if (html === undefined) throw new Error("fixture missing");
    expect(html).toContain("全国ツアー");
    const { productions, held } = parseTakarazukaOtherIndex(source, html);
    expect(productions.map((production) => production.workSlug)).not.toContain(
      "eire",
    );
    expect(held).toEqual([]);
  });

  it("holds a production with an unrecognized venue as a whole without guessing", () => {
    const { productions, held } = parseTakarazukaOtherIndex(
      source,
      `<div class="item"><a href="/sp/revue/2027/fictional/index.html"><p class="title">『架空公演』</p></a>
      <dl><dt>梅田芸術劇場メインホール (大阪府)</dt><dd>2027年5月1日（土）〜5月9日（日）</dd></dl>
      <dl><dt>御園座 (愛知県)</dt><dd>2027年5月15日（土）〜5月23日（日）</dd></dl></div>
      <div class="item"><a href="/sp/revue/2027/known/index.html"><p class="title">『既知公演』</p></a>
      <dl><dt>宝塚バウホール (兵庫県)</dt><dd>2027年6月1日（火）〜6月10日（木）</dd></dl></div>`,
    );
    expect(productions.map((production) => production.workSlug)).toEqual([
      "known",
    ]);
    expect(held).toEqual([
      {
        canonicalUrl: `${ORIGIN}/sp/revue/2027/fictional/index.html`,
        officialExternalId: "2027:fictional",
        title: "『架空公演』",
        startsOn: "2027-05-01",
        endsOn: "2027-05-09",
        reasonCode: "source_parse",
      },
    ]);
  });

  it("does not let a hall-name prefix match a different hall", () => {
    const { productions, held } = parseTakarazukaOtherIndex(
      source,
      `<div class="item"><a href="/sp/revue/2027/fictional/index.html"><p class="title">『架空公演』</p></a>
      <dl><dt>東京国際フォーラム ホールA (東京都)</dt><dd>2027年5月1日（土）〜5月9日（日）</dd></dl></div>`,
    );
    expect(productions).toEqual([]);
    expect(held).toHaveLength(1);
  });
});

describe("Takarazuka revue adapter with the other-theaters tab", () => {
  it("stages the target Events from other.html after the unchanged main-theater Event", async () => {
    const { run, requests, held } = acquire();
    const drafts = await run();

    expect(drafts[0]).toMatchObject({
      officialExternalId: "2026:ponoichizoku:tokyo",
      proposal: {
        sourceKey: "takarazuka:2026:ponoichizoku:tokyo",
        venue: "東京宝塚劇場",
      },
    });
    const byKey = new Map(
      drafts.map((draft) => [draft.proposal.sourceKey, draft]),
    );
    for (const [sourceKey, venue, startsOn, endsOn] of TARGET_ROWS) {
      const draft = byKey.get(sourceKey);
      expect(draft?.proposal).toMatchObject({
        sourceKey,
        venue,
        startsOn,
        endsOn,
        genre: "takarazuka",
      });
      expect(draft?.proposal.occurrences.length).toBeGreaterThan(0);
      expect(draft?.proposal.memo ?? null).toBeNull();
    }
    expect(byKey.get("takarazuka:2027:ooku:forum")?.proposal).toMatchObject({
      title: "『大奥』",
      groups: [{ key: "takarazuka-hoshi", displayName: "星組" }],
      sourceUrl: `${ORIGIN}/sp/revue/2027/ooku/schedule_forum.html`,
    });
    expect(
      byKey.get("takarazuka:2027:ooku:forum")?.proposal.occurrences,
    ).toHaveLength(16);
    expect(
      byKey.get("takarazuka:2027:ooku:forum")?.proposal.occurrences[0],
    ).toEqual({ startsAt: "2027-02-07T13:00:00+09:00", endsAt: null });
    // Both Umeda halls publish schedule_umegei.html; the venue block binds it.
    expect(
      byKey.get("takarazuka:2027:iamheathcliff:umegei")?.proposal.sourceUrl,
    ).toBe(`${ORIGIN}/sp/revue/2027/iamheathcliff/schedule_umegei.html`);
    expect(byKey.get("takarazuka:2027:avemare:umeda")?.proposal.sourceUrl).toBe(
      `${ORIGIN}/sp/revue/2027/avemare/schedule_umegei.html`,
    );
    expect(
      byKey.get("takarazuka:2027:avemare:kanadeviahall")?.proposal,
    ).toMatchObject({
      groups: [{ key: "takarazuka-hana", displayName: "花組" }],
    });

    expect(requests).toContain(OTHER_URL);
    expect(requests).not.toContain(`${ORIGIN}/sp/revue/2027/eire/index.html`);
    expect(
      drafts.some((draft) => draft.proposal.sourceKey.includes(":eire:")),
    ).toBe(false);
    expect(new Set(requests).size).toBe(requests.length);
    expect(held).toEqual([]);
    expect(new Set(byKey.keys()).size).toBe(drafts.length);
  });

  it("stages an Event without occurrences, with a memo, when an external schedule is unreadable", async () => {
    const { run } = acquire();
    const drafts = await run();
    // The observed Monte-Cristo Umeda schedule carries a start-time change
    // note the strict schedule parser does not accept.
    const draft = drafts.find(
      (candidate) =>
        candidate.proposal.sourceKey === "takarazuka:2026:montecristo:umeda",
    );
    expect(draft).toMatchObject({
      canonicalUrl: `${ORIGIN}/sp/revue/2026/montecristo/index.html`,
      proposal: {
        venue: "梅田芸術劇場メインホール",
        startsOn: "2026-12-24",
        endsOn: "2026-12-30",
        occurrences: [],
        sourceUrl: `${ORIGIN}/sp/revue/2026/montecristo/index.html`,
      },
    });
    expect(draft?.proposal.memo).toContain("公演日程ページを読み取れなかった");
  });

  it("stages a venue whose day schedule is not yet published without a memo", async () => {
    const { run } = acquire();
    const drafts = await run();
    const draft = drafts.find(
      (candidate) =>
        candidate.proposal.sourceKey === "takarazuka:2027:canaria:bow",
    );
    expect(draft?.proposal).toMatchObject({
      venue: "宝塚バウホール",
      startsOn: "2027-05-26",
      endsOn: "2027-06-16",
      occurrences: [],
      groups: [{ key: "takarazuka-tsuki", displayName: "月組" }],
    });
    expect(draft?.proposal.memo ?? null).toBeNull();
  });

  it("keeps the main-theater import when other.html lists only a national tour", async () => {
    const { run, requests } = acquire(
      new Map([
        [
          OTHER_URL,
          `<div class="item"><a href="/sp/revue/2027/eire/index.html"><p class="title">『エールの残照』</p></a>
          <dl><dt>全国ツアー</dt><dd>2027年5月20日（木）〜6月13日（日）<br />一般前売：公演ごとに異なります</dd></dl></div>`,
        ],
      ]),
    );
    const drafts = await run();
    expect(drafts.map((draft) => draft.proposal.sourceKey)).toEqual([
      "takarazuka:2026:ponoichizoku:tokyo",
    ]);
    expect(requests).toEqual([
      source.canonicalUrl,
      MAIN_DETAIL,
      MAIN_SCHEDULE,
      OTHER_URL,
    ]);
  });

  it("reports an external production with an unreadable troupe as held and keeps the rest", async () => {
    const ookuUrl = `${ORIGIN}/sp/revue/2027/ooku/index.html`;
    const { run, held } = acquire(
      new Map([[ookuUrl, `<title>公演 『大奥』</title>`]]),
    );
    const drafts = await run();
    expect(held).toEqual([
      {
        canonicalUrl: ookuUrl,
        officialExternalId: "2027:ooku",
        title: "『大奥』",
        startsOn: "2027-02-07",
        endsOn: "2027-02-19",
        reasonCode: "source_parse",
      },
    ]);
    const keys = drafts.map((draft) => draft.proposal.sourceKey);
    expect(keys.some((key) => key.includes(":ooku:"))).toBe(false);
    expect(keys).toContain("takarazuka:2026:ponoichizoku:tokyo");
    expect(keys).toContain("takarazuka:2027:iamheathcliff:brillia");
    expect(drafts.some((draft) => draft.canonicalUrl === ookuUrl)).toBe(false);
  });

  it("does not let a readable other.html mask a main-theater failure", async () => {
    const { run } = acquire(
      new Map([[MAIN_DETAIL, `<title>組公演 『ポーの一族』</title>`]]),
    );
    await expect(run()).rejects.toMatchObject({
      name: "SourceParseFailure",
      canonicalUrl: MAIN_DETAIL,
    });
  });

  it("does not request other.html when the main index does not link it", async () => {
    const { run, requests } = acquire(new Map(), mainIndex(""));
    const drafts = await run();
    expect(drafts).toHaveLength(1);
    expect(requests).toEqual([source.canonicalUrl, MAIN_DETAIL, MAIN_SCHEDULE]);
  });

  it("bounds the other-theaters pass separately and fails closed past 40 pages", async () => {
    const items = Array.from(
      { length: 20 },
      (
        _,
        index,
      ) => `<div class="item"><a href="/sp/revue/2027/work${index}/index.html"><p class="title">『作品${index}』</p></a>
      <dl><dt>宝塚バウホール (兵庫県)</dt><dd>2027年6月1日（火）〜6月10日（木）</dd></dl></div>`,
    ).join("");
    const pages = new Map<string, string>([[OTHER_URL, items]]);
    for (let index = 0; index < 20; index += 1) {
      pages.set(
        `${ORIGIN}/sp/revue/2027/work${index}/index.html`,
        `<title>月組公演 『作品${index}』</title>
        <dl class="revueInfo accordion"><dt>宝塚バウホール [兵庫県]</dt>
        <dd>公演期間 2027年6月1日～6月10日 <a href="schedule_bow.html">公演日程を見る</a></dd></dl>`,
      );
      pages.set(
        `${ORIGIN}/sp/revue/2027/work${index}/schedule_bow.html`,
        "<p>unreadable</p>",
      );
    }
    const { run, requests } = acquire(pages);
    await expect(run()).rejects.toMatchObject({
      name: "SourceParseFailure",
      reason: "request_limit",
    });
    // 3 main-theater pages, then exactly 40 other-theaters pages.
    expect(requests).toHaveLength(43);
  });
});

describe("observed main-theater index (2026-12-19)", () => {
  it("still yields only the two main theaters and does not read other.html facts", () => {
    const html = fixture(source.canonicalUrl);
    if (html === undefined) throw new Error("fixture missing");
    const facts = parseTakarazukaIndex(source, html);
    expect(facts.map((fact) => fact.workSlug)).toEqual([
      "elisabeth",
      "tenkyuunoartemis",
      "thelondonway",
      "kageronogotoku",
      "abunaideka",
      "watashinoshiawasenakekkon",
    ]);
    expect(
      new Set(facts.flatMap((fact) => fact.venues.map((venue) => venue.venue))),
    ).toEqual(new Set(["宝塚大劇場", "東京宝塚劇場"]));
  });

  it("keeps the general-sale source on the main index without reading other.html", async () => {
    const requests: string[] = [];
    const adapter = createTakarazukaGeneralSaleAdapter(async (_source, url) => {
      requests.push(url);
      const body =
        url === generalSaleSource.canonicalUrl
          ? fixture(url)
          : url.endsWith("/index.html")
            ? "<title>公演</title>"
            : undefined;
      if (body === undefined) throw new Error(`unexpected URL ${url}`);
      return document(url, body);
    });
    const drafts = await adapter.acquire(generalSaleSource);
    expect(requests).not.toContain(OTHER_URL);
    expect(drafts.length).toBeGreaterThan(0);
    for (const draft of drafts) {
      if (draft.candidateKind !== "ticket_opportunity")
        throw new Error("unexpected draft kind");
      expect(draft.proposal.eventSourceKey).toMatch(
        /^takarazuka:\d{4}:[^:]+:(?:takarazuka|tokyo)$/u,
      );
    }
  });
});

describe("other-theaters pages that are unavailable (review of 2026-12-19)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const OOKU_DETAIL = `${ORIGIN}/sp/revue/2027/ooku/index.html`;
  const OOKU_FORUM = `${ORIGIN}/sp/revue/2027/ooku/schedule_forum.html`;

  it("keeps the main-theater draft when other.html itself cannot be fetched", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { run, requests, held } = acquire(
      new Map(),
      mainIndex(),
      new Set([OTHER_URL]),
    );
    const drafts = await run();
    expect(drafts.map((draft) => draft.proposal.sourceKey)).toEqual([
      "takarazuka:2026:ponoichizoku:tokyo",
    ]);
    expect(drafts[0]?.proposal.occurrences.length).toBeGreaterThan(0);
    expect(held).toEqual([]);
    expect(requests).toEqual([
      source.canonicalUrl,
      MAIN_DETAIL,
      MAIN_SCHEDULE,
      OTHER_URL,
    ]);
    expect(warn).toHaveBeenCalledWith(
      "Official Takarazuka other-theaters page unavailable",
      { sourceId: source.id, canonicalUrl: OTHER_URL },
    );
  });

  it("stages the venue without occurrences, with a memo, when its schedule page cannot be fetched", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { run, held } = acquire(
      new Map(),
      mainIndex(),
      new Set([OOKU_FORUM]),
    );
    const drafts = await run();
    const byKey = new Map(
      drafts.map((draft) => [draft.proposal.sourceKey, draft]),
    );
    expect(byKey.get("takarazuka:2027:ooku:forum")).toMatchObject({
      canonicalUrl: OOKU_DETAIL,
      proposal: {
        venue: "東京国際フォーラム ホールC",
        startsOn: "2027-02-07",
        endsOn: "2027-02-19",
        groups: [{ key: "takarazuka-hoshi", displayName: "星組" }],
        occurrences: [],
        sourceUrl: OOKU_DETAIL,
      },
    });
    expect(byKey.get("takarazuka:2027:ooku:forum")?.proposal.memo).toContain(
      "公演日程ページを読み取れなかった",
    );
    // The other venue of the same production and the main theater are kept.
    expect(
      byKey.get("takarazuka:2027:ooku:umeda")?.proposal.occurrences.length,
    ).toBeGreaterThan(0);
    expect(
      byKey.get("takarazuka:2026:ponoichizoku:tokyo")?.proposal.occurrences
        .length,
    ).toBeGreaterThan(0);
    for (const [sourceKey] of TARGET_ROWS)
      expect(byKey.has(sourceKey)).toBe(true);
    expect(held).toEqual([]);
  });

  it("holds the production with its index period when its production page cannot be fetched", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { run, held, requests } = acquire(
      new Map(),
      mainIndex(),
      new Set([OOKU_DETAIL]),
    );
    const drafts = await run();
    expect(held).toEqual([
      {
        canonicalUrl: OOKU_DETAIL,
        officialExternalId: "2027:ooku",
        title: "『大奥』",
        startsOn: "2027-02-07",
        endsOn: "2027-02-19",
        reasonCode: "source_parse",
      },
    ]);
    const keys = drafts.map((draft) => draft.proposal.sourceKey);
    expect(keys.some((key) => key.includes(":ooku:"))).toBe(false);
    expect(keys).toContain("takarazuka:2026:ponoichizoku:tokyo");
    expect(keys).toContain("takarazuka:2027:iamheathcliff:brillia");
    expect(requests).not.toContain(OOKU_FORUM);
  });

  it("still fails closed past the other-theaters request bound", async () => {
    // The bound is a structural guard, not page availability.
    const items = Array.from(
      { length: 41 },
      (_, index) =>
        `<div class="item"><a href="/sp/revue/2027/work${index}/index.html"><p class="title">『作品${index}』</p></a>
      <dl><dt>宝塚バウホール (兵庫県)</dt><dd>2027年6月1日（火）〜6月10日（木）</dd></dl></div>`,
    ).join("");
    const unavailable = new Set(
      Array.from(
        { length: 41 },
        (_, index) => `${ORIGIN}/sp/revue/2027/work${index}/index.html`,
      ),
    );
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { run } = acquire(
      new Map([[OTHER_URL, items]]),
      mainIndex(),
      unavailable,
    );
    await expect(run()).rejects.toMatchObject({
      name: "SourceParseFailure",
      reason: "request_limit",
    });
  });
});

describe("other-theaters productions without a readable period (review of 2026-12-19)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const UNDATED_URL = `${ORIGIN}/sp/revue/2027/undated/index.html`;
  const UNDATED_ITEM = `<div class="item"><a href="/sp/revue/2027/undated/index.html"><p class="title">『未定公演』</p></a>
    <dl><dt>宝塚バウホール (兵庫県)</dt><dd>公演期間未定</dd></dl></div>`;
  const KNOWN_ITEM = `<div class="item"><a href="/sp/revue/2027/known/index.html"><p class="title">『既知公演』</p></a>
    <dl><dt>宝塚バウホール (兵庫県)</dt><dd>2027年6月1日（火）〜6月10日（木）</dd></dl></div>`;

  it("returns a single-venue production with an unreadable period as undated, not dropped", () => {
    const result = parseTakarazukaOtherIndex(
      source,
      `${UNDATED_ITEM}${KNOWN_ITEM}`,
    );
    expect(result.productions.map((production) => production.workSlug)).toEqual(
      ["known"],
    );
    expect(result.held).toEqual([]);
    expect(result.undated).toEqual([
      {
        canonicalUrl: UNDATED_URL,
        officialExternalId: "2027:undated",
        title: "『未定公演』",
      },
    ]);
  });

  it("returns a multi-venue production as undated when no venue period is readable", () => {
    const result = parseTakarazukaOtherIndex(
      source,
      `<div class="item"><a href="/sp/revue/2027/multi/index.html"><p class="title">『複数会場』</p></a>
      <dl><dt>梅田芸術劇場メインホール (大阪府)</dt><dd>2027年春</dd></dl>
      <dl><dt>御園座 (愛知県)</dt><dd>未定</dd></dl></div>
      <div class="item"><a href="/sp/revue/2027/blank/index.html"><p class="title">『会場なし』</p></a>
      <dl><dt>主な出演者</dt><dd>未定</dd></dl></div>`,
    );
    expect(result.productions).toEqual([]);
    expect(result.held).toEqual([]);
    expect(
      result.undated.map((production) => production.officialExternalId),
    ).toEqual(["2027:multi", "2027:blank"]);
  });

  it("reports an undated production as held with the period of its production page", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { run, held } = acquire(
      new Map([
        [OTHER_URL, UNDATED_ITEM],
        [
          UNDATED_URL,
          `<title>月組公演 『未定公演』</title>
          <dl class="revueInfo accordion"><dt>宝塚バウホール [兵庫県]</dt>
          <dd><p class="ddTitle">公演期間</p><div class="ddContent"><time>2027年7月1日（木）</time>～<time>7月11日（日）</time></div></dd></dl>`,
        ],
      ]),
    );
    const drafts = await run();
    expect(held).toEqual([
      {
        canonicalUrl: UNDATED_URL,
        officialExternalId: "2027:undated",
        title: "『未定公演』",
        startsOn: "2027-07-01",
        endsOn: "2027-07-11",
        reasonCode: "source_parse",
      },
    ]);
    // Held as a whole: no Event is staged from the production page alone.
    expect(drafts.map((draft) => draft.proposal.sourceKey)).toEqual([
      "takarazuka:2026:ponoichizoku:tokyo",
    ]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("warns with the production identity when no official period exists anywhere", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { run, held } = acquire(
      new Map([
        [OTHER_URL, `${UNDATED_ITEM}${KNOWN_ITEM}`],
        [
          UNDATED_URL,
          `<title>月組公演 『未定公演』</title><p>公演期間未定</p>`,
        ],
        [
          `${ORIGIN}/sp/revue/2027/known/index.html`,
          `<title>月組公演 『既知公演』</title>
          <dl class="revueInfo accordion"><dt>宝塚バウホール [兵庫県]</dt>
          <dd>公演期間 2027年6月1日～6月10日</dd></dl>`,
        ],
      ]),
    );
    const drafts = await run();
    expect(held).toEqual([
      {
        canonicalUrl: UNDATED_URL,
        officialExternalId: "2027:undated",
        title: "『未定公演』",
        startsOn: null,
        endsOn: null,
        reasonCode: "source_parse",
      },
    ]);
    expect(warn).toHaveBeenCalledWith(
      "Official Takarazuka production has no readable period",
      {
        sourceId: source.id,
        canonicalUrl: UNDATED_URL,
        officialExternalId: "2027:undated",
      },
    );
    expect(drafts.map((draft) => draft.proposal.sourceKey)).toEqual([
      "takarazuka:2026:ponoichizoku:tokyo",
      "takarazuka:2027:known:bow",
    ]);
  });

  it("warns instead of failing when the undated production page cannot be fetched", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { run, held } = acquire(
      new Map([[OTHER_URL, UNDATED_ITEM]]),
      mainIndex(),
      new Set([UNDATED_URL]),
    );
    const drafts = await run();
    expect(held).toEqual([
      {
        canonicalUrl: UNDATED_URL,
        officialExternalId: "2027:undated",
        title: "『未定公演』",
        startsOn: null,
        endsOn: null,
        reasonCode: "source_parse",
      },
    ]);
    expect(drafts).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith(
      "Official Takarazuka production has no readable period",
      expect.objectContaining({ officialExternalId: "2027:undated" }),
    );
  });
});
