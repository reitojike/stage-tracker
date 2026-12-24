import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProviderUnavailableFailure, SourceParseFailure } from "../acquisition";
import type { OfficialHtmlFetcher } from "./http";
import { getOfficialSource } from "../source-registry";
import {
  createVpassTicketAdapter,
  readVpassDetail,
  readVpassListing,
} from "./vpass-ticket";

function source(region: string) {
  const result = getOfficialSource(`ticket.vpass.takarazuka-${region}`);
  if (!result) throw new Error("Missing Vpass source");
  return result;
}
const east = source("east");

/**
 * Whole category page as archived by the Internet Archive.
 * Source: https://web.archive.org/web/20260713113539id_/https://www.vpassticket.jp/category/takarazuka-east/
 * Captured by the archive at 2026-07-13T11:35:39Z (HTTP 200, text/html) and
 * fetched from the archive on 2026-12-21 (no request to the site itself).
 * Saved unmodified except one indent on line 16 ("\t  \t" -> "\t\t\t\t", same
 * byte length) so `git diff --check` passes; archived body sha256 e470a91e…eba8f,
 * fixture sha256 85a3e68f…0a8caa. It is a public page without login state and
 * contains no personal data or credentials.
 */
const ARCHIVED_PAGE = readFileSync(
  path.join(
    __dirname,
    "__fixtures__",
    "vpass-east-20260713",
    "takarazuka-east.html",
  ),
  "utf8",
);

/** One offer in the archived DOM shape (`main > article.eventItem`). */
function item(
  labels: string[],
  heading: string,
  notes: string[] = [],
  href: string | null = null,
) {
  const body = `<div class="flexBox"><div class="thumnailImg"><img src="/x.jpg" alt=""></div><div class="txtDetail">
<ul class="iconList">${labels.map((label) => `<li class="eCat">${label}</li>`).join("")}</ul>
<h3>${heading}</h3>${notes.map((note) => `<p>${note}</p>`).join("")}</div></div>`;
  return `<article class="eventItem">${href === null ? body : `<a href="${href}">${body}</a>`}</article>`;
}
/** Wraps listing markup in a whole page with header and footer lists. */
function page(main: string) {
  return `<!DOCTYPE html><html lang="ja"><head><title>宝塚歌劇（東日本） | Vpassチケット</title></head><body>
<header><ul class="flexBox"><li><a href="/about/">初めての方へ</a></li><li><a href="/faq/">よくある質問</a></li></ul></header>
<div class="pageTitle"><h2>宝塚歌劇（東日本）</h2></div>
<main class="pageWrap">${main}</main>
<footer><ul><li><a href="/kiyaku2024/">利用規約・個人情報の取扱いに関する同意条項</a></li></ul></footer>
</body></html>`;
}

// First three visible listings transcribed on 2026-12-19, placed in the DOM
// shape of the archived page.
const firstThree = [
  item(
    ["貸切公演", "エントリー受付中：01月04日まで"],
    "■Visa Infiniteランク・プラチナランク・ゴールドランク会員さま 特典付公演 東京宝塚劇場 宙組 貸切公演 S席チケット＋選べるお食事プラン [東京]",
  ),
  item(
    ["貸切公演", "エントリー受付中：01月08日まで"],
    "■Visa Infiniteランク・プラチナランク・ゴールドランク会員さま 特典付公演 東京宝塚劇場 宙組 貸切公演／共同貸切公演 [東京]",
  ),
  item(
    ["貸切公演", "エントリー受付中：01月08日まで"],
    "■東京宝塚劇場 宙組 貸切公演／共同貸切公演 [東京]",
  ),
].join("\n");
const closed = item(["受付終了"], "■東京宝塚劇場 月組公演 [東京]", [
  "©宝塚歌劇",
]);
function fixture(main: string) {
  return rawFixture(page(main));
}
function rawFixture(body: string) {
  return vi.fn(async () => ({
    url: east.canonicalUrl,
    body,
    observedAt: "2026-12-19T00:00:00Z",
    contentHash: createHash("sha256").update(body).digest("hex"),
    etag: null,
    lastModified: null,
  }));
}

