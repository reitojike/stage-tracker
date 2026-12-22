import { createHash } from "node:crypto";
import {
  SourceParseFailure,
  withSourceParsePage,
  type EventAcquisitionDraft,
  type OfficialSourceAdapter,
} from "../acquisition";
import type { OfficialSourceDefinition } from "../source-registry";
import { fetchOfficialCalendarOnce, type OfficialHtmlFetcher } from "./http";
import { calendarDate, tokyoDateTime } from "./japanese-date";

interface CalendarFeedConfig {
  readonly feedUrl: string;
  readonly sourceKeyPrefix: string;
  readonly genre: string;
  readonly group: { readonly key: string; readonly displayName: string };
}

const FEEDS: Readonly<Record<string, CalendarFeedConfig>> = {
  "event.pupa.schedule": {
    feedUrl:
      "https://calendar.google.com/calendar/ical/pupa11music%40gmail.com/public/basic.ics",
    sourceKeyPrefix: "gcal:pupa",
    genre: "idol",
    group: { key: "idol-pupa", displayName: "ピューパ!!" },
  },
};

/** The feed returns its whole history; only the current window is staged. */
const MAX_WINDOW_EVENTS = 200;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Recurrence and duration forms are not expanded; any use fails closed. */
const UNSUPPORTED_EVENT_PROPERTIES = new Set([
  "RRULE",
  "RDATE",
  "EXDATE",
  "EXRULE",
  "RECURRENCE-ID",
  "DURATION",
]);

interface ContentLine {
  readonly name: string;
  readonly params: ReadonlyMap<string, string>;
  readonly value: string;
}

export interface CalendarFeedEvent {
  readonly uid: string;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly summary: string;
  readonly description: string | null;
}

function unfold(body: string): string[] {
  const lines: string[] = [];
  for (const line of body.replace(/^﻿/u, "").split(/\r\n|\n|\r/u)) {
    if (line.startsWith(" ") || line.startsWith("\t")) {
      const previous = lines.pop();
      if (previous === undefined) throw new SourceParseFailure();
      lines.push(previous + line.slice(1));
    } else {
      lines.push(line);
    }
  }
  while (lines.at(-1) === "") lines.pop();
  return lines;
}

function parseContentLine(line: string): ContentLine {
  const name = line.match(/^[A-Za-z0-9-]+/u)?.[0];
  if (name === undefined) throw new SourceParseFailure();
  const params = new Map<string, string>();
  let index = name.length;
  while (line[index] === ";") {
    const paramName = line.slice(index + 1).match(/^[A-Za-z0-9-]+=/u)?.[0];
    if (paramName === undefined) throw new SourceParseFailure();
    index += 1 + paramName.length;
    let value = "";
    while (index < line.length && line[index] !== ";" && line[index] !== ":") {
      if (line[index] === '"') {
        const close = line.indexOf('"', index + 1);
        if (close < 0) throw new SourceParseFailure();
        value += line.slice(index + 1, close);
        index = close + 1;
      } else {
        value += line[index];
        index += 1;
      }
    }
    const key = paramName.slice(0, -1).toUpperCase();
    if (params.has(key)) throw new SourceParseFailure();
    params.set(key, value);
  }
  if (line[index] !== ":") throw new SourceParseFailure();
  return {
    name: name.toUpperCase(),
    params,
    value: line.slice(index + 1),
  };
}

/** RFC 5545 TEXT: only `\\`, `\;`, `\,`, `\n`, and `\N` are escapes. */
function unescapeText(value: string): string {
  let result = "";
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (character !== "\\") {
      result += character;
      continue;
    }
    const escaped = value[index + 1];
    index += 1;
    if (escaped === "n" || escaped === "N") result += "\n";
    else if (escaped === "\\" || escaped === ";" || escaped === ",")
      result += escaped;
    else throw new SourceParseFailure();
  }
  return result;
}

type CalendarInstant =
  | { readonly kind: "date"; readonly date: string }
  | { readonly kind: "utc"; readonly epochMs: number };

/**
 * Only the two forms observed in the feed are accepted: an all-day
 * `VALUE=DATE` and a UTC date-time. TZID-qualified and floating times fail.
 */
