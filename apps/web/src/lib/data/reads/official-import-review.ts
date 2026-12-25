import "server-only";

import { ok } from "@stage-tracker/domain";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/data/database.types";
import { mapRows } from "@/lib/data/row-mapping";
import type { ReadResult } from "@/lib/data/read-result";
import { runKeysetSupabaseSelect } from "@/lib/data/paged-select";
import {
  mapCandidateRow,
  type CandidateRow,
} from "./official-import-review-mapping";
import {
  eventMergeSuggestions,
  loadTicketEventSuggestions,
} from "./official-import-review-suggestions";
import {
  loadCurrentEventOccurrences,
  loadCurrentTicketDetails,
} from "./official-import-review-targets";
import type { OfficialImportReviewCandidate } from "./official-import-review-types";

export async function loadOfficialImportReviewQueue(
  client: SupabaseClient<Database>,
): Promise<ReadResult<readonly OfficialImportReviewCandidate[]>> {
  const rows = await runKeysetSupabaseSelect((cursor, limit) => {
    const query = client
      .from("official_import_candidates")
      .select(
        `*,
         official_import_runs!official_import_candidates_run_id_fkey!inner(status),
         current_event:events!official_import_candidates_resolved_event_id_fkey(
           id, source_key, title, venue, memo, source_url, starts_on, ends_on
         ),
         current_ticket_opportunity:ticket_opportunities!official_import_candidates_resolved_ticket_opportunity_id_fkey(
           id, event_id, source_key, display_name, source_url, memo, target_scope,
           current_event:events!ticket_opportunities_event_id_fkey(id, source_key, title)
         )`,
        { count: "exact" },
      )
      .in("review_status", [
        "pending",
        "approved",
        "blocked_for_identity_review",
      ])
      .neq("apply_status", "applied")
      .is("dismissed_at", null)
      .eq("official_import_runs.status", "completed");
    const afterCursor = cursor === null ? query : query.gt("id", cursor);
    return afterCursor
      .order("id", { ascending: true })
      .limit(limit)
      .overrideTypes<CandidateRow[]>();
  });
  if (!rows.ok) return rows;
  const candidates = mapRows(rows.value, mapCandidateRow);
  if (!candidates.ok) return candidates;

  const eventIds = candidates.value.flatMap((candidate) =>
    candidate.currentEvent === null ? [] : [candidate.currentEvent.id],
  );
  const occurrences = await loadCurrentEventOccurrences(client, eventIds);
  if (!occurrences.ok) return occurrences;

  const ticketIds = candidates.value.flatMap((candidate) =>
    candidate.currentTicketOpportunity === null
      ? []
      : [candidate.currentTicketOpportunity.id],
  );
  const currentTicketDetails = await loadCurrentTicketDetails(
    client,
    ticketIds,
  );
  if (!currentTicketDetails.ok) return currentTicketDetails;

  const suggestions = await loadTicketEventSuggestions(
    client,
    candidates.value,
  );

  return ok(
    candidates.value
      .map((candidate) => {
        const ticketDetails =
          candidate.currentTicketOpportunity === null
            ? undefined
            : currentTicketDetails.value.get(
                candidate.currentTicketOpportunity.id,
              );
        return {
          ...candidate,
          suggestedEvents:
            suggestions.get(candidate.id) ?? eventMergeSuggestions(candidate),
          currentEvent:
            candidate.currentEvent === null
              ? null
              : {
                  ...candidate.currentEvent,
                  occurrences:
                    occurrences.value.get(candidate.currentEvent.id) ?? [],
                },
          currentTicketOpportunity:
            candidate.currentTicketOpportunity === null ||
            ticketDetails === undefined
              ? candidate.currentTicketOpportunity
              : {
                  ...candidate.currentTicketOpportunity,
                  ...ticketDetails,
                },
        };
      })
      .toSorted(
        (left, right) =>
          Date.parse(right.observedAt) - Date.parse(left.observedAt) ||
          left.id.localeCompare(right.id),
      ),
  );
}
