import { SourceParseFailure } from "../acquisition";
import {
  collapseSpaces,
  compactSpaces,
  extractCleanTitleLines,
  extractTroupeFromLines,
  findAdvanceHeaderAnchors,
  findSharedHeaderEnd,
  findSummaryLeftColumnLimit,
  findTalkEventSplitColumn,
  findTimetableColumn,
  formatClock,
  isLikelyFuriganaLine,
  normalizeAsciiNumerics,
  normalizeTroupe,
  normalizeVenueName,
  parseDateRangeFromLines,
  parseMonthDayTimestamps,
  parseWeekdayChar,
  resolveDateBeforeProduction,
  stripSummaryDateFragments,
  TROUPE_PREFIX_PATTERN,
  truncateBeforeFooter,
  utcWeekday,
  type TakarazukaSchedulePage,
} from "./takarazuka-text-lines";

export type TableOpportunityPhase =
  "lottery" | "lottery1" | "lottery2" | "lottery3" | "general_sale";

export interface ParsedTableOpportunity {
  readonly phase: TableOpportunityPhase;
  readonly displayName: string;
  readonly applicationStartDate: string | null;
  readonly applicationStartTime: string | null;
  readonly applicationEndDate: string | null;
  readonly applicationEndTime: string | null;
  readonly resultAnnouncementDate: string | null;
  readonly resultAnnouncementTime: string | null;
  readonly saleStartDate: string | null;
  readonly saleStartTime: string | null;
  readonly evidencePageNumber: number;
}

export interface SummaryEntry {
  readonly orderIndex: number;
  readonly venue: string;
  readonly troupe: string;
  readonly title: string;
  readonly startsOn: string;
  readonly endsOn: string;
}

export interface DetailProductionRecord {
  readonly evidencePageNumber: number;
  readonly troupe: string;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly detailVenue: string | null;
  readonly cleanTitleLines: readonly string[];
  readonly opportunities: readonly ParsedTableOpportunity[];
}

export function isSummaryPage(text: string): boolean {
  const compact = compactSpaces(text);
  return (
    compact.includes("チケット先行販売スケジュール") &&
    (text.match(/^▼/gmu)?.length ?? 0) >= 2
  );
}

export function parseSummaryPage(
  page: TakarazukaSchedulePage,
): readonly SummaryEntry[] {
  const rawLines = page.text.replace(/\f/gu, "").split(/\r?\n/u);
  const leftLimit = findSummaryLeftColumnLimit(rawLines);
  const entries: SummaryEntry[] = [];

  let currentVenue: string | null = null;
  let currentTroupe: string | null = null;
  let currentLines: string[] = [];

  const flush = (): void => {
    if (
      currentVenue === null ||
      currentTroupe === null ||
      currentLines.length === 0
    ) {
      currentTroupe = null;
      currentLines = [];
      return;
    }

    const period = parseDateRangeFromLines(currentLines);
    if (period === null) {
      throw new SourceParseFailure();
    }

    const titleParts: string[] = [];
    for (let i = 0; i < currentLines.length; i += 1) {
      let segment = currentLines[i] ?? "";
      if (i === 0) {
        segment = segment.replace(TROUPE_PREFIX_PATTERN, "");
      }
      segment = stripSummaryDateFragments(segment);
      if (segment.length === 0 || isLikelyFuriganaLine(segment)) {
        continue;
      }
      if (/[『』]/u.test(segment) || /^[－ー]/u.test(segment)) {
        titleParts.push(collapseSpaces(segment));
      }
    }

    const title = titleParts.join("");
    if (title.length === 0) {
      throw new SourceParseFailure();
    }

    entries.push({
      orderIndex: entries.length,
      venue: currentVenue,
      troupe: currentTroupe,
      title,
      startsOn: period.startsOn,
      endsOn: period.endsOn,
    });
    currentTroupe = null;
    currentLines = [];
  };

  for (const rawLine of rawLines) {
    const left = rawLine.slice(0, leftLimit);
    const trimmed = left.trim();
    if (trimmed.length === 0) continue;

    if (trimmed.startsWith("▼")) {
      flush();
      const venueRaw = trimmed.replace(/^▼\s*/u, "");
      currentVenue = normalizeVenueName(venueRaw);
      continue;
    }

    if (currentVenue === null) continue;

    const troupeMatch = left.match(TROUPE_PREFIX_PATTERN);
    if (troupeMatch !== null && troupeMatch[1] !== undefined) {
      flush();
      currentTroupe = normalizeTroupe(troupeMatch[1]);
      currentLines.push(left);
      continue;
    }

    if (currentTroupe !== null) {
      currentLines.push(left);
    }
  }

  flush();
  return entries;
}

