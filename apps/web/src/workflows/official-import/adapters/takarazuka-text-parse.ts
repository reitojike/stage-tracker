import { tokyoCalendarDateSchema } from "@stage-tracker/domain";
import { z } from "zod";
import { SourceParseFailure } from "../acquisition";
import { calendarDate } from "./japanese-date";

export interface TakarazukaSchedulePage {
  readonly pageNumber: number;
  readonly text: string;
}

type OpportunityPhase =
  TakarazukaFriendsExtraction["productions"][number]["opportunities"][number]["phase"];

type ParsedOpportunity =
  TakarazukaFriendsExtraction["productions"][number]["opportunities"][number];

type ParsedProduction = TakarazukaFriendsExtraction["productions"][number];

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/u)
  .refine((value) => tokyoCalendarDateSchema.safeParse(value).success, {
    message: "Must be a real calendar date",
  });

const clockTime = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u);

const opportunitySchema = z
  .object({
    phase: z.enum([
      "lottery",
      "lottery1",
      "lottery2",
      "lottery3",
      "general_sale",
    ]),
    displayName: z.string().trim().min(1).max(128),
    applicationStartDate: isoDate.nullable(),
    applicationStartTime: clockTime.nullable(),
    applicationEndDate: isoDate.nullable(),
    applicationEndTime: clockTime.nullable(),
    resultAnnouncementDate: isoDate.nullable(),
    resultAnnouncementTime: clockTime.nullable(),
    saleStartDate: isoDate.nullable(),
    saleStartTime: clockTime.nullable(),
    evidencePageNumber: z.number().int().positive().max(50),
  })
  .strict()
  .superRefine((value, context) => {
    for (const [dateField, timeField] of [
      ["applicationStartDate", "applicationStartTime"],
      ["applicationEndDate", "applicationEndTime"],
      ["resultAnnouncementDate", "resultAnnouncementTime"],
      ["saleStartDate", "saleStartTime"],
    ] as const) {
      if (value[dateField] === null && value[timeField] !== null) {
        context.addIssue({
          code: "custom",
          path: [timeField],
          message: "A printed time requires its printed date",
        });
      }
    }
  });

const productionSchema = z
  .object({
    title: z.string().trim().min(1).max(256),
    venue: z.string().trim().min(1).max(256),
    startsOn: isoDate,
    endsOn: isoDate,
    opportunities: z.array(opportunitySchema).min(1).max(8),
  })
  .strict()
  .refine((value) => value.startsOn <= value.endsOn, {
    path: ["endsOn"],
    message: "Production end date must not precede start date",
  });

const extractionSchema = z
  .object({ productions: z.array(productionSchema).min(1).max(200) })
  .strict();

export type TakarazukaFriendsExtraction = z.infer<typeof extractionSchema>;

const PHASE_ORDER: Readonly<Record<OpportunityPhase, number>> = {
  lottery: 0,
  lottery1: 1,
  lottery2: 2,
  lottery3: 3,
  general_sale: 4,
};

const WEEKDAY_MAP: Readonly<Record<string, number>> = {
  日: 0,
  月: 1,
  火: 2,
  水: 3,
  木: 4,
  金: 5,
  土: 6,
};

const TROUPE_PREFIX_PATTERN =
  /^\s*((?:花|月|雪|星|宙)\s*組|専\s*科|宝\s*塚\s*音\s*楽\s*学\s*校)(?=\s|『|$)/u;

const DETAIL_ADVANCE_HEADER_PATTERN =
  /▼\s*宝\s*塚\s*友\s*の\s*会\s*チ\s*ケ\s*ッ\s*ト\s*先\s*行\s*販\s*売/gu;

const FOOTER_STOP_PATTERN =
  /●\s*宝塚歌劇公式リセール|※都合により、開演時間等の/u;

interface SummaryEntry {
  readonly orderIndex: number;
  readonly venue: string;
  readonly troupe: string;
  readonly title: string;
  readonly startsOn: string;
  readonly endsOn: string;
}

