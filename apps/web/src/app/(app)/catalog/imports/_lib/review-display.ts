import type {
  EventReviewProposal,
  OfficialImportReviewCandidate,
} from "@/lib/data/reads/official-import-review-types";

/**
 * A pending candidate whose exact catalog identity already matches and whose
 * plan has no changes needs no review, so the queue does not list it.
 */
export function isUnchangedPendingCandidate(
  candidate: OfficialImportReviewCandidate,
): boolean {
  return (
    candidate.reviewStatus === "pending" &&
    candidate.applyStatus === "not_started" &&
    !candidate.plan.hasChanges &&
    !candidate.recoveryReviewRequired &&
    candidate.match.deterministicStatus === "matched" &&
    candidate.match.semanticStatus === "not_used" &&
    (candidate.kind === "event"
      ? candidate.currentEvent?.sourceKey === candidate.proposal.sourceKey
      : candidate.currentTicketOpportunity?.sourceKey ===
        candidate.proposal.sourceKey)
  );
}

/** Candidates the review tab lists, in loader order. */
export function actionableCandidates(
  candidates: readonly OfficialImportReviewCandidate[],
): readonly OfficialImportReviewCandidate[] {
  return candidates.filter(
    (candidate) => !isUnchangedPendingCandidate(candidate),
  );
}

// The loader carries the genre key only. These are the seeded genre rows
// (supabase/migrations/20260828000400_create_event_classification.sql); an
// unknown key is shown as-is rather than guessed.
const SEEDED_GENRE_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  takarazuka: "宝塚",
  kabuki: "歌舞伎",
  idol: "アイドル",
};

function genreDisplayName(genre: string | null): string | null {
  if (genre === null) return null;
  return SEEDED_GENRE_DISPLAY_NAMES[genre] ?? genre;
}

/** 分類: genre and groups of an Event proposal, e.g. "宝塚・雪組". */
export function eventClassificationLabel(
  proposal: EventReviewProposal,
): string | null {
  const parts = [
    genreDisplayName(proposal.genre),
    ...proposal.groups.map((group) => group.displayName),
  ].filter((part): part is string => part !== null && part.length > 0);
  return parts.length === 0 ? null : parts.join("・");
}

export interface CandidateKindDisplay {
  readonly label: string;
  /** `subtle` is the new-Event marker; everything else is `outline`. */
  readonly tone: "subtle" | "outline";
}

export function candidateKindDisplay(
  candidate: OfficialImportReviewCandidate,
): CandidateKindDisplay {
  if (candidate.proposal.kind === "ticket_opportunity") {
    return { label: "チケット受付", tone: "outline" };
  }
  return candidate.plan.action === "create"
    ? { label: "新しいイベント", tone: "subtle" }
    : { label: "イベント", tone: "outline" };
}

function monthDay(date: string): string {
  const [, month, day] = date.split("-");
  return `${Number(month)}/${Number(day)}`;
}

/** The secondary line of a queue row: 分類 and what the candidate changes. */
export function candidateRowMeta(
  candidate: OfficialImportReviewCandidate,
): string {
  const proposal = candidate.proposal;
  if (proposal.kind === "event") {
    const scope =
      proposal.occurrences.length > 1
        ? `公演回 ${proposal.occurrences.length}回`
        : proposal.startsOn === proposal.endsOn
          ? monthDay(proposal.startsOn)
          : `${monthDay(proposal.startsOn)}〜${monthDay(proposal.endsOn)}`;
    return [eventClassificationLabel(proposal), scope]
      .filter((part): part is string => part !== null)
      .join("・");
  }
  if (candidate.plan.action === "create")
    return `${proposal.displayName}を追加`;
  if (candidate.plan.action === "update")
    return `${proposal.displayName}を変更`;
  return proposal.displayName;
}

export interface CandidateRowName {
  readonly text: string;
  /** Performance names use the performance typeface. */
  readonly performance: boolean;
}

/**
 * The name line of a queue row and the candidate sheet title. A ticket
 * candidate is named by its target Event when the loader resolved one.
 */