function instant(line: ContentLine): CalendarInstant {
  if (line.params.size === 1 && line.params.get("VALUE") === "DATE") {
    const match = line.value.match(/^(\d{4})(\d{2})(\d{2})$/u);
    if (match === null) throw new SourceParseFailure();
    return {
      kind: "date",
      date: calendarDate(Number(match[1]), Number(match[2]), Number(match[3])),
    };
  }
  if (line.params.size !== 0) throw new SourceParseFailure();
  const match = line.value.match(
    /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/u,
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
  return {
    kind: "utc",
    epochMs: Date.parse(`${date}T${match[4]}:${match[5]}:${match[6]}Z`),
  };
}

function tokyoDateOf(epochMs: number): string {
  return new Date(epochMs + JST_OFFSET_MS).toISOString().slice(0, 10);
}

function previousDate(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) - DAY_MS)
    .toISOString()
    .slice(0, 10);
}

function eventFrom(lines: readonly ContentLine[]): CalendarFeedEvent {
  const single = (name: string, required: boolean) => {
    const matches = lines.filter((line) => line.name === name);
    if (matches.length > 1 || (required && matches.length === 0))
      throw new SourceParseFailure();
    return matches[0];
  };
  if (lines.some((line) => UNSUPPORTED_EVENT_PROPERTIES.has(line.name)))
    throw new SourceParseFailure();
  const uidLine = single("UID", true);
  const startLine = single("DTSTART", true);
  const endLine = single("DTEND", true);
  const summaryLine = single("SUMMARY", true);
  if (
    uidLine === undefined ||
    startLine === undefined ||
    endLine === undefined ||
    summaryLine === undefined
  )
    throw new SourceParseFailure();
  const uid = uidLine.value;
  if (uid === "" || uid.trim() !== uid || uid.length > 512)
    throw new SourceParseFailure();
  const status = single("STATUS", false);
  if (status !== undefined && status.value !== "CONFIRMED")
    throw new SourceParseFailure();

  const start = instant(startLine);
  const end = instant(endLine);
  let startsOn: string;
  let endsOn: string;
  if (start.kind === "date" && end.kind === "date") {
    // DTEND of an all-day event is exclusive.
    if (end.date <= start.date) throw new SourceParseFailure();
    startsOn = start.date;
    endsOn = previousDate(end.date);
  } else if (start.kind === "utc" && end.kind === "utc") {
    if (end.epochMs < start.epochMs) throw new SourceParseFailure();
    startsOn = tokyoDateOf(start.epochMs);
    endsOn = tokyoDateOf(Math.max(start.epochMs, end.epochMs - 1));
  } else {
    throw new SourceParseFailure();
  }
  const description = single("DESCRIPTION", false);
  return {
    uid,
    startsOn,
    endsOn,
    summary: unescapeText(summaryLine.value),
    description:
      description === undefined ? null : unescapeText(description.value),
  };
}

/**
 * Parses a published calendar without retaining DTSTAMP or other volatile
 * fields. Any structure outside the narrow observed shape fails the feed.
 */
export function parseCalendarFeed(body: string): readonly CalendarFeedEvent[] {
  const lines = unfold(body).map(parseContentLine);
  const first = lines[0];
  const last = lines.at(-1);
  if (
    first?.name !== "BEGIN" ||
    first.value.toUpperCase() !== "VCALENDAR" ||
    last?.name !== "END" ||
    last.value.toUpperCase() !== "VCALENDAR"
  )
    throw new SourceParseFailure();
  const calendarProperties: ContentLine[] = [];
  const events: CalendarFeedEvent[] = [];
  const uids = new Set<string>();
  let current: ContentLine[] | null = null;
  for (const line of lines.slice(1, -1)) {
    if (line.name === "BEGIN") {
      // VTIMEZONE implies TZID times; nested VALARM and other components are
      // outside the supported shape.
      if (current !== null || line.value.toUpperCase() !== "VEVENT")
        throw new SourceParseFailure();
      current = [];
    } else if (line.name === "END") {
      if (current === null || line.value.toUpperCase() !== "VEVENT")
        throw new SourceParseFailure();
      const event = eventFrom(current);
      if (uids.has(event.uid)) throw new SourceParseFailure();
      uids.add(event.uid);
      events.push(event);
      current = null;
    } else if (current === null) {
      calendarProperties.push(line);
    } else {
      current.push(line);
    }
  }
  if (current !== null) throw new SourceParseFailure();
  const property = (name: string) =>
    calendarProperties
      .filter((line) => line.name === name)
      .map((line) => line.value);
  const version = property("VERSION");
  const timezone = property("X-WR-TIMEZONE");
  const scale = property("CALSCALE");
  if (
    version.length !== 1 ||
    version[0] !== "2.0" ||
    // All-day dates are read as Tokyo calendar dates.
    timezone.length !== 1 ||
    timezone[0] !== "Asia/Tokyo" ||
    scale.length > 1 ||
    (scale[0] !== undefined && scale[0].toUpperCase() !== "GREGORIAN")
  )
    throw new SourceParseFailure();
  return events;
}

