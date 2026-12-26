"use client";

import { cn } from "cn";
import { useMemo, type ReactNode } from "react";
import { applyFailureMessage } from "./CandidateActions";
import { formatOccurrenceTime, milestoneWhen } from "./CandidateDetails";
import type {
  EventReviewOccurrence,
  TicketOpportunityReviewProposal,
  OfficialImportReviewCandidate,
} from "@/lib/data/reads/official-import-review-types";
import {
  candidateKindDisplay,
  candidateRowMeta,
  candidateRowName,
  candidateRowNote,
  type CandidateKindDisplay,
} from "../../_lib/review-display";

export function KindMarker({ kind }: { kind: CandidateKindDisplay }) {
  return (
    <span
      className={cn(
        "w-fit shrink-0 rounded-badge px-[5px] text-[11px]",
        kind.tone === "subtle"
          ? "bg-band-fill py-px text-band-text"
          : "border border-input py-0 text-text-tertiary",
      )}
    >
      {kind.label}
    </span>
  );
}

function InfoIcon() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="12"
      width="12"
      viewBox="0 0 12 12"
      stroke="currentColor"
      strokeWidth="1.5"
      className="shrink-0"
    >
      <circle cx="6" cy="6" r="5" />
      <path d="M6 3.5v3M6 8.3v.2" />
    </svg>
  );
}

function ChevronIcon() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="16"
      width="16"
      viewBox="0 0 16 16"
      stroke="currentColor"
      strokeWidth="1.6"
      className="text-icon-affordance"
    >
      <path d="M6 3l5 5-5 5" />
    </svg>
  );
}

function reviewDiff(candidate: OfficialImportReviewCandidate) {
  const { proposal, currentEvent, currentTicketOpportunity } = candidate;
  const changes: string[] = [];
  function compare(
    label: string,
    before: string | undefined | null,
    after: string | null,
  ) {
    if ((before ?? null) !== after)
      changes.push(`${label} ${before || "なし"} → ${after || "なし"}`);
  }
  if (proposal.kind === "event") {
    compare("会場", currentEvent?.venue, proposal.venue);
    compare(
      "期間",
      currentEvent && `${currentEvent.startsOn}〜${currentEvent.endsOn}`,
      `${proposal.startsOn}〜${proposal.endsOn}`,
    );
    const times = (items: readonly EventReviewOccurrence[]) =>
      items
        .map((item) =>
          [
            formatOccurrenceTime(item.startsAt),
            item.doorsAt && "開場 " + formatOccurrenceTime(item.doorsAt),
            item.endsAt && "終演 " + formatOccurrenceTime(item.endsAt),
          ]
            .filter(Boolean)
            .join(" "),
        )
        .sort();
    const current = currentEvent?.occurrences ?? [];
    const applied = new Map(
      current.map((item) => [Date.parse(item.startsAt), item]),
    );
    for (const item of proposal.occurrences) {
      const instant = Date.parse(item.startsAt);
      const existing = applied.get(instant);
      applied.set(instant, {
        startsAt: item.startsAt,
        doorsAt: item.doorsAt ?? existing?.doorsAt ?? null,
        endsAt: item.endsAt ?? existing?.endsAt ?? null,
      });
    }
    const before = times(current);
    const after = times([...applied.values()]);
    compare(
      "開演日時",
      before.filter((time) => !after.includes(time)).join("、"),
      after.filter((time) => !before.includes(time)).join("、"),
    );
  } else {
    const schedule = (items: TicketOpportunityReviewProposal["milestones"]) =>
      items
        .map((item) => item.type + " " + milestoneWhen(item))
        .sort()
        .join("、");
    compare(
      "販売日程・締切",
      schedule(currentTicketOpportunity?.milestones ?? []),
      schedule(proposal.milestones),
    );
    compare(
      "対象日時",
      currentTicketOpportunity?.targetOccurrences.join("、") ?? "",
      proposal.targetOccurrences.join("、"),
    );
  }
  return changes.join(" ／ ") || candidate.plan.changes.join("、");
}

export function CandidateRow({
  selection,
  busy,
  candidate,
  onOpen,
}: {
  candidate: OfficialImportReviewCandidate;
  selection: ReactNode;
  busy: boolean;
  onOpen: () => void;
}) {
  const name = candidateRowName(candidate);
  const note = candidateRowNote(candidate);
  const diff = useMemo(() => reviewDiff(candidate), [candidate]);
  return (
    <li className="border-b border-border">
      {selection}
      <button
        type="button"
        disabled={busy}
        onClick={onOpen}
        aria-haspopup="dialog"
        className="grid min-h-[64px] w-full grid-cols-[1fr_16px] items-center gap-sm bg-transparent py-[10px] text-left text-foreground outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <span className="flex min-w-0 flex-col gap-[3px]">
          <span className="flex items-center gap-[6px]">
            <KindMarker kind={candidateKindDisplay(candidate)} />
            <span className="min-w-0 text-label text-muted-foreground">
              {candidateRowMeta(candidate)}
            </span>
          </span>
          <span
            className={cn(
              "text-[15px]",
              name.performance && "font-performance font-bold",
            )}
          >
            {name.text}
          </span>
          {note === null ? null : (
            <span className="inline-flex items-center gap-xs text-label text-text-tertiary">
              <InfoIcon />
              {note}
            </span>
          )}
        </span>
        <ChevronIcon />
      </button>
      <p className="mb-xs break-all text-body-sm text-muted-foreground">
        {diff}
      </p>
      {candidate.applyStatus === "failed" && (
        <p className="text-body-sm text-destructive">
          {candidate.applyFailureClassification}{" "}
          {applyFailureMessage(candidate)}
        </p>
      )}
    </li>
  );
}
