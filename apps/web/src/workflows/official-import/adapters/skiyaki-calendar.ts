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
 */
const VENUE_PATTERN =
  /(?:会場|場所|VENUE)\s*[：:]\s*(.+?)(?=\s+■|\s+[^\s：:]{1,12}[：:]|\s+(?:OPEN|START)(?![a-z])|\s*[（(]〒|\s*[／|]|$)/iu;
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

function parseDetail(
  html: string,
  date: string,
): {
  readonly venue: string | null;
  readonly occurrences: readonly {
    readonly doorsAt: string | null;
    readonly startsAt: string;
    readonly endsAt: null;
  }[];
} {
  const description = metaContent(html, "og:description") ?? "";
  const venue = venueOf(description);
  const startText = labelledClock(description, "start");
  const doorsText = labelledClock(description, "doors");
  const startClock = parseJapaneseClock(startText);
  if (startClock === null) return { venue, occurrences: [] };
  const doorsClock = parseJapaneseClock(doorsText);
  return {
    venue,
    occurrences: [
      {
        doorsAt:
          doorsClock === null
            ? null
            : tokyoDateTime(date, doorsClock.hour, doorsClock.minute),
        startsAt: tokyoDateTime(date, startClock.hour, startClock.minute),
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
                parseDetail(detail.body, fact.startsOn),
              );
              const singleDay = fact.startsOn === fact.endsOn;
              const proposal = {
                sourceKey: `skiyaki:${new URL(source.canonicalUrl).hostname}:${fact.officialId}`,
                title: fact.title,
                venue: parsed.venue,
                sourceUrl: detail.url,
                startsOn: fact.startsOn,
                endsOn: fact.endsOn,
                // A single summary time is not projected onto every day.
                occurrences: singleDay ? [...parsed.occurrences] : [],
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