interface DetailProductionRecord {
  readonly evidencePageNumber: number;
  readonly troupe: string;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly detailVenue: string | null;
  readonly cleanTitleLines: readonly string[];
  readonly opportunities: readonly ParsedOpportunity[];
}

interface DateRangeMatch {
  readonly startsOn: string;
  readonly endsOn: string;
  readonly lineIndices: readonly number[];
}

function normalizeAsciiNumerics(value: string): string {
  return value
    .replace(/[０-９]/gu, (ch) =>
      String.fromCharCode(ch.charCodeAt(0) - 0xfee0),
    )
    .replace(/：/gu, ":")
    .replace(/／/gu, "/")
    .replace(/（/gu, "(")
    .replace(/）/gu, ")");
}

function compactSpaces(value: string): string {
  return value.replace(/\s+/gu, "");
}

function collapseSpaces(value: string): string {
  return value.trim().replace(/\s+/gu, " ");
}

function normalizeVenueName(raw: string): string {
  let result = raw
    .replace(/\uFF65/gu, "・")
    .replace(/\u3000/gu, " ")
    .trim()
    .replace(/\s+/gu, " ");
  // Remove PDF layout kerning spaces between Japanese characters / middle dots
  const jpChar =
    "[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}ー・]";
  const jpSpaceRegex = new RegExp(`(${jpChar}) (${jpChar})`, "gu");
  let previous = "";
  while (result !== previous) {
    previous = result;
    result = result.replace(jpSpaceRegex, "$1$2");
  }
  return result.replace(/\s+（/gu, "（").replace(/（\s+/gu, "（");
}