function phaseFromLabel(labelNum: string | undefined): {
  readonly phase: TableOpportunityPhase;
  readonly displayName: string;
} {
  switch (labelNum) {
    case "1":
      return { phase: "lottery1", displayName: "第1抽選方式" };
    case "2":
      return { phase: "lottery2", displayName: "第2抽選方式" };
    case "3":
      return { phase: "lottery3", displayName: "第3抽選方式" };
    default:
      return { phase: "lottery", displayName: "抽選方式" };
  }
}

interface MutableLotteryDraft {
  readonly phase: TableOpportunityPhase;
  readonly displayName: string;
  applicationStartDate: string | null;
  applicationStartTime: string | null;
  applicationEndDate: string | null;
  applicationEndTime: string | null;
  resultAnnouncementDate: string | null;
  resultAnnouncementTime: string | null;
}

function parseLotteryOpportunitiesFromSection(
  lines: readonly string[],
  productionStartsOn: string,
  evidencePageNumber: number,
): readonly ParsedTableOpportunity[] {
  const drafts = new Map<TableOpportunityPhase, MutableLotteryDraft>();
  const getOrCreate = (
    phase: TableOpportunityPhase,
    displayName: string,
  ): MutableLotteryDraft => {
    const existing = drafts.get(phase);
    if (existing !== undefined) return existing;
    const created: MutableLotteryDraft = {
      phase,
      displayName,
      applicationStartDate: null,
      applicationStartTime: null,
      applicationEndDate: null,
      applicationEndTime: null,
      resultAnnouncementDate: null,
      resultAnnouncementTime: null,
    };
    drafts.set(phase, created);
    return created;
  };

  // Split sales section into active lottery table lines and ※ footnote lines.
  const activeLines: string[] = [];
  const noteLines: string[] = [];
  let inNotes = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!inNotes) {
      if (
        trimmed.startsWith("※") ||
        /^\s*月\s*日\s+曜/u.test(line) ||
        trimmed.startsWith("チケット受取方法")
      ) {
        inNotes = true;
      }
    }
    if (inNotes) {
      if (
        /^\s*月\s*日\s+曜/u.test(line) ||
        trimmed.startsWith("チケット受取方法")
      ) {
        break;
      }
      noteLines.push(line);
    } else {
      activeLines.push(line);
    }
  }

  // Group active lines into blocks starting at each 「...抽選方式」 label.
  interface LabelBlock {
    readonly phase: TableOpportunityPhase;
    readonly displayName: string;
    readonly lines: string[];
  }

  const blocks: LabelBlock[] = [];
  let currentBlock: LabelBlock | null = null;
  const labelRegex = /「\s*(?:第\s*([123])\s*)?抽\s*選\s*方\s*式\s*」/u;

  for (const line of activeLines) {
    const compact = compactSpaces(line);
    if (
      compact.includes("でのお申込みは") ||
      compact.includes("実施の場合は") ||
      compact.includes("実施いたしません")
    ) {
      noteLines.push(line);
      continue;
    }

    const labelMatch = line.match(labelRegex);
    if (labelMatch !== null) {
      const info = phaseFromLabel(labelMatch[1]);
      currentBlock = {
        phase: info.phase,
        displayName: info.displayName,
        lines: [line],
      };
      blocks.push(currentBlock);
    } else if (currentBlock !== null) {
      currentBlock.lines.push(line);
    }
  }

  for (const block of blocks) {
    const blockText = block.lines.join("\n");
    const compact = compactSpaces(blockText);
    const timestamps = parseMonthDayTimestamps(blockText);
    const draft = getOrCreate(block.phase, block.displayName);

    if (compact.includes("結果照会")) {
      if (timestamps.length === 1) {
        const ts = timestamps[0];
        if (ts !== undefined) {
          draft.resultAnnouncementDate = resolveDateBeforeProduction(
            ts.month,
            ts.day,
            null,
            ts.weekday,
            productionStartsOn,
          );
          draft.resultAnnouncementTime = ts.time;
        }
      }
    } else if (compact.includes("申込")) {
      if (timestamps.length >= 2) {
        const startTs = timestamps[0];
        const endTs = timestamps[1];
        if (startTs !== undefined && endTs !== undefined) {
          draft.applicationStartDate = resolveDateBeforeProduction(
            startTs.month,
            startTs.day,
            null,
            startTs.weekday,
            productionStartsOn,
          );
          draft.applicationStartTime = startTs.time;
          draft.applicationEndDate = resolveDateBeforeProduction(
            endTs.month,
            endTs.day,
            null,
            endTs.weekday,
            productionStartsOn,
          );
          draft.applicationEndTime = endTs.time;
        }
      } else if (timestamps.length === 1) {
        const startTs = timestamps[0];
        if (startTs !== undefined) {
          draft.applicationStartDate = resolveDateBeforeProduction(
            startTs.month,
            startTs.day,
            null,
            startTs.weekday,
            productionStartsOn,
          );
          draft.applicationStartTime = startTs.time;
        }
      }
    }
  }

  // Parse conditional lottery notices: 「第N抽選方式」実施の場合は...
  const compactNotes = compactSpaces(noteLines.join(""));
  const conditionalRegex = /「(?:第([123]))?抽選方式」実施の場合は/gu;
  for (const match of compactNotes.matchAll(conditionalRegex)) {
    const info = phaseFromLabel(match[1]);
    if (!drafts.has(info.phase)) {
      getOrCreate(info.phase, info.displayName);
    }
  }

  return [...drafts.values()].map((draft) => ({
    phase: draft.phase,
    displayName: draft.displayName,
    applicationStartDate: draft.applicationStartDate,
    applicationStartTime: draft.applicationStartTime,
    applicationEndDate: draft.applicationEndDate,
    applicationEndTime: draft.applicationEndTime,
    resultAnnouncementDate: draft.resultAnnouncementDate,
    resultAnnouncementTime: draft.resultAnnouncementTime,
    saleStartDate: null,
    saleStartTime: null,
    evidencePageNumber,
  }));
}

