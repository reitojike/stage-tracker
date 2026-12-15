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

/**
 * A calendar row is one day and may list several entries; a multi-day entry
 * repeats its content id on each day. Each content id becomes one fact whose
 * observed days must be contiguous, otherwise the listing fails closed.
 */
export function parseSkiyakiCalendar(
  source: OfficialSourceDefinition,
  html: string,
): readonly SkiyakiCalendarFact[] {
  const document = parseHtml(html);
  const rows = descendants(document, (node) =>
    hasClass(node, "list-group-item"),
  );
  const observed = new Map<
    string,
    {
      readonly canonicalUrl: string;
      readonly title: string;
      readonly relevance: SkiyakiCalendarRelevance;
      readonly dates: string[];
    }
  >();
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

function groupFor(source: OfficialSourceDefinition) {
  if (source.id === "event.cynhn.calendar") {
    return [{ key: "cynhn", displayName: "CYNHN" }];
  }
  if (source.id === "event.meme-tokyo.calendar") {
    return [{ key: "meme-tokyo", displayName: "MEME TOKYO." }];
  }
  if (source.id === "event.arcana-project.calendar") {
    return [{ key: "arcana-project", displayName: "ARCANA PROJECT" }];
  }
  return undefined;
}

export function createSkiyakiCalendarAdapter(
  fetcher: OfficialHtmlFetcher = fetchOfficialHtml,
): OfficialSourceAdapter {
  return {
    async acquire(source): Promise<readonly EventAcquisitionDraft[]> {
      const index = await fetcher(source, source.canonicalUrl);
      const facts = withSourceParsePage(index.url, () =>
        parseSkiyakiCalendar(source, index.body).filter(
          (fact) => fact.relevance === "physical_event",
        ),
      );
      if (facts.length > MAX_DETAILS_PER_SCAN)
        throw new SourceParseFailure(index.url, "request_limit");
      const groups = groupFor(source);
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
                ...(groups === undefined ? {} : { groups }),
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