function normalizeTroupe(raw: string): string {
  return compactSpaces(raw);
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function formatClock(hour: number, minute: number): string {
  if (
    !Number.isInteger(hour) ||
    !Number.isInteger(minute) ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59
  ) {
    throw new SourceParseFailure();
  }
  return `${pad2(hour)}:${pad2(minute)}`;
}

function parseWeekdayChar(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const cleaned = compactSpaces(raw);
  const match = cleaned.match(/[日月火水木金土]/u);
  if (match === null) return null;
  const day = WEEKDAY_MAP[match[0]];
  return day === undefined ? null : day;
}

function utcWeekday(iso: string): number {
  return new Date(`${iso}T00:00:00Z`).getUTCDay();
}

function tryCalendarDate(
  year: number,
  month: number,
  day: number,
): string | null {
  try {
    return calendarDate(year, month, day);
  } catch {
    return null;
  }
}

function resolveDateBeforeProduction(
  month: number,
  day: number,
  explicitYear: number | null,
  printedWeekday: number | null,
  productionStartsOn: string,
): string {
  if (explicitYear !== null) {
    const resolved = calendarDate(explicitYear, month, day);
    if (printedWeekday !== null && utcWeekday(resolved) !== printedWeekday) {
      throw new SourceParseFailure();
    }
    return resolved;
  }

  const startYear = Number(productionStartsOn.slice(0, 4));
  const sameYear = tryCalendarDate(startYear, month, day);
  const prevYear = tryCalendarDate(startYear - 1, month, day);

  const candidates: string[] = [];
  if (sameYear !== null && sameYear <= productionStartsOn) {
    candidates.push(sameYear);
    if (prevYear !== null) candidates.push(prevYear);
  } else {
    if (prevYear !== null) candidates.push(prevYear);
    if (sameYear !== null && sameYear <= productionStartsOn) {
      candidates.push(sameYear);
    }
  }

  if (candidates.length === 0) {
    throw new SourceParseFailure();
  }

  if (printedWeekday === null) {
    const primary = candidates[0];
    if (primary === undefined) throw new SourceParseFailure();
    return primary;
  }

  for (const candidate of candidates) {
    if (utcWeekday(candidate) === printedWeekday) {
      return candidate;
    }
  }

  throw new SourceParseFailure();
}

function buildDateRange(
  startYear: number,
  startMonth: number,
  startDay: number,
  endMonth: number | null,
  endDay: number | null,
): { readonly startsOn: string; readonly endsOn: string } {
  const startsOn = calendarDate(startYear, startMonth, startDay);
  if (endDay === null) {
    return { startsOn, endsOn: startsOn };
  }
  const resolvedEndMonth = endMonth ?? startMonth;
  const endYear = resolvedEndMonth < startMonth ? startYear + 1 : startYear;
  const endsOn = calendarDate(endYear, resolvedEndMonth, endDay);
  return { startsOn, endsOn };
}

function parseDateRangeFromLines(
  lines: readonly string[],
): DateRangeMatch | null {
  // 1. Same-line full range: 2027 .3.20 ~ 5.2 or 2027 .2.7 ~19
  for (let i = 0; i < lines.length; i += 1) {
    const normalized = normalizeAsciiNumerics(lines[i] ?? "");
    const rangeMatch = normalized.match(
      /(\d{4})\s*\.\s*(\d{1,2})\s*\.\s*(\d{1,2})\s*[~〜～]\s*(?:(\d{1,2})\s*\.\s*)?(\d{1,2})/u,
    );
    if (rangeMatch !== null) {
      const { startsOn, endsOn } = buildDateRange(
        Number(rangeMatch[1]),
        Number(rangeMatch[2]),
        Number(rangeMatch[3]),
        rangeMatch[4] === undefined ? null : Number(rangeMatch[4]),
        Number(rangeMatch[5]),
      );
      return { startsOn, endsOn, lineIndices: [i] };
    }
  }

  // 2. Wrapped year line: .2.13〜3.28 with standalone 2027 on adjacent line
  for (let i = 0; i < lines.length; i += 1) {
    const normalized = normalizeAsciiNumerics(lines[i] ?? "");
    const partialMatch = normalized.match(
      /(?:^|\s)\.\s*(\d{1,2})\s*\.\s*(\d{1,2})\s*[~〜～]\s*(?:(\d{1,2})\s*\.\s*)?(\d{1,2})/u,
    );
    if (partialMatch !== null) {
      for (const offset of [1, -1, 2, -2]) {
        const yearIdx = i + offset;
        if (yearIdx < 0 || yearIdx >= lines.length) continue;
        const yearLine = normalizeAsciiNumerics(lines[yearIdx] ?? "");
        const yearMatch = yearLine.match(/(?:^|\s)(20\d{2})(?:\s|$)/u);
        if (yearMatch !== null) {
          const { startsOn, endsOn } = buildDateRange(
            Number(yearMatch[1]),
            Number(partialMatch[1]),
            Number(partialMatch[2]),
            partialMatch[3] === undefined ? null : Number(partialMatch[3]),
            Number(partialMatch[4]),
          );
          return { startsOn, endsOn, lineIndices: [i, yearIdx] };
        }
      }
    }
  }

  // 3. Same-line single date: 2027.1.12
  for (let i = 0; i < lines.length; i += 1) {
    const normalized = normalizeAsciiNumerics(lines[i] ?? "");
    const singleMatch = normalized.match(
      /(\d{4})\s*\.\s*(\d{1,2})\s*\.\s*(\d{1,2})(?!\s*[~〜～])/u,
    );
    if (singleMatch !== null) {
      const date = calendarDate(
        Number(singleMatch[1]),
        Number(singleMatch[2]),
        Number(singleMatch[3]),
      );
      return { startsOn: date, endsOn: date, lineIndices: [i] };
    }
  }

  // 4. Vertical single date (talk events): standalone YYYY followed by M.D
  for (let i = 0; i < lines.length; i += 1) {
    const yearLine = normalizeAsciiNumerics(lines[i] ?? "");
    const yearMatch = yearLine.match(/^\s*(20\d{2})\s*$/u);
    if (yearMatch === null) continue;
    for (let j = i + 1; j <= Math.min(i + 3, lines.length - 1); j += 1) {
      const mdLine = normalizeAsciiNumerics(lines[j] ?? "");
      const mdMatch = mdLine.match(/^\s*(\d{1,2})\s*\.\s*(\d{1,2})\b/u);
      if (mdMatch !== null) {
        const date = calendarDate(
          Number(yearMatch[1]),
          Number(mdMatch[1]),
          Number(mdMatch[2]),
        );
        return { startsOn: date, endsOn: date, lineIndices: [i, j] };
      }
    }
  }

  return null;
}

function isSummaryPage(text: string): boolean {
  const compact = compactSpaces(text);
  return (
    compact.includes("チケット先行販売スケジュール") &&
    (text.match(/^▼/gmu)?.length ?? 0) >= 2
  );
}

function findSummaryLeftColumnLimit(lines: readonly string[]): number {
  for (const line of lines) {
    const headerIndex = line.search(/「\s*第?\s*1?\s*抽\s*選\s*方\s*式\s*」/u);
    if (headerIndex >= 35) {
      return headerIndex - 2;
    }
  }
  for (const line of lines) {
    const tail = line.slice(40);
    const dateOffset = tail.search(/\d{1,2}\s*\/\s*\d{1,2}/u);
    if (dateOffset >= 0) {
      return 40 + dateOffset - 2;
    }
  }
  return 57;
}

function stripSummaryDateFragments(line: string): string {
  return line
    .replace(
      /\d{4}\s*\.\s*\d{1,2}\s*\.\s*\d{1,2}\s*[~〜～]\s*(?:\d{1,2}\s*\.\s*)?\d{1,2}/gu,
      "",
    )
    .replace(
      /\.\s*\d{1,2}\s*\.\s*\d{1,2}\s*[~〜～]\s*(?:\d{1,2}\s*\.\s*)?\d{1,2}/gu,
      "",
    )
    .replace(/\d{4}\s*\.\s*\d{1,2}\s*\.\s*\d{1,2}/gu, "")
    .replace(/^\s*20\d{2}\s*$/gu, "")
    .trim();
}

function isLikelyFuriganaLine(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length === 0) return true;
  if (/[『』－]/u.test(trimmed)) return false;
  return /^[\p{Script=Hiragana}\p{Script=Katakana}ー・\s]+$/u.test(trimmed);
}