function parseGeneralSaleOpportunity(
  lines: readonly string[],
  productionStartsOn: string,
  evidencePageNumber: number,
): ParsedTableOpportunity | null {
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const labelMatch = line.match(/一般前売(?!日)/u);
    if (labelMatch === null || labelMatch.index === undefined) continue;

    const labelIndex = labelMatch.index;
    const sameLineTail = line.slice(labelIndex + labelMatch[0].length);
    const sameLineNormalized = normalizeAsciiNumerics(sameLineTail);
    const datePattern =
      /(?:(\d{4})\s*年)?\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日\s*\(([^)]+)\)(?:\s*(\d{1,2})\s*:\s*(\d{2}))?/u;

    const sameLineDate = sameLineNormalized.match(datePattern);
    if (sameLineDate !== null) {
      const explicitYear =
        sameLineDate[1] === undefined ? null : Number(sameLineDate[1]);
      const month = Number(sameLineDate[2]);
      const day = Number(sameLineDate[3]);
      const weekday = parseWeekdayChar(sameLineDate[4]);
      const time =
        sameLineDate[5] !== undefined && sameLineDate[6] !== undefined
          ? formatClock(Number(sameLineDate[5]), Number(sameLineDate[6]))
          : null;
      return {
        phase: "general_sale",
        displayName: "一般前売",
        applicationStartDate: null,
        applicationStartTime: null,
        applicationEndDate: null,
        applicationEndTime: null,
        resultAnnouncementDate: null,
        resultAnnouncementTime: null,
        saleStartDate: resolveDateBeforeProduction(
          month,
          day,
          explicitYear,
          weekday,
          productionStartsOn,
        ),
        saleStartTime: time,
        evidencePageNumber,
      };
    }

    // Column header style (dual-venue pages): date appears in the next lines
    // aligned under the 一般前売 column.
    const columnStart = Math.max(0, labelIndex - 8);
    const windowLines: string[] = [];
    for (let j = i + 1; j <= Math.min(i + 6, lines.length - 1); j += 1) {
      windowLines.push((lines[j] ?? "").slice(columnStart));
    }
    const windowNormalized = normalizeAsciiNumerics(windowLines.join(" "));
    const windowDate = windowNormalized.match(datePattern);
    if (windowDate !== null) {
      const explicitYear =
        windowDate[1] === undefined ? null : Number(windowDate[1]);
      const month = Number(windowDate[2]);
      const day = Number(windowDate[3]);
      const weekday = parseWeekdayChar(windowDate[4]);
      const time =
        windowDate[5] !== undefined && windowDate[6] !== undefined
          ? formatClock(Number(windowDate[5]), Number(windowDate[6]))
          : null;
      return {
        phase: "general_sale",
        displayName: "一般前売",
        applicationStartDate: null,
        applicationStartTime: null,
        applicationEndDate: null,
        applicationEndTime: null,
        resultAnnouncementDate: null,
        resultAnnouncementTime: null,
        saleStartDate: resolveDateBeforeProduction(
          month,
          day,
          explicitYear,
          weekday,
          productionStartsOn,
        ),
        saleStartTime: time,
        evidencePageNumber,
      };
    }
  }

  return null;
}

