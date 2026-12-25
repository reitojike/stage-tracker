import { createHash } from "node:crypto";
import { normalizeEventVenue } from "@stage-tracker/official-import/event";
import {
  SourceParseFailure,
  withSourceParsePage,
  type EventAcquisitionDraft,
  type HeldSourcePage,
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
} from "./html";
import {
  type OfficialHtmlFetcher,
  fetchOfficialHtml,
  hashOfficialDocuments,
} from "./http";
import {
  calendarDate,
  enumerateDates,
  parseJapaneseClock,
  tokyoDateOf,
  tokyoDateTime,
  zonedDateTime,
} from "./japanese-date";
import {
  parseKabukiDaySet,
  parseKabukiHeadlinePeriod,
  validateKabukiWeekdayAnnotation,
  type KabukiHeadlinePart,
} from "./kabuki-headline-period";
import { parseKabukiVerifiedCalendar } from "./kabuki-verified-calendar";
import { withKabukiPerformanceEnds } from "./kabuki-performance-times";

const MAX_PLAYS_PER_SCAN = 30;
const KABUKIZA_997_UNTIMED_NOTE_SHA256 =
  "049963564e7bd7fdf688b23646c76335aeed9340c4fff07a76fe5152cb7b1182";
// Explicit mapping for overseas venues whose "※現地時間" timetables are
// verified. Unmapped venues stay fail-closed and are held for review.
const KABUKI_LOCAL_TIMEZONE_BY_VENUE: ReadonlyMap<string, string> = new Map([
  ["サドラーズ・ウェルズ劇場", "Europe/London"],
]);

function parseKabukiPeriod(text: string): {
  startsOn: string;
  endsOn: string;
} | null {
  const normalized = text.replace(/\s+/gu, "");
  // A month-only or month-range teaser has no exact performance date to stage.
  // It is still counted against the index cap and may be revisited on a later
  // weekly scan.
  const monthTeaser = normalized.match(
    /^(\d{4})年(\d{1,2})月(?:[～〜](?:(\d{4})年)?(\d{1,2})月)?$/u,
  );
  if (monthTeaser !== null) {
    const startYear = Number(monthTeaser[1]);
    const startMonth = Number(monthTeaser[2]);
    const startsOn = calendarDate(startYear, startMonth, 1);
    if (monthTeaser[4] !== undefined) {
      const endYear = Number(monthTeaser[3] ?? monthTeaser[1]);
      const endMonth = Number(monthTeaser[4]);
      const endsOn = calendarDate(endYear, endMonth, 1);
      if (startsOn >= endsOn) throw new SourceParseFailure();
    }
    return null;
  }
  const single = normalized.match(
    /^(\d{4})年(\d{1,2})月(\d{1,2})日(?:[（(]([^）)]+)[）)])?$/u,
  );
  if (single !== null) {
    const date = calendarDate(
      Number(single[1]),
      Number(single[2]),
      Number(single[3]),
    );
    if (single[4] !== undefined)
      validateKabukiWeekdayAnnotation(date, single[4]);
    return { startsOn: date, endsOn: date };
  }
  const range = normalized.match(
    /^(\d{4})年(\d{1,2})月(\d{1,2})日(?:[（(]([^）)]+)[）)])?[～〜](?:(\d{4})年)?(?:(\d{1,2})月)?(\d{1,2})日(?:[（(]([^）)]+)[）)])?$/u,
  );
  if (range === null) throw new SourceParseFailure();
  if (range[5] !== undefined && range[6] === undefined)
    throw new SourceParseFailure();
  const startYear = Number(range[1]);
  const startMonth = Number(range[2]);
  const startsOn = calendarDate(startYear, startMonth, Number(range[3]));
  const endMonth = Number(range[6] ?? range[2]);
  const endYear =
    range[5] === undefined && endMonth < startMonth
      ? startYear + 1
      : Number(range[5] ?? range[1]);
  const endsOn = calendarDate(endYear, endMonth, Number(range[7]));
  if (startsOn > endsOn) throw new SourceParseFailure();
  if (range[4] !== undefined)
    validateKabukiWeekdayAnnotation(startsOn, range[4]);
  if (range[8] !== undefined) validateKabukiWeekdayAnnotation(endsOn, range[8]);
  return { startsOn, endsOn };
}

export interface KabukiIndexFact {
  readonly officialId: string;
  readonly theater: string;
  readonly canonicalUrl: string;
  readonly title: string;
  readonly startsOn: string;
  readonly endsOn: string;
}

