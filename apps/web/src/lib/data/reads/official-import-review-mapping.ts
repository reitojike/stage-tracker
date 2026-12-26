import { z } from "zod";
import { err, ok, type Result } from "@stage-tracker/domain";
import { parseCanonicalProposal } from "@stage-tracker/official-import/durable-candidate";
import { deriveOfficialImportCandidateReviewStatus } from "@/workflows/official-import/candidate-review";
import type {
  CurrentEventReviewTarget,
  CurrentTicketOpportunityReviewTarget,
  EventReviewOccurrence,
  EventReviewProposal,
  OfficialImportReviewCandidate,
  TicketOpportunityReviewProposal,
} from "./official-import-review-types";

const nullableText = z.string().nullable();
const KABUKI_EVENT_SOURCE_ID = "event.kabuki-bito.schedule";

const eventProposalSchema = z
  .object({
    sourceKey: z.string().min(1),
    title: z.string().min(1),
    venue: nullableText,
    memo: nullableText,
    sourceUrl: nullableText,
    startsOn: z.string().min(1),
    endsOn: z.string().min(1),
    occurrences: z.array(
      z.object({
        doorsAt: nullableText,
        startsAt: z.string().min(1),
        endsAt: nullableText,
      }),
    ),
    genre: z.string().min(1).nullable().optional(),
    groups: z
      .array(
        z.object({ key: z.string().min(1), displayName: z.string().min(1) }),
      )
      .optional(),
  })
  .strict();

const milestoneSchema = z.discriminatedUnion("precision", [
  z.object({
    type: z.string().min(1),
    precision: z.literal("date"),
    date: z.string().min(1),
  }),
  z.object({
    type: z.string().min(1),
    precision: z.literal("datetime"),
    at: z.string().min(1),
  }),
  z.object({
    type: z.string().min(1),
    precision: z.literal("window"),
    startsAt: z.string().min(1),
    endsAt: z.string().min(1),
  }),
]);

const ticketProposalSchema = z
  .object({
    eventSourceKey: z.string().min(1),
    sourceKey: z.string().min(1),
    displayName: z.string().min(1),
    sourceUrl: nullableText,
    memo: nullableText,
    targetScope: z.enum(["event_wide", "selected_occurrences"]),
    targetOccurrences: z.array(z.string().min(1)),
    milestones: z.array(milestoneSchema),
  })
  .strict();

const currentEventSchema = z
  .object({
    id: z.uuid(),
    source_key: nullableText,
    title: z.string().min(1),
    venue: nullableText,
    memo: nullableText,
    source_url: nullableText,
    starts_on: z.string().min(1),
    ends_on: z.string().min(1),
  })
  .strict();

const currentTicketOpportunitySchema = z
  .object({
    id: z.uuid(),
    event_id: z.uuid(),
    source_key: z.string().min(1),
    display_name: z.string().min(1),
    source_url: nullableText,
    memo: nullableText,
    target_scope: z.string().min(1),
    current_event: z
      .object({
        id: z.uuid(),
        source_key: nullableText,
        title: z.string().min(1),
      })
      .strict(),
  })
  .strict();

const evidenceSchema = z
  .object({
    pdfPageNumber: z.number().int().positive().optional(),
    sectionLabel: z.string().min(1).optional(),
    rowLabel: z.string().min(1).optional(),
    fragmentId: z.string().min(1).optional(),
  })
  .strict();

const jevSchema = z
  .object({
    provider: z.string().min(1),
    model: z.string().min(1),
    choice: z.string().min(1),
    confidence: z.number().min(0).max(1).optional(),
  })
  .passthrough();

const eventPlanSchema = z
  .object({
    version: z.literal("event_plan.v1"),
    action: z.enum(["create", "update", "unchanged"]),
    detailsChanged: z.boolean(),
    rangeChanged: z.boolean(),
    newOccurrenceCount: z.number().int().nonnegative(),
    endsAtFixCount: z.number().int().nonnegative(),
    doorsAtFixCount: z.number().int().nonnegative(),
    keptOccurrenceCount: z.number().int().nonnegative(),
    genreChanged: z.boolean(),
    groupsChanged: z.boolean(),
  })
  .strict();

