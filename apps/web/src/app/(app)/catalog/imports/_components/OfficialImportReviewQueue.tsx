"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { cn } from "cn";
import {
  Button,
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
  isQueuedApplyLeaseExpired,
  canBulkApprove,
  candidateStatusLabel,
  candidateKindDisplay,
  candidateRowName,
} from "../_lib/review-display";
import {
  CandidateActions,
  actionFailure,
  applyFailureMessage,
  displayTitle,
  KABUKI_EVENT_SOURCE_ID,
  startedWorkflowRunId,
} from "./review-queue/CandidateActions";
import { CandidateDetails } from "./review-queue/CandidateDetails";
import { CandidateRow, KindMarker } from "./review-queue/CandidateRow";
import {
  StartedApplyRunCheck,
  StartedApplyRunChecks,
} from "./review-queue/StartedApplyRunChecks";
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
  applyStatusAction,
}: OfficialImportReviewQueueProps) {
  // Keep workflow checks available even after applied rows leave the queue.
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
  const restored = candidates.filter(
    (item) =>
      item.applyStatus === "queued" &&
      !isQueuedApplyLeaseExpired(item) &&
      !startedRuns.some((run) => run.candidateId === item.id),
  );
  const shownCandidate =
    openCandidate === null
      ? null
      : (candidates.find((item) => item.id === openCandidate.id) ??
        openCandidate);

  return (
    <div className="flex flex-col gap-section">
      <QueueBody
        reviewAction={reviewAction}
        applyAction={applyAction}
        onStarted={onKabukiApplyStarted}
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
      {applyStatusAction && restored.length > 0 && (
        <section aria-label="反映処理中">
          <h2>反映処理中</h2>
          <ul>
            {restored.map((item) => (
              <StartedApplyRunCheck
                key={item.id}
                title={displayTitle(item)}
                read={() => applyStatusAction({ candidateId: item.id })}
              />
            ))}
          </ul>
        </section>
      )}
      {runChecks}
    </div>
  );
}

