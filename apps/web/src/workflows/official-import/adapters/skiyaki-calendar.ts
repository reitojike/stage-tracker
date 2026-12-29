import { createHash } from "node:crypto";
import {
  SourceParseFailure,
  withSourceParsePage,
  type EventAcquisitionDraft,
  type OfficialSourceAdapter,
} from "../acquisition";
import {
  assertAllowedSourceUrl,
  type OfficialSourceDefinition,
} from "../source-registry";
import {
  attribute,
  descendants,
  elementName,
  hasClass,
  normalizedText,
  parseHtml,
  type HtmlNode,
} from "./html";
import { type OfficialHtmlFetcher, fetchOfficialHtml } from "./http";
import {
  calendarDate,
  parseJapaneseClock,
  tokyoDateTime,
} from "./japanese-date";

export type SkiyakiCalendarRelevance =
  "physical_event" | "online_only" | "media" | "release" | "other";

export interface SkiyakiCalendarFact {
  readonly officialId: string;
  readonly canonicalUrl: string;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly title: string;
  readonly relevance: SkiyakiCalendarRelevance;
}

/** Detail pages fetched per run; larger listings fail closed, not truncated. */
const MAX_DETAILS_PER_SCAN = 30;
/** Avoid a simultaneous burst against the official site. */
const DETAIL_FETCH_CONCURRENCY = 2;

/**
 * Only the SKIYAKI `tag-*` category classes carry relevance. Layout classes
 * such as `fc-event-inner` must not turn an untagged entry into an event.
 */
function classify(classes: readonly string[]): SkiyakiCalendarRelevance {
  const joined = classes
    .filter((name) => name.startsWith("tag-"))
    .join(" ")
    .toLowerCase();
  if (/live_stream|stream|配信/u.test(joined)) return "online_only";
  if (/media|tv|radio|web/u.test(joined)) return "media";
  if (/release|リリース/u.test(joined)) return "release";
  if (/tag-live(?:\s|$)|tag-event(?:\s|$)/u.test(joined)) {
    return "physical_event";
  }
  return "other";
}

function calendarRowDate(value: string): string | null {
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/u);
  const japanese = value.match(/^(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日$/u);
  const match = iso ?? japanese;
  return match === null
    ? null
    : calendarDate(Number(match[1]), Number(match[2]), Number(match[3]));
}

function classesOf(node: HtmlNode): string[] {
  return (attribute(node, "class") ?? "").split(/\s+/u).filter(Boolean);
}

function nextDate(date: string): string {
  const cursor = new Date(`${date}T00:00:00Z`);
  cursor.setUTCDate(cursor.getUTCDate() + 1);
  return cursor.toISOString().slice(0, 10);
}

type CalendarObservations = Map<
  string,
  {
    readonly canonicalUrl: string;
    readonly title: string;
    readonly relevance: SkiyakiCalendarRelevance;
    readonly dates: string[];
  }
>;

/**
 * A calendar row is one day and may list several entries; a multi-day entry
 * repeats its content id on each day. Each content id becomes one fact whose
 * observed days must be contiguous, otherwise the listing fails closed.
 */
export function parseSkiyakiCalendar(
  source: OfficialSourceDefinition,
  html: string,
): readonly SkiyakiCalendarFact[] {
  const observed: CalendarObservations = new Map();
  observeCalendarPage(source, parseHtml(html), observed);
  return calendarFacts(observed);
}

/**
 * Adds one calendar page's entries to `observed`. Pages are merged by content
 * id, so an entry listed on two monthly pages must carry the same title and
 * tag on both; its days are checked for contiguity only once all pages are in.
 */