function parseSummaryPage(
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

function truncateBeforeFooter(lines: readonly string[]): readonly string[] {
  const stopIdx = lines.findIndex((line) => FOOTER_STOP_PATTERN.test(line));
  return stopIdx === -1 ? lines : lines.slice(0, stopIdx);
}

function findAdvanceHeaderAnchors(
  lines: readonly string[],
): { readonly lineIndex: number; readonly columns: readonly number[] } | null {
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const matches = [...line.matchAll(DETAIL_ADVANCE_HEADER_PATTERN)];
    if (matches.length > 0) {
      return {
        lineIndex: i,
        columns: matches.map((m) => m.index),
      };
    }
  }
  return null;
}

function extractTroupeFromLines(lines: readonly string[]): string | null {
  for (const line of lines) {
    const troupeMatch = line.match(/((?:花|月|雪|星|宙)\s*組)\s*公\s*演/u);
    if (troupeMatch?.[1] !== undefined) {
      return normalizeTroupe(troupeMatch[1]);
    }
    if (/宝\s*塚\s*音\s*楽\s*学\s*校/u.test(line)) {
      return "宝塚音楽学校";
    }
  }
  return null;
}

function extractCleanTitleLines(lines: readonly string[]): readonly string[] {
  const result: string[] = [];
  for (const line of lines) {
    const cleaned = collapseSpaces(
      line
        .replace(/((?:花|月|雪|星|宙)\s*組)\s*公\s*演/gu, "")
        .replace(/【[^】]*】/gu, "")
        .replace(
          /\d{4}\s*\.\s*\d{1,2}\s*\.\s*\d{1,2}\s*[~〜～]\s*(?:\d{1,2}\s*\.\s*)?\d{1,2}/gu,
          "",
        ),
    );
    if (cleaned.length > 0) {
      result.push(cleaned);
    }
  }
  return result;
}