export function parseKabukiIndex(
  source: OfficialSourceDefinition,
  html: string,
  options: { readonly requireUniqueOfficialIds?: boolean } = {},
): readonly KabukiIndexFact[] {
  const document = parseHtml(html);
  const items = descendants(document, (node) => hasClass(node, "item"));
  const newsItems = new Set(
    descendants(
      document,
      (node) => elementName(node) === "section" && hasClass(node, "l-update"),
    ).flatMap((section) =>
      descendants(section, (node) => hasClass(node, "item")),
    ),
  );
  const candidateItems = items.filter(
    (item) =>
      descendants(item, (node) =>
        /\/theaters\/[^/]+\/play\//u.test(attribute(node, "href") ?? ""),
      ).length > 0,
  );
  if (candidateItems.length === 0) throw new SourceParseFailure();
  const allPlayUrls = new Set<string>();
  const datedRowUrls = new Set<string>();
  const fullRowUrls = new Set<string>();
  const workUrlsByOfficialId = new Map<string, string>();
  const facts: KabukiIndexFact[] = [];
  for (const item of candidateItems) {
    const anchor = descendants(item, (node) => {
      const href = attribute(node, "href") ?? "";
      return (
        elementName(node) === "a" && /\/theaters\/[^/]+\/play\/\d+/u.test(href)
      );
    })[0];
    if (anchor === undefined) throw new SourceParseFailure();
    const href = attribute(anchor, "href") ?? "";
    const identity = href.match(/\/theaters\/([^/]+)\/play\/(\d+)/u);
    const canonicalUrl = assertAllowedSourceUrl(
      source,
      new URL(href, source.canonicalUrl).toString(),
    );
    allPlayUrls.add(canonicalUrl);
    const titleNode = descendants(item, (node) => hasClass(node, "ttl"))[0];
    const termNode = descendants(item, (node) => hasClass(node, "term"))[0];
    const theater = identity?.[1];
    const officialId = identity?.[2];
    if (theater === undefined || officialId === undefined)
      throw new SourceParseFailure();
    if (options.requireUniqueOfficialIds === true) {
      const previousUrl = workUrlsByOfficialId.get(officialId);
      if (previousUrl !== undefined && previousUrl !== canonicalUrl)
        throw new SourceParseFailure();
      workUrlsByOfficialId.set(officialId, canonicalUrl);
    }
    // News teasers can outlive their production's schedule row. A schedule row
    // without its title and term is still an unsupported format.
    if (titleNode === undefined && termNode === undefined) {
      const datedNewsBox = descendants(
        item,
        (node) => elementName(node) === "dl" && hasClass(node, "type-date"),
      );
      if (
        !newsItems.has(item) ||
        elementName(item) !== "li" ||
        datedNewsBox.length !== 1
      )
        throw new SourceParseFailure();
      continue;
    }
    if (titleNode === undefined || termNode === undefined)
      throw new SourceParseFailure();
    if (fullRowUrls.has(canonicalUrl)) throw new SourceParseFailure();
    fullRowUrls.add(canonicalUrl);
    const range = parseKabukiPeriod(normalizedText(termNode));
    if (range === null) continue;
    datedRowUrls.add(canonicalUrl);
    facts.push({
      officialId,
      theater,
      canonicalUrl,
      title: normalizedText(titleNode),
      ...range,
    });
  }
  if (
    fullRowUrls.size === 0 ||
    allPlayUrls.size > MAX_PLAYS_PER_SCAN ||
    datedRowUrls.size !== facts.length
  )
    throw new SourceParseFailure();
  return facts;
}

function dateForDayInRange(
  day: number,
  startsOn: string,
  endsOn: string,
): string {
  const matches = enumerateDates(startsOn, endsOn).filter(
    (date) => Number(date.slice(-2)) === day,
  );
  const date = matches[0];
  if (matches.length !== 1 || date === undefined)
    throw new SourceParseFailure();
  return date;
}

