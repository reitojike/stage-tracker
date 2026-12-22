import { createHash } from "node:crypto";
import { tokyoCalendarDateSchema } from "@stage-tracker/domain";
import {
  ProviderUnavailableFailure,
  SourceParseFailure,
  withSourceParsePage,
  type OfficialSourceAdapter,
  type TicketOpportunityAcquisitionDraft,
} from "../acquisition";
import {
  attribute,
  descendants,
  elementName,
  hasClass,
  normalizedText,
  parseHtml,
  textContent,
  type HtmlNode,
} from "./html";
import { fetchOfficialHtml, type OfficialHtmlFetcher } from "./http";
import {
  assertAllowedSourceUrl,
  type OfficialSourceDefinition,
} from "../source-registry";
import { calendarDate } from "./japanese-date";

interface Listing {
  heading: string;
  status: string;
  notes: string[];
  detailHref: string | null;
  // Populated only after matching the linked detail to this listing.
  published?: {
    title: string;
    venue: string;
    startsOn: string;
    endsOn: string;
    deadlineYear: number;
  };
}

type Slot = "label" | "heading" | "note" | "list" | "invalid" | "other";

// Labels shown beside the reception status. Anything else is unknown markup.
const ROW_LABELS = new Set(["貸切公演"]);
// Notes are free text (credits change per production) but must not carry a
// second heading or any reception/deadline wording that could compete with
// the status label.
const STATUS_WORDING = /■|受付|締切|エントリー/u;

function isRow(node: HtmlNode) {
  return elementName(node) === "article" && hasClass(node, "eventItem");
}

/** Visible text nodes below `node`, skipping script/style/template bodies. */
function visibleText(
  node: HtmlNode,
  slot: (element: HtmlNode, inherited: Slot) => Slot | "skip",
  inherited: Slot = "other",
  out: { slot: Slot; text: string }[] = [],
) {
  const name = elementName(node);
  if (name === "script" || name === "style" || name === "template") return out;
  if (node.nodeName === "#text") {
    const text = normalizedText(node);
    if (text) out.push({ slot: inherited, text });
    return out;
  }
  const own = name ? slot(node, inherited) : inherited;
  if (own === "skip") return out;
  if ("childNodes" in node)
    for (const child of node.childNodes) visibleText(child, slot, own, out);
  return out;
}

function count(texts: { text: string }[], pattern: RegExp) {
  return texts.reduce(
    (total, { text }) => total + (text.match(pattern)?.length ?? 0),
    0,
  );
}

function readRow(item: HtmlNode): Listing {
  const links = descendants(item, (node) => elementName(node) === "a");
  const labelLists = descendants(item, (node) => elementName(node) === "ul");
  const headingNodes = descendants(item, (node) => elementName(node) === "h3");
  const labelList = labelLists[0];
  if (
    links.length > 1 ||
    labelLists.length !== 1 ||
    !labelList ||
    !hasClass(labelList, "iconList") ||
    headingNodes.length !== 1
  )
    throw new SourceParseFailure();
  // Every visible line of a row must sit in a known slot: a status/label
  // badge (`ul.iconList > li`), the single `h3` heading, or a `p` note.
  const texts = visibleText(item, (element, inherited) => {
    const name = elementName(element);
    if (name === "ul") return inherited === "other" ? "list" : "invalid";
    if (name === "li") return inherited === "list" ? "label" : "invalid";
    if (name === "h3") return inherited === "other" ? "heading" : "invalid";
    if (name === "p") return inherited === "other" ? "note" : "invalid";
    return inherited;
  });
  if (
    texts.some(
      ({ slot }) => slot === "other" || slot === "list" || slot === "invalid",
    )
  )
    throw new SourceParseFailure();
  const labels = texts.filter(({ slot }) => slot === "label");
  const headings = texts.filter(({ slot }) => slot === "heading");
  const notes = texts
    .filter(({ slot }) => slot === "note")
    .map(({ text }) => text);
  const statuses = labels.filter(({ text }) => text.includes("受付"));
  const heading = headings[0]?.text;
  const status = statuses[0]?.text;
  if (
    headings.length !== 1 ||
    !heading ||
    !heading.startsWith("■") ||
    (heading.match(/■/gu) ?? []).length !== 1 ||
    heading.includes("受付") ||
    statuses.length !== 1 ||
    !status ||
    (status.match(/受付/gu) ?? []).length !== 1 ||
    status.includes("■") ||
    labels.some(({ text }) => text !== status && !ROW_LABELS.has(text)) ||
    notes.some((note) => STATUS_WORDING.test(note))
  )
    throw new SourceParseFailure();
  return {
    heading,
    status,
    notes: [
      ...labels.map(({ text }) => text).filter((text) => text !== status),
      ...notes,
    ],
    detailHref: links[0] ? attribute(links[0], "href") : null,
  };
}

