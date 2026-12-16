import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SourceParseFailure } from "../acquisition";
import { takarazukaFriendsDrafts } from "./takarazuka-friends";
import {
  parseTakarazukaSchedulePages,
  parseTakarazukaSchedulePageTexts,
  type TakarazukaSchedulePage,
} from "./takarazuka-text-parse";

const FIXTURE_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "__fixtures__/takarazuka-synthetic",
);

function loadSyntheticPages(): readonly TakarazukaSchedulePage[] {
  const files = readdirSync(FIXTURE_DIR)
    .filter((name) => /^p\d+\.txt$/u.test(name))
    .sort((a, b) => {
      const numA = Number(a.slice(1, -4));
      const numB = Number(b.slice(1, -4));
      return numA - numB;
    });

  return files.map((name) => ({
    pageNumber: Number(name.slice(1, -4)),
    text: readFileSync(path.join(FIXTURE_DIR, name), "utf8"),
  }));
}

function countDatedMilestones(
  extraction: ReturnType<typeof parseTakarazukaSchedulePages>,
): number {
  let count = 0;
  for (const production of extraction.productions) {
    for (const opp of production.opportunities) {
      if (opp.applicationStartDate !== null) count += 1;
      if (opp.applicationEndDate !== null) count += 1;
      if (opp.resultAnnouncementDate !== null) count += 1;
      if (opp.saleStartDate !== null) count += 1;
    }
  }
  return count;
}