function observeCalendarPage(
  source: OfficialSourceDefinition,
  document: HtmlNode,
  observed: CalendarObservations,
): void {
  const rows = descendants(document, (node) =>
    hasClass(node, "list-group-item"),
  );
  for (const row of rows) {
    const links = descendants(row, (node) =>
      /^\/contents\//u.test(attribute(node, "href") ?? ""),
    );
    if (links.length === 0) continue;
    const times = descendants(row, (node) => elementName(node) === "time");
    const date =
      times.length === 1 && times[0] !== undefined
        ? calendarRowDate(attribute(times[0], "datetime") ?? "")
        : null;
    if (date === null) throw new SourceParseFailure();
    const rowClasses = classesOf(row);
    for (const anchor of links) {
      const href = attribute(anchor, "href") ?? "";
      const officialId = href.match(/^\/contents\/(\d+)(?:[/?#]|$)/u)?.[1];
      if (elementName(anchor) !== "a" || officialId === undefined)
        throw new SourceParseFailure();
      const titleNode = descendants(anchor, (node) =>
        hasClass(node, "fc-event-inner"),
      )[0];
      const title = normalizedText(titleNode ?? anchor);
      if (title === "") throw new SourceParseFailure();
      const relevance = classify([
        ...rowClasses,
        ...descendants(anchor, () => true).flatMap(classesOf),
      ]);
      const previous = observed.get(officialId);
      if (previous === undefined) {
        observed.set(officialId, {
          canonicalUrl: assertAllowedSourceUrl(
            source,
            new URL(href, source.canonicalUrl).toString(),
          ),
          title,
          relevance,
          dates: [date],
        });
        continue;
      }
      if (previous.title !== title || previous.relevance !== relevance)
        throw new SourceParseFailure();
      if (!previous.dates.includes(date)) previous.dates.push(date);
    }
  }
}

function calendarFacts(
  observed: CalendarObservations,
): readonly SkiyakiCalendarFact[] {
  return [...observed].map(([officialId, entry]): SkiyakiCalendarFact => {
    const dates = [...entry.dates].sort();
    const startsOn = dates[0];
    const endsOn = dates.at(-1);
    if (startsOn === undefined || endsOn === undefined)
      throw new SourceParseFailure();
    for (let index = 1; index < dates.length; index += 1) {
      const previousDate = dates[index - 1];
      if (previousDate === undefined || dates[index] !== nextDate(previousDate))
        throw new SourceParseFailure();
    }
    return {
      officialId,
      canonicalUrl: entry.canonicalUrl,
      startsOn,
      endsOn,
      title: entry.title,
      relevance: entry.relevance,
    };
  });
}

/**
 * Sources whose scan also reads the following month's page. CYNHN publishes
 * next month's schedule while the default index shows only the current month.
 */
const NEXT_MONTH_SOURCE_IDS: ReadonlySet<string> = new Set([
  "event.cynhn.calendar",
]);

const MONTH_PAGE_PATH = /^\/vertical_calendar\/(\d{4})\/(\d{1,2})$/u;

/** The single `YYYY-MM` every day row of a monthly page belongs to. */
function displayedMonth(document: HtmlNode): string {
  const months = new Set<string>();
  for (const row of descendants(document, (node) =>
    hasClass(node, "list-group-item"),
  )) {
    const times = descendants(row, (node) => elementName(node) === "time");
    const date =
      times.length === 1 && times[0] !== undefined
        ? calendarRowDate(attribute(times[0], "datetime") ?? "")
        : null;
    if (date === null) throw new SourceParseFailure();
    months.add(date.slice(0, 7));
  }
  const [month] = months;
  if (month === undefined || months.size !== 1) throw new SourceParseFailure();
  return month;
}

function followingMonth(month: string): string {
  const year = Number(month.slice(0, 4));
  const monthNumber = Number(month.slice(5, 7));
  return monthNumber === 12
    ? `${year + 1}-01`
    : `${year}-${String(monthNumber + 1).padStart(2, "0")}`;
}

/**
 * Resolves the index page's own link to the month after `month`. Every
 * monthly link must have the `/vertical_calendar/<year>/<month>` shape, and a
 * missing next-month link fails closed instead of silently skipping a month.
 */
function nextMonthUrl(
  source: OfficialSourceDefinition,
  document: HtmlNode,
  pageUrl: string,
  month: string,
): string {
  const expected = followingMonth(month);
  let found: string | null = null;
  for (const anchor of descendants(
    document,
    (node) => elementName(node) === "a",
  )) {
    const href = attribute(anchor, "href");
    if (href === null || !URL.canParse(href, pageUrl)) continue;
    const url = new URL(href, pageUrl);
    if (
      url.origin !== source.allowedOrigin ||
      !url.pathname.startsWith("/vertical_calendar/")
    )
      continue;
    const match = MONTH_PAGE_PATH.exec(url.pathname);
    const monthNumber = Number(match?.[2]);
    if (
      match === null ||
      url.search !== "" ||
      monthNumber < 1 ||
      monthNumber > 12
    )
      throw new SourceParseFailure();
    if (`${match[1]}-${String(monthNumber).padStart(2, "0")}` === expected)
      found = url.toString();
  }
  if (found === null) throw new SourceParseFailure();
  return assertAllowedSourceUrl(source, found);
}

/**
 * Reads the index page and, for next-month sources, the following month's
 * page, merging both into one set of facts keyed by content id.
 */
async function acquireCalendarFacts(
  source: OfficialSourceDefinition,
  fetcher: OfficialHtmlFetcher,
): Promise<{
  readonly facts: readonly SkiyakiCalendarFact[];
  readonly indexUrl: string;
}> {
  const observed: CalendarObservations = new Map();
  const index = await fetcher(source, source.canonicalUrl);
  const indexDocument = parseHtml(index.body);
  withSourceParsePage(index.url, () =>
    observeCalendarPage(source, indexDocument, observed),
  );
  let lastUrl = index.url;
  if (NEXT_MONTH_SOURCE_IDS.has(source.id)) {
    // The current month alone already over the cap needs no further request.
    const physical = [...observed.values()].filter(
      (entry) => entry.relevance === "physical_event",
    );
    if (physical.length > MAX_DETAILS_PER_SCAN)
      throw new SourceParseFailure(index.url, "request_limit");
    const { month, url } = withSourceParsePage(index.url, () => {
      const current = displayedMonth(indexDocument);
      return {
        month: followingMonth(current),
        url: nextMonthUrl(source, indexDocument, index.url, current),
      };
    });
    const next = await fetcher(source, url);
    withSourceParsePage(next.url, () => {
      const nextDocument = parseHtml(next.body);
      // A redirect back to the current month must not pass as next month.
      if (displayedMonth(nextDocument) !== month)
        throw new SourceParseFailure();
      observeCalendarPage(source, nextDocument, observed);
    });
    lastUrl = next.url;
  }
  return {
    facts: withSourceParsePage(lastUrl, () => calendarFacts(observed)),
    indexUrl: index.url,
  };
}

function metaContent(html: string, property: string): string | null {
  const document = parseHtml(html);
  const node = descendants(
    document,
    (candidate) =>
      elementName(candidate) === "meta" &&
      (attribute(candidate, "property") === property ||
        attribute(candidate, "name") === property),
  )[0];
  return node === undefined ? null : attribute(node, "content");
}

/**
 * og:description flattens the detail page into one line, e.g.
 * `会場：Spotify O-WEST 時間：OPEN 16:30 / START 17:00 料金：…`, so the venue
 * ends where the next `label：` (or OPEN/START, ■, a postal address) begins.
 * The published ＜チケットスケジュール＞ heading also starts a new section.
 */
const VENUE_PATTERN =
  /(?:会場|場所|VENUE)\s*[：:]\s*(.+?)(?=\s+■|\s+＜チケットスケジュール＞|\s+[^\s：:]{1,12}[：:]|\s+(?:OPEN|START)(?![a-z])|\s*[（(]〒|\s*[／|]|$)/iu;
/** SKIYAKI truncates long og:description values with a trailing ellipsis. */
const TRUNCATED_DESCRIPTION = /(?:\.\.\.|…)$/u;

function venueOf(description: string): string | null {
  const match = VENUE_PATTERN.exec(description);
  const venue = match?.[1]?.trim() ?? "";
  if (match === null || venue === "") return null;
  // A venue running into the truncation point may be cut mid-name.
  const reachesEnd = match.index + match[0].length >= description.length;
  return reachesEnd && TRUNCATED_DESCRIPTION.test(description) ? null : venue;
}

/**
 * Clock notations understood by `parseJapaneseClock`: `18:30`, `18時30分`,
 * `19時`, and `午後7時`.
 */
const CLOCK =
  "\\d{1,2}\\s*[:：]\\s*\\d{2}|(?:(?:午前|午後)\\s*)?\\d{1,2}時(?:\\s*\\d{1,2}分)?";

/**
 * Reads `START 17:00` / `開演：17:00` / `開演19時30分` / `開演：午後7時` /
 * `開演（19:30）` and, only when no label-first form is present, the adjacent
 * clock-first form `18:30開演` / `18時30分開演`. A clock that already belongs
 * to another label (`開場18:00開演`) is never reused.
 */
function labelledClock(description: string, labels: "doors" | "start"): string {
  const label = labels === "doors" ? "(?:OPEN|開場)" : "(?:START|開演)";
  const labelFirst = new RegExp(
    `${label}\\s*[：:]?\\s*[（(]?\\s*(${CLOCK})`,
    "iu",
  ).exec(description)?.[1];
  if (labelFirst !== undefined) return labelFirst;
  const clockFirst = new RegExp(
    `(?<!\\d|午前|午後)(?<!(?:OPEN|START|開場|開演)\\s*[：:]?\\s*)(${CLOCK})${label}`,
    "iu",
  ).exec(description)?.[1];
  return clockFirst ?? "";
}

/**
 * Every distinct clock `segment` states for the label, in both the
 * label-first and the clock-first form, as `HH:MM`. More than one value means
 * the segment does not settle on a single time. `開演1時間前` is a duration,
 * not a clock, and is not counted.
 */
function labelledClocks(
  segment: string,
  labels: "doors" | "start",
): { readonly hour: number; readonly minute: number }[] {
  const label = labels === "doors" ? "(?:OPEN|開場)" : "(?:START|開演)";
  const clock = `(?:${CLOCK})(?!間)`;
  const found = new Map<string, { hour: number; minute: number }>();
  for (const pattern of [
    `${label}\\s*[：:]?\\s*[（(]?\\s*(${clock})`,
    `(?<!\\d|午前|午後)(?<!(?:OPEN|START|開場|開演)\\s*[：:]?\\s*)(${clock})${label}`,
  ]) {
    for (const match of segment.matchAll(new RegExp(pattern, "giu"))) {
      const parsed = parseJapaneseClock(match[1] ?? "");
      if (parsed !== null) found.set(`${parsed.hour}:${parsed.minute}`, parsed);
    }
  }
  return [...found.values()];
}

interface DetailOccurrence {
  readonly doorsAt: string | null;
  readonly startsAt: string;
  readonly endsAt: null;
}

interface DetailFacts {
  readonly venue: string | null;
  readonly occurrences: readonly DetailOccurrence[];
}

/**
 * Elements rendered inline, flush with the surrounding text. Every other
 * element (`<p>`, `<div>`, `<center>`, `<section>`, `<td>`, an unknown or
 * custom element, …) breaks the visible text into lines at its start and
 * end, so a block boundary is never lost to an element missing from a list.
 */
const INLINE_ELEMENTS = new Set([
  "a",
  "abbr",
  "b",
  "bdi",
  "bdo",
  "big",
  "cite",
  "code",
  "data",
  "del",
  "dfn",
  "em",
  "font",
  "i",
  "img",
  "ins",
  "kbd",
  "label",
  "mark",
  "nobr",
  "q",
  "rb",
  "rp",
  "rt",
  "rtc",
  "ruby",
  "s",
  "samp",
  "small",
  "span",
  "strike",
  "strong",
  "sub",
  "sup",
  "time",
  "tt",
  "u",
  "var",
  "wbr",
]);

interface BodyText {
  /** The visible text flattened the way og:description is. */
  readonly flat: string;
  /**
   * The same text with one line per block element (`<p>`, `<div>`, `<br>`,
   * …), so a value can be kept from running into the next paragraph.
   */
  readonly lines: string;
}

/**
 * The detail page's visible text. Script and style bodies are not page text,
 * so they are skipped.
 */
function bodyText(html: string): BodyText {
  const document = parseHtml(html);
  const body = descendants(document, (node) => elementName(node) === "body")[0];
  if (body === undefined) return { flat: "", lines: "" };
  const parts: string[] = [];
  let preDepth = 0;
  const visit = (node: HtmlNode): void => {
    const name = elementName(node);
    if (name === "script" || name === "style") return;
    if (node.nodeName === "#text" && "value" in node) {
      // A line break in the HTML source is a space in the rendered text;
      // only block boundaries (and a <pre>'s own lines) break the line.
      parts.push(preDepth > 0 ? node.value : node.value.replace(/\s+/gu, " "));
      return;
    }
    if (name === "pre") preDepth += 1;
    const breaksLine = name !== null && !INLINE_ELEMENTS.has(name);
    if (breaksLine) parts.push("\n");
    if ("childNodes" in node) {
      for (const child of node.childNodes) visit(child);
    }
    if (breaksLine) parts.push("\n");
    if (name === "pre") preDepth -= 1;
  };
  visit(body);
  // Inline elements (`<span>`, `<strong>`, …) render their text flush with
  // the surrounding text, so parts join without a separator; only the
  // boundaries of the other elements, pushed above, separate (`時間：<span>19:00</span>開演`
  // stays `時間：19:00開演`).
  const joined = parts.join("");
  return {
    flat: joined.replace(/\s+/gu, " ").trim(),
    lines: joined
      .replace(/[^\S\n]+/gu, " ")
      .replace(/ *\n[\s]*/gu, "\n")
      .trim(),
  };
}

/**
 * 【会場】 and ■会場 carry the venue without the `label：` shape that
 * `venueOf` reads. Read line by line, the value starts at the marker (or on
 * the next line when the marker stands alone) and ends at the end of its
 * line, the next section marker, or the next `label：` (`チケット：…`); a
 * postal address in parentheses is not part of the venue name.
 */
function bracketVenue(lines: string): string | null {
  const match =
    /【会場】\s*([^【■\n]{1,60})/u.exec(lines) ??
    /■\s*会場\s*[：:]?\s*([^■【\n]{1,60})/u.exec(lines);
  const venue =
    match?.[1]
      ?.replace(/\s[^\s：:]{1,12}[：:].*$/u, "")
      .replace(/\s*[（(]〒.*$/u, "")
      .trim() ?? "";
  return venue === "" ? null : venue;
}

/**
 * Where a bare `日時：` / `日程：` / `開催日時：` / `時刻：` / `時間：` section
 * ends: at the next `label：` that is neither a doors/start clock label nor a
 * part label (`会場：`, `時間：`, `チケット：`, …, but not `開場：` or
 * `第2部：`). A label never starts with a digit, so a clock such as ` 18:00`
 * (or a `2部：` part label) does not end the section, and a space inside a
 * part label (`第 2部：`, `第2 部：`) is not where a label starts.
 */
const NEXT_NON_CLOCK_LABEL =
  "(?<!第\\s*(?:[12一二]\\s*)?)\\s(?!OPEN|START|開場|開演|午前|午後|第\\s*[12一二]\\s*部|昼の部|夜の部|昼公演|夜公演)[^\\s：:\\d][^\\s：:]{0,11}[：:]";

interface ScheduleBlock {
  readonly text: string;
  /** Read under a date heading (日時 / 日程 / 開催日時), not a time label. */
  readonly dateHeading: boolean;
  /**
   * The section was cut at the read limit, not at its end: what follows the
   * limit (another part, a conflicting start) was never read, so the partial
   * reading must not be taken as the section's.
   */
  readonly truncated: boolean;
}

/** How much of a bare `label：` section is read. */
const COLON_SECTION_LIMIT = 120;

/**
 * Labelled schedule sections of the detail body. 【…】 and ■… sections end
 * at the next section marker; the bare `時刻：` / `時間：` labels end at the
 * next non-clock label and are capped, so trailing prose (a ticket sale date
 * such as `チケット：12月1日発売`, notices) stays out of the section and is
 * never taken for the performance day. A bare section that runs past the
 * cap is marked truncated rather than read in part.
 * The bare `日時：` / `日程：` / `開催日時：` labels are read too, so the day
 * they state is checked against the event's range like a 【日時】 section's;
 * they also end at the next non-clock label. A section read twice (`■ 日時：`)
 * yields the same day and times, which the caller deduplicates.
 */
function scheduleBlocks(text: string): ScheduleBlock[] {
  const blocks: ScheduleBlock[] = [];
  const push = (
    label: string | undefined,
    value: string | undefined,
    truncated = false,
  ) =>
    blocks.push({
      text: value ?? "",
      dateHeading: label !== undefined && !/^(?:時間|時刻)$/u.test(label),
      truncated,
    });
  for (const match of text.matchAll(/【(時間|開催日時|日時|日程)】([^【■]*)/gu))
    push(match[1], match[2]);
  for (const match of text.matchAll(
    /■\s*(開催日時|日時|日程|時間)\s*[：:]?\s*([^■【]*)/gu,
  ))
    push(match[1], match[2]);
  for (const match of text.matchAll(
    new RegExp(
      `(?:^|\\s)(時刻|時間)\\s*[：:]\\s*((?:(?!${NEXT_NON_CLOCK_LABEL})[^【■]){0,${COLON_SECTION_LIMIT + 1}})`,
      "giu",
    ),
  ))
    push(match[1], match[2], (match[2]?.length ?? 0) > COLON_SECTION_LIMIT);
  for (const match of text.matchAll(
    new RegExp(
      `(?:^|\\s)(開催日時|日時|日程)\\s*[：:]\\s*((?:(?!${NEXT_NON_CLOCK_LABEL})[^【■]){0,${COLON_SECTION_LIMIT + 1}})`,
      "giu",
    ),
  ))
    push(match[1], match[2], (match[2]?.length ?? 0) > COLON_SECTION_LIMIT);
  return blocks;
}

/**
 * Stated dates a schedule block can resolve: with the year (`2026年12月25日`,
 * `2026/12/25`, `2026-12-25`), or without it (`12月25日`, `12/25`). A slash
 * date is never part of a longer slash or digit run, so `2026/12/25` is read
 * whole and a clock (`19:00`) never matches.
 */
const STATED_DATE =
  /(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日|(\d{4})[-/／](\d{1,2})[-/／](\d{1,2})|(?<!\d)(\d{1,2})\s*月\s*(\d{1,2})\s*日|(?<![\d/／.])(\d{1,2})[/／](\d{1,2})(?![\d/／])/gu;

/**
 * Date-like text left in a date heading once its readable dates are taken
 * out: a month or day count (`12月`, `25日`), another numeric date shape
 * (`12.25`, `2026年冬`), or an undecided date (`未定`, `調整中`, `TBA`). A date
 * heading carrying such text names a day the reader cannot pin down, which
 * is not the same as a heading that names no day at all.
 */
const UNREADABLE_DATE =
  /\d\s*[年月日]|(?<![\d:：])\d{1,4}\s*[./／．\-－]\s*\d{1,2}(?![\d:：])|未定|調整中|TBA|TBD|COMING\s*SOON/iu;

/**
 * An undecided doors time (`開場未定`, `OPEN：TBA`, `開場時間 調整中`). The
 * undecided notation belongs to the doors label, not to the date, so it is
 * taken out before the heading is checked for an unreadable date; the
 * occurrence then carries no doors time.
 */
const UNDECIDED_DOORS =
  /(?:OPEN|開場)\s*(?:時間|時刻)?\s*[：:]?\s*[（(]?\s*(?:未定|調整中|TBA|TBD)\s*[）)]?/giu;

/**
 * The single day a schedule block points at, resolved against the event's
 * range. Returns the date, null when the block states no date at all, and
 * "outside" when it cannot be pinned to one day inside the range: a stated
 * date (with or without the year) that falls outside the range, dates that
 * point at more than one day, a date opening a period (`12月18日〜`), or a
 * date listed with another day that omits the month (`12月18日・19日`,
 * `12/18・19`), or a date heading whose date-like text cannot be read
 * (`12.25`, `未定`, …). The block then describes something else, and it must
 * not produce an occurrence.
 */
function blockDate(
  block: ScheduleBlock,
  startsOn: string,
  endsOn: string,
): string | null | "outside" {
  const years = [...new Set([startsOn.slice(0, 4), endsOn.slice(0, 4)])];
  const days = new Set<string>();
  if (
    block.dateHeading &&
    UNREADABLE_DATE.test(
      block.text.replace(UNDECIDED_DOORS, " ").replace(STATED_DATE, " "),
    )
  )
    return "outside";
  for (const match of block.text.matchAll(STATED_DATE)) {
    const rest = block.text.slice(match.index + match[0].length);
    if (/^\s*(?:[（(][^）)]{0,6}[）)]\s*)?(?:[〜~～\-－–]|から)/u.test(rest))
      return "outside";
    // `18日・19日` (or `12/18・19`) lists another day whose month (and year)
    // are left out; the regex above cannot see that day, so the list itself
    // is refused. After a slash date a bare number is such a day too, but a
    // clock after the separator (`12/18・19:00`, `12/18・19時`,
    // `12/18・19時30分`) is not.
    const listed =
      match[9] === undefined
        ? /^\s*(?:[（(][^）)]{0,6}[）)]\s*)?(?:[・、,，&＆/／]|と|及び|および)\s*\d{1,2}\s*日/u
        : /^\s*(?:[（(][^）)]{0,6}[）)]\s*)?(?:[・、,，&＆/／]|と|及び|および)\s*\d{1,2}(?:\s*日|(?![\d:：]|\s*時))/u;
    if (listed.test(rest)) return "outside";
    const year = match[1] ?? match[4];
    const candidates =
      year === undefined
        ? years.map((candidateYear) =>
            calendarDate(
              Number(candidateYear),
              Number(match[7] ?? match[9]),
              Number(match[8] ?? match[10]),
            ),
          )
        : [
            calendarDate(
              Number(year),
              Number(match[2] ?? match[5]),
              Number(match[3] ?? match[6]),
            ),
          ];
    const inside = candidates.filter(
      (date) => date >= startsOn && date <= endsOn,
    );
    if (inside.length !== 1) return "outside";
    days.add(inside[0] ?? "");
  }
  if (days.size === 0) return null;
  return days.size === 1 ? ([...days][0] ?? null) : "outside";
}

/**
 * An undecided start (`開演未定`, `START：TBA`, `開演時間 調整中`). Next to a
 * readable start clock in the same section it leaves the schedule open, so
 * the section is ambiguous rather than read from the clock alone.
 */
const UNDECIDED_START =
  /(?:START|開演)\s*(?:時間|時刻)?\s*[：:]?\s*[（(]?\s*(?:未定|調整中|TBA|TBD)/iu;

const PART_LABEL =
  /(?:第\s*[12一二]\s*部|[12]\s*部(?!制)|昼の部|夜の部|昼公演|夜公演)/gu;

/** One identifier per part, whichever spelling the page uses for it. */
function partId(label: string): string {
  if (/[1一]/u.test(label)) return "1";
  if (/[2二]/u.test(label)) return "2";
  return label.startsWith("昼") ? "昼" : "夜";
}

/**
 * Reads one schedule block's occurrences for one day. A part-labelled block
 * yields one occurrence per part, keyed by the part's identifier, and every
 * part must state its own start clock. Returns null when the block names
 * doors/start labels without a readable start clock (`開演 未定`, a doors
 * time only, …), when it states an undecided start anywhere (`開演19:00 /
 * 開演未定`), or when one segment states two different doors or start
 * clocks (`開演 14:00 / 開演 18:00`): the block is ambiguous, which is the
 * fail-closed signal for the whole page.
 */
function blockOccurrences(
  block: string,
  date: string,
): {
  readonly labelled: readonly (readonly [string, DetailOccurrence])[];
  readonly plain: readonly DetailOccurrence[];
} | null {
  const occurrence = (segment: string): DetailOccurrence | null => {
    const starts = labelledClocks(segment, "start");
    const doors = labelledClocks(segment, "doors");
    const [startClock] = starts;
    const [doorsClock] = doors;
    if (startClock === undefined || starts.length > 1 || doors.length > 1)
      return null;
    return {
      doorsAt:
        doorsClock === undefined
          ? null
          : tokyoDateTime(date, doorsClock.hour, doorsClock.minute),
      startsAt: tokyoDateTime(date, startClock.hour, startClock.minute),
      endsAt: null,
    };
  };
  if (UNDECIDED_START.test(block)) return null;
  const parts = [...block.matchAll(PART_LABEL)];
  if (parts.length === 0) {
    const single = occurrence(block);
    if (single !== null) return { labelled: [], plain: [single] };
    return /(?:OPEN|START|開場|開演)/iu.test(block)
      ? null
      : { labelled: [], plain: [] };
  }
  const labelled: (readonly [string, DetailOccurrence])[] = [];
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    if (part === undefined) return null;
    const end = parts[index + 1]?.index ?? block.length;
    const single = occurrence(block.slice(part.index, end));
    if (single === null) return null;
    labelled.push([partId(part[0]), single]);
  }
  return { labelled, plain: [] };
}

/**
 * Occurrences read from the detail body. Returns null when the body has no
 * labelled schedule section at all (the caller then falls back to
 * og:description), and an empty list when sections exist but do not resolve
 * to one unambiguous reading: stated dates must agree on a single day
 * inside the event's range, every section must read cleanly, and one day
 * carries either a single unlabelled occurrence or part-labelled ones,
 * never a mixture. A part named more than once, in one section or across
 * sections, must carry the same times each time.
 */
function bodyOccurrences(
  text: string,
  startsOn: string,
  endsOn: string,
): readonly DetailOccurrence[] | null {
  const blocks = scheduleBlocks(text);
  if (blocks.length === 0) return null;
  if (blocks.some((block) => block.truncated)) return [];
  let day: string | null = startsOn === endsOn ? startsOn : null;
  for (const block of blocks) {
    const date = blockDate(block, startsOn, endsOn);
    if (date === "outside") return [];
    if (date !== null) {
      if (day !== null && day !== date) return [];
      day = date;
    }
  }
  // A multi-day event whose page never names a single day inside the range
  // cannot place its times; a single summary time is not projected.
  if (day === null) return [];
  const plain = new Map<string, DetailOccurrence>();
  const labelled = new Map<string, DetailOccurrence>();
  for (const block of blocks) {
    const parsed = blockOccurrences(block.text, day);
    if (parsed === null) return [];
    for (const entry of parsed.plain)
      plain.set(`${entry.doorsAt}|${entry.startsAt}`, entry);
    for (const [part, entry] of parsed.labelled) {
      const previous = labelled.get(part);
      if (
        previous !== undefined &&
        (previous.doorsAt !== entry.doorsAt ||
          previous.startsAt !== entry.startsAt)
      )
        return [];
      labelled.set(part, entry);
    }
  }
  if (plain.size > 1) return [];
  if (plain.size === 1 && labelled.size > 0) return [];
  const seen = new Set<string>();
  return [...plain.values(), ...labelled.values()].filter((entry) => {
    const key = `${entry.doorsAt}|${entry.startsAt}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function parseDetail(
  html: string,
  startsOn: string,
  endsOn: string,
): DetailFacts {
  const description = metaContent(html, "og:description") ?? "";
  const { flat: text, lines } = bodyText(html);
  const venue = bracketVenue(lines) ?? venueOf(text) ?? venueOf(description);
  const fromBody = bodyOccurrences(text, startsOn, endsOn);
  if (fromBody !== null) return { venue, occurrences: fromBody };
  // og:description fallback, unchanged: a single summary time is read for
  // single-day events only and is never projected onto every day.
  if (startsOn !== endsOn) return { venue, occurrences: [] };
  const startClock = parseJapaneseClock(labelledClock(description, "start"));
  if (startClock === null) return { venue, occurrences: [] };
  const doorsClock = parseJapaneseClock(labelledClock(description, "doors"));
  return {
    venue,
    occurrences: [
      {
        doorsAt:
          doorsClock === null
            ? null
            : tokyoDateTime(startsOn, doorsClock.hour, doorsClock.minute),
        startsAt: tokyoDateTime(startsOn, startClock.hour, startClock.minute),
        endsAt: null,
      },
    ],
  };
}

function classificationFor(source: OfficialSourceDefinition) {
  if (source.id === "event.cynhn.calendar") {
    return {
      genre: "idol",
      groups: [{ key: "idol-cynhn", displayName: "CYNHN" }],
    };
  }
  if (source.id === "event.meme-tokyo.calendar") {
    return {
      genre: "idol",
      groups: [{ key: "idol-meme-tokyo", displayName: "ミームトーキョー" }],
    };
  }
  if (source.id === "event.arcana-project.calendar") {
    return {
      genre: "idol",
      groups: [{ key: "arcana-project", displayName: "ARCANA PROJECT" }],
    };
  }
  return undefined;
}

export function createSkiyakiCalendarAdapter(
  fetcher: OfficialHtmlFetcher = fetchOfficialHtml,
): OfficialSourceAdapter {
  return {
    async acquire(source): Promise<readonly EventAcquisitionDraft[]> {
      const calendar = await acquireCalendarFacts(source, fetcher);
      const facts = calendar.facts.filter(
        (fact) => fact.relevance === "physical_event",
      );
      // The cap covers every month read in this scan, not each page.
      if (facts.length > MAX_DETAILS_PER_SCAN)
        throw new SourceParseFailure(calendar.indexUrl, "request_limit");
      const classification = classificationFor(source);
      const drafts: EventAcquisitionDraft[] = [];
      for (
        let offset = 0;
        offset < facts.length;
        offset += DETAIL_FETCH_CONCURRENCY
      ) {
        const batch = await Promise.all(
          facts
            .slice(offset, offset + DETAIL_FETCH_CONCURRENCY)
            .map(async (fact): Promise<EventAcquisitionDraft> => {
              const detail = await fetcher(source, fact.canonicalUrl);
              const parsed = withSourceParsePage(detail.url, () =>
                parseDetail(detail.body, fact.startsOn, fact.endsOn),
              );
              const singleDay = fact.startsOn === fact.endsOn;
              const proposal = {
                sourceKey: `skiyaki:${new URL(source.canonicalUrl).hostname}:${fact.officialId}`,
                title: fact.title,
                venue: parsed.venue,
                sourceUrl: detail.url,
                startsOn: fact.startsOn,
                endsOn: fact.endsOn,
                // parseDetail already resolves which day (if any) the
                // page's times belong to; nothing is projected here.
                occurrences: [...parsed.occurrences],
                ...(classification === undefined
                  ? {}
                  : {
                      genre: classification.genre,
                      groups: classification.groups,
                    }),
              };
              return {
                candidateKind: "event",
                canonicalUrl: detail.url,
                officialExternalId: fact.officialId,
                observedAt: detail.observedAt,
                // SKIYAKI pages embed a per-request csrf-token, so a raw-body
                // hash changes on every fetch and would defeat unchanged-scan
                // suppression. Hash the normalized facts instead.
                contentHash: createHash("sha256")
                  .update(JSON.stringify(proposal))
                  .digest("hex"),
                etag: detail.etag,
                lastModified: detail.lastModified,
                evidenceLocator: {
                  rowLabel: singleDay
                    ? fact.startsOn
                    : `${fact.startsOn}/${fact.endsOn}`,
                  fragmentId: fact.officialId,
                },
                proposal,
              };
            }),
        );
        drafts.push(...batch);
      }
      return drafts;
    },
  };
}