/**
 * Reads the listing from the whole category page.
 *
 * Row evidence (Internet Archive snapshot of 2026-07-13, see the test fixture
 * `__fixtures__/vpass-east-20260713/`): the page has exactly one `<main>`, and
 * every offer is an `article.eventItem` inside it holding one link, one
 * `ul.iconList` of badges (one of which is the reception status), one `h3`
 * heading starting with "■", and `p` notes. Header, navigation, banners,
 * breadcrumb and footer are outside `<main>` and are not listing rows, so
 * their `li` elements are ignored. In exchange the page must not show a "■"
 * heading or an `article` anywhere outside those rows, and `<main>` may hold
 * nothing but the rows and an optional single "もっと見る" control.
 */
export function readVpassListing(html: string) {
  const document = parseHtml(html);
  const mains = descendants(document, (node) => elementName(node) === "main");
  const main = mains[0];
  if (mains.length !== 1 || !main) throw new SourceParseFailure();
  const items = descendants(main, isRow);
  if (
    !items.length ||
    descendants(document, (node) => elementName(node) === "article").length !==
      items.length ||
    items.some((item) => descendants(item, isRow).length !== 1)
  )
    throw new SourceParseFailure();
  const rows = items.map(readRow);

  const outsideMain = visibleText(document, (element, inherited) =>
    element === main ? "skip" : inherited,
  );
  const inMain = visibleText(main, () => "other");
  const besideRows = visibleText(main, (element, inherited) =>
    isRow(element) ? "skip" : inherited,
  ).map(({ text }) => text);
  if (
    count(outsideMain, /■/gu) !== 0 ||
    count(inMain, /■/gu) !== items.length ||
    count(inMain, /受付/gu) !== items.length
  )
    throw new SourceParseFailure();
  // Only the continuation control may occur beside the listing rows.
  const moreCount = count(inMain, /もっと見る/gu);
  if (
    moreCount > 1 ||
    besideRows.join("") !== (moreCount === 1 ? "もっと見る" : "")
  )
    throw new SourceParseFailure();
  // The live control is a script-driven `div` without a URL that only reveals
  // rows already present in this HTML; only an `a` with an `href` yields a
  // continuation the adapter follows (`nextHref` is null otherwise).
  const more = descendants(
    main,
    (node) =>
      elementName(node) === "a" && normalizedText(node) === "もっと見る",
  );
  return {
    rows,
    hasMore: moreCount === 1,
    nextHref: more[0] ? attribute(more[0], "href") : null,
  };
}

const MAX_LIST_PAGES = 10;
const MAX_DETAILS = 25;

