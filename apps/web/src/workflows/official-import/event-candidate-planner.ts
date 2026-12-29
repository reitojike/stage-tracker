import { createHash } from "node:crypto";
import type {
  EventPlanInput,
  EventProposalInput,
  JevDecisionEvidenceInput,
} from "@stage-tracker/official-import/durable-candidate";
import type {
  EventAcquisitionDraft,
  EventPlanningResult,
  OfficialImportCandidatePlanner,
} from "./acquisition";
import {
  coreTitleKey,
  normalizeMatchText,
  routeClassOf,
  venueRelation,
} from "./event-match-key";
import {
  assertAllowedSourceUrl,
  type OfficialSourceDefinition,
} from "./source-registry";

export interface CatalogEventMatch {
  readonly id: string;
  readonly sourceKey: string | null;
  readonly title: string;
  readonly venue: string | null;
  readonly sourceUrl: string | null;
  readonly memo: string | null;
  readonly genreId: string | null;
  readonly genreKey: string | null;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly occurrences: readonly {
    readonly startsAt: string;
    readonly doorsAt: string | null;
    readonly endsAt: string | null;
  }[];
  readonly groups: readonly {
    readonly key: string;
    readonly displayName: string;
  }[];
}

export interface EventMatchRepository {
  findExactBySourceKey(sourceKey: string): Promise<CatalogEventMatch | null>;
  findById(eventId: string): Promise<CatalogEventMatch | null>;
  findPotentialMatches(
    startsOn: string,
    endsOn: string,
    prefilter?: (event: Pick<CatalogEventMatch, "title" | "venue">) => boolean,
  ): Promise<readonly CatalogEventMatch[]>;
}

export interface EventCandidateMatchRepository extends EventMatchRepository {
  findMergeAliasKeys(eventId: string): Promise<readonly string[]>;
}

export type EventAlignmentResult =
  | {
      readonly status: "matched";
      readonly eventId: string;
      readonly confidence: number;
      readonly evidence: JevDecisionEvidenceInput;
    }
  | {
      readonly status: "unmatched" | "ambiguous" | "low_confidence";
      readonly evidence: JevDecisionEvidenceInput;
    }
  | { readonly status: "unavailable" };

export interface EventSemanticAligner {
  align(
    draft: EventAcquisitionDraft,
    candidates: readonly CatalogEventMatch[],
  ): Promise<EventAlignmentResult>;
}

const normalize = normalizeMatchText;

function isDraft(
  value: EventAcquisitionDraft | CatalogEventMatch,
): value is EventAcquisitionDraft {
  return "proposal" in value;
}

function instants(
  value: EventAcquisitionDraft | CatalogEventMatch,
): Set<number> {
  if (isDraft(value)) {
    return new Set(
      value.proposal.occurrences.map((occurrence) =>
        Date.parse(occurrence.startsAt),
      ),
    );
  }
  return new Set(
    value.occurrences.map((occurrence) => Date.parse(occurrence.startsAt)),
  );
}

function hasSharedInstant(
  draft: EventAcquisitionDraft,
  candidate: CatalogEventMatch,
): boolean {
  const existing = instants(candidate);
  return [...instants(draft)].some((instant) => existing.has(instant));
}

/**
 * Both sides publish start times and none of them is shared, e.g. 13:00 vs
 * 18:00. Such a pair is treated as distinct performances (matinee / soirée),
 * not as a merge candidate.
 */
function hasConflictingInstants(
  draft: EventAcquisitionDraft,
  candidate: CatalogEventMatch,
): boolean {
  return (
    draft.proposal.occurrences.length > 0 &&
    candidate.occurrences.length > 0 &&
    !hasSharedInstant(draft, candidate)
  );
}

/**
 * The core performance name matches on the same start date, the venues are
 * not known to differ, and the published times do not conflict. A missing
 * venue or a missing time is "no information", not a mismatch (K3 base).
 */