function extractPrintedColumnVenue(
  columnPreSalesLines: readonly string[],
  periodLineIndices: readonly number[],
): string | null {
  if (periodLineIndices.length === 0) return null;
  const firstPeriodIdx = Math.min(...periodLineIndices);
  const lastPeriodIdx = Math.max(...periodLineIndices);
  const startIdx = Math.max(0, firstPeriodIdx - 2);
  const fragments: string[] = [];

  for (let i = startIdx; i <= lastPeriodIdx; i += 1) {
    const cleaned = stripSummaryDateFragments(columnPreSalesLines[i] ?? "");
    if (
      cleaned.length > 0 &&
      !/座席|料金|SS席|S席|A席|B席|全席共通/u.test(cleaned)
    ) {
      fragments.push(cleaned);
    }
  }

  if (fragments.length === 0) return null;
  return normalizeVenueName(fragments.join(""));
}

function parsePerformanceColumn(
  columnLines: readonly string[],
  pageNumber: number,
  troupe: string,
  cleanTitleLines: readonly string[],
  extractDetailVenue: boolean,
): DetailProductionRecord {
  const advanceIndex = columnLines.findIndex((line) =>
    /▼\s*宝\s*塚\s*友\s*の\s*会\s*チ\s*ケ\s*ッ\s*ト\s*先\s*行\s*販\s*売/u.test(
      line,
    ),
  );
  if (advanceIndex === -1) {
    throw new SourceParseFailure();
  }

  const preSalesLines = columnLines.slice(0, advanceIndex);
  const period = parseDateRangeFromLines(preSalesLines);
  if (period === null) {
    throw new SourceParseFailure();
  }

  const detailVenue = extractDetailVenue
    ? extractPrintedColumnVenue(preSalesLines, period.lineIndices)
    : null;

  const salesLines = columnLines.slice(advanceIndex + 1);
  const lotteryOpportunities = parseLotteryOpportunitiesFromSection(
    salesLines,
    period.startsOn,
    pageNumber,
  );
  const generalSale = parseGeneralSaleOpportunity(
    columnLines,
    period.startsOn,
    pageNumber,
  );

  const opportunities = [
    ...lotteryOpportunities,
    ...(generalSale === null ? [] : [generalSale]),
  ];

  if (opportunities.length === 0) {
    throw new SourceParseFailure();
  }

  return {
    evidencePageNumber: pageNumber,
    troupe,
    startsOn: period.startsOn,
    endsOn: period.endsOn,
    detailVenue,
    cleanTitleLines,
    opportunities,
  };
}

function isTalkEventDetailPage(lines: readonly string[]): boolean {
  return lines.some((line) => {
    const compact = compactSpaces(line);
    return (
      compact.includes("「抽選方式」申込") &&
      !compact.includes("システムメンテナンス")
    );
  });
}