function allowedLink(
  source: OfficialSourceDefinition,
  base: string,
  href: string | null,
) {
  if (!href || /[\s#\\]/u.test(href)) throw new SourceParseFailure();
  try {
    return assertAllowedSourceUrl(source, new URL(href, base).href);
  } catch {
    throw new SourceParseFailure();
  }
}

function only(nodes: HtmlNode[]) {
  const [node] = nodes;
  if (nodes.length !== 1 || !node) throw new SourceParseFailure();
  return node;
}

function childElements(node: HtmlNode) {
  return "childNodes" in node
    ? node.childNodes.filter((child) => elementName(child) !== null)
    : [];
}

const WEEKDAYS = "日月火水木金土";
// Visible period of the detail page, e.g. "11/22(日)～12/2(水)" (archived
// 2026-06-12) or "2027/4/14(水)～4/25(日)" (live, 2026-12-22), where only the
// start may carry a four-digit year. A shown year must equal the calendar
// year; other forms (a year on the end date, on both dates) are not accepted.
const VISIBLE_PERIOD =
  /^(?:(\d{4})\/)?(\d{1,2})\/(\d{1,2})\(([日月火水木金土])\)～(\d{1,2})\/(\d{1,2})\(([日月火水木金土])\)$/u;
const REGION = /^\[[^[\]]+\]$/u;

/** A visible month/day dated in `year`, checked against its weekday. */
function datedOn(year: number, month: string, day: string, weekday: string) {
  const date = calendarDate(year, Number(month), Number(day));
  if (
    !tokyoCalendarDateSchema.safeParse(date).success ||
    WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()] !== weekday
  )
    throw new SourceParseFailure();
  return date;
}

/** The single `th` labelled `label` inside `scope`, paired with one `td`. */
function tableCell(scope: HtmlNode, label: string) {
  const header = only(
    descendants(
      scope,
      (node) => elementName(node) === "th" && normalizedText(node) === label,
    ),
  );
  const row = "parentNode" in header ? header.parentNode : null;
  const cells = row ? childElements(row) : [];
  const cell = cells[1];
  if (
    !row ||
    elementName(row) !== "tr" ||
    cells.length !== 2 ||
    cells[0] !== header ||
    !cell ||
    elementName(cell) !== "td"
  )
    throw new SourceParseFailure();
  return cell;
}

/**
 * Reads title, venue and period from the whole detail page.
 *
 * Evidence (Internet Archive snapshot of 2026-06-12, see the test fixture
 * `__fixtures__/vpass-east-20260612/`): the page has exactly one `<main>`
 * holding the offer. Its single `h3.eventTitle` repeats the listing heading:
 * `span` lines (one of them the "[東京]" region, others optional prefixes)
 * and one bare text line, the title. One `ul.iconList` holds the same kind
 * of badges as the listing (one reception status). The venue is the `td`
 * beside the single `th` "会場" of the event table. `#schedule` holds the
 * visible period "M/D(曜)～M/D(曜)" in the `li` after "公演期間" (the live
 * page of 2026-12-22 prefixes the start with "YYYY/") and one calendar
 * `script` whose `initialDate` and event `start` dates carry the year; the
 * visible year (if shown), month, day and weekday must agree with those dates.
 * Performance times in the calendar are not read. Header, navigation and
 * footer are ignored.
 */
export function readVpassDetail(
  html: string,
  row: Pick<Listing, "heading" | "status">,
) {
  const document = parseHtml(html);
  const main = only(
    descendants(document, (node) => elementName(node) === "main"),
  );

  const isTitle = (node: HtmlNode) =>
    elementName(node) === "h3" && hasClass(node, "eventTitle");
  const titleNode = only(descendants(document, isTitle));
  if (!descendants(main, isTitle).length) throw new SourceParseFailure();
  const titleTexts = visibleText(titleNode, (element, inherited) => {
    if (element === titleNode) return "heading";
    const name = elementName(element);
    if (name === "br") return inherited;
    if (name === "span") return inherited === "heading" ? "label" : "invalid";
    return "invalid";
  });
  if (titleTexts.some(({ slot }) => slot === "invalid"))
    throw new SourceParseFailure();
  const titleLines = titleTexts.filter(({ slot }) => slot === "heading");
  const spanLines = titleTexts
    .filter(({ slot }) => slot === "label")
    .map(({ text }) => text);
  const regions = spanLines.filter((text) => REGION.test(text));
  const title = titleLines[0]?.text;
  const region = regions[0];
  if (
    titleLines.length !== 1 ||
    !title ||
    title.includes("■") ||
    regions.length !== 1 ||
    !region ||
    !row.heading.endsWith(` ${region}`) ||
    spanLines.some((text) => !row.heading.includes(text))
  )
    throw new SourceParseFailure();

  // Badges follow the listing shape: one reception status plus known labels.
  // The deadline itself is taken from the listing row, as before.
  const badges = visibleText(
    only(
      descendants(
        main,
        (node) => elementName(node) === "ul" && hasClass(node, "iconList"),
      ),
    ),
    (element, inherited) => {
      const name = elementName(element);
      if (name === "ul") return "list";
      return name === "li" && inherited === "list" ? "label" : "invalid";
    },
  );
  const statuses = badges.filter(({ text }) => text.includes("受付"));
  const status = statuses[0]?.text;
  if (
    badges.some(({ slot }) => slot !== "label") ||
    statuses.length !== 1 ||
    !status ||
    (status.match(/受付/gu) ?? []).length !== 1 ||
    badges.some(({ text }) => text !== status && !ROW_LABELS.has(text))
  )
    throw new SourceParseFailure();

  const venueLines = visibleText(tableCell(main, "会場"), () => "other");
  const venue = venueLines[0]?.text;
  if (venueLines.length !== 1 || !venue) throw new SourceParseFailure();

  const isSchedule = (node: HtmlNode) => attribute(node, "id") === "schedule";
  const schedule = only(descendants(document, isSchedule));
  if (!descendants(main, isSchedule).length) throw new SourceParseFailure();
  const periodLabel = only(
    descendants(
      schedule,
      (node) =>
        elementName(node) === "li" && normalizedText(node) === "公演期間",
    ),
  );
  const periodList =
    "parentNode" in periodLabel ? periodLabel.parentNode : null;
  const periodItems = periodList ? childElements(periodList) : [];
  const periodValue = periodItems[1];
  const visible = VISIBLE_PERIOD.exec(
    periodValue ? normalizedText(periodValue) : "",
  );
  if (
    !periodList ||
    elementName(periodList) !== "ul" ||
    periodItems.length !== 2 ||
    periodItems[0] !== periodLabel ||
    !periodValue ||
    elementName(periodValue) !== "li" ||
    !visible
  )
    throw new SourceParseFailure();
  const [
    ,
    shownYear,
    startMonth,
    startDay,
    startWeekday,
    endMonth,
    endDay,
    endWeekday,
  ] = visible;
  if (
    !startMonth ||
    !startDay ||
    !startWeekday ||
    !endMonth ||
    !endDay ||
    !endWeekday
  )
    throw new SourceParseFailure();
  // The calendar data of the same `#schedule` always carries the year; a year
  // shown on the visible start must agree with it.
  const calendar = textContent(
    only(descendants(schedule, (node) => elementName(node) === "script")),
  );
  const initialDates = [...calendar.matchAll(/initialDate\s*:\s*"([^"]*)"/gu)];
  const eventDates = [...calendar.matchAll(/"start"\s*:\s*"([^"]*)"/gu)].map(
    (match) => match[1] ?? "",
  );
  const initialDate = initialDates[0]?.[1] ?? "";
  if (
    initialDates.length !== 1 ||
    !/^\d{4}-\d{2}-\d{2}$/u.test(initialDate) ||
    !eventDates.length ||
    (calendar.match(/"start"/gu) ?? []).length !== eventDates.length ||
    eventDates.some(
      (date) =>
        !/^\d{4}-\d{2}-\d{2}$/u.test(date) ||
        !tokyoCalendarDateSchema.safeParse(date).success,
    )
  )
    throw new SourceParseFailure();
  const startYear = Number(initialDate.slice(0, 4));
  if (shownYear !== undefined && Number(shownYear) !== startYear)
    throw new SourceParseFailure();
  const startsOn = datedOn(startYear, startMonth, startDay, startWeekday);
  const endsOn = datedOn(
    Number(endMonth) * 100 + Number(endDay) >=
      Number(startMonth) * 100 + Number(startDay)
      ? startYear
      : startYear + 1,
    endMonth,
    endDay,
    endWeekday,
  );
  const sortedEvents = [...eventDates].sort();
  if (
    initialDate !== startsOn ||
    sortedEvents[0] !== startsOn ||
    sortedEvents[sortedEvents.length - 1] !== endsOn
  )
    throw new SourceParseFailure();

  const deadline = /^エントリー受付中：(\d{2})月(\d{2})日まで$/u.exec(
    row.status,
  );
  if (
    !row.heading.includes(title) ||
    !row.heading.includes(venue) ||
    !tokyoCalendarDateSchema.safeParse(startsOn).success ||
    !tokyoCalendarDateSchema.safeParse(endsOn).success ||
    startsOn > endsOn ||
    !deadline
  )
    throw new SourceParseFailure();
  const year = Number(startsOn.slice(0, 4));
  // Clamp the anniversary of a leap day to the previous February's last day.
  const lower =
    String(year - 1) +
    (startsOn.endsWith("-02-29") ? "-02-28" : startsOn.slice(4));
  const endYear = Number(endsOn.slice(0, 4));
  let deadlineYear: number | undefined;
  for (let y = year - 1; y <= endYear; y++) {
    const date = `${y}-${deadline[1]}-${deadline[2]}`;
    if (
      tokyoCalendarDateSchema.safeParse(date).success &&
      date >= lower &&
      date <= endsOn
    ) {
      if (deadlineYear !== undefined) throw new SourceParseFailure();
      deadlineYear = y;
    }
  }
  if (deadlineYear === undefined) throw new SourceParseFailure();
  return { title, venue, startsOn, endsOn, deadlineYear };
}