function isCoreTitleSameDay(
  draft: EventAcquisitionDraft,
  candidate: CatalogEventMatch,
): boolean {
  const core = coreTitleKey(draft.proposal.title);
  return (
    core !== "" &&
    core === coreTitleKey(candidate.title) &&
    draft.proposal.startsOn === candidate.startsOn &&
    venueRelation(draft.proposal.venue, candidate.venue) !== "different" &&
    !hasConflictingInstants(draft, candidate)
  );
}

function isPlausible(
  draft: EventAcquisitionDraft,
  candidate: CatalogEventMatch,
): boolean {
  const sameVenue =
    venueRelation(draft.proposal.venue, candidate.venue) === "same";
  const sameTitle =
    normalize(draft.proposal.title) === normalize(candidate.title);
  const overlappingRange =
    draft.proposal.startsOn <= candidate.endsOn &&
    draft.proposal.endsOn >= candidate.startsOn;
  return (
    overlappingRange &&
    ((sameVenue && hasSharedInstant(draft, candidate)) ||
      (sameVenue && sameTitle) ||
      (sameTitle && hasSharedInstant(draft, candidate)) ||
      isCoreTitleSameDay(draft, candidate))
  );
}

/**
 * K2: core title + same start date + same venue (both present), unique.
 * K2 only proposes a merge target for human review; it never auto-resolves.
 */
function coreTitleVenueCandidate(
  draft: EventAcquisitionDraft,
  candidates: readonly CatalogEventMatch[],
): CatalogEventMatch | null {
  const matches = candidates.filter(
    (candidate) =>
      candidate.sourceKey !== null &&
      isCoreTitleSameDay(draft, candidate) &&
      venueRelation(draft.proposal.venue, candidate.venue) === "same",
  );
  return matches.length === 1 ? (matches[0] ?? null) : null;
}

function unionGroups(
  current: CatalogEventMatch["groups"],
  proposed: NonNullable<EventProposalInput["groups"]>,
): NonNullable<EventProposalInput["groups"]> {
  const proposedByKey = new Map(proposed.map((group) => [group.key, group]));
  const currentKeys = new Set(current.map((group) => group.key));
  return [
    ...current.map((group) => ({
      key: group.key,
      displayName:
        proposedByKey.get(group.key)?.displayName ?? group.displayName,
    })),
    ...proposed.filter((group) => !currentKeys.has(group.key)),
  ];
}

function isCrossRoute(
  draft: EventAcquisitionDraft,
  target: CatalogEventMatch,
): boolean {
  return target.sourceKey !== draft.proposal.sourceKey;
}

/**
 * Field priority when a proposal from another route is applied to an existing
 * Event (Issue #1166):
 * - title: a schedule route's title (the performance name itself) replaces a
 *   notice route's (skiyaki) announcement title; otherwise the target keeps its
 *   title.
 * - venue: the non-null side; when both are present the target's is kept.
 * - Event range: the union of both ranges. Occurrences are added by exact
 *   start instant and existing ones are kept (union).
 * - genre: the target's is kept.
 * - groups: the union; a group already on the target is never removed.
 * - source URL / memo: the target's are kept (applied in the shared import
 *   core and {@link planFor}).
 * The function is idempotent so a re-plan of a stored merged proposal yields
 * the same proposal and fingerprint.
 */
function mergeCrossRouteProposal(
  proposal: EventProposalInput,
  target: CatalogEventMatch,
): EventProposalInput {
  const title =
    routeClassOf(proposal.sourceKey) === "schedule" &&
    routeClassOf(target.sourceKey) === "notice"
      ? proposal.title
      : target.title;
  // genre is omitted so the target keeps its own genre.
  const { sourceKey, sourceUrl, memo, occurrences, groups } = proposal;
  return {
    sourceKey,
    ...(sourceUrl === undefined ? {} : { sourceUrl }),
    ...(memo === undefined ? {} : { memo }),
    occurrences,
    title,
    venue: target.venue ?? proposal.venue ?? null,
    startsOn:
      target.startsOn < proposal.startsOn ? target.startsOn : proposal.startsOn,
    endsOn: target.endsOn > proposal.endsOn ? target.endsOn : proposal.endsOn,
    ...(groups === undefined
      ? {}
      : { groups: unionGroups(target.groups, groups) }),
  };
}

