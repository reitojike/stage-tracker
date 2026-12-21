import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProviderUnavailableFailure, SourceParseFailure } from "../acquisition";
import type { OfficialHtmlFetcher } from "./http";
import { getOfficialSource } from "../source-registry";
import { createVpassTicketAdapter, readVpassListing } from "./vpass-ticket";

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
    ["incomplete coverage", closed + "<button>もっと見る</button>"],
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
  it("skips closed entries and never fetches west", async () => {
    const fetcher = fixture(closed);
    const adapter = createVpassTicketAdapter(fetcher);
    await expect(adapter.acquire(source("west"))).rejects.toThrow(
      ProviderUnavailableFailure,
    );
    expect(fetcher).not.toHaveBeenCalled();
    await expect(adapter.acquire(east)).resolves.toEqual([]);
    expect(fetcher).toHaveBeenCalledWith(east, east.canonicalUrl);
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

// Synthetic links and detail lines delimit the contract pending live DOM evidence.
const detail =
  "<p>公演名：宙組</p><p>会場：東京宝塚劇場</p><p>公演期間：2030-01-10～2030-01-31</p>";
const crossYearDetail = detail.replace(
  "2030-01-10～2030-01-31",
  "2030-12-15～2031-01-31",
);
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
    const html = parsed.pathname.includes("/detail/")
      ? body
      : list[Number(parsed.searchParams.get("page") ?? 1) - 1];
    if (!html) throw new Error("unexpected request");
    // Detail pages stay synthetic line fragments (no live DOM evidence yet).
    return {
      ...(await (
        parsed.pathname.includes("/detail/") ? rawFixture(html) : fixture(html)
      )()),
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
        detail.replace("東京宝塚劇場", venue),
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
    ["missing href", [offer(1) + "<button>もっと見る</button>"], 1],
  ] as const)("fails closed on %s", async (_, list, count) => {
    const fetcher = pages([...list]);
    await expect(
      createVpassTicketAdapter(fetcher).acquire(east),
    ).rejects.toThrow(SourceParseFailure);
    expect(fetcher).toHaveBeenCalledTimes(count);
  });
  it.each([
    ["ambiguous cross-year deadline", "01月04日", crossYearDetail],
    ["two years", "01月16日", detail],
    ["no valid year", "02月29日", detail],
    ["invalid period", "12月16日", detail.replace("01-31", "02-30")],
    ["missing period", "12月16日", detail.split("公演期間")[0] ?? ""],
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

  it("fails closed on the archived page after one request and logs only a diagnostic", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetcher = rawFixture(ARCHIVED_PAGE);
    await expect(
      createVpassTicketAdapter(fetcher).acquire(east),
    ).rejects.toMatchObject({
      name: "SourceParseFailure",
      canonicalUrl: east.canonicalUrl,
    });
    // All 20 rows pass validation before the URL-less continuation fails.
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith("Vpass page could not be read", {
      sourceId: east.id,
      stage: "continuation",
      ordinal: 1,
      reason: "unsupported_format",
      bytes: 38146,
      contentHash:
        "85a3e68fed530f68089c22991d8b57bba38205a975e6cf6ac9e58ea76f0a8caa",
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
