"use client";

import { cn } from "cn";
import type { OfficialImportReviewCandidate } from "@/lib/data/reads/official-import-review-types";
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

export function CandidateRow({
  candidate,
  onOpen,
}: {
  candidate: OfficialImportReviewCandidate;
  onOpen: () => void;
}) {
  const name = candidateRowName(candidate);
  const note = candidateRowNote(candidate);
  return (
    <li className="border-b border-border">
      <button
        type="button"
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
    </li>
  );
}