function mergedDraftFor(
  draft: EventAcquisitionDraft,
  target: CatalogEventMatch,
): EventAcquisitionDraft {
  return isCrossRoute(draft, target)
    ? { ...draft, proposal: mergeCrossRouteProposal(draft.proposal, target) }
    : draft;
}

function deterministicCrossSourceMatch(
  draft: EventAcquisitionDraft,
  candidates: readonly CatalogEventMatch[],
): CatalogEventMatch | null {
  const matches = candidates.filter(
    (candidate) =>
      candidate.sourceKey !== null &&
      normalize(draft.proposal.venue ?? null) !== "" &&
      normalize(draft.proposal.venue ?? null) === normalize(candidate.venue) &&
      hasSharedInstant(draft, candidate),
  );
  return matches.length === 1 ? (matches[0] ?? null) : null;
}

function planFor(
  draft: EventAcquisitionDraft,
  current: CatalogEventMatch | null,
): EventPlanInput {
  if (current === null) {
    return {
      action: "create",
      detailsChanged: false,
      rangeChanged: false,
      newOccurrences: draft.proposal.occurrences,
      keptOccurrences: 0,
      genrePlan: { changed: draft.proposal.genre !== undefined },
      groupsPlan: { changed: draft.proposal.groups !== undefined },
    };
  }
  const currentInstants = instants(current);
  const newOccurrences = draft.proposal.occurrences.filter(
    (occurrence) => !currentInstants.has(Date.parse(occurrence.startsAt)),
  );
  const currentByInstant = new Map(
    current.occurrences.map((occurrence) => [
      Date.parse(occurrence.startsAt),
      occurrence,
    ]),
  );
  const endsAtFixes = draft.proposal.occurrences.flatMap((occurrence) => {
    const existing = currentByInstant.get(Date.parse(occurrence.startsAt));
    if (
      existing === undefined ||
      occurrence.endsAt === null ||
      occurrence.endsAt === undefined ||
      (existing.endsAt !== null &&
        Date.parse(existing.endsAt) === Date.parse(occurrence.endsAt))
    ) {
      return [];
    }
    return [
      {
        startsAt: occurrence.startsAt,
        from: existing.endsAt,
        endsAt: occurrence.endsAt,
      },
    ];
  });
  const doorsAtFixes = draft.proposal.occurrences.flatMap((occurrence) => {
    const existing = currentByInstant.get(Date.parse(occurrence.startsAt));
    if (
      existing === undefined ||
      occurrence.doorsAt === null ||
      occurrence.doorsAt === undefined ||
      (existing.doorsAt !== null &&
        Date.parse(existing.doorsAt) === Date.parse(occurrence.doorsAt))
    ) {
      return [];
    }
    return [
      {
        startsAt: occurrence.startsAt,
        from: existing.doorsAt,
        doorsAt: occurrence.doorsAt,
      },
    ];
  });
  const proposedInstants = instants(draft);
  const keptOccurrences = current.occurrences.filter(
    (occurrence) => !proposedInstants.has(Date.parse(occurrence.startsAt)),
  ).length;
  // A cross-route merge keeps the target's source URL and memo; the shared
  // import core applies the same rule at write time.
  const keepsTargetSource = isCrossRoute(draft, current);
  const detailsChanged =
    current.title !== draft.proposal.title ||
    current.venue !== (draft.proposal.venue ?? null) ||
    (!keepsTargetSource &&
      (current.sourceUrl !== (draft.proposal.sourceUrl ?? null) ||
        current.memo !== (draft.proposal.memo ?? null)));
  const rangeChanged =
    current.startsOn !== draft.proposal.startsOn ||
    current.endsOn !== draft.proposal.endsOn;
  const genreChanged =
    draft.proposal.genre === undefined
      ? false
      : draft.proposal.genre !== current.genreKey;
  const groupsChanged =
    draft.proposal.groups === undefined
      ? false
      : draft.proposal.groups.length !== current.groups.length ||
        draft.proposal.groups.some((group) =>
          current.groups.every(
            (existing) =>
              existing.key !== group.key ||
              existing.displayName !== group.displayName,
          ),
        );
  return {
    action:
      detailsChanged ||
      rangeChanged ||
      newOccurrences.length > 0 ||
      endsAtFixes.length > 0 ||
      doorsAtFixes.length > 0
        ? "update"
        : "unchanged",
    detailsChanged,
    rangeChanged,
    newOccurrences,
    endsAtFixes,
    doorsAtFixes,
    keptOccurrences,
    genrePlan: { changed: genreChanged },
    groupsPlan: { changed: groupsChanged },
  };
}

