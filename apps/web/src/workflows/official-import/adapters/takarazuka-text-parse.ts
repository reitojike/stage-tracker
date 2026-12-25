import { SourceParseFailure } from "../acquisition";
import {
  assembleTakarazukaExtraction,
  type TakarazukaFriendsExtraction,
} from "./takarazuka-text-domain";
import type { TakarazukaSchedulePage } from "./takarazuka-text-lines";
import {
  isSummaryPage,
  parseDetailPage,
  parseSummaryPage,
  type DetailProductionRecord,
} from "./takarazuka-text-tables";

export type { TakarazukaSchedulePage } from "./takarazuka-text-lines";
export {
  validateTakarazukaExtraction,
  type TakarazukaFriendsExtraction,
} from "./takarazuka-text-domain";

export function parseTakarazukaSchedulePages(
  pages: readonly TakarazukaSchedulePage[],
): TakarazukaFriendsExtraction {
  if (pages.length === 0) {
    throw new SourceParseFailure();
  }

  const orderedPages = [...pages].sort((a, b) => a.pageNumber - b.pageNumber);
  const summaryPage = orderedPages.find((page) => isSummaryPage(page.text));
  if (summaryPage === undefined) {
    throw new SourceParseFailure();
  }

  const summaryEntries = parseSummaryPage(summaryPage);
  if (summaryEntries.length === 0) {
    throw new SourceParseFailure();
  }

  const detailRecords: DetailProductionRecord[] = [];
  for (const page of orderedPages) {
    if (page.pageNumber === summaryPage.pageNumber) continue;
    detailRecords.push(...parseDetailPage(page));
  }

  if (detailRecords.length === 0) {
    throw new SourceParseFailure();
  }

  return assembleTakarazukaExtraction(summaryEntries, detailRecords);
}

export function parseTakarazukaSchedulePageTexts(
  pageTexts: readonly string[],
): TakarazukaFriendsExtraction {
  return parseTakarazukaSchedulePages(
    pageTexts.map((text, index) => ({
      pageNumber: index + 1,
      text,
    })),
  );
}
