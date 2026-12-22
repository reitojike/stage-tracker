import { createHash } from "node:crypto";
import { z } from "zod";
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
import { descendants, elementName, normalizedText, parseHtml } from "./html";
import { fetchOfficialJson, type OfficialJsonFetcher } from "./http";
import {
  calendarDate,
  enumerateDates,
  parseJapaneseClock,
  tokyoDateTime,
} from "./japanese-date";

const API_PATH = "/wp-json/tribe/events/v1/events/";
const MAX_PAGES = 20;
const MAX_EVENTS = 500;

const eventSchema = z
  .object({
    id: z.number().int().positive(),
    status: z.literal("publish"),
    url: z.url(),
    title: z.string().min(1),
    all_day: z.boolean(),
    start_date: z.string(),
    end_date: z.string(),
    timezone: z.literal("Asia/Tokyo"),
    hide_from_listings: z.boolean(),
    venue: z.union([
      z.object({ venue: z.string().min(1) }).passthrough(),
      z.array(z.unknown()).length(0),
      z.null(),
    ]),
    /**
     * Rendered detail-page body (HTML) already carried by the same API
     * response. Optional evidence only: an absent or malformed body keeps the
     * Event date-only instead of failing the scan.
     */
    description: z.string().nullish().catch(null),
  })
  .passthrough();

const pageSchema = z
  .object({
    events: z.array(eventSchema),
    total: z.number().int().nonnegative(),
    total_pages: z.number().int().nonnegative(),
    next_rest_url: z.url().nullish(),
  })
  .passthrough();

type TribeEvent = z.infer<typeof eventSchema>;

function localDateTime(value: string): { date: string; at: string } {
  const match = value.match(
    /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/u,
  );
  if (match === null) throw new SourceParseFailure();
  const date = calendarDate(
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
  );
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (hour > 23 || minute > 59 || second > 59) throw new SourceParseFailure();
  return { date, at: `${date}T${match[4]}:${match[5]}:${match[6]}+09:00` };
}

function text(value: string): string {
  return normalizedText(parseHtml(value));
}

/**
 * Text nodes are normalized one by one and joined with a space so that
 * adjacent paragraphs (`<p>日程：…</p><p>場所：…</p>`) stay separable.
 */
function bodyText(html: string): string {
  return descendants(
    parseHtml(html),
    (node) =>
      node.nodeName === "#text" &&
      !(
        "parentNode" in node &&
        node.parentNode !== null &&
        ["script", "style"].includes(elementName(node.parentNode) ?? "")
      ),
  )
    .map(normalizedText)
    .filter((segment) => segment !== "")
    .join(" ");
}

/** `日程：` / `日時：` / `公演日：` / `開催日時：`, never `受付日時：`. */
const DATE_LABEL =
  /(?<!\p{L})(?:(?:公演|開催)?(?:日程|日時|日付)|公演日|開催日|DATE(?![A-Za-z]))\s*[：:]/giu;
/** The first `label：` (not a clock such as `15:00`) after a value. */
const NEXT_LABEL =
  /\s[^\s：:\d][^\s：:]{0,11}[：:]|(?<![A-Za-z])(?:開場|開演|OPEN|START)(?![A-Za-z])/iu;
const BODY_DATE =
  /(?<!\d)(?:(\d{4})\s*[年./-]\s*)?(\d{1,2})\s*[月./-]\s*(\d{1,2})(?!\d)\s*日?/gu;
/**
 * `12月24日・25日`, `12/24〜12/25`, `10月10日（土）／11日（日）`: more than one
 * performance day. After a slash only a day counts, not a clock (`／15:00`).
 */
const FOLLOWING_DAY =
  /^\s*(?:[（(][^）)]*[）)])?\s*(?:[〜~～\-・,、＆&]\s*\d|[/／]\s*\d(?!\d?\s*[:：時]))/u;
/**
 * Ticket sale / lottery windows follow the performance overview and carry
 * their own clocks (`受付期間：9/20(日)19:00～9/27(日)23:59`); clocks are read
 * only between the overview's date label and the first such section.
 */
