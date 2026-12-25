import "server-only";

import { z } from "zod";
import {
  err,
  ok,
  type TicketOpportunityMilestone,
} from "@stage-tracker/domain";
import type { PostgrestResponse, SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/data/database.types";
import {
  mapTicketOpportunityMilestoneRow,
  type TicketOpportunityMilestoneRow,
} from "@/lib/data/mappers/ticketRow";
import { mapRows } from "@/lib/data/row-mapping";
import { readError } from "@/lib/data/read-error";
import type { ReadResult } from "@/lib/data/read-result";
import { runKeysetSupabaseSelect } from "@/lib/data/paged-select";
import { classifyPostgrestError } from "@/lib/data/supabase-select";
import type {
  EventReviewOccurrence,
  TicketOpportunityReviewProposal,
} from "./official-import-review-types";

const nullableText = z.string().nullable();

const currentOccurrenceSchema = z
  .object({
    id: z.uuid(),
    event_id: z.uuid(),
    doors_at: nullableText,
    starts_at: z.string().min(1),
    ends_at: nullableText,
  })
  .strict();

const currentTicketTargetSchema = z
  .object({
    opportunity_id: z.uuid(),
    occurrence_id: z.uuid(),
    event_occurrences: z
      .object({
        starts_at: z
          .string()
          .refine(
            (value) => !Number.isNaN(Date.parse(value)),
            "invalid timestamp",
          ),
      })
      .strict()
      .nullable(),
  })
  .strict();

type CurrentTicketTargetRow = z.infer<typeof currentTicketTargetSchema>;

interface TicketTargetCursor {
  readonly opportunityId: string;
  readonly occurrenceId: string;
}

export interface CurrentTicketDetails {
  readonly targetOccurrences: readonly string[];
  readonly milestones: TicketOpportunityReviewProposal["milestones"];
}

function reviewMilestone(
  milestone: TicketOpportunityMilestone,
): TicketOpportunityReviewProposal["milestones"][number] {
  if (milestone.temporalPrecision === "date") {
    return {
      type: milestone.milestoneType,
      precision: "date",
      date: milestone.dateValue,
    };
  }
  if (milestone.temporalPrecision === "datetime") {
    return {
      type: milestone.milestoneType,
      precision: "datetime",
      at: milestone.at,
    };
  }
  return {
    type: milestone.milestoneType,
    precision: "window",
    startsAt: milestone.startsAt,
    endsAt: milestone.endsAt,
  };
}

export async function loadCurrentTicketDetails(
  client: SupabaseClient<Database>,
  ticketIds: readonly string[],
): Promise<ReadResult<ReadonlyMap<string, CurrentTicketDetails>>> {
  const uniqueTicketIds = [...new Set(ticketIds)];
  const details = new Map<
    string,
    {
      targetOccurrences: string[];
      milestones: TicketOpportunityReviewProposal["milestones"][number][];
    }
  >(
    uniqueTicketIds.map((id) => [
      id,
      { targetOccurrences: [], milestones: [] },
    ]),
  );

  for (let index = 0; index < uniqueTicketIds.length; index += 100) {
    const ticketIdChunk = uniqueTicketIds.slice(index, index + 100);
    const targets = await loadCurrentTicketTargets(client, ticketIdChunk);
    if (!targets.ok) return targets;
    for (const target of targets.value) {
      const parsed = currentTicketTargetSchema.safeParse(target);
      if (!parsed.success || parsed.data.event_occurrences === null) {
        console.error(
          "[official import review] invalid current ticket target row",
          parsed.success ? "occurrence is not readable" : parsed.error.message,
        );
        return err(readError("failure"));
      }
      const detail = details.get(parsed.data.opportunity_id);
      if (detail === undefined) {
        console.error(
          "[official import review] ticket target escaped its requested scope",
        );
        return err(readError("failure"));
      }
      detail.targetOccurrences.push(parsed.data.event_occurrences.starts_at);
    }

    const milestoneRows = await runKeysetSupabaseSelect((cursor, limit) => {
      const query = client
        .from("ticket_opportunity_milestones")
        .select("*", { count: "exact" })
        .in("opportunity_id", ticketIdChunk);
      const afterCursor = cursor === null ? query : query.gt("id", cursor);
      return afterCursor
        .order("id", { ascending: true })
        .limit(limit)
        .overrideTypes<TicketOpportunityMilestoneRow[]>();
    });
    if (!milestoneRows.ok) return milestoneRows;
    const milestones = mapRows(
      milestoneRows.value,
      mapTicketOpportunityMilestoneRow,
    );
    if (!milestones.ok) {
      console.error(
        "[official import review] invalid current ticket milestone row",
        milestones.error,
      );
      return err(readError("failure"));
    }
    for (const milestone of milestones.value) {
      const detail = details.get(milestone.opportunityId);
      if (detail === undefined) {
        console.error(
          "[official import review] ticket milestone escaped its requested scope",
        );
        return err(readError("failure"));
      }
      detail.milestones.push(reviewMilestone(milestone));
    }
  }

  for (const detail of details.values()) {
    detail.targetOccurrences.sort();
  }
  return ok(details);
}

async function loadCurrentTicketTargets(
  client: SupabaseClient<Database>,
  ticketIds: readonly string[],
): Promise<ReadResult<readonly CurrentTicketTargetRow[]>> {
  const rows: CurrentTicketTargetRow[] = [];
  const seenKeys = new Set<string>();
  let cursor: TicketTargetCursor | null = null;

  for (;;) {
    let response: PostgrestResponse<CurrentTicketTargetRow>;
    try {
      const query = client
        .from("ticket_opportunity_target_occurrences")
        .select("opportunity_id, occurrence_id, event_occurrences(starts_at)", {
          count: "exact",
        })
        .in("opportunity_id", ticketIds);
      const afterCursor =
        cursor === null
          ? query
          : query.or(
              `opportunity_id.gt.${cursor.opportunityId},and(opportunity_id.eq.${cursor.opportunityId},occurrence_id.gt.${cursor.occurrenceId})`,
            );
      response = await afterCursor
        .order("opportunity_id", { ascending: true })
        .order("occurrence_id", { ascending: true })
        .limit(500)
        .overrideTypes<CurrentTicketTargetRow[]>();
    } catch (thrown) {
      console.error(
        "[official import review] unexpected exception during current ticket target SELECT",
        thrown,
      );
      return err(readError("failure"));
    }

    if (response.error !== null) {
      return err(classifyPostgrestError(response.error, response.status));
    }
    if (response.count === null || response.data === null) {
      console.error(
        "[official import review] current ticket target SELECT omitted completeness metadata",
      );
      return err(readError("failure"));
    }
    if (response.data.length === 0) {
      if (response.count === 0) break;
      console.error(
        "[official import review] current ticket target SELECT returned no rows before completion",
      );
      return err(readError("failure"));
    }

    for (const row of response.data) {
      const parsed = currentTicketTargetSchema.safeParse(row);
      if (!parsed.success) {
        console.error(
          "[official import review] invalid current ticket target row",
          parsed.error.message,
        );
        return err(readError("failure"));
      }
      const key = `${parsed.data.opportunity_id}:${parsed.data.occurrence_id}`;
      if (seenKeys.has(key)) {
        console.error(
          `[official import review] current ticket target SELECT returned duplicate key=${key}`,
        );
        return err(readError("failure"));
      }
      seenKeys.add(key);
      rows.push(parsed.data);
    }

    const lastRow = rows.at(-1);
    if (lastRow === undefined) return err(readError("failure"));
    const nextCursor = {
      opportunityId: lastRow.opportunity_id,
      occurrenceId: lastRow.occurrence_id,
    };
    if (
      cursor !== null &&
      (nextCursor.opportunityId < cursor.opportunityId ||
        (nextCursor.opportunityId === cursor.opportunityId &&
          nextCursor.occurrenceId <= cursor.occurrenceId))
    ) {
      console.error(
        "[official import review] current ticket target SELECT made no cursor progress",
      );
      return err(readError("failure"));
    }
    cursor = nextCursor;
    if (response.count <= response.data.length) break;
  }

  return ok(rows);
}

export async function loadCurrentEventOccurrences(
  client: SupabaseClient<Database>,
  eventIds: readonly string[],
): Promise<ReadResult<ReadonlyMap<string, readonly EventReviewOccurrence[]>>> {
  const uniqueEventIds = [...new Set(eventIds)];
  const grouped = new Map<string, EventReviewOccurrence[]>();

  for (let index = 0; index < uniqueEventIds.length; index += 100) {
    const eventIdChunk = uniqueEventIds.slice(index, index + 100);
    const rows = await runKeysetSupabaseSelect((cursor, limit) => {
      const query = client
        .from("event_occurrences")
        .select("id, event_id, doors_at, starts_at, ends_at", {
          count: "exact",
        })
        .in("event_id", eventIdChunk)
        .is("canceled_at", null);
      const afterCursor = cursor === null ? query : query.gt("id", cursor);
      return afterCursor
        .order("id", { ascending: true })
        .limit(limit)
        .overrideTypes<z.infer<typeof currentOccurrenceSchema>[]>();
    });
    if (!rows.ok) return rows;

    for (const raw of rows.value) {
      const parsed = currentOccurrenceSchema.safeParse(raw);
      if (!parsed.success) {
        console.error(
          "[official import review] invalid current occurrence row",
          parsed.error.message,
        );
        return err(readError("failure"));
      }
      const existing = grouped.get(parsed.data.event_id) ?? [];
      existing.push({
        id: parsed.data.id,
        doorsAt: parsed.data.doors_at,
        startsAt: parsed.data.starts_at,
        endsAt: parsed.data.ends_at,
      });
      grouped.set(parsed.data.event_id, existing);
    }
  }

  for (const occurrenceList of grouped.values()) {
    occurrenceList.sort(
      (left, right) =>
        Date.parse(left.startsAt) - Date.parse(right.startsAt) ||
        (left.id ?? "").localeCompare(right.id ?? ""),
    );
  }
  return ok(grouped);
}