const ticketPlanSchema = z
  .object({
    version: z.literal("ticket_opportunity_plan.v1"),
    action: z.enum(["create", "update", "unchanged"]),
    eventChanged: z.boolean(),
    detailsChanged: z.boolean(),
    occurrencesChanged: z.boolean(),
    milestonesChanged: z.boolean(),
    targetOccurrenceCount: z.number().int().nonnegative(),
    milestoneCount: z.number().int().nonnegative(),
  })
  .strict();

const candidateRowSchema = z
  .object({
    id: z.uuid(),
    run_id: z.uuid(),
    candidate_kind: z.enum(["event", "ticket_opportunity"]),
    source_id: z.string().min(1),
    canonical_url: z.url(),
    observed_at: z
      .string()
      .refine((value) => !Number.isNaN(Date.parse(value)), "invalid timestamp"),
    official_external_id: nullableText,
    recovery_review_required: z.boolean(),
    recovery_hold_run_id: z.uuid().nullable(),
    proposal_version: z.string().min(1),
    proposal: z.unknown(),
    evidence_locator: z.unknown(),
    plan_summary: z.unknown(),
    deterministic_match_status: z.enum([
      "unresolved",
      "matched",
      "unmatched",
      "ambiguous",
    ]),
    semantic_match_status: z.enum([
      "not_used",
      "matched",
      "unmatched",
      "ambiguous",
      "low_confidence",
    ]),
    resolved_event_id: z.uuid().nullable(),
    resolved_ticket_opportunity_id: z.uuid().nullable(),
    jev_decision_evidence: z.unknown().nullable(),
    review_status: z.enum([
      "pending",
      "approved",
      "blocked_for_identity_review",
    ]),
    apply_status: z.enum(["not_started", "queued", "failed"]),
    active_apply_lease_expires_at: z
      .string()
      .refine((value) => !Number.isNaN(Date.parse(value)), "invalid timestamp")
      .nullable(),
    failure_classification: z
      .enum([
        "validation",
        "identity_ambiguous",
        "source_changed",
        "target_missing",
        "write_conflict",
        "provider_unavailable",
        "policy_blocked",
        "unexpected",
      ])
      .nullable(),
    official_import_runs: z.object({ status: z.literal("completed") }),
    current_event: currentEventSchema.nullable(),
    current_ticket_opportunity: currentTicketOpportunitySchema.nullable(),
  })
  .passthrough()
  .superRefine((row, context) => {
    if (!row.recovery_review_required && row.recovery_hold_run_id !== null) {
      context.addIssue({
        code: "custom",
        path: ["recovery_hold_run_id"],
        message: "A recovery hold run requires a recovery review marker",
      });
    }
    if (
      row.recovery_review_required &&
      (row.candidate_kind !== "event" ||
        row.source_id !== KABUKI_EVENT_SOURCE_ID)
    ) {
      context.addIssue({
        code: "custom",
        path: ["recovery_review_required"],
        message:
          "Recovery review markers are limited to Kabuki Event candidates",
      });
    }
  });

export type CandidateRow = z.infer<typeof candidateRowSchema>;

function currentEvent(
  value: z.infer<typeof currentEventSchema> | null,
  occurrences: readonly EventReviewOccurrence[] = [],
): CurrentEventReviewTarget | null {
  return value === null
    ? null
    : {
        id: value.id,
        sourceKey: value.source_key,
        title: value.title,
        venue: value.venue,
        memo: value.memo,
        sourceUrl: value.source_url,
        startsOn: value.starts_on,
        endsOn: value.ends_on,
        occurrences,
      };
}

function currentTicketOpportunity(
  value: z.infer<typeof currentTicketOpportunitySchema> | null,
): CurrentTicketOpportunityReviewTarget | null {
  return value === null
    ? null
    : {
        id: value.id,
        eventId: value.event_id,
        currentEvent: {
          id: value.current_event.id,
          sourceKey: value.current_event.source_key,
          title: value.current_event.title,
        },
        sourceKey: value.source_key,
        displayName: value.display_name,
        sourceUrl: value.source_url,
        memo: value.memo,
        targetScope: value.target_scope,
        targetOccurrences: [],
        milestones: [],
      };
}