/**
 * A day written anywhere in the overview, also after the start label
 * (`開演15:00、10月11日（日） 開演15:00`). `10.11` / `10-11` count only with a
 * weekday so that addresses (`道玄坂2-14-8`) and clocks (`13:30/15:00`) never
 * read as days. A day without its month (`開演15:00、11日（日）`, also
 * `11（日）` with a weekday) is matched last, so it never splits a full
 * `10月11日`; `3日間` / `2日目` are not days.
 */
const OVERVIEW_DAY = new RegExp(
  [
    String.raw`(?:(\d{4})\s*年\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*日`,
    String.raw`(?:(\d{4})\s*/\s*)?(\d{1,2})\s*/\s*(\d{1,2})(?![\d:：時分])`,
    String.raw`(?:(\d{4})\s*[.\-]\s*)?(\d{1,2})\s*[.\-]\s*(\d{1,2})\s*(?=[（(]\s*[月火水木金土日祝])`,
    String.raw`(?<![年月])()()(\d{1,2})\s*(?:日(?![間目])|(?=[（(]\s*[月火水木金土日祝]))`,
  ]
    .map((form) => String.raw`(?<![\d:：./\-])(?:${form})`)
    .join("|"),
  "gu",
);
const TICKET_SECTION =
  /チケット|TICKET|受付|販売|発売|料金|前売|当日券|抽選|先行|申込|購入/iu;