function phaseFromLabel(labelNum: string | undefined): {
  readonly phase: OpportunityPhase;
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

interface PrintedTimestamp {
  readonly month: number;
  readonly day: number;
  readonly weekday: number | null;
  readonly time: string | null;
}

function parseMonthDayTimestamps(text: string): readonly PrintedTimestamp[] {
  const normalized = normalizeAsciiNumerics(text);
  // Allow kerning spaces inside digits (e.g., "1 2 / 5" or "1/ 2 0")
  const regex =
    /(\d(?:\s*\d)?)\s*\/\s*(\d(?:\s*\d)?)\s*\(([^)]+)\)(?:\s*(\d(?:\s*\d)?)\s*:\s*(\d(?:\s*\d)?))?/gu;
  const results: PrintedTimestamp[] = [];
  for (const match of normalized.matchAll(regex)) {
    const monthStr = match[1];
    const dayStr = match[2];
    if (monthStr === undefined || dayStr === undefined) continue;
    const month = Number(compactSpaces(monthStr));
    const day = Number(compactSpaces(dayStr));
    const weekday = parseWeekdayChar(match[3]);
    let time: string | null = null;
    if (match[4] !== undefined && match[5] !== undefined) {
      time = formatClock(
        Number(compactSpaces(match[4])),
        Number(compactSpaces(match[5])),
      );
    }
    results.push({ month, day, weekday, time });
  }
  return results;
}