export function parseKabukiDetailedOccurrences(
  startsOn: string,
  endsOn: string,
  timetable: string,
  html = "",
  onAnnotation?: () => void,
  onHeadlineParts?: (parts: readonly KabukiHeadlinePart[]) => void,
  onCalendarWithHeadlineClocks?: () => void,
  options?: {
    readonly localTimeZone?: string;
    readonly onUndecidedParts?: (partNames: readonly string[]) => void;
  },
): readonly { startsAt: string; endsAt: string | null }[] {
  const localTimeZone = options?.localTimeZone;
  const hasLocalTimeNotice = /現地時間/u.test(timetable);
  if (hasLocalTimeNotice !== (localTimeZone !== undefined))
    throw new SourceParseFailure();
  // A calendar is authoritative only when both rendered views and the entire
  // headline can be verified together. Never expand its base times by default.
  if (
    descendants(
      parseHtml(html),
      (node) =>
        elementName(node) === "table" && hasClass(node, "type-calendar"),
    ).length > 0
  ) {
    const calendar = parseKabukiVerifiedCalendar(
      startsOn,
      endsOn,
      timetable,
      html,
    );
    if (calendar.hasAnnotation) onAnnotation?.();
    onHeadlineParts?.(calendar.headlineParts);
    if (calendar.hasOnlyHeadlineClocks) onCalendarWithHeadlineClocks?.();
    return calendar.occurrences;
  }
  // Some short engagements publish each date/time directly in the headline.
  // Require every date and clock token to be paired. Varying daily tables are
  // not yet mapped to verified showtime columns and cannot be inferred here.
  let datedTimetable = timetable;
  if (hasLocalTimeNotice) {
    const localNotice = timetable.match(/\s*※現地時間$/u);
    if (localNotice === null) throw new SourceParseFailure();
    datedTimetable = timetable.slice(0, localNotice.index).trim();
    if (/現地時間/u.test(datedTimetable)) throw new SourceParseFailure();
  }
  const datedClock =
    /(\d{1,2})日(?:[（(]([^）)]+)[）)])?\s*(午前|午後)?\s*(\d{1,2})時(?:\s*(\d{1,2})分)?\s*[～〜]?/gu;
  const matches = [...datedTimetable.matchAll(datedClock)];
  const allDates = datedTimetable.match(/\d{1,2}日/gu) ?? [];
  const allClocks =
    datedTimetable.match(/(?:午前|午後)?\s*\d{1,2}時(?:\s*\d{1,2}分)?/gu) ?? [];
  if (
    matches.length > 0 &&
    matches.length === allDates.length &&
    matches.length === allClocks.length &&
    datedTimetable
      .replace(datedClock, "")
      .replace(/[、，・／/\s～〜—－-]/gu, "") === ""
  ) {
    const seen = new Set<string>();
    const coveredDates = new Set<string>();
    const occurrences = matches.map((match) => {
      const date = dateForDayInRange(Number(match[1]), startsOn, endsOn);
      if (match[2] !== undefined)
        validateKabukiWeekdayAnnotation(date, match[2]);
      const sourceHour = Number(match[4]);
      const sourceMinute = Number(match[5] ?? 0);
      if (
        sourceHour < (match[3] === undefined ? 0 : 1) ||
        sourceHour > (match[3] === undefined ? 23 : 12) ||
        sourceMinute > 59
      )
        throw new SourceParseFailure();
      coveredDates.add(date);
      const clock = parseJapaneseClock(
        `${match[3] ?? ""}${match[4]}時${match[5] ?? ""}分`,
      );
      if (clock === null) throw new SourceParseFailure();
      const startsAt =
        localTimeZone === undefined
          ? tokyoDateTime(date, clock.hour, clock.minute)
          : zonedDateTime(date, clock.hour, clock.minute, localTimeZone);
      if (localTimeZone !== undefined) {
        // Event startsOn/endsOn are validated on Asia/Tokyo calendar dates
        // (Living Spec EV-006). Fail closed if a local-time occurrence shifts
        // outside [startsOn, endsOn] in Asia/Tokyo so unapplicable drafts are
        // held instead of staged.
        const tokyoDate = tokyoDateOf(startsAt);
        if (tokyoDate < startsOn || tokyoDate > endsOn) {
          throw new SourceParseFailure();
        }
      }
      if (seen.has(startsAt)) throw new SourceParseFailure();
      seen.add(startsAt);
      return { startsAt, endsAt: null };
    });
    if (
      enumerateDates(startsOn, endsOn).some((date) => !coveredDates.has(date))
    )
      throw new SourceParseFailure();
    return occurrences;
  }

  return parseKabukiHeadlinePeriod(
    startsOn,
    endsOn,
    timetable,
    onHeadlineParts,
    options?.onUndecidedParts,
  );
}

function detailText(html: string, className: string): string | null {
  const document = parseHtml(html);
  const node = descendants(document, (candidate) =>
    hasClass(candidate, className),
  )[0];
  return node === undefined ? null : normalizedText(node);
}