function QueueBody({
  reviewAction,
  applyAction,
  onStarted,
  state,
  candidates,
  onOpen,
}: {
  reviewAction: OfficialImportReviewAction;
  applyAction: OfficialImportApplyAction;
  onStarted: ((run: StartedApplyRun) => void) | undefined;
  state: ReadState<readonly OfficialImportReviewCandidate[]>;
  candidates: readonly OfficialImportReviewCandidate[];
  onOpen: (candidate: OfficialImportReviewCandidate) => void;
}) {
  const router = useRouter();
  const [source, setSource] = useState("");
  const [run, setRun] = useState("");
  const [status, setStatus] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, start] = useTransition();
  const [results, setResults] = useState<{ id: string; message: string }[]>([]);
  const statusOf = (item: OfficialImportReviewCandidate) =>
    item.reviewStatus === "blocked_for_identity_review"
      ? "紐づけ待ち"
      : candidateStatusLabel(item);
  const scoped = candidates.filter(
    (item) => !source || item.sourceId === source,
  );
  const visible = scoped.filter(
    (item) =>
      (!run || item.runId === run) && (!status || statusOf(item) === status),
  );
  const chosen = visible.filter(
    (item) => selected.includes(item.id) && canBulkApprove(item),
  );
  const activeRun = chosen[0]?.runId;

  function submit() {
    if (busy || !activeRun || chosen.some((item) => item.runId !== activeRun))
      return;
    if (
      !window.confirm(
        `同じ実行の${chosen.length}件を承認して反映しますか？\n${chosen.map(displayTitle).join("\n")}`,
      )
    )
      return;
    setResults([]);
    setSelected([]);
    start(async () => {
      for (const item of chosen) {
        let message: string;
        try {
          const candidateId = item.id;
          const error = actionFailure(
            await reviewAction({ candidateId, decision: "approved" }),
          );
          if (error !== null) message = "承認失敗 " + error;
          else {
            const result = await applyAction({ candidateId });
            const failure = actionFailure(result);
            message =
              failure === null
                ? "承認済み・反映開始"
                : "承認済み・反映開始失敗 " + failure;
            const workflowRunId = startedWorkflowRunId(result?.data);
            if (
              failure === null &&
              workflowRunId &&
              item.kind === "event" &&
              item.sourceId === KABUKI_EVENT_SOURCE_ID
            )
              onStarted?.({
                candidateId,
                workflowRunId,
                title: displayTitle(item),
              });
          }
        } catch {
          message = "結果を確認できません。最新の状態を確認してください。";
        }
        setResults((previous) => [
          ...previous,
          {
            id: item.id,
            message: `${displayTitle(item)}（${item.id}） ${message}`,
          },
        ]);
      }
      setStatus("");
      router.refresh();
    });
  }
  function filter(
    label: string,
    value: string,
    options: string[],
    update: (value: string) => void,
  ) {
    return (
      <label className="flex min-w-0 flex-col text-body-sm">
        {label}
        <select
          className="min-h-10 max-w-full rounded border border-input bg-card"
          disabled={busy}
          value={value}
          onChange={(event) => {
            setSelected([]);
            update(event.target.value);
          }}
        >
          <option value="">すべて</option>
          {[...new Set([...options, ...(value ? [value] : [])])].map(
            (option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ),
          )}
        </select>
      </label>
    );
  }
  const feedback = (
    <div aria-live="polite">
      {results.map(({ id, message }) => {
        const failed = candidates.find(
          (item) => item.id === id && item.applyStatus === "failed",
        );
        return (
          <p className="break-all text-body-sm" key={id}>
            {message}{" "}
            {failed && (
              <>
                ・反映失敗 {failed.applyFailureClassification}{" "}
                {applyFailureMessage(failed)}
              </>
            )}
          </p>
        );
      })}
    </div>
  );
  if (state.variant !== "populated") {
    return (
      <>
        {state.variant === "empty" && feedback}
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
      </>
    );
  }
  if (candidates.length === 0) {
    return (
      <>
        {feedback}
        <StatePanel variant="empty" title="確認が必要な候補はありません" />
      </>
    );
  }
  return (
    <div className="flex flex-col">
      <p className="m-0 mb-2xs text-[13px] text-muted-foreground">
        押して内容を確かめ、承認するとカタログに反映します。
      </p>
      <div className="grid gap-xs sm:grid-cols-3">
        {filter(
          "取り込み元",
          source,
          candidates.map((item) => item.sourceId),
          (value) => {
            setSource(value);
            setRun("");
          },
        )}
        {filter(
          "取り込み実行（run）",
          run,
          scoped.map((item) => item.runId),
          setRun,
        )}
        {filter("状態", status, candidates.map(statusOf), setStatus)}
      </div>
      <p className="my-xs text-body-sm">
        同じ実行の候補を1件ずつ選んでください。絞り込みを変えると選択は解除されます。
      </p>
      <Button
        type="button"
        disabled={busy || chosen.length === 0}
        onClick={submit}
      >
        選択して承認して反映（{chosen.length}件）
      </Button>
      {feedback}
      {!visible.length && <p>条件に合う候補はありません。</p>}
      <ul aria-label="確認待ちの候補" className="flex flex-col">
        {visible.map((candidate) => (
          <CandidateRow
            key={candidate.id}
            candidate={candidate}
            busy={busy}
            selection={
              <div className="mt-sm break-all text-label text-muted-foreground">
                {canBulkApprove(candidate) ? (
                  <label>
                    <input
                      type="checkbox"
                      aria-label={displayTitle(candidate) + "を選択"}
                      disabled={
                        busy || (!!activeRun && candidate.runId !== activeRun)
                      }
                      checked={selected.includes(candidate.id)}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        setSelected((ids) =>
                          checked
                            ? [...ids, candidate.id]
                            : ids.filter((id) => id !== candidate.id),
                        );
                      }}
                    />{" "}
                    選択{" "}
                  </label>
                ) : candidate.reviewStatus === "pending" ? (
                  "個別確認 ・ "
                ) : null}
                {candidate.sourceId} ・ {statusOf(candidate)} ・ run{" "}
                {candidate.runId}
              </div>
            }
            onOpen={() => {
              setSelected([]);
              onOpen(candidate);
            }}
          />
        ))}
      </ul>
    </div>
  );
}