describe("Vpass east", () => {
  it("reads the three distinct offers without assigning a year", () => {
    const { rows, hasMore } = readVpassListing(
      page(firstThree + "<button>もっと見る</button>"),
    );
    expect(hasMore).toBe(true);
    expect(rows.map((row) => row.status)).toEqual([
      "エントリー受付中：01月04日まで",
      "エントリー受付中：01月08日まで",
      "エントリー受付中：01月08日まで",
    ]);
    expect(new Set(rows.map((row) => row.heading)).size).toBe(3);
    expect(rows.every((row) => row.published === undefined)).toBe(true);
  });
  it.each([
    ["missing year and event", firstThree],
    ["unknown status", closed.replace("受付終了", "受付未定")],
    [
      "ambiguous heading",
      closed.replace("</h3>", "</h3><h3>■別公演 [東京]</h3>"),
    ],
    ["missing listing", ""],
  ])("rejects %s", async (_, html) => {
    await expect(
      createVpassTicketAdapter(fixture(html)).acquire(east),
    ).rejects.toMatchObject({ canonicalUrl: east.canonicalUrl });
  });
  it("skips closed entries and never fetches a non-Vpass source", async () => {
    // West is supported since Issue 1194 (see "Vpass west" below); any
    // other source is still refused before a request.
    const fetcher = fixture(closed);
    const adapter = createVpassTicketAdapter(fetcher);
    const other = getOfficialSource("event.kabuki-bito.schedule");
    if (!other) throw new Error("Missing non-Vpass source");
    await expect(adapter.acquire(other)).rejects.toThrow(
      ProviderUnavailableFailure,
    );
    await expect(
      adapter.acquire({
        ...east,
        canonicalUrl: "https://www.vpassticket.jp/category/takarazuka-west/",
      }),
    ).rejects.toThrow(ProviderUnavailableFailure);
    expect(fetcher).not.toHaveBeenCalled();
    await expect(adapter.acquire(east)).resolves.toEqual([]);
    expect(fetcher).toHaveBeenCalledWith(east, east.canonicalUrl);
  });
  it("accepts a closed-only page whose もっと見る has no URL as complete", async () => {
    // Decision of 2026-12-22 (論点C): a URL-less "もっと見る" only reveals rows
    // already in the HTML, so it means no continuation, without conditions.
    const fetcher = fixture(closed + "<button>もっと見る</button>");
    await expect(
      createVpassTicketAdapter(fetcher).acquire(east),
    ).resolves.toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  // Synthetic contract test only. These dates are NOT in the HTML evidence.
  const published = {
    title: "宙組",
    venue: "東京宝塚劇場",
    startsOn: "2030-02-01",
    endsOn: "2030-02-28",
    deadlineYear: 2030,
  };
  async function confirmed(input: typeof east, fetcher: OfficialHtmlFetcher) {
    const document = await fetcher(input, input.canonicalUrl);
    return {
      document,
      rows: readVpassListing(document.body).rows.map((row) => ({
        ...row,
        published,
      })),
      hasMore: false,
    };
  }
  it("keeps distinct identities and hashes on replay without storing markup or inventing times", async () => {
    const adapter = createVpassTicketAdapter(fixture(firstThree), confirmed);
    const first = await adapter.acquire(east);
    const key = (draft: (typeof first)[number]) =>
      JSON.stringify([draft.officialExternalId, draft.contentHash]);
    const seen = new Set(first.map(key));
    expect(seen.size).toBe(3);
    expect(first[0]?.proposal).toMatchObject({
      milestones: [
        { type: "application_close", precision: "date", date: "2030-01-04" },
      ],
    });
    expect(JSON.stringify(first)).not.toMatch(/<li|<article/u);
    const replay = await adapter.acquire(east);
    expect(replay).toHaveLength(3);
    expect(replay.filter((row) => !seen.has(key(row)))).toHaveLength(0);
  });
  it.each(["02月30日", "01月04日 12:00", "01月04日／01月05日"])(
    "rejects invalid or unsupported deadline %s",
    async (value) => {
      await expect(
        createVpassTicketAdapter(
          fixture(firstThree.replace("01月04日", value)),
          confirmed,
        ).acquire(east),
      ).rejects.toThrow(SourceParseFailure);
    },
  );
});

/** Visible "M/D(曜)" form of a date, as the live detail page shows it. */
function shown(date: string) {
  const day = new Date(`${date}T00:00:00Z`);
  return `${day.getUTCMonth() + 1}/${day.getUTCDate()}(${"日月火水木金土"[day.getUTCDay()]})`;
}
/**
 * Synthetic detail page in the DOM shape of the archived detail page
 * (`__fixtures__/vpass-east-20260612/`): title in `h3.eventTitle`, venue in
 * the event table, a yearless visible period and the calendar script holding
 * the dates. Synthetic contract data only; these dates are NOT in the HTML
 * evidence.
 */
function detailPage({
  title = "宙組",
  venue = "東京宝塚劇場",
  startsOn = "2030-01-10",
  endsOn = "2030-01-31",
  schedule = true,
  startYearShown = false,
} = {}) {
  const startYear = startYearShown ? `${startsOn.slice(0, 4)}/` : "";
  const calendar = `<div id="schedule"><h5>公演スケジュール・開演時間</h5>
<ul><li><b>公演期間</b></li><li>${startYear}${shown(startsOn)}～${shown(endsOn)}</li></ul>
<script>var calendar = new FullCalendar.Calendar(el, { initialDate: "${startsOn}", eventSources: [{ events: [{"start":"${startsOn}","title":"13:30"},{"start":"${endsOn}","title":"15:30"}] }] });</script>
<div id="calArea"><div id="calendar"></div></div></div>`;
  return `<!DOCTYPE html><html lang="ja"><head><title>公演詳細 | Vpassチケット</title></head><body>
<header><ul class="flexBox"><li><a href="/about/">初めての方へ</a></li><li><a href="/faq/">よくある質問</a></li></ul></header>
<main class="pageWrap" id="detail21new"><div id="eventDetailWrap"><div id="eventIntro">
<div class="eventIntro"><ul class="iconList"><li class="eCat blue smabig">エントリー受付中：12月16日まで</li></ul>
<h3 class="eventTitle"><span style="font-size: 70%;">[東京]</span><br />
${title}</h3></div>
<h4 class="detailtitle">公演情報</h4>
<div id="eventcont" class="patternA">${schedule ? calendar : ""}
<div id="txtDetail"><h5>公演内容</h5><table class="eventTable"><tbody>
<tr><th>演目</th><td><p>『作品名』</p></td></tr>
<tr><th>会場</th><td><p>${venue}</p></td></tr>
</tbody></table></div></div></div></div></main>
<footer><ul><li><a href="/kiyaku2024/">利用規約・個人情報の取扱いに関する同意条項</a></li></ul></footer>
</body></html>`;
}
// Synthetic links and detail pages delimit the contract.
const detail = detailPage();
const crossYearDetail = detailPage({
  startsOn: "2030-12-15",
  endsOn: "2031-01-31",
});
function offer(i: number) {
  return item(
    ["エントリー受付中：12月16日まで"],
    `■東京宝塚劇場 宙組 プラン${i} [東京]`,
    [],
    `detail/${i}`,
  );
}
function more(i: number) {
  return `<a href="?page=${i}">もっと見る</a>`;
}
function pages(list: string[], body = detail) {
  return vi.fn(async (_source: typeof east, url: string) => {
    const parsed = new URL(url);
    // Synthetic "detail/<n>" links and live-style "/<n>/" links both serve
    // the detail page.
    const isDetail =
      parsed.pathname.includes("/detail/") ||
      /^\/\d+\/$/u.test(parsed.pathname);
    const html = isDetail
      ? body
      : list[Number(parsed.searchParams.get("page") ?? 1) - 1];
    if (!html) throw new Error("unexpected request");
    // Detail pages are whole documents already; listing markup is wrapped.
    return {
      ...(await (isDetail ? rawFixture(html) : fixture(html))()),
      url,
    };
  });
}
describe("Vpass continuation and publication evidence", () => {
  it.each([
    ["神奈川", "KAAT神奈川芸術劇場"],
    ["千葉", "市川市文化会館"],
  ])(
    "imports an open offer in %s alongside a closed Tokyo row",
    async (region, venue) => {
      const heading = `${venue} 宙組 プラン1 [${region}]`;
      const fetcher = pages(
        [
          closed +
            offer(1).replace("東京宝塚劇場 宙組 プラン1 [東京]", heading),
        ],
        detail.replace("[東京]", `[${region}]`).replace("東京宝塚劇場", venue),
      );
      const result = await createVpassTicketAdapter(fetcher).acquire(east);
      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        eventReference: { venue },
        proposal: { displayName: heading },
      });
    },
  );

  it("aggregates 10 + 10 + 2 before resolving January performances and December deadlines", async () => {
    const rows = Array.from({ length: 22 }, (_, i) => offer(i));
    const fetcher = pages([
      rows.slice(0, 10).join("") + more(2),
      rows.slice(10, 20).join("") + more(3),
      rows.slice(20).join(""),
    ]);
    const result = await createVpassTicketAdapter(fetcher).acquire(east);
    expect(result).toHaveLength(22);
    expect(fetcher).toHaveBeenCalledTimes(25);
    expect(fetcher.mock.calls[2]?.[1]).toBe(east.canonicalUrl + "?page=3");
    expect(result[21]).toMatchObject({
      eventReference: {
        startsOn: "2030-01-10",
        endsOn: "2030-01-31",
        title: "宙組",
        venue: "東京宝塚劇場",
      },
      proposal: {
        milestones: [
          { type: "application_close", date: "2029-12-16", precision: "date" },
        ],
      },
    });
  });
  it("resolves a unique deadline for a cross-year performance", async () => {
    const fetcher = pages(
      [offer(1).replace("12月16日", "11月04日")],
      crossYearDetail,
    );
    expect(await createVpassTicketAdapter(fetcher).acquire(east)).toMatchObject(
      [{ proposal: { milestones: [{ date: "2030-11-04" }] } }],
    );
  });
  it("skips closed rows without fetching their links", async () => {
    const fetcher = pages([
      item(
        ["受付終了"],
        "■東京宝塚劇場 月組公演 [東京]",
        ["©宝塚歌劇"],
        "detail/closed",
      ) + offer(1).replace("12月16日", "01月04日"),
    ]);
    expect(await createVpassTicketAdapter(fetcher).acquire(east)).toMatchObject(
      [{ proposal: { milestones: [{ date: "2030-01-04" }] } }],
    );
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it("skips closed rows whose detail link is outside the allowed scope without fetching it", async () => {
    // The live page links closed rows to "/272337/"-style paths outside
    // `allowedPathPrefixes` (decision on PR #1155, 論点B): a closed row's
    // link is not checked, while the open row beside it still resolves.
    const fetcher = pages([
      item(
        ["受付終了"],
        "■東京宝塚劇場 月組公演 [東京]",
        ["©宝塚歌劇"],
        "/272337/",
      ) + offer(1).replace("12月16日", "01月04日"),
    ]);
    expect(await createVpassTicketAdapter(fetcher).acquire(east)).toMatchObject(
      [{ proposal: { milestones: [{ date: "2030-01-04" }] } }],
    );
    // Listing page plus the open row's detail page only.
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(
      fetcher.mock.calls.some(([, url]) => String(url).includes("272337")),
    ).toBe(false);
  });
  it("accepts a closed-only listing whose detail links are outside the allowed scope", async () => {
    const fetcher = fixture(
      item(
        ["受付終了"],
        "■東京宝塚劇場 月組公演 [東京]",
        ["©宝塚歌劇"],
        "/272337/",
      ),
    );
    await expect(
      createVpassTicketAdapter(fetcher).acquire(east),
    ).resolves.toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it.each([
    [
      "page limit",
      Array.from({ length: 10 }, (_, i) => offer(i) + more(i + 2)),
      10,
    ],
    [
      "detail limit",
      [Array.from({ length: 26 }, (_, i) => offer(i)).join("")],
      1,
    ],
    ["duplicate", [offer(1) + more(2), offer(1)], 2],
    [
      "duplicate after closing",
      [
        offer(1) + more(2),
        offer(1).replace("エントリー受付中：12月16日まで", "受付終了"),
      ],
      2,
    ],
    [
      "duplicate with changed deadline",
      [offer(1) + more(2), offer(1).replace("12月16日", "12月17日")],
      2,
    ],
    ["cycle", [offer(1) + more(2), offer(2) + more(2)], 2],
    [
      "foreign continuation",
      [offer(1) + more(2).replace("?page=2", "https://example.org/")],
      1,
    ],
    ["outside detail", [offer(1).replace("detail/1", "/other/")], 1],
  ] as const)("fails closed on %s", async (_, list, count) => {
    const fetcher = pages([...list]);
    await expect(
      createVpassTicketAdapter(fetcher).acquire(east),
    ).rejects.toThrow(SourceParseFailure);
    expect(fetcher).toHaveBeenCalledTimes(count);
  });
  it.each([
    ["a button", "<button>もっと見る</button>"],
    [
      "the live div",
      '<div class="golink listmore">もっと見る <img src="/x.svg" alt=""></div>',
    ],
    ["a link without href", "<a>もっと見る</a>"],
  ])(
    "accepts open rows beside a もっと見る without a URL (%s) and fetches their details",
    async (_, control) => {
      // Decision of 2026-12-22 (論点C): the URL-less control is display-only,
      // so every row on the first page is imported and no further listing
      // page is requested.
      const fetcher = pages([offer(1) + offer(2) + control]);
      const result = await createVpassTicketAdapter(fetcher).acquire(east);
      expect(result).toHaveLength(2);
      expect(result).toMatchObject([
        { proposal: { displayName: "東京宝塚劇場 宙組 プラン1 [東京]" } },
        { proposal: { displayName: "東京宝塚劇場 宙組 プラン2 [東京]" } },
      ]);
      // One listing request plus one detail request per open row.
      expect(fetcher).toHaveBeenCalledTimes(3);
      expect(fetcher.mock.calls.map(([, url]) => url)).toEqual([
        east.canonicalUrl,
        new URL("detail/1", east.canonicalUrl).href,
        new URL("detail/2", east.canonicalUrl).href,
      ]);
    },
  );
  it.each([
    ["ambiguous cross-year deadline", "01月04日", crossYearDetail],
    ["two years", "01月16日", detail],
    ["no valid year", "02月29日", detail],
    ["invalid period", "12月16日", detail.replace("～1/31(", "～2/30(")],
    ["missing period", "12月16日", detailPage({ schedule: false })],
    ["wrong venue", "12月16日", detail.replace("東京宝塚劇場", "別会場")],
    ["wrong title", "12月16日", detail.replace("宙組", "月組")],
  ])("rejects %s", async (_, deadline, html) => {
    await expect(
      createVpassTicketAdapter(
        pages([offer(1).replace("12月16日", deadline)], html),
      ).acquire(east),
    ).rejects.toThrow(SourceParseFailure);
  });
});

describe("Vpass east archived whole page", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("extracts only the listing rows from the whole page", () => {
    // 34 `li` are row badges; header, navigation, banners, breadcrumb and
    // footer hold the other 61.
    expect(ARCHIVED_PAGE.match(/<li[\s>]/gu)).toHaveLength(95);
    const { rows, hasMore, nextHref } = readVpassListing(ARCHIVED_PAGE);
    expect(rows).toHaveLength(20);
    expect(rows.every((row) => row.status === "受付終了")).toBe(true);
    expect(rows[0]).toEqual({
      heading: "■宝塚歌劇月組 KAAT神奈川芸術劇場公演 [神奈川]",
      status: "受付終了",
      notes: ["©宝塚歌劇", "※写真は公演内容とは異なります"],
      detailHref: "/272337/",
    });
    expect(rows[1]).toEqual({
      heading:
        "■プラチナランク・ゴールドランク会員さま 特典付公演 東京宝塚劇場 星組 貸切公演 S席チケット＋選べるお食事プラン [東京]",
      status: "受付終了",
      notes: ["貸切公演", "©宝塚歌劇"],
      detailHref: "/270472/",
    });
    expect(rows[9]?.notes).toEqual([
      "☆貸切公演好評につき、他日時での追加販売！",
      "©宝塚歌劇",
      "Photographer/LESLIE KEE(SIGNO)",
    ]);
    expect(new Set(rows.map((row) => row.detailHref)).size).toBe(20);
    expect(rows.every((row) => row.published === undefined)).toBe(true);
    // The live "もっと見る" control is a script-driven div without a URL.
    expect(hasMore).toBe(true);
    expect(nextHref).toBeNull();
  });

  const firstBadge = '<li class="eCat gray smabig">受付終了</li>';
  const firstHeading =
    "<h3>■宝塚歌劇月組 KAAT神奈川芸術劇場公演　[神奈川]</h3>";
  const more =
    '<div class="golink listmore">もっと見る <img src="/assets/img/common/bottom_arrow_wt.svg" class="bottom_arrow" alt=""></div>';
  it.each([
    [
      "a heading outside the listing",
      '<div id="breadcrumb">',
      '<div id="breadcrumb"><p>■東京宝塚劇場 花組公演 [東京]</p>',
    ],
    [
      "a row without a heading",
      firstHeading,
      "<p>宝塚歌劇月組 KAAT神奈川芸術劇場公演</p>",
    ],
    [
      "a second heading in a row",
      firstHeading,
      firstHeading + "<h3>■東京宝塚劇場 花組公演 [東京]</h3>",
    ],
    [
      "a second status in a row",
      firstBadge,
      firstBadge + '<li class="eCat">エントリー受付中：01月04日まで</li>',
    ],
    ["a row without a status", firstBadge, ""],
    [
      "deadline wording in a note",
      "<p>©宝塚歌劇<br />",
      "<p>エントリー締切：01月04日 12:00</p><p>©宝塚歌劇<br />",
    ],
    [
      "an unknown badge",
      '<li class="eCat ylw">貸切公演</li>',
      '<li class="eCat ylw">先行抽選</li>',
    ],
    [
      "row text outside the known slots",
      '<div class="txtDetail">',
      '<div class="txtDetail">01月04日 11:00',
    ],
    [
      "an offer outside the listing",
      '<div id="breadcrumb">',
      '<article class="eventItem"></article><div id="breadcrumb">',
    ],
    ["a second listing area", "</main>", "</main><main></main>"],
    ["text beside the rows", more, "<p>全20件</p>" + more],
    ["two continuation controls", more, more + more],
  ])("rejects the whole page with %s", (_, from, to) => {
    const mutated = ARCHIVED_PAGE.replace(from, to);
    expect(mutated).not.toBe(ARCHIVED_PAGE);
    expect(() => readVpassListing(mutated)).toThrow(SourceParseFailure);
  });

  it.each([
    ["an empty body", ""],
    [
      "a block page served with 200",
      "<html><head><title>Forbidden</title></head><body><h1>403 Forbidden</h1></body></html>",
    ],
    [
      "the archived header without its listing",
      ARCHIVED_PAGE.slice(0, ARCHIVED_PAGE.indexOf('<main class="pageWrap">')),
    ],
  ])("rejects %s", (_, html) => {
    expect(() => readVpassListing(html)).toThrow(SourceParseFailure);
  });

  it("accepts the archived page as complete after one request", async () => {
    // Decision of 2026-12-22 (論点C): the URL-less "もっと見る" only reveals
    // rows already in this HTML, so the whole page is the whole listing.
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetcher = rawFixture(ARCHIVED_PAGE);
    // All 20 rows are read and validated; every row is closed, so no detail
    // page is requested and no candidate is produced.
    await expect(
      createVpassTicketAdapter(fetcher).acquire(east),
    ).resolves.toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(east, east.canonicalUrl);
    expect(log).not.toHaveBeenCalled();
  });

  it("validates the archived rows beyond the first ten shown before もっと見る", async () => {
    // The browser shows 10 rows until "もっと見る" is pressed; the 20th row is
    // still read, so an ambiguous region there fails the page at the row stage.
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const last = ARCHIVED_PAGE.lastIndexOf("[東京]</h3>");
    expect(last).toBeGreaterThan(-1);
    const mutated =
      ARCHIVED_PAGE.slice(0, last) +
      "[未定]</h3>" +
      ARCHIVED_PAGE.slice(last + "[東京]</h3>".length);
    const fetcher = rawFixture(mutated);
    await expect(
      createVpassTicketAdapter(fetcher).acquire(east),
    ).rejects.toMatchObject({
      name: "SourceParseFailure",
      canonicalUrl: east.canonicalUrl,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith("Vpass page could not be read", {
      sourceId: east.id,
      stage: "row",
      ordinal: 1,
      reason: "unsupported_format",
      // "[未定]" has the same UTF-8 length as "[東京]".
      bytes: 38146,
      contentHash: createHash("sha256").update(mutated).digest("hex"),
      mains: 1,
      articles: 20,
      rows: 20,
    });
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/vpassticket|<|■/u);
  });

  it.each(["", "[]", "[未定]", "[東京][千葉]", "[東京・神奈川]"])(
    "rejects an ambiguous region %s even on a closed row",
    async (region) => {
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      const fetcher = pages([closed.replace("[東京]", region)]);
      await expect(
        createVpassTicketAdapter(fetcher).acquire(east),
      ).rejects.toThrow(SourceParseFailure);
      expect(log).toHaveBeenCalledWith(
        "Vpass page could not be read",
        expect.objectContaining({ stage: "row" }),
      );
    },
  );

  it("logs the listing stage when the page is not a listing", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(
      createVpassTicketAdapter(
        rawFixture("<html><body><h1>403 Forbidden</h1></body></html>"),
      ).acquire(east),
    ).rejects.toThrow(SourceParseFailure);
    expect(log).toHaveBeenCalledWith(
      "Vpass page could not be read",
      expect.objectContaining({
        stage: "listing",
        ordinal: 1,
        mains: 0,
        articles: 0,
        rows: 0,
      }),
    );
  });
});

/**
 * Whole detail page as archived by the Internet Archive; the detail of the
 * listing row "/270472/" in `vpass-east-20260713/`.
 * Source: https://web.archive.org/web/20260612043319id_/https://www.vpassticket.jp/270472/
 * Captured by the archive at 2026-06-12T04:33:19Z (HTTP 200, text/html,
 * original Content-Length 47142) and fetched from the archive on 2026-12-21
 * (no request to the site itself). Saved unmodified except two whitespace
 * normalisations so `git diff --check` passes: the indent of line 23
 * ("  \t" -> "\t\t\t", same byte length) and three CRLF line ends (lines
 * 261, 262 and 282) turned into LF, which the HTML parser normalises anyway.
 * Archived body 47,142 B, sha256 df2f6549…c7dd7d0e; fixture 47,139 B, sha256
 * cf2d368f…56232254. It is a public page without login state and contains no
 * personal data or credentials (only the site's public analytics ID and
 * Facebook SDK appId).
 */
const ARCHIVED_DETAIL = readFileSync(
  path.join(
    __dirname,
    "__fixtures__",
    "vpass-east-20260612",
    "detail-270472.html",
  ),
  "utf8",
);
// Listing heading of "/270472/" (archived listing, rows[1]) and the reception
// status the detail page showed when it was captured.
const archivedHeading =
  "■プラチナランク・ゴールドランク会員さま 特典付公演 東京宝塚劇場 星組 貸切公演 S席チケット＋選べるお食事プラン [東京]";
const archivedStatus = "エントリー受付中：07月02日まで";
const archivedRow = { heading: archivedHeading, status: archivedStatus };
const archivedPublished = {
  title: "東京宝塚劇場 星組 貸切公演 S席チケット＋選べるお食事プラン",
  venue: "東京宝塚劇場",
  startsOn: "2026-11-22",
  endsOn: "2026-12-02",
  deadlineYear: 2026,
};
function archivedListing(href = "detail/270472") {
  return pages(
    [item([archivedStatus, "貸切公演"], archivedHeading, ["©宝塚歌劇"], href)],
    ARCHIVED_DETAIL,
  );
}

describe("Vpass east archived detail page", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reads title, venue and period from the whole detail page", () => {
    expect(readVpassListing(ARCHIVED_PAGE).rows[1]).toMatchObject({
      heading: archivedHeading,
      detailHref: "/270472/",
    });
    // The page is a whole document, not three lines of text.
    expect(ARCHIVED_DETAIL).toMatch(/<header[\s>][\s\S]*<footer[\s>]/u);
    expect(readVpassDetail(ARCHIVED_DETAIL, archivedRow)).toEqual(
      archivedPublished,
    );
  });

  // The live detail page (observed 2026-12-22) prefixes the start of the
  // visible period with its year, e.g. " 2027/4/14(水)～4/25(日)". Synthetic
  // variants of the archived page reproduce that shape.
  const yearPeriodItem = "<li> 2026/11/22(日)～12/2(水)</li>";
  it("reads a period whose start shows the year like the live page", () => {
    const mutated = ARCHIVED_DETAIL.replace(periodItem, yearPeriodItem);
    expect(mutated).not.toBe(ARCHIVED_DETAIL);
    expect(readVpassDetail(mutated, archivedRow)).toEqual(archivedPublished);
  });

  it("turns a detail with a year-prefixed period into one dated draft", async () => {
    const fetcher = pages(
      [
        item(
          [archivedStatus, "貸切公演"],
          archivedHeading,
          ["©宝塚歌劇"],
          "/270472/",
        ),
      ],
      ARCHIVED_DETAIL.replace(periodItem, yearPeriodItem),
    );
    const drafts = await createVpassTicketAdapter(fetcher).acquire(east);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({
      eventReference: { startsOn: "2026-11-22", endsOn: "2026-12-02" },
      proposal: {
        milestones: [
          { type: "application_close", precision: "date", date: "2026-07-02" },
        ],
      },
    });
  });

  it("reads a cross-year period whose start shows the year", () => {
    const html = detailPage({
      startsOn: "2030-12-15",
      endsOn: "2031-01-31",
      startYearShown: true,
    });
    expect(html).toContain("<li>2030/12/15(日)～1/31(金)</li>");
    expect(
      readVpassDetail(html, {
        heading: "■東京宝塚劇場 宙組 プラン1 [東京]",
        status: "エントリー受付中：11月04日まで",
      }),
    ).toEqual({
      title: "宙組",
      venue: "東京宝塚劇場",
      startsOn: "2030-12-15",
      endsOn: "2031-01-31",
      deadlineYear: 2030,
    });
  });

  it.each([
    // Weekdays are checked against the calendar year, so only the shown year
    // disagrees here.
    [
      "a shown year other than the calendar's",
      "<li> 2025/11/22(日)～12/2(水)</li>",
    ],
    ["a year on the end date only", "<li>11/22(日)～2026/12/2(水)</li>"],
    ["a two-digit year", "<li>26/11/22(日)～12/2(水)</li>"],
    ["a year with a stray separator", "<li>2026//11/22(日)～12/2(水)</li>"],
  ])("rejects the detail page with %s", (_, to) => {
    const mutated = ARCHIVED_DETAIL.replace(periodItem, to);
    expect(mutated).not.toBe(ARCHIVED_DETAIL);
    expect(() => readVpassDetail(mutated, archivedRow)).toThrow(
      SourceParseFailure,
    );
  });

  it("turns the archived detail into one dated draft without inventing times", async () => {
    const fetcher = archivedListing();
    const drafts = await createVpassTicketAdapter(fetcher).acquire(east);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({
      eventReference: {
        title: archivedPublished.title,
        venue: "東京宝塚劇場",
        startsOn: "2026-11-22",
        endsOn: "2026-12-02",
      },
      proposal: {
        displayName: archivedHeading.slice(1),
        milestones: [
          { type: "application_close", precision: "date", date: "2026-07-02" },
        ],
      },
    });
    // Calendar times ("11:00", "13:30") and the "17:00" closing time in the
    // page text are not read.
    const draft = drafts[0];
    expect(draft && "eventReference" in draft).toBe(true);
    const { observedAt, ...read } = draft ?? {};
    expect(observedAt).toBe("2026-12-19T00:00:00Z");
    expect(JSON.stringify(read)).not.toMatch(/\d{1,2}:\d{2}|<|T\d{2}/u);
  });

  it("fetches the detail of an open row linked like the live page", async () => {
    // The live listing links rows to "/270472/"-style numeric paths directly
    // under the document root, which the east source now allows.
    const fetcher = archivedListing("/270472/");
    const drafts = await createVpassTicketAdapter(fetcher).acquire(east);
    // Listing page plus exactly that detail page.
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls.map(([, url]) => String(url))).toEqual([
      east.canonicalUrl,
      "https://www.vpassticket.jp/270472/",
    ]);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]).toMatchObject({
      eventReference: {
        title: archivedPublished.title,
        venue: "東京宝塚劇場",
        startsOn: "2026-11-22",
        endsOn: "2026-12-02",
      },
      proposal: {
        displayName: archivedHeading.slice(1),
        milestones: [
          { type: "application_close", precision: "date", date: "2026-07-02" },
        ],
      },
    });
  });

  it.each(["/270472", "/270472/extra/", "/270472a/"])(
    "does not fetch the detail of an open row linked to %s",
    async (href) => {
      const fetcher = archivedListing(href);
      await expect(
        createVpassTicketAdapter(fetcher).acquire(east),
      ).rejects.toThrow(SourceParseFailure);
      expect(fetcher).toHaveBeenCalledTimes(1);
    },
  );

  const titleEnd = "S席チケット＋選べるお食事プラン</h3>";
  const regionSpan =
    '<span style="font-size: 70%; font-weight: lighter;">[東京]</span><br />';
  const periodItem = "<li>11/22(日)～12/2(水)</li>";
  it.each([
    [
      "a second title",
      titleEnd,
      titleEnd + '<h3 class="eventTitle">東京宝塚劇場 星組</h3>',
    ],
    ["a title without its region", regionSpan, ""],
    ["a different region", "[東京]</span>", "[神奈川]</span>"],
    ["a title outside the listing heading", titleEnd, "A席チケット</h3>"],
    [
      "markup inside the title",
      regionSpan + "\n東京宝塚劇場",
      regionSpan + "\n<em>東京宝塚劇場</em>",
    ],
    [
      "a second status badge",
      '<li class="eCat ylw">貸切公演</li></ul>',
      '<li class="eCat">エントリー受付中：07月09日まで</li></ul>',
    ],
    [
      "an unknown badge",
      '<li class="eCat ylw">貸切公演</li></ul>',
      '<li class="eCat ylw">先行抽選</li></ul>',
    ],
    [
      "a second venue row",
      "<th>会場</th>",
      "<th>会場</th><td><p>東京宝塚劇場</p></td></tr><tr><th>会場</th>",
    ],
    [
      "a venue on two lines",
      "<td><p><span>東京宝塚劇場</span></p>",
      "<td><p><span>東京宝塚劇場</span><br />KAAT神奈川芸術劇場</p>",
    ],
    [
      "a venue outside the listing heading",
      "<td><p><span>東京宝塚劇場</span></p>",
      "<td><p><span>日比谷劇場</span></p>",
    ],
    ["a missing period label", "<b>公演期間</b>", "<b>公演日</b>"],
    [
      "a period with another format",
      periodItem,
      "<li>2026/11/22(日)～2026/12/2(水)</li>",
    ],
    ["a single performance date", periodItem, "<li>11/22(日)</li>"],
    [
      "a period with a second line",
      periodItem,
      periodItem + "<li>12/9(水)</li>",
    ],
    ["a wrong weekday", "11/22(日)～", "11/22(月)～"],
    [
      "a calendar starting on another date",
      'initialDate: "2026-11-22"',
      'initialDate: "2026-11-23"',
    ],
    [
      "two calendars",
      '<div id="schedule">',
      '<div id="schedule"><script>var c = { initialDate: "2026-11-22" };</script>',
    ],
    [
      "a performance outside the period",
      '{"start":"2026-12-02","title":"13:30"}',
      '{"start":"2026-12-02","title":"13:30"},{"start":"2026-12-09","title":"13:30"}',
    ],
    [
      "a timed calendar entry",
      '{"start":"2026-12-02","title":"13:30"}',
      '{"start":"2026-12-02T13:30","title":"13:30"}',
    ],
    ["a second main", "</main>", "</main><main></main>"],
    [
      "a second schedule",
      "</main>",
      '</main><div id="schedule"><ul><li>公演期間</li><li>1/1(金)～1/2(土)</li></ul></div>',
    ],
  ])("rejects the detail page with %s", (_, from, to) => {
    const mutated = ARCHIVED_DETAIL.replace(from, to);
    expect(mutated).not.toBe(ARCHIVED_DETAIL);
    expect(() => readVpassDetail(mutated, archivedRow)).toThrow(
      SourceParseFailure,
    );
  });

  it.each([
    ["the listing page", ARCHIVED_PAGE],
    [
      "the archived header without its detail",
      ARCHIVED_DETAIL.slice(0, ARCHIVED_DETAIL.indexOf("<main ")),
    ],
    [
      "a block page served with 200",
      "<html><head><title>Forbidden</title></head><body><h1>403 Forbidden</h1></body></html>",
    ],
  ])("rejects %s as a detail page", (_, html) => {
    expect(() => readVpassDetail(html, archivedRow)).toThrow(
      SourceParseFailure,
    );
  });

  it.each(["11月25日", "02月30日"])(
    "rejects the deadline %s that has no unique year in the archived period",
    (deadline) => {
      expect(() =>
        readVpassDetail(ARCHIVED_DETAIL, {
          heading: archivedHeading,
          status: `エントリー受付中：${deadline}まで`,
        }),
      ).toThrow(SourceParseFailure);
    },
  );

  it("logs one detail-stage diagnostic when the detail cannot be read", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const mutated = ARCHIVED_DETAIL.replace("11/22(日)～", "11/22(月)～");
    const fetcher = pages(
      [
        item(
          [archivedStatus, "貸切公演"],
          archivedHeading,
          ["©宝塚歌劇"],
          "detail/270472",
        ),
      ],
      mutated,
    );
    await expect(
      createVpassTicketAdapter(fetcher).acquire(east),
    ).rejects.toMatchObject({ name: "SourceParseFailure" });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith("Vpass page could not be read", {
      sourceId: east.id,
      stage: "detail",
      ordinal: 1,
      reason: "unsupported_format",
      bytes: new TextEncoder().encode(mutated).byteLength,
      contentHash: createHash("sha256").update(mutated).digest("hex"),
      mains: 1,
      articles: 0,
      rows: 0,
    });
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/vpassticket|<|■/u);
  });
});