function verifiedDetailText(
  node: ReturnType<typeof parseHtml>,
  className: string,
): string {
  const parent = "parentNode" in node ? node.parentNode : null;
  const expectedParent =
    parent !== null &&
    elementName(parent) === "div" &&
    hasClass(parent, "box") &&
    hasClass(parent, "type-content") &&
    "attrs" in parent &&
    parent.attrs.length === 1;
  const classNames = (attribute(node, "class") ?? "")
    .split(/\s+/u)
    .filter(Boolean);
  if (
    !expectedParent ||
    elementName(node) !== "p" ||
    classNames.length < 1 ||
    classNames.length > 2 ||
    !classNames.includes(className) ||
    classNames.some((name) => name !== className && name !== "text") ||
    !("attrs" in node) ||
    node.attrs.length !== 1 ||
    !("childNodes" in node) ||
    node.childNodes.some(
      (child) =>
        child.nodeName !== "#text" &&
        !(
          elementName(child) === "br" &&
          "attrs" in child &&
          child.attrs.length === 0
        ),
    )
  )
    throw new SourceParseFailure();
  return normalizedText(node);
}

function verifiedDetailPeriod(html: string): {
  startsOn: string;
  endsOn: string;
} {
  const document = parseHtml(html);
  const periods = descendants(
    document,
    (node) =>
      hasClass(node, "type-term") && /^\d{4}年/u.test(normalizedText(node)),
  );
  if (periods.length !== 1 || periods[0] === undefined)
    throw new SourceParseFailure();
  const period = parseKabukiPeriod(verifiedDetailText(periods[0], "type-term"));
  if (period === null) throw new SourceParseFailure();
  return period;
}

function verifiedDetailTimetable(html: string): string {
  const timetables = descendants(parseHtml(html), (node) =>
    hasClass(node, "type-timetable"),
  );
  if (timetables.length !== 1 || timetables[0] === undefined)
    throw new SourceParseFailure();
  return verifiedDetailText(timetables[0], "type-timetable");
}

function hasUnpublishedOpeningTime(
  timetable: string,
  html: string,
  startsOn: string,
  endsOn: string,
): boolean {
  const document = parseHtml(html);
  if (
    descendants(
      document,
      (node) =>
        (elementName(node) === "table" && hasClass(node, "type-calendar")) ||
        (elementName(node) === "section" &&
          attribute(node, "id") === "schedule"),
    ).length > 0
  )
    return false;
  // Exact dates are enough for an Event-only proposal, but only these observed
  // no-clock forms are understood. Unknown notices must reach the strict
  // parser and fail closed, not be classified by absence of blacklist tokens.
  if (timetable === "") return true;
  if (
    createHash("sha256").update(timetable).digest("hex") ===
    KABUKIZA_997_UNTIMED_NOTE_SHA256
  )
    return true;
  const rest = timetable.match(/^[【〖]休演[】〗](.+)$/u);
  if (rest !== null) {
    parseKabukiDaySet(rest[1] ?? "", startsOn, endsOn);
    return true;
  }
  return false;
}

