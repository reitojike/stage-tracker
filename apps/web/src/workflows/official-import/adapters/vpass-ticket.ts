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
  normalizedText,
  parseHtml,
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

// The fixture uses semantic HTML solely to group observed lines.
export function readVpassListing(html: string) {
  const document = parseHtml(html);
  const items = descendants(document, (node) => elementName(node) === "li");
  const text = normalizedText(document);
  if (
    (text.match(/■/gu) ?? []).length !== items.length ||
    (text.match(/受付/gu) ?? []).length !== items.length ||
    !items.length
  )
    throw new SourceParseFailure();
  const rows: Listing[] = items.map((item) => {
    const lines = descendants(item, (node) => node.nodeName === "#text")
      .map(normalizedText)
      .filter(Boolean);
    const headings = lines.filter((line) => line.startsWith("■"));
    const statuses = lines.filter((line) => line.includes("受付"));
    const heading = headings[0];
    const status = statuses[0];
    if (headings.length !== 1 || !heading || statuses.length !== 1 || !status)
      throw new SourceParseFailure();
    const notes = lines.filter((line) => line !== heading && line !== status);
    if (
      notes.some(
        (note) =>
          ![
            "貸切公演",
            "☆貸切公演好評につき、他日時での追加販売！",
            "©宝塚歌劇",
            "※写真は公演内容とは異なります",
          ].includes(note),
      )
    )
      throw new SourceParseFailure();
    const links = descendants(item, (node) => elementName(node) === "a");
    if (links.length > 1) throw new SourceParseFailure();
    return {
      heading,
      status,
      notes,
      detailHref: links[0] ? attribute(links[0], "href") : null,
    };
  });
  const more = descendants(
    document,
    (node) =>
      elementName(node) === "a" && normalizedText(node) === "もっと見る",
  );
  const count = text.match(/もっと見る/gu)?.length ?? 0;
  // Only the continuation label may occur outside the listing rows.
  const outside: string[] = [];
  function readOutside(node: typeof document) {
    if (elementName(node) === "li") return;
    if (node.nodeName === "#text") outside.push(normalizedText(node));
    if ("childNodes" in node) node.childNodes.forEach(readOutside);
  }
  readOutside(document);
  if (count > 1 || outside.join("") !== (count === 1 ? "もっと見る" : ""))
    throw new SourceParseFailure();
  return {
    rows,
    hasMore: count === 1,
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
    const next = withSourceParsePage(page.url, () => {
      const listing = readVpassListing(page.body);
      for (const row of listing.rows) {
        if (!/^■[^■[\]]+ \[東京\]$/u.test(row.heading))
          throw new SourceParseFailure();

        if (row.status !== "受付終了") {
          if (!/^エントリー受付中：\d{2}月\d{2}日まで$/u.test(row.status))
            throw new SourceParseFailure();
        }
        if (row.status !== "受付終了" || row.detailHref) {
          row.detailHref = allowedLink(source, page.url, row.detailHref);
        }
        rows.push(row);
      }
      if (!listing.hasMore) return null;
      const url = allowedLink(source, page.url, listing.nextHref);
      if (visited.size >= MAX_LIST_PAGES)
        throw new SourceParseFailure(page.url, "request_limit");
      if (visited.has(url)) throw new SourceParseFailure();
      return url;
    });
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
      readDetail(detail.body, row),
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
          if (!/^■[^■[\]]+ \[東京\]$/u.test(heading))
            throw new SourceParseFailure();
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
