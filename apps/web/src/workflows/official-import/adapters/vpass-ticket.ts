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
  // The live control is a script-driven `div` without a URL; only an `a` with
  // an `href` yields a continuation the adapter can follow.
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

function readDetail(html: string, row: Listing) {
  const lines = descendants(
    parseHtml(html),
    (node) => node.nodeName === "#text",
  )
    .map(normalizedText)
    .filter(Boolean);
  const title = /^公演名：(.+)$/u.exec(lines[0] ?? "")?.[1]?.trim();
  const venue = /^会場：(.+)$/u.exec(lines[1] ?? "")?.[1]?.trim();
  const period = /^公演期間：(\d{4}-\d{2}-\d{2})～(\d{4}-\d{2}-\d{2})$/u.exec(
    lines[2] ?? "",
  );
  const startsOn = period?.[1],
    endsOn = period?.[2];
  const deadline = /^エントリー受付中：(\d{2})月(\d{2})日まで$/u.exec(
    row.status,
  );
  if (
    lines.length !== 3 ||
    !title ||
    !venue ||
    !row.heading.includes(title) ||
    !row.heading.includes(venue) ||
    !startsOn ||
    !endsOn ||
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
 * how many listing rows the parser saw. It never logs the body or any URL
 * (`safeFailureUrl` intentionally does not admit Vpass pages).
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
          if (!listing.hasMore) return null;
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
        () => readDetail(detail.body, row),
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

export function createVpassTicketAdapter(
  fetcher: OfficialHtmlFetcher = fetchOfficialHtml,
  load = loadListing,
): OfficialSourceAdapter {
  return {
    async acquire(source) {
      if (source.id !== "ticket.vpass.takarazuka-east")
        throw new ProviderUnavailableFailure();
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
          const sourceKey = `vpass:east:${id}`;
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