const INVISIBLE = /[​-‏‪-‮⁠-⁩﻿]/gu;

function cleanLine(value: string): string {
  return value.replace(INVISIBLE, "").replace(/\s+/gu, " ").trim();
}

function descriptionLines(description: string | null): string[] {
  if (description === null) return [];
  return description
    .replace(/<br\s*\/?>/giu, "\n")
    .replace(/<\/(?:p|div|li)>/giu, "\n")
    .replace(/<[^>]*>/gu, "")
    .replace(/&nbsp;/gu, " ")
    .replace(/&lt;/gu, "<")
    .replace(/&gt;/gu, ">")
    .replace(/&quot;/gu, '"')
    .replace(/&#39;/gu, "'")
    .replace(/&amp;/gu, "&")
    .split("\n")
    .map(cleanLine)
    .filter((line) => line !== "");
}

/**
 * Rules fixed from the feed's own SUMMARY wording. A non-live word wins over
 * any live evidence, and entries without live evidence are not staged.
 */
const NON_LIVE_SUMMARY =
  /オフ会|チェキ会|特典会|サイン会|撮影会|配信|🎧|DJ|トーク|ラジオ|舞台|個展|出展|(?<![A-Z0-9])M3(?![0-9])|店長|会談|ソロ|出演/iu;
const LIVE_SUMMARY =
  /ライブ|LIVE|ワンマン|単独|生誕|周年祭|フェス|サーキット|ツアー/iu;
/**
 * `予定` marks a placeholder; its live wording alone is not evidence, except
 * the literal `ライブ予定`, which is staged as a date-only Event (no time or
 * venue unless the description corroborates them). Other live words with
 * `予定` (e.g. `ワンマン予定`) still need other evidence.
 */
const PLACEHOLDER_SUMMARY = /予定/u;
const PLANNED_LIVE_SUMMARY = /ライブ予定/u;
const START_CLOCK =
  /(?<![A-Za-z])(?:開演|START|ST)\s*[：:]?\s*(\d{1,2})\s*[:：]\s*(\d{2})(\s*[（(]?\s*予定)?/giu;
const DOORS_CLOCK =
  /(?<![A-Za-z])(?:開場|OPEN|OP)\s*[：:]?\s*(\d{1,2})\s*[:：]\s*(\d{2})(\s*[（(]?\s*予定)?/giu;
/**
 * `OPEN/START 18:00/18:30` (or `開場/開演 …`, or the abbreviated
 * `OP/ST …`) pairs the two labels with two clocks in order, so the first
 * clock is the OPEN and the second the START.
 */
const PAIRED_CLOCKS =
  /(?<![A-Za-z])(?:開場|OPEN|OP)\s*[/／]\s*(?:開演|START|ST)\s*[：:]?\s*(\d{1,2})\s*[:：]\s*(\d{2})(\s*[（(]?\s*予定)?\s*[/／]\s*(\d{1,2})\s*[:：]\s*(\d{2})(\s*[（(]?\s*予定)?/giu;
const PART_PREFIX =
  /^(?:昼[〜~]夕|昼|夜|夕方|夕|朝|深夜|終日)(?:予定)?(?:\s+|$)/u;

function venueKey(value: string): string {
  return value
    .normalize("NFKC")
    .replace(INVISIBLE, "")
    .replace(/\s+/gu, "")
    .toLowerCase();
}

/**
 * The venue wording the SUMMARY itself carries: bracketed and parenthesised
 * annotations are not part of the name, and a leading part-of-day or
 * organiser prefix (`昼`, `主催`) is not part of it either.
 */
function summaryVenueCandidate(summary: string): string {
  let candidate = summary
    .replace(/【[^】]*】/gu, " ")
    .replace(/[(（][^)）]*[)）]/gu, " ")
    .trim();
  for (let i = 0; i < 2; i += 1) {
    candidate = candidate
      .replace(PART_PREFIX, "")
      .replace(/^主催(?:\s+|$)/u, "")
      .trim();
  }
  return candidate;
}

/**
 * Use the 📍 venue only when the SUMMARY names the same venue. A unique
 * 📍 that names a different venue, or several 📍 lines naming different
 * venues, is conflicting evidence: it also blocks the SUMMARY-only
 * adoption below, so the venue stays unset. Only a DESCRIPTION without any
 * 📍 venue leaves the SUMMARY-only adoption open.
 */
function verifiedVenue(
  summary: string,
  lines: readonly string[],
): { readonly venue: string | null; readonly hasConflictingPin: boolean } {
  const summaryVenue = summaryVenueCandidate(summary);
  const pins = new Map<string, string>();
  for (const line of lines) {
    const at = line.lastIndexOf("📍");
    if (at < 0) continue;
    const venue = cleanLine(line.slice(at + "📍".length));
    if (venue !== "") pins.set(venueKey(venue), venue);
  }
  if (pins.size === 0) return { venue: null, hasConflictingPin: false };
  const [pin] = pins;
  if (pins.size > 1 || pin === undefined)
    return { venue: null, hasConflictingPin: true };
  return pin[0] === venueKey(summaryVenue)
    ? { venue: pin[1], hasConflictingPin: false }
    : { venue: null, hasConflictingPin: true };
}

/**
 * Words that make a SUMMARY wording an event description rather than a
 * venue name. ASCII `LIVE` / `FES` count only as whole words, so a venue
 * name such as `大阪LiveHouse ANIMA` is not rejected for containing them.
 */
const SUMMARY_VENUE_EVENT_WORD =
  /ライブ|ワンマン|単独|生誕|周年|フェス|サーキット|ツアー|イベント|出演|公演|予定|オフ会|チェキ会|特典会|サイン会|撮影会|配信|トーク|ラジオ|舞台|個展|出展|店長|会談|ソロ|(?<![A-Za-z])LIVE(?![A-Za-z])|(?<![A-Za-z])FES(?![A-Za-z])/iu;
const SUMMARY_VENUE_PUNCTUATION = /[。、!！?？『』「」<>＜＞]/u;
/**
 * Wording anywhere in the SUMMARY (brackets included) that marks the venue
 * as not yet settled. It is checked before the brackets are stripped, so
 * `渋谷WOMB（予定）` or `渋谷WOMB（会場調整中）` keeps the venue unset.
 */
const SUMMARY_VENUE_UNSETTLED =
  /予定|調整中|未定|未確定|未発表|後日発表|近日発表|決定次第|(?<![A-Za-z])TB[AD](?![A-Za-z])/iu;
/** Words that themselves name a kind of venue. */
const SUMMARY_VENUE_TOKEN =
  /HALL|CLUB|LOFT|ARENA|THEATER|THEATRE|STADIUM|DOME|ZEPP|WOMB|LIVEHOUSE|LIVE HOUSE|STUDIO|ホール|会館|劇場|公会堂|アリーナ|ドーム|スタジオ|シアター|クラブ/iu;
/**
 * The common live-house naming form: a kanji place name followed by a
 * Latin venue name of at least three letters (`新宿ACE`, `名古屋RAD NINE`).
 */
const SUMMARY_VENUE_PLACE_AND_NAME =
  /^\p{Script=Han}{2,4}[A-Za-z][A-Za-z0-9.'&-]{2,}(?:\s[A-Za-z0-9.'&-]+){0,3}$/u;

/**
 * Adopt the SUMMARY's own venue wording without a 📍 corroboration only
 * when the whole remaining wording is venue-shaped and carries positive
 * venue evidence: a venue word, or the place-name + Latin-name form. A
 * short name with no event wording, sentence punctuation, or unsettled
 * marker is not enough on its own (`単独`, `新曲お披露目` stay unset).
 * Anything else stays venue-less, as before. This never stages an entry
 * by itself; it only fills the venue of an entry that already has other
 * live evidence.
 */
function summaryVenue(summary: string): string | null {
  if (SUMMARY_VENUE_UNSETTLED.test(summary.normalize("NFKC"))) return null;
  const candidate = summaryVenueCandidate(summary);
  // Shape checks run on the NFKC form (full-width Latin/digits folded);
  // the adopted venue keeps the SUMMARY's original wording.
  const normalized = candidate.normalize("NFKC");
  if (normalized.length < 2 || normalized.length > 30) return null;
  if ((normalized.match(/\s/gu) ?? []).length > 3) return null;
  if (SUMMARY_VENUE_EVENT_WORD.test(normalized)) return null;
  if (SUMMARY_VENUE_PUNCTUATION.test(normalized)) return null;
  if (!/^[\p{Script=Han}\p{Script=Katakana}A-Za-z0-9]/u.test(normalized))
    return null;
  if (
    !SUMMARY_VENUE_TOKEN.test(normalized) &&
    !SUMMARY_VENUE_PLACE_AND_NAME.test(normalized)
  )
    return null;
  return candidate;
}

interface Clock {
  readonly hour: number;
  readonly minute: number;
  readonly tentative: boolean;
}

function clocks(pattern: RegExp, text: string): Clock[] {
  return [...text.matchAll(pattern)].map((match) => ({
    hour: Number(match[1]),
    minute: Number(match[2]),
    tentative: match[3] !== undefined,
  }));
}

/**
 * Paired clocks are read first and removed, so the single-label patterns do
 * not mistake the pair's OPEN clock for a START.
 */
function performanceClocks(text: string): {
  readonly doors: readonly Clock[];
  readonly starts: readonly Clock[];
} {
  const doors: Clock[] = [];
  const starts: Clock[] = [];
  const rest = text.replace(
    PAIRED_CLOCKS,
    (
      _match,
      doorsHour: string,
      doorsMinute: string,
      doorsTentative: string | undefined,
      startHour: string,
      startMinute: string,
      startTentative: string | undefined,
    ) => {
      doors.push({
        hour: Number(doorsHour),
        minute: Number(doorsMinute),
        tentative: doorsTentative !== undefined,
      });
      starts.push({
        hour: Number(startHour),
        minute: Number(startMinute),
        tentative: startTentative !== undefined,
      });
      return "\n";
    },
  );
  doors.push(...clocks(DOORS_CLOCK, rest));
  starts.push(...clocks(START_CLOCK, rest));
  return { doors, starts };
}

function distinctClock(
  values: readonly { hour: number; minute: number }[],
): { hour: number; minute: number } | null {
  const keys = new Set(values.map(({ hour, minute }) => hour * 60 + minute));
  const [only] = values;
  if (
    keys.size !== 1 ||
    only === undefined ||
    only.hour > 23 ||
    only.minute > 59
  )
    return null;
  return only;
}

/**
 * Explicit published times only: one distinct non-tentative START and, when
 * also unambiguous, OPEN. Missing, multiple, or tentative times stay
 * Event-only; a tentative OPEN marks the published schedule as unsettled, so
 * it also keeps the entry Event-only rather than keeping only the START.
 */
function occurrencesFor(date: string, lines: readonly string[]) {
  const { doors: doorClocks, starts } = performanceClocks(lines.join("\n"));
  if ([...starts, ...doorClocks].some((clock) => clock.tentative)) return [];
  const start = distinctClock(starts);
  if (start === null) return [];
  const doors = distinctClock(doorClocks);
  const doorsUsable =
    doors !== null &&
    doors.hour * 60 + doors.minute <= start.hour * 60 + start.minute;
  return [
    {
      doorsAt:
        doors !== null && doorsUsable
          ? tokyoDateTime(date, doors.hour, doors.minute)
          : null,
      startsAt: tokyoDateTime(date, start.hour, start.minute),
      endsAt: null,
    },
  ];
}

export type CalendarLiveDecision =
  | { readonly live: false }
  | {
      readonly live: true;
      readonly title: string;
      readonly venue: string | null;
      readonly lines: readonly string[];
    };

export function classifyCalendarEvent(
  event: CalendarFeedEvent,
): CalendarLiveDecision {
  const title = cleanLine(event.summary);
  if (title === "") throw new SourceParseFailure();
  const normalized = title.normalize("NFKC");
  if (NON_LIVE_SUMMARY.test(normalized)) return { live: false };
  const lines = descriptionLines(event.description);
  const { venue, hasConflictingPin } = verifiedVenue(title, lines);
  const text = lines.join("\n");
  const hasLiveWord =
    PLANNED_LIVE_SUMMARY.test(normalized) ||
    (LIVE_SUMMARY.test(normalized) && !PLACEHOLDER_SUMMARY.test(normalized));
  const performance = performanceClocks(text);
  const hasPerformanceTime =
    performance.starts.length > 0 || performance.doors.length > 0;
  if (!hasLiveWord && !hasPerformanceTime && venue === null)
    return { live: false };
  return {
    live: true,
    title,
    venue: venue ?? (hasConflictingPin ? null : summaryVenue(title)),
    lines,
  };
}

function feedFor(source: OfficialSourceDefinition): CalendarFeedConfig {
  const feed = FEEDS[source.id];
  if (feed === undefined || source.extractor !== "google_calendar_ics")
    throw new SourceParseFailure(source.canonicalUrl);
  return feed;
}

export function createGoogleCalendarIcsAdapter(
  fetcher: OfficialHtmlFetcher = fetchOfficialCalendarOnce,
  now: () => Date = () => new Date(),
): OfficialSourceAdapter {
  return {
    async acquire(source): Promise<readonly EventAcquisitionDraft[]> {
      const feed = feedFor(source);
      const today = tokyoDateOf(now().getTime());
      const document = await fetcher(source, feed.feedUrl);
      return withSourceParsePage(document.url, () => {
        const skipped = { past: 0, notLive: 0 };
        const drafts: EventAcquisitionDraft[] = [];
        for (const event of parseCalendarFeed(document.body)) {
          if (event.endsOn < today) {
            skipped.past += 1;
            continue;
          }
          const decision = classifyCalendarEvent(event);
          if (!decision.live) {
            skipped.notLive += 1;
            continue;
          }
          const proposal = {
            sourceKey: `${feed.sourceKeyPrefix}:${event.uid}`,
            title: decision.title,
            venue: decision.venue,
            sourceUrl: source.canonicalUrl,
            startsOn: event.startsOn,
            endsOn: event.endsOn,
            // A single summary time is not projected onto every day.
            occurrences:
              event.startsOn === event.endsOn
                ? occurrencesFor(event.startsOn, decision.lines)
                : [],
            genre: feed.genre,
            groups: [feed.group],
          };
          drafts.push({
            candidateKind: "event",
            canonicalUrl: source.canonicalUrl,
            officialExternalId: event.uid,
            observedAt: document.observedAt,
            // Facts only: DTSTAMP, feed order, and DESCRIPTION prose are excluded.
            contentHash: createHash("sha256")
              .update(JSON.stringify(proposal))
              .digest("hex"),
            etag: null,
            lastModified: null,
            evidenceLocator: {
              fragmentId: event.uid,
              rowLabel:
                event.startsOn === event.endsOn
                  ? event.startsOn
                  : `${event.startsOn}/${event.endsOn}`,
            },
            proposal,
          });
        }
        if (drafts.length > MAX_WINDOW_EVENTS) throw new SourceParseFailure();
        console.info("Official Google Calendar feed skips", skipped);
        return drafts.sort(
          (left, right) =>
            left.proposal.startsOn.localeCompare(right.proposal.startsOn) ||
            (left.officialExternalId ?? "").localeCompare(
              right.officialExternalId ?? "",
            ),
        );
      });
    },
  };
}
