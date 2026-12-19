import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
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

// First three visible listings transcribed on 2026-12-19. Tags are fixture
// delimiters, not claims about the live DOM.
const firstThree = `<ul>
<li><p>貸切公演</p><p>エントリー受付中：01月04日まで</p>
<h2>■Visa Infiniteランク・プラチナランク・ゴールドランク会員さま 特典付公演 東京宝塚劇場 宙組 貸切公演 S席チケット＋選べるお食事プラン [東京]</h2></li>
<li><p>貸切公演</p><p>エントリー受付中：01月08日まで</p>
<h2>■Visa Infiniteランク・プラチナランク・ゴールドランク会員さま 特典付公演 東京宝塚劇場 宙組 貸切公演／共同貸切公演 [東京]</h2></li>
<li><p>貸切公演</p><p>エントリー受付中：01月08日まで</p>
<h2>■東京宝塚劇場 宙組 貸切公演／共同貸切公演 [東京]</h2></li>
</ul>`;
const closed =
  "<li><p>受付終了</p><h2>■東京宝塚劇場 月組公演 [東京]</h2><p>©宝塚歌劇</p></li>";
function fixture(body: string) {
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
      firstThree + "<button>もっと見る</button>",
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
      closed.replace("</li>", "<h2>■別公演 [東京]</h2></li>"),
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
    expect(JSON.stringify(first)).not.toContain("<li>");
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
  return `<li><p>エントリー受付中：12月16日まで</p><a href="detail/${i}">■東京宝塚劇場 宙組 プラン${i} [東京]</a></li>`;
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
    return { ...(await fixture(html)()), url };
  });
}
describe("Vpass continuation and publication evidence", () => {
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
      closed.replace("<h2>", '<h2><a href="detail/closed"></a>') +
        offer(1).replace("12月16日", "01月04日"),
    ]);
    expect(await createVpassTicketAdapter(fetcher).acquire(east)).toMatchObject(
      [{ proposal: { milestones: [{ date: "2030-01-04" }] } }],
    );
    expect(fetcher).toHaveBeenCalledTimes(2);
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
