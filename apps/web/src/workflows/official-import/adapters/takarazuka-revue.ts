import {
  SourceFetchFailure,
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
import { calendarDate, parseJapaneseDateRange } from "./japanese-date";
import { parseTakarazukaSchedule } from "./takarazuka-schedule";
export { parseTakarazukaSchedule } from "./takarazuka-schedule";

interface TakarazukaVenueFact {
  readonly venue: string;
  readonly venueSlug: string;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly generalSaleOn: string | null;
}

const MAX_REQUESTS = 30;
// The "other theaters" index is a separate, independently bounded pass so
// that it can never consume the main-theater budget.
const MAX_OTHER_REQUESTS = 40;
const OTHER_INDEX_PATH = "/sp/revue/other.html";
const UNREAD_SCHEDULE_MEMO =
  "公式の公演日程ページを読み取れなかったため、公演回は取り込んでいません。承認前に公式ページで日程を確認";

/**
 * External venues observed on the official "その他の劇場" index
 * (/sp/revue/other.html, 2026-12-19). `venue` is the official display name
 * verbatim; Event matching compares it after normalization, so it must not be
 * shortened here. Slugs follow the official schedule-page file names where
 * one exists (schedule_forum / schedule_brillia / ...) and the established
 * catalog keys for the two Umeda Arts Theater halls, which share the official
 * schedule_umegei.html name.
 */
const EXTERNAL_VENUES: readonly {
  readonly venueSlug: string;
  readonly venue: string;
}[] = [
  { venueSlug: "bow", venue: "宝塚バウホール" },
  { venueSlug: "umeda", venue: "梅田芸術劇場メインホール" },
  { venueSlug: "umegei", venue: "梅田芸術劇場シアター・ドラマシティ" },
  { venueSlug: "forum", venue: "東京国際フォーラム ホールC" },
  {
    venueSlug: "brillia",
    venue: "東京建物 Brillia HALL（豊島区立芸術文化劇場）",
  },
  { venueSlug: "kanadeviahall", venue: "Kanadevia Hall" },
  { venueSlug: "seinenkan", venue: "日本青年館ホール" },
];

function externalVenueKey(label: string): string {
  return label
    .normalize("NFKC")
    .trim()
    .replace(/\s*[([][^()[\]]*[都道府県][)\]]$/u, "")
    .toLowerCase()
    .replace(/\s+/gu, "");
}

type ExternalVenueResolution =
  | {
      readonly kind: "venue";
      readonly venueSlug: string;
      readonly venue: string;
    }
  | { readonly kind: "tour" }
  | { readonly kind: "unknown" };

function resolveExternalVenue(label: string): ExternalVenueResolution {
  const key = externalVenueKey(label);
  // A national tour lists no theater and no single general-sale date; it is
  // not an Event identity this index can provide.
  if (key.startsWith("全国ツアー")) return { kind: "tour" };
  const venue = EXTERNAL_VENUES.find(
    (candidate) => externalVenueKey(candidate.venue) === key,
  );
  return venue === undefined
    ? { kind: "unknown" }
    : { kind: "venue", ...venue };
}

export interface TakarazukaProductionFact {
  readonly year: string;
  readonly workSlug: string;
  readonly title: string;
  readonly canonicalUrl: string;
  readonly venues: readonly TakarazukaVenueFact[];
}

function venueSlug(venue: string): string {
  if (venue.includes("東京宝塚劇場")) return "tokyo";
  if (venue.includes("宝塚大劇場")) return "takarazuka";
  throw new SourceParseFailure();
}

function productionTitle(node: ReturnType<typeof parseHtml>): string {
  const text = normalizedText(node);
  // The observed index title block also contains credits. Only the quoted
  // work names belong in an Event title.
  const workNames = [...text.matchAll(/『[^』]+』/gu)].map(([name]) => name);
  return workNames.length > 0 ? workNames.join(" ") : text;
}

function productionGroup(document: ReturnType<typeof parseHtml>): {
  key: string;
  displayName: string;
} {
  const title = descendants(
    document,
    (node) => elementName(node) === "title",
  )[0];
  const troupe =
    title === undefined
      ? null
      : normalizedText(title).match(/^([花月雪星宙])組公演/u)?.[1];
  const slugs: Record<string, string> = {
    花: "hana",
    月: "tsuki",
    雪: "yuki",
    星: "hoshi",
    宙: "sora",
  };
  if (typeof troupe !== "string") throw new SourceParseFailure();
  const slug = slugs[troupe];
  if (slug === undefined) throw new SourceParseFailure();
  return {
    key: `takarazuka-${slug}`,
    displayName: `${troupe}組`,
  };
}

export function parseTakarazukaIndex(
  source: OfficialSourceDefinition,
  html: string,
  options: { strictGeneralSale?: boolean } = {},
): readonly TakarazukaProductionFact[] {
  const document = parseHtml(html);
  const items = descendants(document, (node) => hasClass(node, "item"));
  const candidateItems = items.filter(
    (item) =>
      descendants(item, (node) =>
        /\/sp\/revue\/\d{4}\/[^/]+\/index\.html/u.test(
          attribute(node, "href") ?? "",
        ),
      ).length > 0,
  );
  if (candidateItems.length === 0) throw new SourceParseFailure();
  const facts = candidateItems.flatMap((item): TakarazukaProductionFact[] => {
    const anchor = descendants(item, (node) => {
      const href = attribute(node, "href") ?? "";
      return (
        elementName(node) === "a" &&
        /\/sp\/revue\/\d{4}\/[^/]+\/index\.html/u.test(href)
      );
    })[0];
    if (anchor === undefined) return [];
    const href = attribute(anchor, "href") ?? "";
    const identity = href.match(/\/sp\/revue\/(\d{4})\/([^/]+)\/index\.html/u);
    const year = identity?.[1];
    const workSlug = identity?.[2];
    const titleNode = descendants(item, (node) => hasClass(node, "title"))[0];
    if (year === undefined || workSlug === undefined || titleNode === undefined)
      return [];
    const venueBlocks = descendants(
      item,
      (node) => elementName(node) === "dl",
    ).filter((dl) => {
      const dt = descendants(dl, (node) => elementName(node) === "dt")[0];
      return dt === undefined || normalizedText(dt) !== "主な出演者";
    });
    const venues = venueBlocks.flatMap((dl): TakarazukaVenueFact[] => {
      const dt = descendants(dl, (node) => elementName(node) === "dt")[0];
      const dd = descendants(dl, (node) => elementName(node) === "dd")[0];
      if (dt === undefined || dd === undefined) return [];
      const rawVenue = normalizedText(dt);
      const slug = venueSlug(rawVenue);
      const venue = slug === "tokyo" ? "東京宝塚劇場" : "宝塚大劇場";
      const detail = normalizedText(dd);
      const generalSale = detail.match(
        /一般前売[：:]\s*(\d{4})年(\d{1,2})月(\d{1,2})日/u,
      );
      let generalSaleOn: string | null = null;
      if (generalSale !== null) {
        try {
          generalSaleOn = calendarDate(
            Number(generalSale[1]),
            Number(generalSale[2]),
            Number(generalSale[3]),
          );
        } catch {
          if (options.strictGeneralSale) return [];
        }
      } else if (options.strictGeneralSale && detail.includes("一般前売")) {
        return [];
      }
      try {
        return [
          {
            venue,
            venueSlug: slug,
            ...parseJapaneseDateRange(detail),
            generalSaleOn,
          },
        ];
      } catch {
        return [];
      }
    });
    if (venues.length === 0 || venues.length !== venueBlocks.length) return [];
    return [
      {
        year,
        workSlug,
        title: productionTitle(titleNode),
        canonicalUrl: assertAllowedSourceUrl(
          source,
          new URL(href, source.canonicalUrl).toString(),
        ),
        venues,
      },
    ];
  });
  if (candidateItems.length !== facts.length) throw new SourceParseFailure();
  const eventIdentities = facts.flatMap((production) =>
    production.venues.map(
      (venue) => `${production.year}:${production.workSlug}:${venue.venueSlug}`,
    ),
  );
  if (new Set(eventIdentities).size !== eventIdentities.length)
    throw new SourceParseFailure();
  return facts;
}

export interface TakarazukaOtherIndexResult {
  readonly productions: readonly TakarazukaProductionFact[];
  /** Productions listed with an unrecognized venue; reported, never guessed. */
  readonly held: readonly HeldSourcePage[];
  /**
   * Productions whose index entry yields no readable period at all. A held
   * page needs an official period, so the adapter reads it from the
   * production page instead of dropping the production silently.
   */
  readonly undated: readonly TakarazukaUndatedProduction[];
}

export interface TakarazukaUndatedProduction {
  readonly canonicalUrl: string;
  readonly officialExternalId: string;
  readonly title: string;
}

/**
 * Parse the official "その他の劇場 公演案内" index. Unlike the main-theater
 * index, one unreadable production must not hold the established
 * main-theater Events, so each production is accepted or held on its own:
 * - national-tour blocks (no theater) are skipped explicitly;
 * - a production with an unrecognized venue or an unreadable period is held
 *   as a whole instead of being partially staged;
 * - a production with no readable period anywhere (or no venue block) is
 *   returned as undated so that it is still reported, never dropped.
 */
export function parseTakarazukaOtherIndex(
  source: OfficialSourceDefinition,
  html: string,
): TakarazukaOtherIndexResult {
  const document = parseHtml(html);
  const productionLink = /\/sp\/revue\/(\d{4})\/([^/]+)\/index\.html/u;
  const items = descendants(document, (node) => hasClass(node, "item")).filter(
    (item) =>
      descendants(
        item,
        (node) =>
          elementName(node) === "a" &&
          productionLink.test(attribute(node, "href") ?? ""),
      ).length > 0,
  );
  const productions: TakarazukaProductionFact[] = [];
  const held: HeldSourcePage[] = [];
  const undated: TakarazukaUndatedProduction[] = [];
  const seenUrls = new Set<string>();
  for (const item of items) {
    const anchor = descendants(
      item,
      (node) =>
        elementName(node) === "a" &&
        productionLink.test(attribute(node, "href") ?? ""),
    )[0];
    const href = anchor === undefined ? "" : (attribute(anchor, "href") ?? "");
    const identity = href.match(productionLink);
    const year = identity?.[1];
    const workSlug = identity?.[2];
    const titleNode = descendants(item, (node) => hasClass(node, "title"))[0];
    if (year === undefined || workSlug === undefined || titleNode === undefined)
      continue;
    const canonicalUrl = assertAllowedSourceUrl(
      source,
      new URL(href, source.canonicalUrl).toString(),
    );
    if (seenUrls.has(canonicalUrl)) continue;
    seenUrls.add(canonicalUrl);
    const title = productionTitle(titleNode);
    const venueBlocks = descendants(
      item,
      (node) => elementName(node) === "dl",
    ).filter((dl) => {
      const dt = descendants(dl, (node) => elementName(node) === "dt")[0];
      return dt === undefined || normalizedText(dt) !== "主な出演者";
    });
    const venues: TakarazukaVenueFact[] = [];
    let readable = true;
    let tourOnly = false;
    let heldRange: { startsOn: string; endsOn: string } | null = null;
    for (const dl of venueBlocks) {
      const dt = descendants(dl, (node) => elementName(node) === "dt")[0];
      const dd = descendants(dl, (node) => elementName(node) === "dd")[0];
      if (dt === undefined || dd === undefined) {
        readable = false;
        continue;
      }
      const resolved = resolveExternalVenue(normalizedText(dt));
      if (resolved.kind === "tour") {
        tourOnly = true;
        continue;
      }
      const detail = normalizedText(dd);
      let range: { startsOn: string; endsOn: string } | null = null;
      try {
        range = parseJapaneseDateRange(detail);
      } catch {
        range = null;
      }
      if (range !== null) heldRange ??= range;
      if (resolved.kind === "unknown" || range === null) {
        readable = false;
        continue;
      }
      venues.push({
        venue: resolved.venue,
        venueSlug: resolved.venueSlug,
        ...range,
        generalSaleOn: optionalGeneralSale(detail),
      });
    }
    const slugs = venues.map((venue) => venue.venueSlug);
    if (new Set(slugs).size !== slugs.length) readable = false;
    if (readable && venues.length > 0) {
      productions.push({ year, workSlug, title, canonicalUrl, venues });
      continue;
    }
    // A national tour alone is not an Event identity; that skip is explicit.
    if (readable && tourOnly) continue;
    const officialExternalId = `${year}:${workSlug}`;
    const reportedTitle = title === "" ? officialExternalId : title;
    if (heldRange !== null) {
      held.push({
        canonicalUrl,
        officialExternalId,
        title: reportedTitle,
        ...heldRange,
        reasonCode: "source_parse",
      });
    } else {
      undated.push({ canonicalUrl, officialExternalId, title: reportedTitle });
    }
  }
  return { productions, held, undated };
}

/**
 * The first official period printed in a venue block of a production page.
 * Used only to give an otherwise undated held production its official
 * period; it never stages an Event.
 */
function detailPagePeriod(
  detailDocument: ReturnType<typeof parseHtml>,
): { startsOn: string; endsOn: string } | null {
  for (const block of descendants(
    detailDocument,
    (node) => elementName(node) === "dl" && hasClass(node, "revueInfo"),
  )) {
    const dd = descendants(block, (node) => elementName(node) === "dd")[0];
    if (dd === undefined) continue;
    try {
      return parseJapaneseDateRange(normalizedText(dd));
    } catch {
      continue;
    }
  }
  return null;
}

function optionalGeneralSale(detail: string): string | null {
  const generalSale = detail.match(
    /一般前売[：:]\s*(\d{4})年(\d{1,2})月(\d{1,2})日/u,
  );
  if (generalSale === null) return null;
  try {
    return calendarDate(
      Number(generalSale[1]),
      Number(generalSale[2]),
      Number(generalSale[3]),
    );
  } catch {
    return null;
  }
}

function scheduleVenueSlug(href: string): string | null {
  if (/schedule_tokyo\.html/u.test(href)) return "tokyo";
  if (/schedule_takarazuka\.html/u.test(href)) return "takarazuka";
  if (/schedule\.html/u.test(href)) return "single";
  return null;
}

function otherIndexUrl(
  source: OfficialSourceDefinition,
  html: string,
  indexUrl: string,
): string | null {
  // The observed main index links the "その他の劇場" tab. Following that link
  // (rather than assuming it) keeps the established main-theater contract
  // unchanged for a page that does not publish the tab.
  for (const anchor of descendants(
    parseHtml(html),
    (node) => elementName(node) === "a",
  )) {
    const href = attribute(anchor, "href");
    if (href === null || !URL.canParse(href, indexUrl)) continue;
    const url = new URL(href, indexUrl);
    if (url.origin !== new URL(indexUrl).origin) continue;
    if (url.pathname !== OTHER_INDEX_PATH) continue;
    url.hash = "";
    url.search = "";
    return assertAllowedSourceUrl(source, url.toString());
  }
  return null;
}

/**
 * Find the single day-schedule link inside the venue's own accordion block on
 * an external-venue production page. Official file names are not unique per
 * venue (both Umeda halls use schedule_umegei.html), so the block heading, not
 * the file name, binds a link to a venue. A block whose period has no
 * schedule link and no "公演日程を見る" text is unpublished; anything else that
 * does not yield exactly one link is unreadable.
 */
function externalSchedule(
  source: OfficialSourceDefinition,
  detailDocument: ReturnType<typeof parseHtml>,
  detailUrl: string,
  venue: TakarazukaVenueFact,
):
  | { readonly kind: "published"; readonly url: string }
  | { readonly kind: "unpublished" }
  | { readonly kind: "unreadable" } {
  const blocks = descendants(
    detailDocument,
    (node) =>
      elementName(node) === "dl" &&
      hasClass(node, "revueInfo") &&
      hasClass(node, "accordion"),
  ).filter((block) => {
    const heading = descendants(block, (node) => elementName(node) === "dt")[0];
    if (heading === undefined) return false;
    const resolved = resolveExternalVenue(normalizedText(heading));
    return resolved.kind === "venue" && resolved.venueSlug === venue.venueSlug;
  });
  const [block] = blocks;
  if (blocks.length !== 1 || block === undefined) return { kind: "unreadable" };
  const productionPath = new URL(detailUrl).pathname.replace(
    /index\.html$/u,
    "",
  );
  const urls = new Set<string>();
  for (const link of descendants(block, (node) => elementName(node) === "a")) {
    const href = attribute(link, "href") ?? "";
    if (!/(?:^|\/)schedule(?:_[a-z0-9-]+)?\.html$/u.test(href)) continue;
    let url: URL;
    try {
      url = new URL(
        assertAllowedSourceUrl(source, new URL(href, detailUrl).toString()),
      );
    } catch {
      return { kind: "unreadable" };
    }
    if (!url.pathname.startsWith(productionPath)) return { kind: "unreadable" };
    urls.add(url.toString());
  }
  const [url] = urls;
  if (urls.size === 1 && url !== undefined) return { kind: "published", url };
  if (urls.size === 0 && !normalizedText(block).includes("公演日程を見る"))
    return { kind: "unpublished" };
  return { kind: "unreadable" };
}

function assertNoPublishedDaySchedule(
  document: ReturnType<typeof parseHtml>,
  venue: TakarazukaVenueFact,
): void {
  const blocks = descendants(
    document,
    (node) =>
      elementName(node) === "dl" &&
      hasClass(node, "revueInfo") &&
      hasClass(node, "accordion"),
  ).filter((block) => {
    const heading = descendants(block, (node) => elementName(node) === "dt")[0];
    return (
      heading !== undefined &&
      venueSlug(normalizedText(heading)) === venue.venueSlug
    );
  });
  if (blocks.length !== 1) throw new SourceParseFailure();
  const block = blocks[0];
  if (block === undefined) throw new SourceParseFailure();
  const text = normalizedText(block);
  if (
    !text.includes("公演期間") ||
    !text.includes("一般前売") ||
    text.includes("公演日程を見る")
  )
    throw new SourceParseFailure();
  const range = parseJapaneseDateRange(text);
  if (range.startsOn !== venue.startsOn || range.endsOn !== venue.endsOn)
    throw new SourceParseFailure();
}

export function createTakarazukaRevueAdapter(
  fetcher: OfficialHtmlFetcher = fetchOfficialHtml,
): OfficialSourceAdapter {
  return {
    async acquire(
      source,
      reportHeldPage,
    ): Promise<readonly EventAcquisitionDraft[]> {
      let requests = 0;
      const fetchBounded: OfficialHtmlFetcher = async (definition, url) => {
        requests += 1;
        if (requests > MAX_REQUESTS)
          throw new SourceParseFailure(url, "request_limit");
        return fetcher(definition, url);
      };
      const index = await fetchBounded(source, source.canonicalUrl);
      const productions = withSourceParsePage(index.url, () =>
        parseTakarazukaIndex(source, index.body),
      );
      const drafts: EventAcquisitionDraft[] = [];
      for (const production of productions) {
        const detail = await fetchBounded(source, production.canonicalUrl);
        const detailDocument = withSourceParsePage(detail.url, () =>
          parseHtml(detail.body),
        );
        const group = withSourceParsePage(detail.url, () =>
          productionGroup(detailDocument),
        );
        const scheduleLinks = descendants(detailDocument, (node) => {
          const href = attribute(node, "href") ?? "";
          return (
            elementName(node) === "a" &&
            /schedule(?:_[a-z-]+)?\.html/u.test(href)
          );
        });
        const seenScheduleUrls = new Set<string>();
        const stagedVenues = new Set<string>();
        for (const link of scheduleLinks) {
          const href = attribute(link, "href") ?? "";
          const linkVenueSlug = withSourceParsePage(detail.url, () =>
            scheduleVenueSlug(href),
          );
          const venue =
            linkVenueSlug === "single" && production.venues.length === 1
              ? production.venues[0]
              : production.venues.find(
                  (candidate) => candidate.venueSlug === linkVenueSlug,
                );
          if (venue === undefined) throw new SourceParseFailure(detail.url);
          const scheduleUrl = assertAllowedSourceUrl(
            source,
            new URL(href, detail.url).toString(),
          );
          if (seenScheduleUrls.has(scheduleUrl)) continue;
          seenScheduleUrls.add(scheduleUrl);
          if (stagedVenues.has(venue.venueSlug))
            throw new SourceParseFailure(detail.url);
          const schedule = await fetchBounded(source, scheduleUrl);
          stagedVenues.add(venue.venueSlug);
          drafts.push({
            candidateKind: "event",
            canonicalUrl: schedule.url,
            officialExternalId: `${production.year}:${production.workSlug}:${venue.venueSlug}`,
            observedAt: schedule.observedAt,
            contentHash: hashOfficialDocuments([index, detail, schedule]),
            etag: schedule.etag,
            lastModified: schedule.lastModified,
            evidenceLocator: { sectionLabel: venue.venue },
            proposal: {
              sourceKey: `takarazuka:${production.year}:${production.workSlug}:${venue.venueSlug}`,
              title: production.title,
              genre: "takarazuka",
              groups: [group],
              venue: venue.venue,
              sourceUrl: schedule.url,
              startsOn: venue.startsOn,
              endsOn: venue.endsOn,
              occurrences: [
                ...withSourceParsePage(schedule.url, () =>
                  parseTakarazukaSchedule(
                    schedule.body,
                    venue.startsOn,
                    venue.endsOn,
                  ),
                ),
              ],
            },
          });
        }
        for (const venue of production.venues) {
          if (stagedVenues.has(venue.venueSlug)) continue;
          withSourceParsePage(detail.url, () =>
            assertNoPublishedDaySchedule(detailDocument, venue),
          );
          drafts.push({
            candidateKind: "event",
            canonicalUrl: detail.url,
            officialExternalId: `${production.year}:${production.workSlug}:${venue.venueSlug}`,
            observedAt: detail.observedAt,
            contentHash: hashOfficialDocuments([index, detail]),
            etag: detail.etag,
            lastModified: detail.lastModified,
            evidenceLocator: { sectionLabel: venue.venue },
            proposal: {
              sourceKey: `takarazuka:${production.year}:${production.workSlug}:${venue.venueSlug}`,
              title: production.title,
              genre: "takarazuka",
              groups: [group],
              venue: venue.venue,
              sourceUrl: detail.url,
              startsOn: venue.startsOn,
              endsOn: venue.endsOn,
              occurrences: [],
            },
          });
        }
      }
      const otherUrl = otherIndexUrl(source, index.body, index.url);
      if (otherUrl === null) return drafts;
      return [
        ...drafts,
        ...(await acquireOtherVenues(source, fetcher, otherUrl, {
          identities: new Set(drafts.map((draft) => draft.officialExternalId)),
          productionUrls: new Set(
            productions.map((production) => production.canonicalUrl),
          ),
          reportHeldPage,
        })),
      ];
    },
  };
}

async function acquireOtherVenues(
  source: OfficialSourceDefinition,
  fetcher: OfficialHtmlFetcher,
  otherUrl: string,
  main: {
    readonly identities: ReadonlySet<string | null | undefined>;
    readonly productionUrls: ReadonlySet<string>;
    readonly reportHeldPage: ((page: HeldSourcePage) => void) | undefined;
  },
): Promise<readonly EventAcquisitionDraft[]> {
  let requests = 0;
  const fetchBounded: OfficialHtmlFetcher = async (definition, url) => {
    requests += 1;
    if (requests > MAX_OTHER_REQUESTS)
      throw new SourceParseFailure(url, "request_limit");
    return fetcher(definition, url);
  };
  // An unavailable external page (404, timeout, ...) is a fact about that
  // page only. It must never discard the already parsed main-theater drafts,
  // because no candidate of the run is stored unless acquire() completes.
  // The request bound stays fail-closed (SourceParseFailure propagates).
  const fetchOptional = async (url: string) => {
    try {
      return await fetchBounded(source, url);
    } catch (error) {
      if (!(error instanceof SourceFetchFailure)) throw error;
      console.warn("Official Takarazuka other-theaters page unavailable", {
        sourceId: source.id,
        canonicalUrl: url,
      });
      return null;
    }
  };
  const index = await fetchOptional(otherUrl);
  if (index === null) return [];
  const { productions, held, undated } = parseTakarazukaOtherIndex(
    source,
    index.body,
  );
  for (const page of held) {
    if (!main.productionUrls.has(page.canonicalUrl))
      main.reportHeldPage?.(page);
  }
  for (const production of undated) {
    if (main.productionUrls.has(production.canonicalUrl)) continue;
    // A held page needs an official period; take it from the production page.
    const detail = await fetchOptional(production.canonicalUrl);
    let period: { startsOn: string; endsOn: string } | null = null;
    if (detail !== null) {
      try {
        period = detailPagePeriod(parseHtml(detail.body));
      } catch (error) {
        if (!(error instanceof SourceParseFailure)) throw error;
      }
    }
    if (period !== null) {
      main.reportHeldPage?.({
        ...production,
        ...period,
        reasonCode: "source_parse",
      });
    } else {
      // No official period exists to store a held page with; say so instead
      // of dropping the production silently.
      console.warn("Official Takarazuka production has no readable period", {
        sourceId: source.id,
        canonicalUrl: production.canonicalUrl,
        officialExternalId: production.officialExternalId,
      });
    }
  }
  const drafts: EventAcquisitionDraft[] = [];
  for (const production of productions) {
    // A production already staged from the main index keeps that contract.
    if (main.productionUrls.has(production.canonicalUrl)) continue;
    const venues = production.venues.filter(
      (venue) =>
        !main.identities.has(
          `${production.year}:${production.workSlug}:${venue.venueSlug}`,
        ),
    );
    if (venues.length === 0) continue;
    const holdProduction = (canonicalUrl: string) => {
      const [first] = venues;
      if (first !== undefined)
        main.reportHeldPage?.({
          canonicalUrl,
          officialExternalId: `${production.year}:${production.workSlug}`,
          title: production.title,
          startsOn: first.startsOn,
          endsOn: first.endsOn,
          reasonCode: "source_parse",
        });
    };
    const detail = await fetchOptional(production.canonicalUrl);
    // Without the production page the troupe is unknown, so no Event can be
    // staged; the index period is still official, so the production is held.
    if (detail === null) {
      holdProduction(production.canonicalUrl);
      continue;
    }
    let detailDocument: ReturnType<typeof parseHtml>;
    let group: { key: string; displayName: string };
    try {
      detailDocument = parseHtml(detail.body);
      group = productionGroup(detailDocument);
    } catch (error) {
      if (!(error instanceof SourceParseFailure)) throw error;
      holdProduction(detail.url);
      continue;
    }
    const usedScheduleUrls = new Set<string>();
    for (const venue of venues) {
      const externalId = `${production.year}:${production.workSlug}:${venue.venueSlug}`;
      const proposal = {
        sourceKey: `takarazuka:${externalId}`,
        title: production.title,
        genre: "takarazuka",
        groups: [group],
        venue: venue.venue,
        startsOn: venue.startsOn,
        endsOn: venue.endsOn,
      };
      const published = externalSchedule(
        source,
        detailDocument,
        detail.url,
        venue,
      );
      if (
        published.kind === "published" &&
        !usedScheduleUrls.has(published.url)
      ) {
        usedScheduleUrls.add(published.url);
        // An unavailable schedule page is handled like an unreadable one.
        const schedule = await fetchOptional(published.url);
        let occurrences: ReturnType<typeof parseTakarazukaSchedule> | null =
          null;
        if (schedule !== null) {
          try {
            occurrences = parseTakarazukaSchedule(
              schedule.body,
              venue.startsOn,
              venue.endsOn,
            );
          } catch (error) {
            if (!(error instanceof SourceParseFailure)) throw error;
          }
        }
        if (schedule !== null && occurrences !== null) {
          drafts.push({
            candidateKind: "event",
            canonicalUrl: schedule.url,
            officialExternalId: externalId,
            observedAt: schedule.observedAt,
            contentHash: hashOfficialDocuments([index, detail, schedule]),
            etag: schedule.etag,
            lastModified: schedule.lastModified,
            evidenceLocator: { sectionLabel: venue.venue },
            proposal: {
              ...proposal,
              sourceUrl: schedule.url,
              occurrences: [...occurrences],
            },
          });
          continue;
        }
      }
      // No single readable day schedule: the official period and venue are
      // still verified facts, so stage the Event without occurrences and say
      // so instead of failing the established main-theater import. A
      // schedule that is simply not published yet needs no memo.
      drafts.push({
        candidateKind: "event",
        canonicalUrl: detail.url,
        officialExternalId: externalId,
        observedAt: detail.observedAt,
        contentHash: hashOfficialDocuments([index, detail]),
        etag: detail.etag,
        lastModified: detail.lastModified,
        evidenceLocator: { sectionLabel: venue.venue },
        proposal: {
          ...proposal,
          ...(published.kind === "unpublished"
            ? {}
            : { memo: UNREAD_SCHEDULE_MEMO }),
          sourceUrl: detail.url,
          occurrences: [],
        },
      });
    }
  }
  return drafts;
}
