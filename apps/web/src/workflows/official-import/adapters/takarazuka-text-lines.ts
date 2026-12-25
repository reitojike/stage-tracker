import { SourceParseFailure } from "../acquisition";
import { calendarDate } from "./japanese-date";

export interface TakarazukaSchedulePage {
  readonly pageNumber: number;
  readonly text: string;
}

export interface DateRangeMatch {
  readonly startsOn: string;
  readonly endsOn: string;
  readonly lineIndices: readonly number[];
}

export interface PrintedTimestamp {
  readonly month: number;
  readonly day: number;
  readonly weekday: number | null;
  readonly time: string | null;
}

const WEEKDAY_MAP: Readonly<Record<string, number>> = {
  日: 0,
  月: 1,
  火: 2,
  水: 3,
  木: 4,
  金: 5,
  土: 6,
};

export const TROUPE_PREFIX_PATTERN =
  /^\s*((?:花|月|雪|星|宙)\s*組|専\s*科|宝\s*塚\s*音\s*楽\s*学\s*校)(?=\s|『|$)/u;

const DETAIL_ADVANCE_HEADER_PATTERN =
  /▼\s*宝\s*塚\s*友\s*の\s*会\s*チ\s*ケ\s*ッ\s*ト\s*先\s*行\s*販\s*売/gu;

const FOOTER_STOP_PATTERN =
  /●\s*宝塚歌劇公式リセール|※都合により、開演時間等の/u;

export function normalizeAsciiNumerics(value: string): string {
  return value
    .replace(/[０-９]/gu, (ch) =>
      String.fromCharCode(ch.charCodeAt(0) - 0xfee0),
    )
    .replace(/：/gu, ":")
    .replace(/／/gu, "/")
    .replace(/（/gu, "(")
    .replace(/）/gu, ")");
}

export function compactSpaces(value: string): string {
  return value.replace(/\s+/gu, "");
}

export function collapseSpaces(value: string): string {
  return value.trim().replace(/\s+/gu, " ");
}

export function normalizeVenueName(raw: string): string {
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

export function normalizeTroupe(raw: string): string {
  return compactSpaces(raw);
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function formatClock(hour: number, minute: number): string {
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

export function parseWeekdayChar(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const cleaned = compactSpaces(raw);
  const match = cleaned.match(/[日月火水木金土]/u);
  if (match === null) return null;
  const day = WEEKDAY_MAP[match[0]];
  return day === undefined ? null : day;
}

export function utcWeekday(iso: string): number {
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

export function resolveDateBeforeProduction(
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

export function parseDateRangeFromLines(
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

export function parseMonthDayTimestamps(
  text: string,
): readonly PrintedTimestamp[] {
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

export function findSummaryLeftColumnLimit(lines: readonly string[]): number {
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

export function stripSummaryDateFragments(line: string): string {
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

export function isLikelyFuriganaLine(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length === 0) return true;
  if (/[『』－]/u.test(trimmed)) return false;
  return /^[\p{Script=Hiragana}\p{Script=Katakana}ー・\s]+$/u.test(trimmed);
}

export function truncateBeforeFooter(
  lines: readonly string[],
): readonly string[] {
  const stopIdx = lines.findIndex((line) => FOOTER_STOP_PATTERN.test(line));
  return stopIdx === -1 ? lines : lines.slice(0, stopIdx);
}

export function findAdvanceHeaderAnchors(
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

export function extractTroupeFromLines(
  lines: readonly string[],
): string | null {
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

export function extractCleanTitleLines(
  lines: readonly string[],
): readonly string[] {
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

export function findSharedHeaderEnd(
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

export function findTimetableColumn(lines: readonly string[]): number | null {
  for (let i = 0; i < Math.min(lines.length, 5); i += 1) {
    const line = lines[i] ?? "";
    const match = line.match(/月\s*日\s+曜/u);
    if (match !== null && match.index !== undefined && match.index >= 40) {
      return match.index;
    }
  }
  return null;
}

export function findTalkEventSplitColumn(
  lines: readonly string[],
): number | null {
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
