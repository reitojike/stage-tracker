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
