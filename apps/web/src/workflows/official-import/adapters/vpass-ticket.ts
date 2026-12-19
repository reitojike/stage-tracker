import { createHash } from "node:crypto";
import { tokyoCalendarDateSchema } from "@stage-tracker/domain";
import {
  ProviderUnavailableFailure,
  SourceParseFailure,
  withSourceParsePage,
  type OfficialSourceAdapter,
  type TicketOpportunityAcquisitionDraft,
} from "../acquisition";
import { descendants, elementName, normalizedText, parseHtml } from "./html";
import { fetchOfficialHtml, type OfficialHtmlFetcher } from "./http";
import type { OfficialSourceDefinition } from "../source-registry";
import { calendarDate } from "./japanese-date";

interface Listing {
  heading: string;
  status: string;
  notes: string[];
  // Only populate from explicit publication evidence. The observed list
  // supplies neither the performance period nor the deadline year.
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
    return { heading, status, notes };
  });
  return { rows, hasMore: text.includes("もっと見る") };
}

// Until the continuation transport is verified, never treat a partial
// snapshot as complete. Future page fetches and aggregate hashing belong here.
async function loadListing(
  source: OfficialSourceDefinition,
  fetcher: OfficialHtmlFetcher,
) {
  const document = await fetcher(source, source.canonicalUrl);
  return withSourceParsePage(document.url, () => ({
    document,
    ...readVpassListing(document.body),
  }));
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