type VpassFailureStage = "listing" | "row" | "continuation" | "detail";

/**
 * Minimal production diagnostic for parse failures (Issue 1153).
 *
 * A parse failure is only reachable after the shared fetcher accepted the
 * response, i.e. a 2xx status (after allowed redirects) with a `text/html`
 * Content-Type; anything else is a `SourceFetchFailure`. The log adds what the
 * run record cannot show: which step rejected the page, its size and hash, and
 * how many listing rows the parser saw. It never logs the body or any URL; the
 * page locator reaches the run record and shadow-execution's log only through
 * `safeFailureUrl`, which admits just the registry's listing/detail shapes
 * (Issue 1186).
 */
function diagnoseParseFailure<T>(
  source: OfficialSourceDefinition,
  page: Awaited<ReturnType<OfficialHtmlFetcher>>,
  ordinal: number,
  stage: () => VpassFailureStage,
  parse: () => T,
): T {
  try {
    return parse();
  } catch (error) {
    if (error instanceof SourceParseFailure) {
      let mains = -1;
      let articles = -1;
      let rows = -1;
      try {
        const document = parseHtml(page.body);
        mains = descendants(
          document,
          (node) => elementName(node) === "main",
        ).length;
        articles = descendants(
          document,
          (node) => elementName(node) === "article",
        ).length;
        rows = descendants(document, isRow).length;
      } catch {
        // Keep the counts unknown; the original failure is what matters.
      }
      console.error("Vpass page could not be read", {
        sourceId: source.id,
        stage: stage(),
        ordinal,
        reason: error.reason,
        bytes: new TextEncoder().encode(page.body).byteLength,
        contentHash: page.contentHash,
        mains,
        articles,
        rows,
      });
    }
    throw error;
  }
}