function parseTalkEventColumn(
  columnLines: readonly string[],
  pageNumber: number,
): readonly DetailProductionRecord[] {
  // Stop at the ticket receipt footer / streaming info box
  const stopIdx = columnLines.findIndex((line) =>
    /チケット受取方法|会員様限定\s*特別イベント|インターネット無料配信/u.test(
      line,
    ),
  );
  const activeLines =
    stopIdx === -1 ? columnLines : columnLines.slice(0, stopIdx);

  // Split into individual talk event blocks by header lines containing a troupe
  // name alongside an event title (e.g. "トークスペシャル in 宝塚 月組").
  const blockStarts: number[] = [];
  for (let i = 0; i < activeLines.length; i += 1) {
    const trimmed = (activeLines[i] ?? "").trim();
    if (
      /(?:トークスペシャル|ステージトーク).*(?:花|月|雪|星|宙)\s*組/u.test(
        trimmed,
      )
    ) {
      blockStarts.push(i);
    }
  }

  const records: DetailProductionRecord[] = [];
  for (let b = 0; b < blockStarts.length; b += 1) {
    const start = blockStarts[b];
    if (start === undefined) continue;
    const end = blockStarts[b + 1] ?? activeLines.length;
    const blockLines = activeLines.slice(start, end);
    const headerLine = blockLines[0] ?? "";
    const troupeMatch = headerLine.match(/((?:花|月|雪|星|宙)\s*組)/u);
    if (troupeMatch?.[1] === undefined) {
      throw new SourceParseFailure();
    }
    const troupe = normalizeTroupe(troupeMatch[1]);

    // Extract event date from vertical YYYY + M.D + (weekday)
    const period = parseDateRangeFromLines(blockLines);
    if (period === null) {
      throw new SourceParseFailure();
    }
    const weekdayMatch = blockLines
      .slice(
        Math.max(...period.lineIndices),
        Math.max(...period.lineIndices) + 2,
      )
      .join(" ")
      .match(/[（(]\s*([日月火水木金土](?:・祝)?)\s*[）)]/u);
    const printedWeekday = parseWeekdayChar(weekdayMatch?.[1]);
    if (
      printedWeekday !== null &&
      utcWeekday(period.startsOn) !== printedWeekday
    ) {
      throw new SourceParseFailure();
    }

    const opportunities = parseLotteryOpportunitiesFromSection(
      blockLines.slice(1),
      period.startsOn,
      pageNumber,
    );
    if (opportunities.length === 0) {
      throw new SourceParseFailure();
    }

    records.push({
      evidencePageNumber: pageNumber,
      troupe,
      startsOn: period.startsOn,
      endsOn: period.endsOn,
      detailVenue: null,
      cleanTitleLines: [collapseSpaces(headerLine)],
      opportunities,
    });
  }

  return records;
}

export function parseDetailPage(
  page: TakarazukaSchedulePage,
): readonly DetailProductionRecord[] {
  const rawLines = page.text.replace(/\f/gu, "").split(/\r?\n/u);
  const lines = truncateBeforeFooter(rawLines);
  const anchors = findAdvanceHeaderAnchors(lines);

  if (anchors !== null && anchors.columns.length >= 2) {
    // Dual-venue detail page (e.g., p9..p12)
    const secondCol = anchors.columns[1];
    if (secondCol === undefined) throw new SourceParseFailure();
    const splitCol = Math.max(1, secondCol - 2);
    const sharedHeaderEnd = findSharedHeaderEnd(lines, anchors.lineIndex);
    const sharedHeaderLines = lines.slice(0, sharedHeaderEnd);
    const troupe = extractTroupeFromLines(sharedHeaderLines);
    if (troupe === null) {
      throw new SourceParseFailure();
    }
    const cleanTitleLines = extractCleanTitleLines(sharedHeaderLines);
    const bodyLines = lines.slice(sharedHeaderEnd);
    const leftLines = bodyLines.map((line) => line.slice(0, splitCol));
    const rightLines = bodyLines.map((line) => line.slice(splitCol));

    return [
      parsePerformanceColumn(
        leftLines,
        page.pageNumber,
        troupe,
        cleanTitleLines,
        true,
      ),
      parsePerformanceColumn(
        rightLines,
        page.pageNumber,
        troupe,
        cleanTitleLines,
        true,
      ),
    ];
  }

  if (anchors !== null && anchors.columns.length === 1) {
    // Single-venue detail page (e.g., p5..p8, p13)
    const timetableCol = findTimetableColumn(lines);
    const panelLines =
      timetableCol === null
        ? lines
        : lines.map((line) => line.slice(0, Math.max(1, timetableCol - 2)));
    const preSalesLines = panelLines.slice(0, anchors.lineIndex);
    const troupe = extractTroupeFromLines(preSalesLines);
    if (troupe === null) {
      throw new SourceParseFailure();
    }
    const cleanTitleLines = extractCleanTitleLines(preSalesLines);

    return [
      parsePerformanceColumn(
        panelLines,
        page.pageNumber,
        troupe,
        cleanTitleLines,
        false,
      ),
    ];
  }

  if (isTalkEventDetailPage(lines)) {
    // Member-exclusive talk events page (e.g., p14)
    const splitCol = findTalkEventSplitColumn(lines);
    if (splitCol === null) {
      return parseTalkEventColumn(lines, page.pageNumber);
    }
    const leftLines = lines.map((line) => line.slice(0, splitCol));
    const rightLines = lines.map((line) => line.slice(splitCol));
    return [
      ...parseTalkEventColumn(leftLines, page.pageNumber),
      ...parseTalkEventColumn(rightLines, page.pageNumber),
    ];
  }

  return [];
}