function effectiveReviewStatus(row: CandidateRow) {
  if (row.review_status === "approved") return row.review_status;
  return deriveOfficialImportCandidateReviewStatus({
    deterministicMatchStatus: row.deterministic_match_status,
    semanticMatchStatus: row.semantic_match_status,
  }) === "blocked_for_identity_review"
    ? "blocked_for_identity_review"
    : row.review_status;
}

function blockedReason(row: CandidateRow): string | null {
  if (effectiveReviewStatus(row) !== "blocked_for_identity_review") return null;
  if (row.candidate_kind === "ticket_opportunity")
    return "対象Eventを自動で確定できません。候補を照合するか、既存Eventを指定して承認できます。";
  if (row.deterministic_match_status === "ambiguous") {
    return "同一の可能性がある既存イベントが複数、または手動登録イベントを含むため承認できません。公式IDの解決が必要です。";
  }
  if (row.semantic_match_status === "ambiguous") {
    return "意味照合の候補を一意に確定できないため承認できません。公式IDの解決が必要です。";
  }
  if (row.semantic_match_status === "low_confidence") {
    return "既存イベントとの照合結果の信頼度が不足しているため承認できません。公式IDの解決が必要です。";
  }
  if (row.semantic_match_status !== "not_used") {
    return "Jevの照合結果だけでは承認・反映できません。公式IDで同一性を決定的に確認してください。";
  }
  return "イベント同一性を確定できないため承認できません。公式IDの解決が必要です。";
}

function eventPlanHasChanges(plan: z.infer<typeof eventPlanSchema>): boolean {
  return (
    plan.action !== "unchanged" ||
    plan.detailsChanged ||
    plan.rangeChanged ||
    plan.newOccurrenceCount > 0 ||
    plan.endsAtFixCount > 0 ||
    plan.doorsAtFixCount > 0 ||
    plan.genreChanged ||
    plan.groupsChanged
  );
}

function ticketPlanHasChanges(plan: z.infer<typeof ticketPlanSchema>): boolean {
  return (
    plan.action !== "unchanged" ||
    plan.eventChanged ||
    plan.detailsChanged ||
    plan.occurrencesChanged ||
    plan.milestonesChanged
  );
}

function eventPlanChanges(plan: z.infer<typeof eventPlanSchema>): string[] {
  const changes: string[] = [];
  if (plan.action === "create") changes.push("新しいイベントを作成");
  if (!eventPlanHasChanges(plan)) changes.push("現在のイベントから変更なし");
  if (plan.detailsChanged) changes.push("基本情報を更新");
  if (plan.rangeChanged) changes.push("公演期間を更新");
  if (plan.newOccurrenceCount > 0)
    changes.push(`公演回 ${plan.newOccurrenceCount}件を追加`);
  if (plan.endsAtFixCount > 0)
    changes.push(`終演時刻 ${plan.endsAtFixCount}件を補正`);
  if (plan.doorsAtFixCount > 0)
    changes.push(`開場時刻 ${plan.doorsAtFixCount}件を補正`);
  if (plan.genreChanged) changes.push("ジャンルを更新");
  if (plan.groupsChanged) changes.push("グループを更新");
  return changes.length > 0 ? changes : ["構造上の変更なし"];
}

function ticketPlanChanges(plan: z.infer<typeof ticketPlanSchema>): string[] {
  const changes: string[] = [];
  if (plan.action === "create") changes.push("新しいチケット販売情報を作成");
  if (!ticketPlanHasChanges(plan))
    changes.push("現在のチケット販売情報から変更なし");
  if (plan.eventChanged) changes.push("対象イベントを更新");
  if (plan.detailsChanged) changes.push("基本情報を更新");
  if (plan.occurrencesChanged)
    changes.push(`対象公演回を更新（${plan.targetOccurrenceCount}件）`);
  if (plan.milestonesChanged)
    changes.push(`販売日程を更新（${plan.milestoneCount}件）`);
  return changes.length > 0 ? changes : ["構造上の変更なし"];
}