const VENUE_VALUE =
  /(?<!\p{L})(?:会場|場所|VENUE)\s*[：:]\s*(.*?)(?=\s*(?<![A-Za-z])(?:開場|開演|OPEN|START)(?![A-Za-z])|\s+[^\s：:\d][^\s：:]{0,11}[：:]|\s*[（(]〒|\s+■|\s*【|\s*[／|]|$)/giu;
const MAX_VENUE_LENGTH = 60;
/**
 * `15時半` / `15時 半` (also `15時<span>半</span>`, joined with a space by
 * `bodyText`) is matched whole so that it never truncates to the full hour.
 * A leading 午前/午後 belongs to either form (`午後3時`, `午後3:00`).
 */
const CLOCK_SOURCE = String.raw`(?:(?:午前|午後)\s*)?(?:\d{1,2}\s*[:：]\s*\d{2}|\d{1,2}時(?:\s*\d{1,2}分|\s*半)?)`;
const HALF_PAST = /時\s*半$/u;
/** `午後3:00`: the shared parser reads 午前/午後 only for the 時 form. */
const COLON_MERIDIEM = /^(午前|午後)\s*\d{1,2}\s*[:：]/u;
/**
 * `3:00午後`: a 午前/午後 written after a clock (and not starting the next
 * clock) is not read, so the clock is never registered without it.
 */
const TRAILING_MERIDIEM = /^\s*(?:午前|午後)(?!\s*\d)/u;
const CLOCK = new RegExp(`(?<!\\d)(?:${CLOCK_SOURCE})`, "gu");
/** `（予定）` / `（未定）` right after a clock: the time is not final. */
const TENTATIVE_SOURCE = String.raw`\s*[)）]?\s*[（(]?\s*(?:予定|未定)\s*[)）]?`;
/** `開場/開演 13:30/15:00` pairs both labels with two clocks. */
const PAIRED_TIMES = new RegExp(
  `(?<![A-Za-z])(?:開場|OPEN)\\s*[／/・]\\s*(?:開演|START)(?:時間|時刻)?\\s*[：:]?\\s*(${CLOCK_SOURCE})(${TENTATIVE_SOURCE})?\\s*[／/]\\s*(${CLOCK_SOURCE})(${TENTATIVE_SOURCE})?`,
  "giu",
);
/** Gap between a label and the clock it may own (`開演：15:00`). */
const LABEL_TO_CLOCK = /^\s*[：:]?\s*[（(]?\s*$/u;
const TENTATIVE_AFTER_CLOCK = new RegExp(`^${TENTATIVE_SOURCE}`, "u");
const ALTERNATIVE_SEPARATOR = String.raw`[／/・,、，＆&|｜]|または|又は|もしくは|(?<![A-Za-z])or(?![A-Za-z])`;
/**
 * A further clock listed next to a bound one (`開演15:00/18:00`,
 * `開演15:00 または18:00`, `15:00/18:00開演`): the label has several
 * candidates.
 */
const ALTERNATIVE_AFTER = new RegExp(
  `^(?:${TENTATIVE_SOURCE})?\\s*(?:${ALTERNATIVE_SEPARATOR})\\s*(?:${CLOCK_SOURCE})`,
  "iu",
);
const ALTERNATIVE_BEFORE = new RegExp(
  `(?:${CLOCK_SOURCE})(?:${TENTATIVE_SOURCE})?\\s*(?:${ALTERNATIVE_SEPARATOR})\\s*$`,
  "iu",
);

/** Labels that can own a clock without being read as doors/start. */
const OTHER_TIME_LABEL_SOURCE = String.raw`(?:終演|終了|END(?![A-Za-z]))`;
/** Doors/start labels (group 1) and labels whose clock is never extracted. */
const TIME_LABEL = new RegExp(
  `(?<![A-Za-z])(?:(開場|開演|OPEN|START)(?![A-Za-z])|${OTHER_TIME_LABEL_SOURCE})(?:時間|時刻)?`,
  "giu",
);
/** Gap between a clock and the label written after it (`15:00開演`). */
const CLOCK_TO_LABEL = new RegExp(`^(?:${TENTATIVE_SOURCE})?\\s*$`, "u");
const ALTERNATIVE_WITH_LABEL = new RegExp(
  `^(?:${TENTATIVE_SOURCE})?\\s*(?:${ALTERNATIVE_SEPARATOR})\\s*(?:${CLOCK_SOURCE})(?:${TENTATIVE_SOURCE})?\\s*[：:]?\\s*(?:開場|開演|OPEN|START|${OTHER_TIME_LABEL_SOURCE})`,
  "iu",
);
/**
 * The clock an ALTERNATIVE_AFTER match points at carries its own label
 * right after it (`/ 18:00終演`, `／15:00開演`): it belongs to that label,
 * not to the clock before the separator.
 */
function alternativeClockHasOwnLabel(after: string): boolean {
  return ALTERNATIVE_WITH_LABEL.test(after);
}

interface BodyClock {
  readonly kind: "doors" | "start";
  readonly minutes: number;
  readonly tentative: boolean;
}

function dateInPeriod(
  year: number | null,
  month: number,
  day: number,
  startsOn: string,
  endsOn: string,
): string | null {
  const pad = (value: number) => String(value).padStart(2, "0");
  const candidates = enumerateDates(startsOn, endsOn).filter((date) =>
    year === null
      ? date.endsWith(`-${pad(month)}-${pad(day)}`)
      : date === `${String(year).padStart(4, "0")}-${pad(month)}-${pad(day)}`,
  );
  return candidates.length === 1 ? (candidates[0] ?? null) : null;
}

/** A day of month without its month (`11日`), only when unique in the period. */
function dayInPeriod(
  day: number,
  startsOn: string,
  endsOn: string,
): string | null {
  const suffix = `-${String(day).padStart(2, "0")}`;
  const candidates = enumerateDates(startsOn, endsOn).filter((date) =>
    date.endsWith(suffix),
  );
  return candidates.length === 1 ? (candidates[0] ?? null) : null;
}

/**
 * The one performance day the body names under a date label, only when it
 * falls inside the API period. Several days, ranges, or a day outside the
 * period resolve to null.
 */
function bodyDate(text: string, startsOn: string, endsOn: string) {
  const resolved = new Set<string>();
  let firstLabelAt: number | null = null;
  for (const label of text.matchAll(DATE_LABEL)) {
    firstLabelAt ??= label.index;
    const rest = text.slice(label.index + label[0].length);
    const end = NEXT_LABEL.exec(rest)?.index ?? rest.length;
    const value = rest.slice(0, end);
    const dates = [...value.matchAll(BODY_DATE)];
    if (dates.length === 0) continue;
    for (const match of dates) {
      const after = value.slice(match.index + match[0].length);
      if (FOLLOWING_DAY.test(after)) return null;
      const date = dateInPeriod(
        match[1] === undefined ? null : Number(match[1]),
        Number(match[2]),
        Number(match[3]),
        startsOn,
        endsOn,
      );
      if (date === null) return null;
      resolved.add(date);
    }
  }
  const [only] = resolved;
  return resolved.size === 1 && only !== undefined && firstLabelAt !== null
    ? { date: only, overviewAt: firstLabelAt }
    : null;
}

/**
 * True when every day named in the overview's clock region is the one
 * performance day. The date label's value stops at the first 開演 label, so
 * days listed with their own clocks after it (`開演15:00、10月11日（日）
 * 開演15:00`) are checked here; another day, or one outside the period, makes
 * the overview a multi-day listing.
 */
function onlyDayInOverview(
  region: string,
  day: string,
  startsOn: string,
  endsOn: string,
): boolean {
  for (const match of region.matchAll(OVERVIEW_DAY)) {
    // Each form has its own (year, month, day) groups: 1–3, 4–6, 7–9, and
    // 10–12 for a day without month (year and month groups stay empty).
    const groups = match.slice(1);
    const form = [0, 3, 6, 9].find((at) => groups[at + 2] !== undefined) ?? 0;
    const [year, month, date] = groups.slice(form, form + 3);
    const resolved =
      month === undefined || month === ""
        ? dayInPeriod(Number(date), startsOn, endsOn)
        : dateInPeriod(
            year === undefined ? null : Number(year),
            Number(month),
            Number(date),
            startsOn,
            endsOn,
          );
    if (resolved !== day) return false;
  }
  return true;
}

function clockMinutes(text: string): number | null {
  const parsed = parseJapaneseClock(text);
  if (parsed === null) return null;
  const clock = { ...parsed };
  // Same reading as the shared parser's 時 form: 午後12時 is noon, 午前12時 midnight.
  const meridiem = COLON_MERIDIEM.exec(text)?.[1];
  if (meridiem === "午後" && clock.hour < 12) clock.hour += 12;
  if (meridiem === "午前" && clock.hour === 12) clock.hour = 0;
  if (clock.hour > 23 || clock.minute > 59) return null;
  // `15時半`: the shared parser reads only `15時`, so add the half hour here.
  if (HALF_PAST.test(text))
    return clock.minute === 0 ? clock.hour * 60 + 30 : null;
  return clock.hour * 60 + clock.minute;
}

interface Span {
  readonly at: number;
  readonly end: number;
}

/**
 * Binds labels to clocks inside each run of directly adjacent, alternating
 * labels and clocks. A run starting with a label reads label→clock
 * (`開場13:30 開演15:00 終演18:00`); a run starting with a clock reads
 * clock→label (`13:30開場 15:00開演`, `15:00開演 18:00終演`). When a run
 * fits neither reading completely (`開演15:00 終演`), the one reading that
 * still gives every doors/start label a clock wins; a run that stays
 * ambiguous (`開場13:30 開演`, `15:00開演 18:00`) makes the overview
 * unreadable (false). A later clock is never read back into an unreadable label
 * (`開演未定 終演20:00`), because a non-clock word breaks the run.
 */
function bindChains<L extends Span & { readonly kind: string }, C extends Span>(
  text: string,
  labels: readonly L[],
  clocks: readonly C[],
  bound: Map<number, C>,
): boolean {
  type Token =
    | { readonly at: number; readonly end: number; readonly label: number }
    | { readonly at: number; readonly end: number; readonly clock: C };
  const tokens: Token[] = [
    ...labels.map((label, index) => ({ ...label, label: index })),
    ...clocks.map((clock) => ({ at: clock.at, end: clock.end, clock })),
  ].sort((a, b) => a.at - b.at);
  const adjacent = (a: Token, b: Token) => {
    const gap = text.slice(a.end, b.at);
    if ("label" in a && "clock" in b) return LABEL_TO_CLOCK.test(gap);
    if ("clock" in a && "label" in b) return CLOCK_TO_LABEL.test(gap);
    return false;
  };
  const chains: Token[][] = [];
  for (const token of tokens) {
    const chain = chains.at(-1);
    const last = chain?.at(-1);
    if (chain !== undefined && last !== undefined && adjacent(last, token))
      chain.push(token);
    else chains.push([token]);
  }
  for (const chain of chains) {
    const chainLabels = chain.flatMap((token) =>
      "label" in token ? [token.label] : [],
    );
    if (chain.length < 2) continue;
    const reading = (offset: 1 | -1) => {
      const pairs = new Map<number, C>();
      chain.forEach((token, position) => {
        const neighbour = chain[position + offset];
        if ("label" in token && neighbour !== undefined && "clock" in neighbour)
          pairs.set(token.label, neighbour.clock);
      });
      return pairs;
    };
    const readings = [reading(1), reading(-1)];
    const complete = readings.filter(
      (pairs) => pairs.size === chainLabels.length,
    );
    const viable =
      complete.length > 0
        ? complete
        : readings.filter((pairs) =>
            chainLabels.every(
              (index) => labels[index]?.kind === "other" || pairs.has(index),
            ),
          );
    const [chosen] = viable;
    if (viable.length !== 1 || chosen === undefined) {
      if (chainLabels.some((index) => labels[index]?.kind !== "other"))
        return false;
      continue;
    }
    for (const [index, clock] of chosen) bound.set(index, clock);
  }
  return true;
}

/**
 * Binds each 開場/開演 (OPEN/START) label to its clock (see `bindChains`).
 * A start label without a readable clock (`開演時間未定`) makes the overview
 * unreadable (null).
 */
function overviewClocks(region: string): BodyClock[] | null {
  const clocks: BodyClock[] = [];
  let text = region;
  for (const pair of region.matchAll(PAIRED_TIMES)) {
    const doors = clockMinutes(pair[1] ?? "");
    const start = clockMinutes(pair[3] ?? "");
    if (doors === null || start === null) return null;
    const afterPair = region.slice(pair.index + pair[0].length);
    if (TRAILING_MERIDIEM.test(afterPair)) return null;
    if (
      ALTERNATIVE_AFTER.test(afterPair) &&
      !alternativeClockHasOwnLabel(afterPair)
    )
      return null;
    clocks.push(
      { kind: "doors", minutes: doors, tentative: pair[2] !== undefined },
      { kind: "start", minutes: start, tentative: pair[4] !== undefined },
    );
    text =
      text.slice(0, pair.index) +
      " ".repeat(pair[0].length) +
      text.slice(pair.index + pair[0].length);
  }
  const clockSpans = [...text.matchAll(CLOCK)].map((match) => ({
    at: match.index,
    end: match.index + match[0].length,
    text: match[0],
  }));
  const labels = [...text.matchAll(TIME_LABEL)].map((match) => ({
    kind:
      match[1] === undefined
        ? ("other" as const)
        : /^(?:開場|OPEN)$/iu.test(match[1])
          ? ("doors" as const)
          : ("start" as const),
    at: match.index,
    end: match.index + match[0].length,
  }));
  const bound = new Map<number, (typeof clockSpans)[number]>();
  if (!bindChains(text, labels, clockSpans, bound)) return null;
  const boundClockAts = new Set([...bound.values()].map((span) => span.at));
  /**
   * A neighbouring clock is not an extra candidate for this label when it
   * belongs to another label: bound to a doors/start label
   * (`開場13:30／15:00開演`), or carrying a label we do not extract
   * (`開演15:00 / 18:00終演`, `終演18:00`).
   */
  const clockBelongsToAnotherLabel = (
    span: (typeof clockSpans)[number],
  ): boolean => {
    if (boundClockAts.has(span.at)) return true;
    const after = text.slice(span.end);
    if (
      new RegExp(
        `^(?:${TENTATIVE_SOURCE})?\\s*(?:${OTHER_TIME_LABEL_SOURCE})`,
        "iu",
      ).test(after)
    )
      return true;
    const before = text.slice(0, span.at);
    return new RegExp(
      `(?:${OTHER_TIME_LABEL_SOURCE})\\s*[：:]?\\s*$`,
      "iu",
    ).test(before);
  };
  const hasAlternativeAfter = (clock: (typeof clockSpans)[number]) => {
    if (!ALTERNATIVE_AFTER.test(text.slice(clock.end))) return false;
    const next = clockSpans.find((span) => span.at >= clock.end);
    return next === undefined || !clockBelongsToAnotherLabel(next);
  };
  const hasAlternativeBefore = (clock: (typeof clockSpans)[number]) => {
    if (!ALTERNATIVE_BEFORE.test(text.slice(0, clock.at))) return false;
    const previous = [...clockSpans]
      .reverse()
      .find((span) => span.end <= clock.at);
    return previous === undefined || !clockBelongsToAnotherLabel(previous);
  };
  for (const [index, label] of labels.entries()) {
    if (label.kind === "other") continue;
    const clock = bound.get(index);
    if (clock === undefined) {
      if (label.kind === "start") return null;
      continue;
    }
    const minutes = clockMinutes(clock.text);
    if (minutes === null) return null;
    if (TRAILING_MERIDIEM.test(text.slice(clock.end))) return null;
    if (hasAlternativeAfter(clock) || hasAlternativeBefore(clock)) return null;
    clocks.push({
      kind: label.kind,
      minutes,
      // `15:00開演（予定）`: the marker may follow a label written after its clock.
      tentative:
        TENTATIVE_AFTER_CLOCK.test(text.slice(clock.end)) ||
        (clock.end <= label.at &&
          TENTATIVE_AFTER_CLOCK.test(text.slice(label.end))),
    });
  }
  return clocks;
}

function bodyVenue(text: string): string | null {
  const venues = new Set<string>();
  for (const match of text.matchAll(VENUE_VALUE)) {
    const venue = (match[1] ?? "").trim();
    if (venue === "") continue;
    if (venue.length > MAX_VENUE_LENGTH) return null;
    venues.add(venue);
  }
  const [only] = venues;
  return venues.size === 1 && only !== undefined ? only : null;
}

function hhmm(minutes: number) {
  return { hour: Math.floor(minutes / 60), minute: minutes % 60 };
}

/**
 * Reads the performance overview (日程・会場・開場・開演) of an all-day Tribe
 * event body. Only one distinct, non-tentative START on a single day inside
 * the API period becomes an Occurrence; anything else stays Event-only.
 */
function bodyFacts(
  description: string | null | undefined,
  startsOn: string,
  endsOn: string,
): {
  readonly venue: string | null;
  readonly occurrences: {
    readonly doorsAt: string | null;
    readonly startsAt: string;
    readonly endsAt: null;
  }[];
} {
  const none = { venue: null, occurrences: [] };
  if (description === null || description === undefined) return none;
  const text = bodyText(description);
  if (text === "") return none;
  const day = bodyDate(text, startsOn, endsOn);
  if (day === null) return none;
  const venue = bodyVenue(text);
  const overview = text.slice(day.overviewAt);
  const ticketAt = TICKET_SECTION.exec(overview)?.index ?? overview.length;
  const region = overview.slice(0, ticketAt);
  if (!onlyDayInOverview(region, day.date, startsOn, endsOn)) return none;
  const clocks = overviewClocks(region);
  if (clocks === null || clocks.some((clock) => clock.tentative))
    return { venue, occurrences: [] };
  const starts = new Set(
    clocks.filter((c) => c.kind === "start").map((c) => c.minutes),
  );
  const doors = new Set(
    clocks.filter((c) => c.kind === "doors").map((c) => c.minutes),
  );
  const [start] = starts;
  if (starts.size !== 1 || start === undefined || doors.size > 1)
    return { venue, occurrences: [] };
  const [door] = doors;
  if (door !== undefined && door > start) return { venue, occurrences: [] };
  const startClock = hhmm(start);
  const doorClock = door === undefined ? null : hhmm(door);
  return {
    venue,
    occurrences: [
      {
        doorsAt:
          doorClock === null
            ? null
            : tokyoDateTime(day.date, doorClock.hour, doorClock.minute),
        startsAt: tokyoDateTime(day.date, startClock.hour, startClock.minute),
        endsAt: null,
      },
    ],
  };
}

function classificationFor(source: OfficialSourceDefinition) {
  if (source.id === "event.kyurushite.schedule") {
    return {
      genre: "idol",
      group: { key: "kyurushite", displayName: "きゅるりんってしてみて" },
    };
  }
  if (source.id === "event.chumtoto.schedule") {
    return {
      genre: "idol",
      group: { key: "idol-chumtoto", displayName: "ChumToto" },
    };
  }
  throw new SourceParseFailure();
}

function draftFor(
  source: OfficialSourceDefinition,
  event: TribeEvent,
  observedAt: string,
): EventAcquisitionDraft | null {
  if (event.hide_from_listings) return null;
  const canonicalUrl = assertAllowedSourceUrl(source, event.url);
  if (!/^\/event\/[^/]+\/?$/u.test(new URL(canonicalUrl).pathname))
    throw new SourceParseFailure();
  const start = localDateTime(event.start_date);
  const end = localDateTime(event.end_date);
  if (Date.parse(end.at) < Date.parse(start.at)) throw new SourceParseFailure();
  const title = text(event.title);
  if (title === "") throw new SourceParseFailure();
  const apiVenue = Array.isArray(event.venue)
    ? null
    : event.venue === null
      ? null
      : text(event.venue.venue);
  if (apiVenue === "") throw new SourceParseFailure();
  // All-day entries carry no structured time; the body may still publish
  // the overview. The API venue always wins over the body.
  const body = event.all_day
    ? bodyFacts(event.description, start.date, end.date)
    : null;
  const venue = apiVenue ?? body?.venue ?? null;
  const occurrences =
    body !== null
      ? body.occurrences
      : [{ doorsAt: null, startsAt: start.at, endsAt: end.at }];
  const classification = classificationFor(source);
  const proposal = {
    sourceKey: `tribe:${new URL(source.canonicalUrl).hostname}:${event.id}`,
    title,
    venue,
    sourceUrl: canonicalUrl,
    startsOn: start.date,
    endsOn: end.date,
    occurrences,
    genre: classification.genre,
    groups: [classification.group],
  };
  return {
    candidateKind: "event",
    canonicalUrl,
    officialExternalId: String(event.id),
    observedAt,
    contentHash: createHash("sha256")
      .update(JSON.stringify(proposal))
      .digest("hex"),
    etag: null,
    lastModified: null,
    evidenceLocator: { fragmentId: String(event.id), rowLabel: start.date },
    proposal,
  };
}

export function createWordpressTribeEventsAdapter(
  fetcher: OfficialJsonFetcher = fetchOfficialJson,
): OfficialSourceAdapter {
  return {
    async acquire(source): Promise<readonly EventAcquisitionDraft[]> {
      if (source.extractor !== "wordpress_tribe_events")
        throw new SourceParseFailure(source.canonicalUrl);
      withSourceParsePage(source.canonicalUrl, () => classificationFor(source));
      const initial = new URL(API_PATH, source.canonicalUrl);
      initial.searchParams.set("per_page", "50");
      let next: string | null = initial.toString();
      let total: number | null = null;
      let totalPages: number | null = null;
      const seenUrls = new Set<string>();
      const seenIds = new Set<number>();
      const drafts: EventAcquisitionDraft[] = [];
      let lastPageUrl = source.canonicalUrl;

      for (
        let pageIndex = 0;
        pageIndex < MAX_PAGES && next !== null;
        pageIndex += 1
      ) {
        const requestUrl = assertAllowedSourceUrl(source, next);
        lastPageUrl = requestUrl;
        if (
          new URL(requestUrl).pathname !== API_PATH ||
          seenUrls.has(requestUrl)
        )
          throw new SourceParseFailure(requestUrl);
        seenUrls.add(requestUrl);
        const document = await fetcher(source, requestUrl);
        let raw: unknown;
        try {
          raw = JSON.parse(document.body);
        } catch {
          throw new SourceParseFailure(requestUrl);
        }
        const parsed = pageSchema.safeParse(raw);
        if (!parsed.success) {
          console.error(
            "Official WordPress event page schema mismatch",
            parsed.error.issues.map((issue) => ({
              path: issue.path.join("."),
              code: issue.code,
            })),
          );
          throw new SourceParseFailure(requestUrl);
        }
        const page = parsed.data;
        total ??= page.total;
        totalPages ??= page.total_pages;
        if (
          page.total !== total ||
          page.total_pages !== totalPages ||
          page.total > MAX_EVENTS ||
          page.total_pages > MAX_PAGES ||
          (page.total === 0) !== (page.total_pages === 0) ||
          (page.total > 0 && page.events.length === 0)
        )
          throw new SourceParseFailure(requestUrl);
        for (const event of page.events) {
          if (seenIds.has(event.id)) throw new SourceParseFailure(requestUrl);
          seenIds.add(event.id);
          const draft = withSourceParsePage(requestUrl, () =>
            draftFor(source, event, document.observedAt),
          );
          if (draft !== null) drafts.push(draft);
        }
        next = page.next_rest_url ?? null;
        if (
          (next === null) !==
          (totalPages === 0 || pageIndex + 1 === totalPages)
        )
          throw new SourceParseFailure(requestUrl);
      }
      if (next !== null || total === null || seenIds.size !== total)
        throw new SourceParseFailure(lastPageUrl);
      return drafts;
    },
  };
}