interface MutableLotteryDraft {
  readonly phase: OpportunityPhase;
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
): readonly ParsedOpportunity[] {
  const drafts = new Map<OpportunityPhase, MutableLotteryDraft>();
  const getOrCreate = (
    phase: OpportunityPhase,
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
    readonly phase: OpportunityPhase;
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
): ParsedOpportunity | null {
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
  ].sort((a, b) => PHASE_ORDER[a.phase] - PHASE_ORDER[b.phase]);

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

function findSharedHeaderEnd(
  lines: readonly string[],
  advanceLineIndex: number,
): number {
  let headerEnd = 0;
  for (let i = 0; i < advanceLineIndex; i += 1) {
    const line = lines[i] ?? "";
    if (/公\s*演|作・演出|脚本・演出|原\s*作|監修/u.test(line)) {
      headerEnd = i + 1;
    }
  }
  return headerEnd;
}

function findTimetableColumn(lines: readonly string[]): number | null {
  for (let i = 0; i < Math.min(lines.length, 5); i += 1) {
    const line = lines[i] ?? "";
    const match = line.match(/月\s*日\s+曜/u);
    if (match !== null && match.index !== undefined && match.index >= 40) {
      return match.index;
    }
  }
  return null;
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

function findTalkEventSplitColumn(lines: readonly string[]): number | null {
  // Find two occurrences of 「抽選方式」申込 on the same line, then locate the
  // vertical whitespace gutter between the left and right columns.
  const pairLine = lines.find(
    (line) =>
      [...line.matchAll(/「\s*抽\s*選\s*方\s*式\s*」\s*申\s*込/gu)].length >= 2,
  );
  if (pairLine === undefined) return null;

  const matches = [
    ...pairLine.matchAll(/「\s*抽\s*選\s*方\s*式\s*」\s*申\s*込/gu),
  ];
  const firstCol = matches[0]?.index;
  const secondCol = matches[1]?.index;
  if (firstCol === undefined || secondCol === undefined) return null;

  // Scan the event-card band to find the column range that is pure whitespace
  // across all lines between firstCol+10 and secondCol-5.
  const bandLines = lines.slice(0, 42);
  let bestStart = -1;
  let bestLen = 0;
  let runStart = -1;

  for (let col = Math.max(firstCol + 15, 40); col < secondCol; col += 1) {
    const allBlank = bandLines.every((line) => (line[col] ?? " ") === " ");
    if (allBlank) {
      if (runStart === -1) runStart = col;
      const runLen = col - runStart + 1;
      if (runLen > bestLen) {
        bestLen = runLen;
        bestStart = runStart;
      }
    } else {
      runStart = -1;
    }
  }

  if (bestStart !== -1 && bestLen >= 2) {
    return bestStart + Math.floor(bestLen / 2);
  }
  return Math.floor((firstCol + secondCol) / 2);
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

function parseDetailPage(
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

function refineTitleWithDetailLines(
  summaryTitle: string,
  detailTitleLines: readonly string[],
): string {
  const compactLookup = new Map<string, string>();
  for (const line of detailTitleLines) {
    const key = compactSpaces(line);
    if (key.length > 0 && !compactLookup.has(key)) {
      compactLookup.set(key, line);
    }
  }

  return summaryTitle.replace(/『([^』]+)』/gu, (full, inner: string) => {
    const matched = compactLookup.get(compactSpaces(inner));
    return matched === undefined ? full : `『${matched}』`;
  });
}

function titleOverlapScore(
  summary: SummaryEntry,
  detail: DetailProductionRecord,
): number {
  let score = 0;
  const detailCompact = compactSpaces(detail.cleanTitleLines.join(""));
  for (const match of summary.title.matchAll(/『([^』]+)』/gu)) {
    const work = match[1];
    if (work !== undefined && detailCompact.includes(compactSpaces(work))) {
      score += 2;
    }
  }
  if (
    detail.detailVenue !== null &&
    compactSpaces(summary.venue).includes(compactSpaces(detail.detailVenue))
  ) {
    score += 3;
  }
  return score;
}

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

  const usedSummaryIndices = new Set<number>();
  const matched: {
    readonly orderIndex: number;
    readonly production: ParsedProduction;
  }[] = [];

  for (const detail of detailRecords) {
    const candidates = summaryEntries.filter(
      (entry) =>
        !usedSummaryIndices.has(entry.orderIndex) &&
        entry.troupe === detail.troupe &&
        entry.startsOn === detail.startsOn &&
        entry.endsOn === detail.endsOn,
    );

    if (candidates.length === 0) {
      throw new SourceParseFailure();
    }

    let chosen = candidates[0];
    if (candidates.length > 1) {
      chosen = [...candidates].sort(
        (a, b) => titleOverlapScore(b, detail) - titleOverlapScore(a, detail),
      )[0];
    }

    if (chosen === undefined) {
      throw new SourceParseFailure();
    }

    usedSummaryIndices.add(chosen.orderIndex);
    const title = refineTitleWithDetailLines(
      chosen.title,
      detail.cleanTitleLines,
    );
    const venue = detail.detailVenue ?? chosen.venue;

    matched.push({
      orderIndex: chosen.orderIndex,
      production: {
        title,
        venue,
        startsOn: detail.startsOn,
        endsOn: detail.endsOn,
        opportunities: [...detail.opportunities],
      },
    });
  }

  if (usedSummaryIndices.size !== summaryEntries.length) {
    throw new SourceParseFailure();
  }

  const productions = matched
    .sort((a, b) => a.orderIndex - b.orderIndex)
    .map((entry) => entry.production);

  return validateTakarazukaExtraction({ productions });
}

export function validateTakarazukaExtraction(
  value: unknown,
): TakarazukaFriendsExtraction {
  const parsed = extractionSchema.safeParse(value);
  if (!parsed.success) {
    throw new SourceParseFailure();
  }

  return parsed.data;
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