const prefectures = new Set(
  "北海道 青森 岩手 宮城 秋田 山形 福島 茨城 栃木 群馬 埼玉 千葉 東京 神奈川 新潟 富山 石川 福井 山梨 長野 岐阜 静岡 愛知 三重 滋賀 京都 大阪 兵庫 奈良 和歌山 鳥取 島根 岡山 広島 山口 徳島 香川 愛媛 高知 福岡 佐賀 長崎 熊本 大分 宮崎 鹿児島 沖縄".split(
    " ",
  ),
);

function validateHeading(heading: string) {
  const match = /^■([^■[\]]+) \[([^■[\]]+)\]$/u.exec(heading);
  if (!match?.[1]?.trim() || !prefectures.has(match[2] ?? ""))
    throw new SourceParseFailure();
}

async function loadListing(
  source: OfficialSourceDefinition,
  fetcher: OfficialHtmlFetcher,
): Promise<{
  document: Awaited<ReturnType<OfficialHtmlFetcher>>;
  rows: Listing[];
  hasMore: boolean;
}> {
  const first = await fetcher(
    source,
    assertAllowedSourceUrl(source, source.canonicalUrl),
  );
  let page = first;
  const visited = new Set<string>();
  const rows: Listing[] = [];
  const hash = createHash("sha256");

  while (true) {
    visited.add(page.url);
    hash.update(page.contentHash);
    const current = page;
    let stage: VpassFailureStage = "listing";
    const next = withSourceParsePage(current.url, () =>
      diagnoseParseFailure(
        source,
        current,
        visited.size,
        () => stage,
        () => {
          const listing = readVpassListing(current.body);
          stage = "row";
          for (const row of listing.rows) {
            validateHeading(row.heading);

            if (row.status !== "受付終了") {
              if (!/^エントリー受付中：\d{2}月\d{2}日まで$/u.test(row.status))
                throw new SourceParseFailure();
              row.detailHref = allowedLink(source, current.url, row.detailHref);
            } else if (row.detailHref) {
              // Closed rows are never fetched, so their detail link is not
              // checked against the allowed scope (decision on PR #1155,
              // 論点B): the live page links closed rows to paths such as
              // "/272337/" outside `allowedPathPrefixes`, and rejecting
              // them would fail the whole page. Resolve the href only to
              // the absolute form used by the duplicate-row check below,
              // without any scope validation; an unresolvable href is
              // kept as-is and likewise never fetched.
              try {
                row.detailHref = new URL(row.detailHref, current.url).href;
              } catch {
                // Keep the raw href; it is never requested.
              }
            }
            rows.push(row);
          }
          // A "もっと見る" control without a URL is display-only: the live
          // control only reveals rows already in this HTML and fetches
          // nothing (observed in a browser on 2026-12-21), so the page is
          // complete and has no continuation (decision of 2026-12-22, 論点C).
          // Only a control with an `href` is followed.
          if (!listing.hasMore || listing.nextHref === null) return null;
          stage = "continuation";
          const url = allowedLink(source, current.url, listing.nextHref);
          if (visited.size >= MAX_LIST_PAGES)
            throw new SourceParseFailure(current.url, "request_limit");
          if (visited.has(url)) throw new SourceParseFailure();
          return url;
        },
      ),
    );
    if (!next) break;
    page = await fetcher(source, next);
    if (visited.has(page.url)) throw new SourceParseFailure(page.url);
  }
  const seenRows = new Set<string>();
  for (const row of rows) {
    const key = JSON.stringify([row.heading, row.detailHref]);
    if (seenRows.has(key)) throw new SourceParseFailure(first.url);
    seenRows.add(key);
  }
  const open = rows.filter((row) => row.status !== "受付終了");
  if (open.length > MAX_DETAILS)
    throw new SourceParseFailure(first.url, "request_limit");
  for (const row of open) {
    if (!row.detailHref) throw new SourceParseFailure(first.url);
    const detail = await fetcher(source, row.detailHref);
    hash.update(detail.contentHash);
    row.published = withSourceParsePage(detail.url, () =>
      diagnoseParseFailure(
        source,
        detail,
        open.indexOf(row) + 1,
        () => "detail",
        () => readVpassDetail(detail.body, row),
      ),
    );
  }
  return {
    document: {
      ...first,
      contentHash: hash.digest("hex"),
      etag: null,
      lastModified: null,
    },
    rows,
    hasMore: false,
  };
}