export function mapCandidateRow(
  raw: unknown,
): Result<OfficialImportReviewCandidate, string> {
  const parsed = candidateRowSchema.safeParse(raw);
  if (!parsed.success) return err(parsed.error.message);
  const row = parsed.data;
  if (row.resolved_event_id !== null && row.current_event === null)
    return err(`resolved event is not readable for candidate ${row.id}`);
  if (
    row.resolved_ticket_opportunity_id !== null &&
    row.current_ticket_opportunity === null
  )
    return err(
      `resolved ticket opportunity is not readable for candidate ${row.id}`,
    );

  let proposal: EventReviewProposal | TicketOpportunityReviewProposal;
  try {
    const canonical = parseCanonicalProposal(
      row.candidate_kind,
      row.proposal_version,
      row.proposal,
    );
    if (row.candidate_kind === "event") {
      const value = eventProposalSchema.parse(canonical);
      proposal = {
        kind: "event",
        ...value,
        genre: value.genre ?? null,
        groups: value.groups ?? [],
      };
    } else {
      proposal = {
        kind: "ticket_opportunity",
        ...ticketProposalSchema.parse(canonical),
      };
    }
  } catch (error) {
    return err(
      `invalid canonical proposal for candidate ${row.id}: ${error instanceof Error ? error.message : "unknown"}`,
    );
  }

  const evidence = evidenceSchema.safeParse(row.evidence_locator);
  if (!evidence.success) return err(evidence.error.message);
  const jev =
    row.jev_decision_evidence === null
      ? null
      : jevSchema.safeParse(row.jev_decision_evidence);
  if (jev !== null && !jev.success) return err(jev.error.message);

  let planAction: "create" | "update" | "unchanged";
  let planHasChanges: boolean;
  let planChanges: string[];
  if (row.candidate_kind === "event") {
    const plan = eventPlanSchema.safeParse(row.plan_summary);
    if (!plan.success) return err(plan.error.message);
    planAction = plan.data.action;
    planHasChanges = eventPlanHasChanges(plan.data);
    planChanges = eventPlanChanges(plan.data);
  } else {
    const plan = ticketPlanSchema.safeParse(row.plan_summary);
    if (!plan.success) return err(plan.error.message);
    planAction = plan.data.action;
    planHasChanges = ticketPlanHasChanges(plan.data);
    planChanges = ticketPlanChanges(plan.data);
  }

  return ok({
    id: row.id,
    runId: row.run_id,
    kind: row.candidate_kind,
    sourceId: row.source_id,
    canonicalUrl: row.canonical_url,
    observedAt: row.observed_at,
    officialExternalId: row.official_external_id,
    recoveryReviewRequired: row.recovery_review_required,
    recoveryHoldRunId: row.recovery_hold_run_id,
    reviewStatus: effectiveReviewStatus(row),
    applyStatus: row.apply_status,
    applyFailureClassification: row.failure_classification,
    applyLeaseExpiresAt: row.active_apply_lease_expires_at,
    proposal,
    currentEvent: currentEvent(row.current_event),
    currentTicketOpportunity: currentTicketOpportunity(
      row.current_ticket_opportunity,
    ),
    plan: {
      action: planAction,
      hasChanges: planHasChanges,
      changes: planChanges,
    },
    evidence: {
      ...(evidence.data.pdfPageNumber === undefined
        ? {}
        : { pdfPageNumber: evidence.data.pdfPageNumber }),
      ...(evidence.data.sectionLabel === undefined
        ? {}
        : { sectionLabel: evidence.data.sectionLabel }),
      ...(evidence.data.rowLabel === undefined
        ? {}
        : { rowLabel: evidence.data.rowLabel }),
      ...(evidence.data.fragmentId === undefined
        ? {}
        : { fragmentId: evidence.data.fragmentId }),
    },
    match: {
      deterministicStatus: row.deterministic_match_status,
      semanticStatus: row.semantic_match_status,
      jev:
        jev === null
          ? null
          : {
              provider: jev.data.provider,
              model: jev.data.model,
              choice: jev.data.choice,
              ...(jev.data.confidence === undefined
                ? {}
                : { confidence: jev.data.confidence }),
            },
    },
    blockedReason: blockedReason(row),
  });
}