export function createKabukiBitoAdapter(
  fetcher: OfficialHtmlFetcher = fetchOfficialHtml,
  pauseBetweenBatches: () => Promise<void> = () =>
    new Promise((resolve) => setTimeout(resolve, 1_000)),
): OfficialSourceAdapter {
  return {
    async acquire(
      source,
      reportHeldPage,
    ): Promise<readonly EventAcquisitionDraft[]> {
      const index = await fetcher(source, source.canonicalUrl);
      const facts = withSourceParsePage(index.url, () =>
        parseKabukiIndex(source, index.body, {
          requireUniqueOfficialIds: true,
        }),
      );
      if (facts.length > MAX_PLAYS_PER_SCAN)
        throw new SourceParseFailure(index.url, "request_limit");
      const drafts: EventAcquisitionDraft[] = [];
      // A current index can contain dozens of plays. Avoid a simultaneous
      // burst against the official site even when the Cron itself is weekly.
      for (let offset = 0; offset < facts.length; offset += 2) {
        let firstFailure: { reason: unknown } | undefined;
        const settled = await Promise.allSettled(
          facts
            .slice(offset, offset + 2)
            .map(async (fact) => {
              const detail = await fetcher(source, fact.canonicalUrl);
              const finalPath = new URL(detail.url).pathname.match(
                /^\/theaters\/([^/]+)\/play\/(\d+)\/?$/u,
              );
              if (
                finalPath?.[1] !== fact.theater ||
                finalPath?.[2] !== fact.officialId
              )
                throw new SourceParseFailure(detail.url);
              // Period failures and index/detail contradictions remain fatal,
              // including when the same page also has an unreadable timetable.
              const period = withSourceParsePage(detail.url, () =>
                verifiedDetailPeriod(detail.body),
              );
              if (
                period.startsOn !== fact.startsOn ||
                period.endsOn !== fact.endsOn
              )
                throw new SourceParseFailure(detail.url);
              const venue = withSourceParsePage(detail.url, () =>
                normalizeEventVenue(detailText(detail.body, "type-theater")),
              );
              let hasAnnotation = false;
              let performanceEndsVerified = false;
              let headlineParts: readonly KabukiHeadlinePart[] | null = null;
              let calendarHasOnlyHeadlineClocks = false;
              let undecidedParts: readonly string[] = [];
              const localTimeZone =
                venue === null
                  ? undefined
                  : KABUKI_LOCAL_TIMEZONE_BY_VENUE.get(venue);
              let timetable: string;
              let occurrences: {
                startsAt: string;
                endsAt: string | null;
              }[];
              try {
                timetable = withSourceParsePage(detail.url, () =>
                  verifiedDetailTimetable(detail.body),
                );
                occurrences = hasUnpublishedOpeningTime(
                  timetable,
                  detail.body,
                  fact.startsOn,
                  fact.endsOn,
                )
                  ? []
                  : [
                      ...parseKabukiDetailedOccurrences(
                        fact.startsOn,
                        fact.endsOn,
                        timetable,
                        detail.body,
                        () => {
                          hasAnnotation = true;
                        },
                        (parts) => {
                          headlineParts = parts;
                        },
                        () => {
                          calendarHasOnlyHeadlineClocks = true;
                        },
                        {
                          ...(localTimeZone === undefined
                            ? {}
                            : { localTimeZone }),
                          onUndecidedParts: (parts) => {
                            undecidedParts = parts;
                          },
                        },
                      ),
                    ];
                const performanceEnds = withKabukiPerformanceEnds(
                  detail.body,
                  occurrences,
                  headlineParts,
                  calendarHasOnlyHeadlineClocks,
                );
                occurrences = performanceEnds.occurrences;
                performanceEndsVerified = performanceEnds.verified;
              } catch (error) {
                if (
                  reportHeldPage === undefined ||
                  !(error instanceof SourceParseFailure) ||
                  error.reason !== "unsupported_format"
                )
                  throw error;
                const held: HeldSourcePage = {
                  canonicalUrl: fact.canonicalUrl,
                  officialExternalId: fact.officialId,
                  title: fact.title,
                  startsOn: fact.startsOn,
                  endsOn: fact.endsOn,
                  reasonCode: "source_parse",
                };
                return { kind: "held" as const, held };
              }
              const memoParts = [
                /[【〖](?:休演|貸切)[】〗]/u.test(timetable)
                  ? "公式日程の休演・貸切日をOccurrence候補から除外"
                  : null,
                undecidedParts.length > 0
                  ? `${undecidedParts.join("・")}は開演時間未定のため未掲載`
                  : null,
                performanceEndsVerified
                  ? "終演時刻は公式の上演時間（掲載時点の予定）。最新情報は元ページで確認"
                  : /終演予定時間：/u.test(timetable)
                    ? "終演時刻は公式の概算予定。最新情報は元ページで確認"
                    : null,
                hasAnnotation
                  ? "公式日程に注記あり。承認・反映前に公式ページで日時を確認"
                  : null,
              ].filter((value): value is string => value !== null);
              const draft: EventAcquisitionDraft = {
                candidateKind: "event",
                canonicalUrl: detail.url,
                officialExternalId: fact.officialId,
                observedAt: detail.observedAt,
                contentHash: hashOfficialDocuments([index, detail]),
                etag: detail.etag,
                lastModified: detail.lastModified,
                evidenceLocator: {
                  sectionLabel: "公演情報",
                  fragmentId: fact.officialId,
                },
                proposal: {
                  sourceKey: `kabuki-bito:${fact.theater}:play:${fact.officialId}`,
                  title: fact.title,
                  genre: "kabuki",
                  venue,
                  memo: memoParts.length > 0 ? memoParts.join("。") : null,
                  sourceUrl: detail.url,
                  startsOn: fact.startsOn,
                  endsOn: fact.endsOn,
                  occurrences,
                },
              };
              return { kind: "draft" as const, draft };
            })
            .map((request) =>
              request.catch((reason: unknown) => {
                firstFailure ??= { reason };
                throw reason;
              }),
            ),
        );
        // A failed sibling must finish before the Workflow releases its lease
        // and retries; otherwise old and new attempts can overlap requests.
        // Preserve arrival order, not the input order returned by allSettled.
        if (firstFailure !== undefined) throw firstFailure.reason;
        for (const result of settled) {
          if (result.status !== "fulfilled") continue;
          if (result.value.kind === "draft") drafts.push(result.value.draft);
          else reportHeldPage?.(result.value.held);
        }
        if (offset + 2 < facts.length) await pauseBetweenBatches();
      }
      return drafts;
    },
  };
}