/**
 * The Takarazuka categories (east and west) are read by the same listing and
 * detail parsers and differ only in their category path and source-key
 * prefix. The page evidence above is from east; west is expected to use the
 * same site templates, which its shadow trial confirms (Issue 1194).
 */
const VPASS_REGIONS = new Map<string, "east" | "west">([
  ["ticket.vpass.takarazuka-east", "east"],
  ["ticket.vpass.takarazuka-west", "west"],
]);

/**
 * Region of a Vpass source, derived from its id and checked against the
 * category path of its listing URL. Unknown sources are not supported.
 */
export function vpassRegion(source: OfficialSourceDefinition) {
  const region = VPASS_REGIONS.get(source.id);
  if (region === undefined) throw new ProviderUnavailableFailure();
  const categoryPath = `/category/takarazuka-${region}/`;
  let listing: URL;
  try {
    listing = new URL(source.canonicalUrl);
  } catch {
    throw new ProviderUnavailableFailure();
  }
  if (
    listing.pathname !== categoryPath ||
    !source.allowedPathPrefixes.includes(categoryPath)
  )
    throw new ProviderUnavailableFailure();
  return { region, categoryPath, sourceKeyPrefix: `vpass:${region}:` };
}

export function createVpassTicketAdapter(
  fetcher: OfficialHtmlFetcher = fetchOfficialHtml,
  load = loadListing,
): OfficialSourceAdapter {
  return {
    async acquire(source) {
      const { sourceKeyPrefix } = vpassRegion(source);
      const { document, rows, hasMore } = await load(source, fetcher);
      return withSourceParsePage(document.url, () => {
        if (hasMore || !rows.length) throw new SourceParseFailure();
        const seen = new Set<string>();
        const drafts: TicketOpportunityAcquisitionDraft[] = [];
        for (const { heading, status, published } of rows) {
          validateHeading(heading);
          if (status === "受付終了") continue;
          const match = /^エントリー受付中：(\d{2})月(\d{2})日まで$/u.exec(
            status,
          );
          if (!match || !published) throw new SourceParseFailure();
          const { title, venue, startsOn, endsOn, deadlineYear } = published;
          if (
            !title.trim() ||
            !venue.trim() ||
            !heading.includes(title) ||
            !heading.includes(venue) ||
            !tokyoCalendarDateSchema.safeParse(startsOn).success ||
            !tokyoCalendarDateSchema.safeParse(endsOn).success ||
            startsOn > endsOn
          )
            throw new SourceParseFailure();
          const date = calendarDate(
            deadlineYear,
            Number(match[1]),
            Number(match[2]),
          );
          if (!tokyoCalendarDateSchema.safeParse(date).success || date > endsOn)
            throw new SourceParseFailure();
          const id = createHash("sha256")
            .update(
              JSON.stringify([title, venue, startsOn, endsOn, heading, date]),
            )
            .digest("hex");
          const sourceKey = `${sourceKeyPrefix}${id}`;
          if (seen.has(sourceKey)) throw new SourceParseFailure();
          seen.add(sourceKey);
          drafts.push({
            candidateKind: "ticket_opportunity",
            canonicalUrl: document.url,
            officialExternalId: sourceKey,
            observedAt: document.observedAt,
            contentHash: document.contentHash,
            etag: document.etag,
            lastModified: document.lastModified,
            eventReference: { title, venue, startsOn, endsOn },
            proposal: {
              sourceKey,
              eventSourceKey: `unresolved:${sourceKey}`,
              displayName: heading.slice(1),
              sourceUrl: document.url,
              targetScope: "event_wide",
              milestones: [
                { type: "application_close", precision: "date", date },
              ],
            },
          });
        }
        return drafts;
      });
    },
  };
}