function fingerprint(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function result(
  source: OfficialSourceDefinition,
  draft: EventAcquisitionDraft,
  plan: EventPlanInput,
  match: Omit<EventPlanningResult, "plan" | "planFingerprint">,
  current: CatalogEventMatch | null,
): EventPlanningResult {
  const currentByInstant = new Map(
    current?.occurrences.map((occurrence) => [
      Date.parse(occurrence.startsAt),
      occurrence,
    ]) ?? [],
  );
  const publishedEndMissing =
    source.id === "event.kabuki-bito.schedule" &&
    current?.sourceKey === draft.proposal.sourceKey &&
    draft.proposal.occurrences.some((occurrence) => {
      const existing = currentByInstant.get(Date.parse(occurrence.startsAt));
      return (
        existing?.endsAt !== null &&
        existing?.endsAt !== undefined &&
        (occurrence.endsAt === null || occurrence.endsAt === undefined)
      );
    });
  return {
    ...match,
    plan,
    ...(publishedEndMissing
      ? { holdReason: "published_end_missing" as const }
      : {}),
    planFingerprint: fingerprint({
      proposal: draft.proposal,
      plan,
      match,
      current,
    }),
  };
}

function preserveTakarazukaDetails(
  source: OfficialSourceDefinition,
  proposal: EventProposalInput,
  current: CatalogEventMatch,
): EventProposalInput {
  let sourceUrl = proposal.sourceUrl ?? null;
  if (current.sourceUrl !== null) {
    try {
      sourceUrl = assertAllowedSourceUrl(source, current.sourceUrl);
    } catch {
      // A legacy non-official URL is not carried into an official candidate.
    }
  }
  return {
    ...proposal,
    title: current.title,
    venue: current.venue,
    sourceUrl,
    memo: current.memo,
  };
}

export function createEventCandidatePlanner(
  repository: EventCandidateMatchRepository,
  aligner: EventSemanticAligner,
): Pick<OfficialImportCandidatePlanner, "planEvent"> {
  return {
    async planEvent(
      source: OfficialSourceDefinition,
      draft: EventAcquisitionDraft,
    ) {
      const exact = await repository.findExactBySourceKey(
        draft.proposal.sourceKey,
      );
      if (exact !== null) {
        let plannedDraft =
          source.id === "event.takarazuka.revue" && !isCrossRoute(draft, exact)
            ? {
                ...draft,
                proposal: preserveTakarazukaDetails(
                  source,
                  draft.proposal,
                  exact,
                ),
              }
            : // An alias resolves a reviewed merge source key to its target.
              mergedDraftFor(draft, exact);
        if (!isCrossRoute(draft, exact)) {
          const aliasKeys = await repository.findMergeAliasKeys(exact.id);
          if (aliasKeys.length > 0) {
            const proposal = plannedDraft.proposal;
            // A representative refresh is not allowed to remove contributions
            // from its merged aliases. Keep normal same-source time corrections.
            plannedDraft = {
              ...plannedDraft,
              proposal: {
                ...proposal,
                ...(proposal.groups === undefined
                  ? {}
                  : { groups: unionGroups(exact.groups, proposal.groups) }),
                ...(routeClassOf(proposal.sourceKey) === "notice" &&
                aliasKeys.some((key) => routeClassOf(key) === "schedule")
                  ? { title: exact.title }
                  : {}),
              },
            };
          }
        }
        const planned = result(
          source,
          plannedDraft,
          planFor(plannedDraft, exact),
          {
            deterministicMatchStatus: "matched",
            semanticMatchStatus: "not_used",
            resolvedEventId: exact.id,
          },
          exact,
        );
        return plannedDraft === draft
          ? planned
          : { ...planned, proposal: plannedDraft.proposal };
      }

      const candidates = await repository.findPotentialMatches(
        draft.proposal.startsOn,
        draft.proposal.endsOn,
      );
      const plausible = candidates.filter((candidate) =>
        isPlausible(draft, candidate),
      );
      if (plausible.length === 0) {
        return result(
          source,
          draft,
          planFor(draft, null),
          {
            deterministicMatchStatus: "unmatched",
            semanticMatchStatus: "not_used",
            resolvedEventId: null,
          },
          null,
        );
      }

      const manualPossibleDuplicate = plausible.some(
        (candidate) => candidate.sourceKey === null,
      );
      const deterministic = deterministicCrossSourceMatch(draft, plausible);
      if (!manualPossibleDuplicate && deterministic !== null) {
        // K4 (venue + shared start instant): the current automatic rule.
        const merged = mergedDraftFor(draft, deterministic);
        const planned = result(
          source,
          merged,
          planFor(merged, deterministic),
          {
            deterministicMatchStatus: "matched",
            semanticMatchStatus: "not_used",
            resolvedEventId: deterministic.id,
          },
          deterministic,
        );
        return merged === draft
          ? planned
          : { ...planned, proposal: merged.proposal };
      }

      // K2, K3 and semantic matches only propose a merge target. The
      // candidate stays in identity review (semantic status is not
      // `not_used`) and a reviewer confirms the target before any write.
      const suggestMergeTarget = (
        target: CatalogEventMatch,
        semanticMatchStatus: NonNullable<
          EventPlanningResult["semanticMatchStatus"]
        >,
        jevDecisionEvidence: JevDecisionEvidenceInput | null,
      ): EventPlanningResult => {
        const merged = mergedDraftFor(draft, target);
        const planned = result(
          source,
          merged,
          planFor(merged, target),
          {
            deterministicMatchStatus: "unresolved",
            semanticMatchStatus,
            resolvedEventId: target.id,
            jevDecisionEvidence,
          },
          target,
        );
        return merged === draft
          ? planned
          : { ...planned, proposal: merged.proposal };
      };

      const alignment = await aligner.align(draft, plausible);
      if (manualPossibleDuplicate) {
        return result(
          source,
          draft,
          planFor(draft, null),
          {
            deterministicMatchStatus: "ambiguous",
            semanticMatchStatus:
              alignment.status === "unavailable"
                ? "low_confidence"
                : alignment.status,
            resolvedEventId: null,
            jevDecisionEvidence:
              alignment.status === "unavailable" ? null : alignment.evidence,
          },
          null,
        );
      }
      if (alignment.status === "matched") {
        const matched = plausible.find(
          (candidate) => candidate.id === alignment.eventId,
        );
        if (matched !== undefined && alignment.confidence >= 0.85) {
          return suggestMergeTarget(matched, "matched", alignment.evidence);
        }
      }
      if (alignment.status === "unmatched") {
        return result(
          source,
          draft,
          planFor(draft, null),
          {
            deterministicMatchStatus: "unresolved",
            semanticMatchStatus: "unmatched",
            resolvedEventId: null,
            jevDecisionEvidence: alignment.evidence,
          },
          null,
        );
      }
      const semanticUndecided =
        alignment.status === "ambiguous" ? "ambiguous" : "low_confidence";
      const coreTitleVenue = coreTitleVenueCandidate(draft, plausible);
      if (coreTitleVenue !== null) {
        return suggestMergeTarget(
          coreTitleVenue,
          semanticUndecided,
          alignment.status === "unavailable" ? null : alignment.evidence,
        );
      }
      return result(
        source,
        draft,
        planFor(draft, null),
        {
          deterministicMatchStatus: "unresolved",
          semanticMatchStatus: semanticUndecided,
          resolvedEventId: null,
          jevDecisionEvidence:
            alignment.status === "unavailable" ? null : alignment.evidence,
        },
        null,
      );
    },
  };
}