describe("Takarazuka Friends schedule text parser", () => {
  it("extracts all 16 productions, 47 opportunities, and 90 dated milestones from the synthetic schedule", () => {
    const pages = loadSyntheticPages();
    expect(pages).toHaveLength(14);

    const extraction = parseTakarazukaSchedulePages(pages);

    expect(extraction.productions).toHaveLength(16);
    expect(
      extraction.productions.map((p) => `${p.title} @ ${p.venue}`),
    ).toEqual([
      "『風の時計』－朝－『Blue Sky』 @ 宝塚大劇場",
      "『星の坂』『白い帆』－春－ @ 宝塚大劇場",
      "『小舟』『Moon River』 @ 東京宝塚劇場",
      "『雪の橋』『銀の森』 @ 東京宝塚劇場",
      "『金の鍵』 @ 東劇場",
      "『金の鍵』 @ 西劇場",
      "『南の灯』－夏－ @ 南劇場",
      "『南の灯』－夏－ @ 北劇場",
      "『Green Lake』 @ 豊島区立芸術文化劇場",
      "『Green Lake』 @ 丘劇場",
      "『木の実』 @ 海劇場",
      "『木の実』 @ 空劇場",
      "『試演会』 @ 宝塚バウホール",
      "『トークスペシャル 冬』月組 @ 宝塚ホテル",
      "『トークスペシャル 冬』宙組 @ 宝塚ホテル",
      "『ステージトーク 春』花組 @ 日経ホール",
    ]);

    const allOpportunities = extraction.productions.flatMap(
      (p) => p.opportunities,
    );
    expect(allOpportunities).toHaveLength(47);

    const datedOpportunities = allOpportunities.filter(
      (o) =>
        o.applicationStartDate !== null ||
        o.applicationEndDate !== null ||
        o.resultAnnouncementDate !== null ||
        o.saleStartDate !== null,
    );
    const nullDateOpportunities = allOpportunities.filter(
      (o) =>
        o.applicationStartDate === null &&
        o.applicationEndDate === null &&
        o.resultAnnouncementDate === null &&
        o.saleStartDate === null,
    );
    expect(datedOpportunities).toHaveLength(38);
    expect(nullDateOpportunities).toHaveLength(9);
    expect(countDatedMilestones(extraction)).toBe(90);

    // Every evidencePageNumber comes from detail pages 5..14
    for (const opp of allOpportunities) {
      expect(opp.evidencePageNumber).toBeGreaterThanOrEqual(5);
      expect(opp.evidencePageNumber).toBeLessThanOrEqual(14);
    }

    // General sale never invents a clock time
    const generalSales = allOpportunities.filter(
      (o) => o.phase === "general_sale",
    );
    expect(generalSales).toHaveLength(12);
    for (const sale of generalSales) {
      expect(sale.saleStartDate).not.toBeNull();
      expect(sale.saleStartTime).toBeNull();
    }

    // Talk events do not create 「第2抽選方式」は実施いたしません or 一般前売
    const talkEvents = extraction.productions.filter(
      (p) => p.venue === "宝塚ホテル" || p.venue === "日経ホール",
    );
    expect(talkEvents).toHaveLength(3);
    for (const talk of talkEvents) {
      expect(talk.startsOn).toBe(talk.endsOn);
      expect(talk.opportunities).toHaveLength(1);
      expect(talk.opportunities[0]?.phase).toBe("lottery");
      expect(talk.opportunities[0]?.evidencePageNumber).toBe(14);
    }

    // Detail page venue spelling overrides summary alias
    const lakeTokyo = extraction.productions.find(
      (p) => p.title === "『Green Lake』" && p.startsOn === "2027-02-09",
    );
    expect(lakeTokyo?.venue).toBe("豊島区立芸術文化劇場");
    expect(lakeTokyo?.opportunities[0]?.applicationStartDate).toBe(
      "2026-12-19",
    );
    expect(lakeTokyo?.opportunities[2]?.saleStartDate).toBe("2027-01-03");

    // Cross-year dates: Nov/Dec -> 2026, Jan+ -> 2027
    const keyEast = extraction.productions.find(
      (p) => p.title === "『金の鍵』" && p.venue === "東劇場",
    );
    expect(keyEast?.opportunities[0]).toMatchObject({
      phase: "lottery1",
      applicationStartDate: "2026-11-28",
      applicationStartTime: "10:00",
      applicationEndDate: "2026-11-29",
      applicationEndTime: "23:00",
      resultAnnouncementDate: "2026-12-02",
      resultAnnouncementTime: "10:00",
      evidencePageNumber: 9,
    });
    expect(keyEast?.opportunities[3]).toMatchObject({
      phase: "general_sale",
      saleStartDate: "2026-12-13",
      saleStartTime: null,
      evidencePageNumber: 9,
    });

    // Compatible with existing takarazukaFriendsDrafts conversion step
    const drafts = takarazukaFriendsDrafts(extraction, {
      url: "https://kageki.hankyu.co.jp/friends/schedule.pdf",
      observedAt: "2026-12-01T00:00:00.000Z",
      contentHash: "a".repeat(64),
      etag: null,
      lastModified: null,
    });
    expect(drafts).toHaveLength(47);
  });

  it("produces identical output via parseTakarazukaSchedulePageTexts", () => {
    const pages = loadSyntheticPages();
    const fromPages = parseTakarazukaSchedulePages(pages);
    const fromTexts = parseTakarazukaSchedulePageTexts(
      pages.map((p) => p.text),
    );
    expect(fromTexts).toEqual(fromPages);
  });

  it("rejects an unmatched summary entry when the page 5 advance heading changes", () => {
    const pages = loadSyntheticPages().map((page) =>
      page.pageNumber === 5
        ? { ...page, text: page.text.replace("先行販売", "先行受付") }
        : page,
    );
    expect(pages[4]?.text).toContain("先行受付");
    expect(() => parseTakarazukaSchedulePages(pages)).toThrow(
      SourceParseFailure,
    );
  });

  it("fails closed on empty input, missing summary, missing details, or weekday contradiction", () => {
    expect(() => parseTakarazukaSchedulePages([])).toThrow(SourceParseFailure);

    const pages = loadSyntheticPages();
    const summaryOnly = pages.slice(0, 1);
    expect(() => parseTakarazukaSchedulePages(summaryOnly)).toThrow(
      SourceParseFailure,
    );

    const detailsOnly = pages.slice(4);
    expect(() => parseTakarazukaSchedulePages(detailsOnly)).toThrow(
      SourceParseFailure,
    );

    // Corrupt a printed weekday on p5 (2027-01-16 is 土, changing to 月 must fail)
    const corruptedPages = pages.map((page) =>
      page.pageNumber === 5
        ? { ...page, text: page.text.replace("1/ 16（土）", "1/ 16（月）") }
        : page,
    );
    expect(() => parseTakarazukaSchedulePages(corruptedPages)).toThrow(
      SourceParseFailure,
    );
  });
});
