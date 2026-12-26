import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/data/database.types";
import type { OfficialImportReviewCandidate } from "./official-import-review-types";

/**
 * Issue #1166: an identity-held Event candidate whose planning proposed a
 * merge target (core title / venue match or a semantic match) offers that
 * target as the merge suggestion. The reviewer still confirms it.
 */
export function eventMergeSuggestions(
  candidate: OfficialImportReviewCandidate,
): NonNullable<OfficialImportReviewCandidate["suggestedEvents"]> {
  if (
    candidate.kind !== "event" ||
    candidate.reviewStatus !== "blocked_for_identity_review" ||
    candidate.currentEvent === null
  )
    return [];
  const target = candidate.currentEvent;
  return [
    {
      id: target.id,
      title: target.title,
      venue: target.venue,
      startsOn: target.startsOn,
      endsOn: target.endsOn,
    },
  ];
}

function compactMatchText(value: string | null): string {
  return (value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}]+/gu, "");
}

function compactVenue(value: string | null): string {
  return compactMatchText(value)
    .replace(/^劇場/u, "")
    .replace(/^京都四條南座/u, "南座");
}

export async function loadTicketEventSuggestions(
  client: SupabaseClient<Database>,
  candidates: readonly OfficialImportReviewCandidate[],
): Promise<
  Map<string, NonNullable<OfficialImportReviewCandidate["suggestedEvents"]>>
> {
  const relevant = candidates.flatMap((candidate) => {
    if (
      candidate.proposal.kind !== "ticket_opportunity" ||
      candidate.reviewStatus !== "blocked_for_identity_review"
    )
      return [];
    const [venue, ...parts] =
      candidate.evidence.sectionLabel?.split(" / ") ?? [];
    // Sale pages may describe a performance in the next calendar year.
    // Prefer its published year over the year of the sale or acquisition.
    const performance = candidate.evidence.rowLabel?.match(
      /(?:^| \/ )(\d{4})年公演 (.+)$/u,
    );
    const year =
      performance?.[1] ??
      [candidate.officialExternalId, candidate.proposal.eventSourceKey]
        .map(
          (value) => /(?:^|:)((?:19|20)\d{2})(?=:|$)/u.exec(value ?? "")?.[1],
        )
        .find((value) => value !== undefined);
    if (!year || !venue) return [];
    const title = performance?.[2] ?? parts.join(" / ");
    return [{ candidate, year, venue, title }];
  });
  const byYear = new Map<
    string,
    {
      id: string;
      title: string;
      venue: string | null;
      starts_on: string;
      ends_on: string;
    }[]
  >();
  for (const year of new Set(relevant.map((item) => item.year))) {
    const { data, error } = await client
      .from("events")
      .select("id, title, venue, starts_on, ends_on")
      .gte("starts_on", `${year}-01-01`)
      .lte("starts_on", `${year}-12-31`)
      .is("canceled_at", null)
      .order("starts_on")
      .order("id")
      .limit(1001);
    if (error !== null || data === null || data.length > 1000) {
      console.error("[official import review] Event suggestions unavailable", {
        year,
        code: error?.code,
      });
      continue;
    }
    byYear.set(year, data);
  }
  const result = new Map<
    string,
    NonNullable<OfficialImportReviewCandidate["suggestedEvents"]>
  >();
  for (const { candidate, year, venue, title } of relevant) {
    const wantedVenue = compactVenue(venue);
    const wantedTitle = compactMatchText(title);
    if (wantedVenue === "") continue;
    const matches = (byYear.get(year) ?? [])
      .filter((event) => compactVenue(event.venue) === wantedVenue)
      .toSorted((left, right) => {
        const rank = (eventTitle: string) => {
          const normalized = compactMatchText(eventTitle);
          return normalized === wantedTitle
            ? 0
            : normalized.includes(wantedTitle) ||
                wantedTitle.includes(normalized)
              ? 1
              : 2;
        };
        return (
          rank(left.title) - rank(right.title) ||
          left.starts_on.localeCompare(right.starts_on)
        );
      })
      .slice(0, 5)
      .map((event) => ({
        id: event.id,
        title: event.title,
        venue: event.venue,
        startsOn: event.starts_on,
        endsOn: event.ends_on,
      }));
    result.set(candidate.id, matches);
  }
  return result;
}
