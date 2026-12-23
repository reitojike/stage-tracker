"use client";

import { useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { cn } from "cn";
import { WriteNotice } from "@stage-tracker/ui";
import type { OfficialImportReviewCandidate } from "@/lib/data/reads/official-import-review-types";
import { isQueuedApplyLeaseExpired } from "../../_lib/review-display";
import type {
  OfficialImportApplyAction,
  OfficialImportDismissAction,
  OfficialImportReviewAction,
  StartedApplyRun,
} from "./types";

const RETRYABLE_APPLY_FAILURES = new Set([
  "write_conflict",
  "provider_unavailable",
  "unexpected",
]);

export const KABUKI_EVENT_SOURCE_ID = "event.kabuki-bito.schedule";

// Values transcribed from the design mock (html/08-import-candidate-sheet.html).
const PRIMARY_ACTION_CLASS =
  "min-h-[48px] rounded-[4px] border-0 bg-primary px-md text-[15px] font-bold text-primary-foreground hover:bg-primary-hover active:bg-primary-active disabled:opacity-(--opacity-disabled) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const SECONDARY_ACTION_CLASS =
  "min-h-[48px] rounded-[4px] border border-input bg-card px-[18px] text-[14px] text-foreground hover:bg-muted active:bg-surface-active disabled:opacity-(--opacity-disabled) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

export function displayTitle(candidate: OfficialImportReviewCandidate): string {
  return candidate.proposal.kind === "event"
    ? candidate.proposal.title
    : candidate.proposal.displayName;
}

export function applyFailureMessage(
  candidate: OfficialImportReviewCandidate,
): string | null {
  const failure = candidate.applyFailureClassification;
  if (failure === null) return null;
  if (failure === "source_changed") {
    return "承認後に現在のカタログ状態または反映ルールが変わりました。新しい候補を取り込み、再確認してください。";
  }
  if (failure === "identity_ambiguous") {
    return "対象の同一性を安全に確定できませんでした。新しい候補で公式IDを再確認してください。";
  }
  if (failure === "target_missing") {
    return "反映先のEventを最新状態から解決できませんでした。新しい候補を取り込み、再確認してください。";
  }
  if (failure === "validation" || failure === "policy_blocked") {
    return "候補が現在の反映ルールを満たしていません。新しい候補を取り込み、再確認してください。";
  }
  return "反映処理に失敗しました。カタログへの不完全な変更は候補の完了として扱われていません。";
}

export function startedWorkflowRunId(data: unknown): string | null {
  return typeof data === "object" &&
    data !== null &&
    "workflowRunId" in data &&
    typeof data.workflowRunId === "string" &&
    data.workflowRunId.length > 0
    ? data.workflowRunId
    : null;
}

interface ActionResult {
  readonly data?: unknown;
  readonly serverError?: { readonly message: string } | undefined;
  readonly validationErrors?: unknown;
}

/** The message of a failed action result, or `null` when it succeeded. */
export function actionFailure(result: ActionResult | undefined): string | null {
  if (result?.serverError) return result.serverError.message;
  if (result?.validationErrors || !result?.data) {
    return "入力内容を確認してください。";
  }
  return null;
}

/**
 * The footer actions of a candidate sheet. 「承認して反映」 calls the
 * unchanged review action and, only after it succeeds, the unchanged apply
 * action, so apply still re-plans against the latest catalog on the server.
 */
export function CandidateActions({
  candidate,
  reviewAction,
  applyAction,
  dismissAction,
  onKabukiApplyStarted,
}: {
  candidate: OfficialImportReviewCandidate;
  reviewAction: OfficialImportReviewAction;
  applyAction: OfficialImportApplyAction;
  dismissAction?: OfficialImportDismissAction | undefined;
  onKabukiApplyStarted?: ((run: StartedApplyRun) => void) | undefined;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [reviewed, setReviewed] = useState(false);
  const [applyStarted, setApplyStarted] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const tracksApplyResult =
    candidate.kind === "event" && candidate.sourceId === KABUKI_EVENT_SOURCE_ID;

  function begin() {
    setNotice(null);
    setErrorMessage(null);
  }

  async function startApply(): Promise<boolean> {
    const result = await applyAction({ candidateId: candidate.id });
    const failure = actionFailure(result);
    if (failure !== null) {
      setErrorMessage(failure);
      return false;
    }
    setApplyStarted(true);
    if (tracksApplyResult && onKabukiApplyStarted !== undefined) {
      const workflowRunId = startedWorkflowRunId(result?.data);
      if (workflowRunId !== null)
        onKabukiApplyStarted({
          candidateId: candidate.id,
          workflowRunId,
          title: displayTitle(candidate),
        });
    }
    return true;
  }

  function approveAndApply() {
    begin();
    startTransition(async () => {
      const review = await reviewAction({
        candidateId: candidate.id,
        decision: "approved",
      });
      const reviewFailure = actionFailure(review);
      if (reviewFailure !== null) {
        setAttempt((value) => value + 1);
        setErrorMessage(reviewFailure);
        return;
      }
      setReviewed(true);
      const started = await startApply();
      setAttempt((value) => value + 1);
      setNotice(
        started ? "承認しました。反映処理を開始しました。" : "承認しました。",
      );
      router.refresh();
    });
  }

  function reject() {
    begin();
    startTransition(async () => {
      const result = await reviewAction({
        candidateId: candidate.id,
        decision: "rejected",
      });
      setAttempt((value) => value + 1);
      const failure = actionFailure(result);
      if (failure !== null) {
        setErrorMessage(failure);
        return;
      }
      setReviewed(true);
      setNotice("却下しました。");
      router.refresh();
    });
  }

  function apply() {
    begin();
    startTransition(async () => {
      const started = await startApply();
      setAttempt((value) => value + 1);
      if (!started) return;
      setNotice("反映処理を開始しました。");
      router.refresh();
    });
  }

  function dismiss() {
    if (dismissAction === undefined) return;
    begin();
    startTransition(async () => {
      const result = await dismissAction({ candidateId: candidate.id });
      setAttempt((value) => value + 1);
      const failure = actionFailure(result);
      if (failure !== null) {
        setErrorMessage(failure);
        return;
      }
      setDismissed(true);
      setNotice("候補を閉じました。履歴は保持されます。");
      router.refresh();
    });
  }

  const blockedTicket =
    candidate.blockedReason !== null &&
    candidate.kind === "ticket_opportunity" &&
    candidate.reviewStatus === "blocked_for_identity_review";
  const queuedLeaseExpired = isQueuedApplyLeaseExpired(candidate);
  const retryable =
    candidate.applyStatus === "not_started" ||
    queuedLeaseExpired ||
    (candidate.applyFailureClassification !== null &&
      RETRYABLE_APPLY_FAILURES.has(candidate.applyFailureClassification));
  const reviewLocked = isPending || reviewed;
  const applyLocked = isPending || applyStarted || dismissed;

  let buttons: ReactNode = null;
  let status: ReactNode = null;
  if (candidate.blockedReason !== null) {
    buttons = blockedTicket ? (
      <button
        type="button"
        className={cn(SECONDARY_ACTION_CLASS, "col-span-2")}
        disabled={reviewLocked}
        onClick={reject}
      >
        取り込み不要として却下
      </button>
    ) : null;
  } else if (candidate.reviewStatus === "pending" && !reviewed) {
    buttons = (
      <>
        <button
          type="button"
          className={PRIMARY_ACTION_CLASS}
          disabled={reviewLocked}
          onClick={approveAndApply}
        >
          承認して反映
        </button>
        <button
          type="button"
          className={SECONDARY_ACTION_CLASS}
          disabled={reviewLocked}
          onClick={reject}
        >
          却下
        </button>
      </>
    );
  } else if (candidate.reviewStatus !== "pending") {
    const failureMessage = applyFailureMessage(candidate);
    status = (
      <>
        {failureMessage === null ? null : (
          <p role="alert" className="text-body-sm text-destructive">
            {failureMessage}
          </p>
        )}
        {candidate.applyStatus === "queued" && !queuedLeaseExpired ? (
          <p className="text-body-sm text-muted-foreground">
            反映処理を実行中です。しばらくしてから画面を更新してください。
          </p>
        ) : null}
      </>
    );
    const applyButton =
      (candidate.applyStatus !== "queued" || queuedLeaseExpired) &&
      retryable ? (
        <button
          type="button"
          className={cn(
            PRIMARY_ACTION_CLASS,
            candidate.applyStatus === "failed" && dismissAction !== undefined
              ? null
              : "col-span-2",
          )}
          disabled={applyLocked}
          onClick={apply}
        >
          {candidate.applyStatus === "not_started"
            ? "カタログへ反映"
            : "反映を再試行"}
        </button>
      ) : null;
    const dismissButton =
      candidate.applyStatus === "failed" && dismissAction !== undefined ? (
        <button
          type="button"
          className={cn(
            SECONDARY_ACTION_CLASS,
            applyButton === null && "col-span-2",
          )}
          disabled={applyLocked}
          onClick={dismiss}
        >
          対応不要として閉じる
        </button>
      ) : null;
    buttons =
      applyButton === null && dismissButton === null ? null : (
        <>
          {applyButton}
          {dismissButton}
        </>
      );
  }

  const feedback = (
    <>
      <WriteNotice notice={notice} attempt={attempt} />
      {errorMessage === null ? null : (
        <p role="alert" className="text-body-sm text-destructive">
          {errorMessage}
        </p>
      )}
    </>
  );

  if (
    buttons === null &&
    status === null &&
    notice === null &&
    errorMessage === null
  ) {
    return null;
  }
  return (
    <div className="flex shrink-0 flex-col gap-sm border-t border-border bg-card px-md pt-compact pb-[calc(20px+env(safe-area-inset-bottom))]">
      {feedback}
      {status}
      {buttons === null ? null : (
        <div
          className="grid grid-cols-[1fr_auto] gap-sm"
          data-testid="candidate-actions"
        >
          {buttons}
        </div>
      )}
    </div>
  );
}