/**
 * Vpass west (Issue 1194). Synthetic pages only: the listing and detail
 * markup copies the DOM shape of the east evidence above (no west page HTML
 * is committed), with west headings, regions and venues. These titles and
 * dates are NOT in any HTML evidence.
 */
describe("Vpass west", () => {
  const west = source("west");
  const westHeading = "■宝塚大劇場 花組 貸切公演 [兵庫]";
  const westStatus = "エントリー受付中：03月05日まで";
  const westDetail = detailPage({
    title: "花組 貸切公演",
    venue: "宝塚大劇場",
    startsOn: "2027-04-14",
    endsOn: "2027-04-25",
    startYearShown: true,
  })
    .replace("[東京]", "[兵庫]")
    .replace("エントリー受付中：12月16日まで", westStatus);
  /** West category page in the shape of the east listing page. */
  function westPage(main: string) {
    return page(main).replaceAll("東日本", "西日本");
  }
  function westPages(list: string[], body = westDetail) {
    return vi.fn(async (_source: typeof west, url: string) => {
      const parsed = new URL(url);
      const html = /^\/\d+\/$/u.test(parsed.pathname)
        ? body
        : parsed.pathname === "/category/takarazuka-west/"
          ? westPage(
              list[Number(parsed.searchParams.get("page") ?? 1) - 1] ?? "",
            )
          : null;
      if (html === null) throw new Error(`unexpected request ${url}`);
      return {
        url,
        body: html,
        observedAt: "2026-12-22T00:00:00Z",
        contentHash: createHash("sha256").update(html).digest("hex"),
        etag: null,
        lastModified: null,
      };
    });
  }
  const westOpen = item(
    [westStatus, "貸切公演"],
    westHeading,
    ["©宝塚歌劇"],
    "/280001/",
  );
  const westClosed = item(
    ["受付終了"],
    "■梅田芸術劇場メインホール 星組公演 [大阪]",
    ["©宝塚歌劇"],
    "/280002/",
  );

  it("enables the west source together with east, with the east detail-page scope", () => {
    expect(west).toMatchObject({
      canonicalUrl: "https://www.vpassticket.jp/category/takarazuka-west/",
      allowedPathPrefixes: ["/category/takarazuka-west/"],
      enabled: true,
      scheduledEnabled: true,
      shadow: true,
      policyState: "approved",
    });
    expect(east).toMatchObject({
      enabled: true,
      scheduledEnabled: true,
      shadow: true,
      policyState: "approved",
    });
    expect(west.allowedPathPatterns?.map(String)).toEqual(
      east.allowedPathPatterns?.map(String),
    );
  });

  it("reads the west listing rows", () => {
    const { rows, hasMore } = readVpassListing(westPage(westOpen + westClosed));
    expect(hasMore).toBe(false);
    expect(rows).toEqual([
      {
        heading: westHeading,
        status: westStatus,
        notes: ["貸切公演", "©宝塚歌劇"],
        detailHref: "/280001/",
      },
      {
        heading: "■梅田芸術劇場メインホール 星組公演 [大阪]",
        status: "受付終了",
        notes: ["©宝塚歌劇"],
        detailHref: "/280002/",
      },
    ]);
  });

  it("reads venue, year-prefixed period and deadline year from a west detail", () => {
    expect(
      readVpassDetail(westDetail, { heading: westHeading, status: westStatus }),
    ).toEqual({
      title: "花組 貸切公演",
      venue: "宝塚大劇場",
      startsOn: "2027-04-14",
      endsOn: "2027-04-25",
      deadlineYear: 2027,
    });
  });

  it("turns an open west offer into one draft keyed vpass:west:", async () => {
    const fetcher = westPages([westOpen + westClosed]);
    const drafts = await createVpassTicketAdapter(fetcher).acquire(west);
    // Listing plus the open row's detail; the closed row is not fetched.
    expect(fetcher.mock.calls.map(([, url]) => String(url))).toEqual([
      west.canonicalUrl,
      "https://www.vpassticket.jp/280001/",
    ]);
    expect(drafts).toHaveLength(1);
    const draft = drafts[0];
    const id = createHash("sha256")
      .update(
        JSON.stringify([
          "花組 貸切公演",
          "宝塚大劇場",
          "2027-04-14",
          "2027-04-25",
          westHeading,
          "2027-03-05",
        ]),
      )
      .digest("hex");
    expect(draft).toMatchObject({
      canonicalUrl: west.canonicalUrl,
      officialExternalId: `vpass:west:${id}`,
      eventReference: {
        title: "花組 貸切公演",
        venue: "宝塚大劇場",
        startsOn: "2027-04-14",
        endsOn: "2027-04-25",
      },
      proposal: {
        sourceKey: `vpass:west:${id}`,
        eventSourceKey: `unresolved:vpass:west:${id}`,
        displayName: westHeading.slice(1),
        sourceUrl: west.canonicalUrl,
        milestones: [
          { type: "application_close", precision: "date", date: "2027-03-05" },
        ],
      },
    });
  });

  it("keeps east keys under vpass:east: for the same offer", async () => {
    const eastHeading = "■宝塚大劇場 花組 貸切公演 [兵庫]";
    const fetcher = pages(
      [item([westStatus], eastHeading, [], "/280001/")],
      westDetail,
    );
    const [eastDraft] = await createVpassTicketAdapter(fetcher).acquire(east);
    const [westDraft] = await createVpassTicketAdapter(
      westPages([westOpen]),
    ).acquire(west);
    expect(eastDraft?.officialExternalId).toMatch(/^vpass:east:[0-9a-f]{64}$/u);
    expect(westDraft?.officialExternalId).toMatch(/^vpass:west:[0-9a-f]{64}$/u);
    // Same offer, same hash: only the region prefix differs.
    expect(eastDraft?.officialExternalId?.slice("vpass:east:".length)).toBe(
      westDraft?.officialExternalId?.slice("vpass:west:".length),
    );
  });

  it.each(["/category/takarazuka-east/280001/", "/280001", "/280001/extra/"])(
    "does not fetch a west detail linked to %s",
    async (href) => {
      const fetcher = westPages([westOpen.replace("/280001/", href)]);
      await expect(
        createVpassTicketAdapter(fetcher).acquire(west),
      ).rejects.toThrow(SourceParseFailure);
      expect(fetcher).toHaveBeenCalledTimes(1);
    },
  );

  it("rejects a west detail whose region does not match the listing", async () => {
    const fetcher = westPages(
      [westOpen],
      westDetail.replace("[兵庫]", "[大阪]"),
    );
    await expect(
      createVpassTicketAdapter(fetcher).acquire(west),
    ).rejects.toThrow(SourceParseFailure);
  });
});
