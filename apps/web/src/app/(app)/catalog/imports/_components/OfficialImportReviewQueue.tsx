"use client";

import { useState } from "react";
import { cn } from "cn";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetTitle,
  StatePanel,
} from "@stage-tracker/ui";
import type { ReadState } from "@/lib/data/read-result";
import type { OfficialImportReviewCandidate } from "@/lib/data/reads/official-import-review-types";
import {
  actionableCandidates,
  candidateKindDisplay,
  candidateRowName,
} from "../_lib/review-display";
import { CandidateActions } from "./review-queue/CandidateActions";
import { CandidateDetails } from "./review-queue/CandidateDetails";
import { CandidateRow, KindMarker } from "./review-queue/CandidateRow";
import { StartedApplyRunChecks } from "./review-queue/StartedApplyRunChecks";
import type {
  OfficialImportApplyAction,
  OfficialImportBindAction,
  OfficialImportDismissAction,
  OfficialImportEventLookupAction,
  OfficialImportReviewAction,
  OfficialImportReviewQueueProps,
  StartedApplyRun,
} from "./review-queue/types";

export { EVENT_MERGE_COPY } from "./review-queue/ManualBindingControls";
export type {
  OfficialImportApplyAction,
  OfficialImportApplyResultAction,
  OfficialImportBindAction,
  OfficialImportDismissAction,
  OfficialImportEventLookupAction,
  OfficialImportReviewAction,
  OfficialImportReviewQueueProps,
} from "./review-queue/types";

function CandidateSheet({
  candidate,
  open,
  onOpenChange,
  reviewAction,
  applyAction,
  dismissAction,
  bindAction,
  mergeAction,
  lookupEventAction,
  onKabukiApplyStarted,
}: {
  candidate: OfficialImportReviewCandidate | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  reviewAction: OfficialImportReviewAction;
  applyAction: OfficialImportApplyAction;
  dismissAction?: OfficialImportDismissAction | undefined;
  bindAction?: OfficialImportBindAction | undefined;
  mergeAction?: OfficialImportBindAction | undefined;
  lookupEventAction?: OfficialImportEventLookupAction | undefined;
  onKabukiApplyStarted?: ((run: StartedApplyRun) => void) | undefined;
}) {
  const name = candidate === null ? null : candidateRowName(candidate);
  return (
    <Sheet open={open && candidate !== null} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        className="h-[620px] data-[side=bottom]:rounded-t-[8px] data-[side=bottom]:border-t-0"
      >
        {candidate === null || name === null ? null : (
          <>
            <div className="grid shrink-0 grid-cols-[1fr_44px] items-start rounded-t-[8px] border-b border-border bg-card pt-[14px] pr-sm pb-compact pl-md">
              <div className="flex flex-col gap-[6px] pt-xs">
                <KindMarker kind={candidateKindDisplay(candidate)} />
                <SheetTitle
                  className={cn(
                    "m-0 text-[21px]! leading-[1.3]! font-bold",
                    name.performance && "font-performance",
                  )}
                >
                  {name.text}
                </SheetTitle>
              </div>
              <SheetClose
                aria-label="閉じる"
                className="flex size-[44px] items-center justify-center bg-transparent text-foreground outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <svg
                  aria-hidden="true"
                  fill="none"
                  height="20"
                  width="20"
                  viewBox="0 0 20 20"
                  stroke="currentColor"
                  strokeWidth="1.8"
                >
                  <path d="M5 5l10 10M15 5L5 15" />
                </svg>
              </SheetClose>
            </div>
            <CandidateDetails
              candidate={candidate}
              bindAction={bindAction}
              mergeAction={mergeAction}
              lookupEventAction={lookupEventAction}
            />
            <CandidateActions
              key={candidate.id}
              candidate={candidate}
              reviewAction={reviewAction}
              applyAction={applyAction}
              dismissAction={dismissAction}
              onKabukiApplyStarted={onKabukiApplyStarted}
            />
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

export function OfficialImportReviewQueue({
  state,
  reviewAction,
  applyAction,
  dismissAction,
  bindAction,
  mergeAction,
  lookupEventAction,
  applyResultAction,
}: OfficialImportReviewQueueProps) {
  // Started Kabuki runs live here, not in a row, because an applied candidate
  // leaves the refreshed queue. Memory only: a hard reload clears them.
  const [startedRuns, setStartedRuns] = useState<readonly StartedApplyRun[]>(
    [],
  );
  // The open sheet follows the refreshed candidate; the last seen copy keeps
  // the sheet and its feedback readable when the candidate leaves the queue.
  const [openCandidate, setOpenCandidate] =
    useState<OfficialImportReviewCandidate | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const onKabukiApplyStarted =
    applyResultAction === undefined
      ? undefined
      : (run: StartedApplyRun) =>
          setStartedRuns((runs) =>
            runs.some((item) => item.workflowRunId === run.workflowRunId)
              ? runs
              : [...runs, run],
          );
  const runChecks =
    applyResultAction === undefined || startedRuns.length === 0 ? null : (
      <StartedApplyRunChecks
        runs={startedRuns}
        applyResultAction={applyResultAction}
      />
    );
  const candidates =
    state.variant === "populated" ? actionableCandidates(state.data) : [];
  const shownCandidate =
    openCandidate === null
      ? null
      : (candidates.find((item) => item.id === openCandidate.id) ??
        openCandidate);

  return (
    <div className="flex flex-col gap-section">
      <QueueBody
        state={state}
        candidates={candidates}
        onOpen={(candidate) => {
          setOpenCandidate(candidate);
          setSheetOpen(true);
        }}
      />
      <CandidateSheet
        candidate={shownCandidate}
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        reviewAction={reviewAction}
        applyAction={applyAction}
        dismissAction={dismissAction}
        bindAction={bindAction}
        mergeAction={mergeAction}
        lookupEventAction={lookupEventAction}
        onKabukiApplyStarted={onKabukiApplyStarted}
      />
      {runChecks}
    </div>
  );
}

function QueueBody({
  state,
  candidates,
  onOpen,
}: {
  state: ReadState<readonly OfficialImportReviewCandidate[]>;
  candidates: readonly OfficialImportReviewCandidate[];
  onOpen: (candidate: OfficialImportReviewCandidate) => void;
}) {
  if (state.variant !== "populated") {
    return (
      <StatePanel
        variant={state.variant}
        title={
          state.variant === "empty"
            ? "確認待ちの候補はありません"
            : state.variant === "unavailable"
              ? "公式情報を確認する権限がありません"
              : "確認待ち候補を読み込めませんでした"
        }
        {...(state.variant === "error"
          ? { description: "時間をおいて再度お試しください。" }
          : {})}
      />
    );
  }
  if (candidates.length === 0) {
    return <StatePanel variant="empty" title="確認が必要な候補はありません" />;
  }
  return (
    <div className="flex flex-col">
      <p className="m-0 mb-2xs text-[13px] text-muted-foreground">
        押して内容を確かめ、承認するとカタログに反映します。
      </p>
      <ul aria-label="確認待ちの候補" className="flex flex-col">
        {candidates.map((candidate) => (
          <CandidateRow
            key={candidate.id}
            candidate={candidate}
            onOpen={() => onOpen(candidate)}
          />
        ))}
      </ul>
    </div>
  );
}