export function candidateRowName(
  candidate: OfficialImportReviewCandidate,
): CandidateRowName {
  if (candidate.proposal.kind === "event") {
    return { text: candidate.proposal.title, performance: true };
  }
  return candidate.currentEvent === null
    ? { text: candidate.proposal.displayName, performance: false }
    : { text: candidate.currentEvent.title, performance: true };
}

export function isQueuedApplyLeaseExpired(
  candidate: OfficialImportReviewCandidate,
): boolean {
  return (
    candidate.applyStatus === "queued" &&
    candidate.applyLeaseExpiresAt !== null &&
    Date.parse(candidate.applyLeaseExpiresAt) <= Date.now()
  );
}

export function candidateStatusLabel(
  candidate: OfficialImportReviewCandidate,
): string {
  if (candidate.reviewStatus === "pending") return "確認待ち";
  if (candidate.reviewStatus === "blocked_for_identity_review")
    return "同一性確認が必要";
  if (isQueuedApplyLeaseExpired(candidate)) return "反映再試行待ち";
  if (candidate.applyStatus === "queued") return "反映処理中";
  if (candidate.applyStatus === "failed") return "反映失敗";
  return "承認済み・反映待ち";
}

/**
 * The third line of a queue row: why the candidate cannot be approved, or
 * the state of an already-approved candidate. A plain pending row has none.
 */
export function candidateRowNote(
  candidate: OfficialImportReviewCandidate,
): string | null {
  if (candidate.blockedReason !== null) return candidate.blockedReason;
  if (candidate.reviewStatus === "pending") return null;
  return candidateStatusLabel(candidate);
}

/** 期間 of an Event proposal, e.g. "2027年2月6日〜3月15日". */
export function formatProposalPeriod(startsOn: string, endsOn: string): string {
  const [startYear, startMonth, startDay] = startsOn.split("-").map(Number);
  const [endYear, endMonth, endDay] = endsOn.split("-").map(Number);
  const start = `${startYear}年${startMonth}月${startDay}日`;
  if (startsOn === endsOn) return start;
  const end =
    endYear === startYear
      ? `${endMonth}月${endDay}日`
      : `${endYear}年${endMonth}月${endDay}日`;
  return `${start}〜${end}`;
}

function startTime(value: string): string {
  return new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

/** Distinct start times of the proposed occurrences, in time-of-day order. */
export function distinctStartTimes(
  occurrences: EventReviewProposal["occurrences"],
): readonly string[] {
  return [
    ...new Set(occurrences.map((occurrence) => startTime(occurrence.startsAt))),
  ].sort();
}

export function canBulkApprove(
  candidate: OfficialImportReviewCandidate,
): boolean {
  const { proposal, match, currentEvent } = candidate;
  if (
    candidate.reviewStatus !== "pending" ||
    candidate.applyStatus !== "not_started" ||
    candidate.blockedReason !== null ||
    candidate.recoveryReviewRequired ||
    !candidate.plan.hasChanges ||
    match.semanticStatus !== "not_used" ||
    match.jev !== null ||
    /★|確認|注記|終演|要注意/u.test(
      [
        proposal.kind === "event" ? proposal.title : proposal.displayName,
        proposal.memo,
        ...Object.values(candidate.evidence),
        ...candidate.plan.changes,
      ].join(" "),
    )
  )
    return false;

  if (proposal.kind === "ticket_opportunity")
    return (
      match.deterministicStatus === "matched" &&
      currentEvent !== null &&
      currentEvent.sourceKey === proposal.eventSourceKey &&
      (candidate.currentTicketOpportunity === null ||
        candidate.currentTicketOpportunity.eventId === currentEvent.id)
    );

  // The Takarazuka parser strips stars before saving occurrence times.
  if (
    candidate.sourceId === "event.takarazuka.revue" &&
    proposal.occurrences.length > 0
  )
    return false;
  if (proposal.occurrences.some((item) => item.endsAt !== null)) return false;
  return match.deterministicStatus === "unmatched"
    ? candidate.plan.action === "create" && currentEvent === null
    : match.deterministicStatus === "matched" &&
        currentEvent?.sourceKey === proposal.sourceKey;
}
