"use client";

import { useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { cn } from "cn";
import { isRenderableHttpUrl } from "@stage-tracker/domain";
import {
  AnchorButton,
  Button,
  Input,
  Sheet,
  SheetClose,
  SheetContent,
  SheetTitle,
  StatePanel,
  WriteNotice,
} from "@stage-tracker/ui";
import type { ReadState } from "@/lib/data/read-result";
import type {
  EventReviewProposal,
  EventReviewOccurrence,
  OfficialImportReviewCandidate,
  TicketOpportunityReviewProposal,
} from "@/lib/data/reads/official-import-review-types";
import {
  actionableCandidates,
  candidateKindDisplay,
  candidateRowMeta,
  candidateRowName,
  candidateRowNote,
  distinctStartTimes,
  eventClassificationLabel,
  formatProposalPeriod,
  isQueuedApplyLeaseExpired,
  type CandidateKindDisplay,
} from "../_lib/review-display";

export interface OfficialImportReviewQueueProps {
  readonly state: ReadState<readonly OfficialImportReviewCandidate[]>;
  readonly reviewAction: OfficialImportReviewAction;
  readonly applyAction: OfficialImportApplyAction;
  readonly dismissAction?: OfficialImportDismissAction | undefined;
  readonly bindAction?: OfficialImportBindAction | undefined;
  /** Confirms the merge target of an identity-held Event candidate. */
  readonly mergeAction?: OfficialImportBindAction | undefined;
  readonly lookupEventAction?: OfficialImportEventLookupAction | undefined;
  readonly applyResultAction?: OfficialImportApplyResultAction | undefined;
}

interface BindableEvent {
  readonly id: string;
  readonly title: string;
  readonly venue: string | null;
  readonly startsOn: string;
  readonly endsOn: string;
}

export type OfficialImportBindAction = (input: {
  readonly candidateId: string;
  readonly eventId: string;
}) => Promise<
  | {
      readonly data?: unknown | undefined;
      readonly serverError?: { readonly message: string } | undefined;
      readonly validationErrors?: unknown | undefined;
    }
  | undefined
>;

export type OfficialImportEventLookupAction = (input: {
  readonly eventId: string;
}) => Promise<
  | {
      readonly data?: BindableEvent | undefined;
      readonly serverError?: { readonly message: string } | undefined;
      readonly validationErrors?: unknown | undefined;
    }
  | undefined
>;

export type OfficialImportReviewAction = (input: {
  readonly candidateId: string;
  readonly decision: "approved" | "rejected";
}) => Promise<
  | {
      readonly data?: unknown | undefined;
      readonly serverError?: { readonly message: string } | undefined;
      readonly validationErrors?: unknown | undefined;
    }
  | undefined
>;

export type OfficialImportApplyAction = (input: {
  readonly candidateId: string;
}) => Promise<
  | {
      readonly data?: unknown | undefined;
      readonly serverError?: { readonly message: string } | undefined;
      readonly validationErrors?: unknown | undefined;
    }
  | undefined
>;

export type OfficialImportApplyResultAction = (input: {
  readonly candidateId: string;
  readonly workflowRunId: string;
}) => Promise<
  | {
      readonly data?: { readonly outcome: string } | undefined;
      readonly serverError?: { readonly message: string } | undefined;
      readonly validationErrors?: unknown | undefined;
    }
  | undefined
>;

export type OfficialImportDismissAction = (input: {
  readonly candidateId: string;
}) => Promise<
  | {
      readonly data?: unknown | undefined;
      readonly serverError?: { readonly message: string } | undefined;
      readonly validationErrors?: unknown | undefined;
    }
  | undefined
>;

const MATCH_LABELS = {
  unresolved: "未解決",
  matched: "一致",
  unmatched: "一致なし",
  ambiguous: "候補が複数",
  not_used: "未使用",
  low_confidence: "低信頼度",
} as const;

function displayTitle(candidate: OfficialImportReviewCandidate): string {
  return candidate.proposal.kind === "event"
    ? candidate.proposal.title
    : candidate.proposal.displayName;
}

function formatObservedAt(value: string): string {
  return new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function formatOccurrenceTime(value: string | null): string {
  if (value === null) return "未設定";
  return new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function OccurrenceValues({
  occurrences,
  emptyLabel,
}: {
  occurrences: readonly EventReviewOccurrence[];
  emptyLabel: string;
}) {
  if (occurrences.length === 0) {
    return <p className="text-body-sm text-muted-foreground">{emptyLabel}</p>;
  }
  return (
    <ol className="flex list-decimal flex-col gap-2xs pl-lg text-body-sm">
      {occurrences.map((occurrence, index) => (
        <li key={occurrence.id ?? `${occurrence.startsAt}-${index}`}>
          開演 {formatOccurrenceTime(occurrence.startsAt)} / 開場{" "}
          {formatOccurrenceTime(occurrence.doorsAt)} / 終演{" "}
          {formatOccurrenceTime(occurrence.endsAt)}
        </li>
      ))}
    </ol>
  );
}

function EvidenceSummary({
  candidate,
}: {
  candidate: OfficialImportReviewCandidate;
}) {
  const labels = [
    candidate.evidence.sectionLabel,
    candidate.evidence.rowLabel,
    candidate.evidence.pdfPageNumber === undefined
      ? undefined
      : `PDF ${candidate.evidence.pdfPageNumber}ページ`,
    candidate.evidence.fragmentId,
  ].filter((value): value is string => value !== undefined);
  return labels.length === 0 ? "位置情報なし" : labels.join(" / ");
}

function EventProposal({ proposal }: { proposal: EventReviewProposal }) {
  return (
    <div className="flex flex-col gap-xs">
      <dl className="grid gap-2xs text-body-sm sm:grid-cols-[8rem_1fr]">
        <dt className="text-muted-foreground">source key</dt>
        <dd className="break-all">{proposal.sourceKey}</dd>
        <dt className="text-muted-foreground">会場</dt>
        <dd>{proposal.venue ?? "未設定"}</dd>
        <dt className="text-muted-foreground">source URL</dt>
        <dd className="break-all">{proposal.sourceUrl ?? "未設定"}</dd>
        <dt className="text-muted-foreground">メモ</dt>
        <dd className="whitespace-pre-wrap break-words">
          {proposal.memo ?? "未設定"}
        </dd>
        <dt className="text-muted-foreground">公演期間</dt>
        <dd>
          {proposal.startsOn}〜{proposal.endsOn}
        </dd>
        <dt className="text-muted-foreground">公演回</dt>
        <dd>{proposal.occurrences.length}件</dd>
        <dt className="text-muted-foreground">ジャンル</dt>
        <dd>{proposal.genre ?? "未設定"}</dd>
        <dt className="text-muted-foreground">グループ</dt>
        <dd>
          {proposal.groups.map((group) => group.displayName).join("、") ||
            "未設定"}
        </dd>
      </dl>
      <OccurrenceValues
        occurrences={proposal.occurrences}
        emptyLabel="提案された公演回はありません。"
      />
    </div>
  );
}

function milestoneWhen(
  milestone: TicketOpportunityReviewProposal["milestones"][number],
): string {
  if (milestone.precision === "date") return milestone.date;
  if (milestone.precision === "datetime") return milestone.at;
  return `${milestone.startsAt}〜${milestone.endsAt}`;
}

function OccurrenceLocators({
  values,
  emptyLabel,
}: {
  values: readonly string[];
  emptyLabel: string;
}) {
  if (values.length === 0) {
    return <p className="text-body-sm text-muted-foreground">{emptyLabel}</p>;
  }
  return (
    <ul className="list-disc pl-lg text-body-sm">
      {values.map((value) => (
        <li key={value}>
          {formatOccurrenceTime(value)}（
          <span className="break-all">{value}</span>）
        </li>
      ))}
    </ul>
  );
}

function MilestoneValues({
  milestones,
  emptyLabel,
}: {
  milestones: TicketOpportunityReviewProposal["milestones"];
  emptyLabel: string;
}) {
  if (milestones.length === 0) {
    return <p className="text-body-sm text-muted-foreground">{emptyLabel}</p>;
  }
  return (
    <ul className="list-disc pl-lg text-body-sm">
      {milestones.map((milestone, index) => (
        <li key={`${milestone.type}-${index}`}>
          {milestone.type}: {milestoneWhen(milestone)}
        </li>
      ))}
    </ul>
  );
}

function TicketProposal({
  proposal,
}: {
  proposal: TicketOpportunityReviewProposal;
}) {
  return (
    <div className="flex flex-col gap-xs text-body-sm">
      <dl className="grid gap-2xs sm:grid-cols-[8rem_1fr]">
        <dt className="text-muted-foreground">source key</dt>
        <dd className="break-all">{proposal.sourceKey}</dd>
        <dt className="text-muted-foreground">対象Event</dt>
        <dd className="break-all">{proposal.eventSourceKey}</dd>
        <dt className="text-muted-foreground">source URL</dt>
        <dd className="break-all">{proposal.sourceUrl ?? "未設定"}</dd>
        <dt className="text-muted-foreground">メモ</dt>
        <dd className="whitespace-pre-wrap break-words">
          {proposal.memo ?? "未設定"}
        </dd>
        <dt className="text-muted-foreground">対象範囲</dt>
        <dd>
          {proposal.targetScope === "event_wide"
            ? "イベント全体"
            : `選択した公演回 ${proposal.targetOccurrences.length}件`}
        </dd>
      </dl>
      {proposal.targetScope === "selected_occurrences" ? (
        <OccurrenceLocators
          values={proposal.targetOccurrences}
          emptyLabel="選択された公演回がありません。"
        />
      ) : null}
      <MilestoneValues
        milestones={proposal.milestones}
        emptyLabel="提案された販売日程はありません。"
      />
    </div>
  );
}

function CurrentTarget({
  candidate,
}: {
  candidate: OfficialImportReviewCandidate;
}) {
  if (
    candidate.currentEvent === null &&
    candidate.currentTicketOpportunity === null
  ) {
    return <p className="text-body-sm">現在の対象: なし（新規候補）</p>;
  }
  return (
    <div className="flex flex-col gap-2xs text-body-sm">
      {candidate.currentEvent !== null ? (
        <div className="flex flex-col gap-xs">
          <dl className="grid gap-2xs sm:grid-cols-[8rem_1fr]">
            <dt className="text-muted-foreground">
              {candidate.kind === "ticket_opportunity"
                ? "提案先Event"
                : "現在のEvent"}
            </dt>
            <dd>{candidate.currentEvent.title}</dd>
            <dt className="text-muted-foreground">source key</dt>
            <dd className="break-all">
              {candidate.currentEvent.sourceKey ?? "手動登録"}
            </dd>
            <dt className="text-muted-foreground">会場</dt>
            <dd>{candidate.currentEvent.venue ?? "未設定"}</dd>
            <dt className="text-muted-foreground">source URL</dt>
            <dd className="break-all">
              {candidate.currentEvent.sourceUrl ?? "未設定"}
            </dd>
            <dt className="text-muted-foreground">メモ</dt>
            <dd className="whitespace-pre-wrap break-words">
              {candidate.currentEvent.memo ?? "未設定"}
            </dd>
            <dt className="text-muted-foreground">公演期間</dt>
            <dd>
              {candidate.currentEvent.startsOn}〜{candidate.currentEvent.endsOn}
            </dd>
          </dl>
          <OccurrenceValues
            occurrences={candidate.currentEvent.occurrences}
            emptyLabel="現在の公演回はありません。"
          />
        </div>
      ) : null}
      {candidate.currentTicketOpportunity !== null ? (
        <div className="flex flex-col gap-xs">
          <dl className="grid gap-2xs sm:grid-cols-[8rem_1fr]">
            <dt className="text-muted-foreground">現在の販売情報</dt>
            <dd>{candidate.currentTicketOpportunity.displayName}</dd>
            <dt className="text-muted-foreground">現在の対象Event</dt>
            <dd>
              {candidate.currentTicketOpportunity.currentEvent.title}（
              <span className="break-all">
                {candidate.currentTicketOpportunity.currentEvent.sourceKey ??
                  "手動登録"}
              </span>
              ）
            </dd>
            <dt className="text-muted-foreground">source key</dt>
            <dd className="break-all">
              {candidate.currentTicketOpportunity.sourceKey}
            </dd>
            <dt className="text-muted-foreground">source URL</dt>
            <dd className="break-all">
              {candidate.currentTicketOpportunity.sourceUrl ?? "未設定"}
            </dd>
            <dt className="text-muted-foreground">メモ</dt>
            <dd className="whitespace-pre-wrap break-words">
              {candidate.currentTicketOpportunity.memo ?? "未設定"}
            </dd>
            <dt className="text-muted-foreground">対象範囲</dt>
            <dd>{candidate.currentTicketOpportunity.targetScope}</dd>
          </dl>
          {candidate.currentTicketOpportunity.targetScope ===
          "selected_occurrences" ? (
            <OccurrenceLocators
              values={candidate.currentTicketOpportunity.targetOccurrences}
              emptyLabel="現在選択されている公演回はありません。"
            />
          ) : null}
          <MilestoneValues
            milestones={candidate.currentTicketOpportunity.milestones}
            emptyLabel="現在の販売日程はありません。"
          />
        </div>
      ) : null}
    </div>
  );
}

function eventIdFromInput(value: string): string | null {
  const trimmed = value.trim();
  const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
  if (id.test(trimmed)) return trimmed;
  try {
    const url = new URL(trimmed);
    if (
      url.origin !== "https://stage-tracker.com" &&
      url.origin !== window.location.origin
    )
      return null;
    const match = /^\/catalog\/events\/([0-9a-f-]+)\/?$/iu.exec(url.pathname);
    return match !== null && id.test(match[1] ?? "")
      ? (match[1] ?? null)
      : null;
  } catch {
    return null;
  }
}

interface BindingControlsCopy {
  readonly heading: string;
  readonly description: string;
  readonly suggestionHeading: string;
  readonly suggestionDescription: string;
  readonly confirmLabel: string;
  readonly failureMessage: string;
  readonly completedMessage: string | null;
}

const TICKET_BINDING_COPY: BindingControlsCopy = {
  heading: "既存Eventに紐づける",
  description:
    "公演名や期間が一致しない場合は、正しいEventを確認して指定できます。",
  suggestionHeading: "もしかしてこのEvent？",
  suggestionDescription:
    "会場と公演年から探した候補です。公演名・期間を元ページと照らして選んでください。",
  confirmLabel: "このEventに紐づけて承認",
  failureMessage: "紐づけを保存できませんでした。",
  completedMessage: null,
};

export const EVENT_MERGE_COPY: BindingControlsCopy = {
  heading: "既存イベントに統合する",
  description:
    "別の公式ページが同じ公演を掲載している場合は、統合先のイベントを確認して指定できます。統合先のタイトル・出典は保たれ、出演グループと公演回は追加されます。",
  suggestionHeading: "統合先の候補",
  suggestionDescription:
    "公演名の核・日付・会場の照合から示した候補です。昼夜公演など別の公演でないかを元ページと照らして選んでください。",
  confirmLabel: "このイベントを統合先に確定",
  failureMessage: "統合先を保存できませんでした。",
  completedMessage:
    "統合先を確定しました。この取り込み元を再取得すると、統合内容を確認して承認できる候補になります。",
};

function ManualBindingControls({
  candidate,
  bindAction,
  lookupEventAction,
  copy = TICKET_BINDING_COPY,
}: {
  candidate: OfficialImportReviewCandidate;
  bindAction: OfficialImportBindAction;
  lookupEventAction: OfficialImportEventLookupAction;
  copy?: BindingControlsCopy;
}) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [preview, setPreview] = useState<BindableEvent | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [completed, setCompleted] = useState(false);

  function lookup() {
    const eventId = eventIdFromInput(value);
    setPreview(null);
    setErrorMessage(null);
    if (eventId === null) {
      setErrorMessage("EventのURLまたはIDを入力してください。");
      return;
    }
    startTransition(async () => {
      const result = await lookupEventAction({ eventId });
      if (result?.serverError || result?.validationErrors || !result?.data) {
        setErrorMessage(
          result?.serverError?.message ?? "Eventを確認できませんでした。",
        );
        return;
      }
      setPreview(result.data);
    });
  }

  function bind() {
    if (preview === null) return;
    setErrorMessage(null);
    startTransition(async () => {
      const result = await bindAction({
        candidateId: candidate.id,
        eventId: preview.id,
      });
      if (result?.serverError || result?.validationErrors || !result?.data) {
        setErrorMessage(result?.serverError?.message ?? copy.failureMessage);
        return;
      }
      setCompleted(true);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-xs rounded-lg border border-border p-sm">
      <p className="text-body-sm font-semibold">{copy.heading}</p>
      <p className="text-body-sm text-muted-foreground">{copy.description}</p>
      {(candidate.suggestedEvents?.length ?? 0) > 0 ? (
        <div className="flex flex-col gap-2xs">
          <p className="text-body-sm font-semibold">{copy.suggestionHeading}</p>
          <p className="text-body-sm text-muted-foreground">
            {copy.suggestionDescription}
          </p>
          {candidate.suggestedEvents?.map((event) => (
            <Button
              key={event.id}
              type="button"
              variant="outline"
              disabled={isPending || completed}
              onClick={() => {
                setValue(event.id);
                setPreview(event);
                setErrorMessage(null);
              }}
            >
              {event.title} / {event.venue ?? "会場未設定"} / {event.startsOn}〜
              {event.endsOn}
            </Button>
          ))}
        </div>
      ) : null}
      <label htmlFor={`binding-event-${candidate.id}`} className="text-body-sm">
        Event URL または ID
      </label>
      <Input
        id={`binding-event-${candidate.id}`}
        value={value}
        disabled={isPending || completed}
        onChange={(event) => {
          setValue(event.target.value);
          setPreview(null);
        }}
      />
      <div>
        <Button
          type="button"
          variant="outline"
          disabled={isPending || completed}
          onClick={lookup}
        >
          Eventを確認
        </Button>
      </div>
      {preview !== null ? (
        <div className="flex flex-col gap-2xs rounded-lg bg-muted p-sm text-body-sm">
          <p>
            {preview.title} / {preview.venue ?? "会場未設定"}
          </p>
          <p>
            {preview.startsOn}〜{preview.endsOn}
          </p>
          <AnchorButton
            href={`/catalog/events/${preview.id}`}
            target="_blank"
            rel="noreferrer noopener"
            variant="link"
            size="sm"
          >
            Event詳細を開く
          </AnchorButton>
          <Button
            type="button"
            disabled={isPending || completed}
            onClick={bind}
          >
            {copy.confirmLabel}
          </Button>
        </div>
      ) : null}
      {completed && copy.completedMessage !== null ? (
        <p role="status" className="text-body-sm">
          {copy.completedMessage}
        </p>
      ) : null}
      {errorMessage !== null ? (
        <p role="alert" className="text-body-sm text-destructive">
          {errorMessage}
        </p>
      ) : null}
    </div>
  );
}

const RETRYABLE_APPLY_FAILURES = new Set([
  "write_conflict",
  "provider_unavailable",
  "unexpected",
]);

function applyFailureMessage(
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

function startedWorkflowRunId(data: unknown): string | null {
  return typeof data === "object" &&
    data !== null &&
    "workflowRunId" in data &&
    typeof data.workflowRunId === "string" &&
    data.workflowRunId.length > 0
    ? data.workflowRunId
    : null;
}

const KABUKI_EVENT_SOURCE_ID = "event.kabuki-bito.schedule";
const RECOVERY_REVIEW_REQUIRED_MESSAGE = "再確認が必要です。";

interface ApplyResultMessage {
  readonly role: "status" | "alert";
  readonly text: string;
}

const APPLY_RESULT_UNCONFIRMED: ApplyResultMessage = {
  role: "alert",
  text: "反映結果を確認できませんでした。画面を更新して候補の状態を確認してください。",
};

function applyResultMessage(outcome: string): ApplyResultMessage {
  if (outcome === "pending") {
    return {
      role: "status",
      text: "反映処理はまだ完了していません。しばらくしてから再度確認してください。",
    };
  }
  if (outcome === "applied") {
    return {
      role: "status",
      text: "カタログへの反映を確認しました。画面を更新すると一覧に反映されます。",
    };
  }
  if (outcome === "freshness_refused") {
    return {
      role: "alert",
      text: "最新の公式情報として扱えないため、この候補は反映しませんでした。新しい候補を取り込み、再確認してください。",
    };
  }
  if (outcome === "not_applied") {
    return {
      role: "alert",
      text: "反映は完了しませんでした。画面を更新して候補の状態を確認してください。",
    };
  }
  return APPLY_RESULT_UNCONFIRMED;
}

interface StartedApplyRun {
  readonly candidateId: string;
  readonly workflowRunId: string;
  readonly title: string;
}

// A manual, single read of one started run. It never starts another run.
// Rendered by the queue so the check survives the candidate row leaving it.
function StartedApplyRunCheck({
  run,
  applyResultAction,
}: {
  run: StartedApplyRun;
  applyResultAction: OfficialImportApplyResultAction;
}) {
  const [isPending, startTransition] = useTransition();
  const [resultMessage, setResultMessage] = useState<ApplyResultMessage | null>(
    null,
  );

  function checkResult() {
    setResultMessage(null);
    startTransition(async () => {
      let result: Awaited<ReturnType<OfficialImportApplyResultAction>>;
      try {
        result = await applyResultAction({
          candidateId: run.candidateId,
          workflowRunId: run.workflowRunId,
        });
      } catch {
        // Fixed clue only; the rejected request's detail is not surfaced.
        console.warn("[official import apply result] check request failed");
        setResultMessage(APPLY_RESULT_UNCONFIRMED);
        return;
      }
      // Server errors are never copied to the UI; the result stays unconfirmed.
      if (result?.serverError || result?.validationErrors || !result?.data) {
        setResultMessage(APPLY_RESULT_UNCONFIRMED);
        return;
      }
      setResultMessage(applyResultMessage(result.data.outcome));
    });
  }

  return (
    <li className="flex flex-col gap-2xs">
      <p className="text-body-sm">{run.title}</p>
      <div>
        <Button
          type="button"
          variant="outline"
          disabled={isPending}
          onClick={checkResult}
        >
          反映結果を確認
        </Button>
      </div>
      {resultMessage === null ? null : (
        <p
          role={resultMessage.role}
          className={
            resultMessage.role === "alert"
              ? "text-body-sm text-destructive"
              : "text-body-sm"
          }
        >
          {resultMessage.text}
        </p>
      )}
    </li>
  );
}

function StartedApplyRunChecks({
  runs,
  applyResultAction,
}: {
  runs: readonly StartedApplyRun[];
  applyResultAction: OfficialImportApplyResultAction;
}) {
  return (
    <section className="flex flex-col gap-xs" aria-label="開始した反映処理">
      <h2 className="font-semibold">開始した反映処理</h2>
      <p className="text-body-sm text-muted-foreground">
        この画面を開いている間だけ結果を確認できます。
      </p>
      <ul className="flex flex-col gap-sm">
        {runs.map((run) => (
          <StartedApplyRunCheck
            key={run.workflowRunId}
            run={run}
            applyResultAction={applyResultAction}
          />
        ))}
      </ul>
    </section>
  );
}

// Values transcribed from the design mock (html/08-import-candidate-sheet.html).
const PRIMARY_ACTION_CLASS =
  "min-h-[48px] rounded-[4px] border-0 bg-primary px-md text-[15px] font-bold text-primary-foreground hover:bg-primary-hover active:bg-primary-active disabled:opacity-(--opacity-disabled) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
const SECONDARY_ACTION_CLASS =
  "min-h-[48px] rounded-[4px] border border-input bg-card px-[18px] text-[14px] text-foreground hover:bg-muted active:bg-surface-active disabled:opacity-(--opacity-disabled) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

interface ActionResult {
  readonly data?: unknown;
  readonly serverError?: { readonly message: string } | undefined;
  readonly validationErrors?: unknown;
}

/** The message of a failed action result, or `null` when it succeeded. */
function actionFailure(result: ActionResult | undefined): string | null {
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
function CandidateActions({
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

function KindMarker({ kind }: { kind: CandidateKindDisplay }) {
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

function CandidateRow({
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

function SummaryRow({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <>
      <dt className="border-b border-border py-[10px] text-muted-foreground">
        {label}
      </dt>
      <dd className="m-0 min-w-0 border-b border-border py-[10px] break-words">
        {children}
      </dd>
    </>
  );
}

function SourceLink({
  candidate,
}: {
  candidate: OfficialImportReviewCandidate;
}) {
  return isRenderableHttpUrl(candidate.canonicalUrl) ? (
    <a
      href={candidate.canonicalUrl}
      target="_blank"
      rel="noreferrer noopener"
      className="text-primary underline underline-offset-2 hover:text-primary-hover"
    >
      公式情報を開く
    </a>
  ) : (
    <span className="break-all">{candidate.sourceId}</span>
  );
}

/** The 分類／期間／会場／公演回／取得元 summary of the candidate sheet. */
function CandidateSummary({
  candidate,
}: {
  candidate: OfficialImportReviewCandidate;
}) {
  const proposal = candidate.proposal;
  return (
    <dl
      className="m-0 grid grid-cols-[76px_1fr] text-body-sm"
      aria-label="候補の概要"
    >
      {proposal.kind === "event" ? (
        <>
          <SummaryRow label="分類">
            {eventClassificationLabel(proposal) ?? "未設定"}
          </SummaryRow>
          <SummaryRow label="期間">
            {formatProposalPeriod(proposal.startsOn, proposal.endsOn)}
          </SummaryRow>
          <SummaryRow label="会場">{proposal.venue ?? "未設定"}</SummaryRow>
          <SummaryRow label="公演回">
            {proposal.occurrences.length}回
            {proposal.occurrences.length === 0 ? null : (
              <span className="text-muted-foreground">
                （{distinctStartTimes(proposal.occurrences).join("／")}）
              </span>
            )}
          </SummaryRow>
        </>
      ) : (
        <>
          <SummaryRow label="対象">
            {candidate.currentEvent?.title ?? "未確定"}
          </SummaryRow>
          <SummaryRow label="受付">{proposal.displayName}</SummaryRow>
          <SummaryRow label="公演回">
            {proposal.targetScope === "event_wide"
              ? "イベント全体"
              : `選択した公演回 ${proposal.targetOccurrences.length}件`}
          </SummaryRow>
        </>
      )}
      <SummaryRow label="取得元">
        <SourceLink candidate={candidate} />
      </SummaryRow>
    </dl>
  );
}

function DetailSection({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2xs" aria-label={label}>
      <h3 className="text-body-sm font-bold">{label}</h3>
      {children}
    </section>
  );
}

function CandidateDetails({
  candidate,
  bindAction,
  mergeAction,
  lookupEventAction,
}: {
  candidate: OfficialImportReviewCandidate;
  bindAction?: OfficialImportBindAction | undefined;
  mergeAction?: OfficialImportBindAction | undefined;
  lookupEventAction?: OfficialImportEventLookupAction | undefined;
}) {
  const approvable =
    candidate.blockedReason === null && candidate.reviewStatus === "pending";
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-card-block overflow-y-auto px-md py-compact">
      <CandidateSummary candidate={candidate} />
      {candidate.blockedReason !== null ? (
        <div className="flex flex-col gap-xs">
          <p
            role="alert"
            className="rounded-lg border border-border bg-muted p-sm text-body-sm"
          >
            {candidate.blockedReason}
          </p>
          {candidate.kind === "ticket_opportunity" &&
          candidate.reviewStatus === "blocked_for_identity_review" &&
          bindAction !== undefined &&
          lookupEventAction !== undefined ? (
            <ManualBindingControls
              candidate={candidate}
              bindAction={bindAction}
              lookupEventAction={lookupEventAction}
            />
          ) : null}
          {candidate.kind === "event" &&
          candidate.reviewStatus === "blocked_for_identity_review" &&
          mergeAction !== undefined &&
          lookupEventAction !== undefined ? (
            <ManualBindingControls
              candidate={candidate}
              bindAction={mergeAction}
              lookupEventAction={lookupEventAction}
              copy={EVENT_MERGE_COPY}
            />
          ) : null}
        </div>
      ) : null}
      {approvable ? (
        <p className="m-0 text-[13px] leading-[1.6] text-muted-foreground">
          承認すると、最新のカタログと照らし合わせてから反映します。
        </p>
      ) : null}

      <DetailSection label="変更計画">
        <p className="text-body-sm">操作: {candidate.plan.action}</p>
        <ul className="list-disc pl-lg text-body-sm">
          {candidate.plan.changes.map((change) => (
            <li key={change}>{change}</li>
          ))}
        </ul>
        {candidate.recoveryReviewRequired ? (
          <p role="status" className="text-body-sm text-muted-foreground">
            {RECOVERY_REVIEW_REQUIRED_MESSAGE}
          </p>
        ) : null}
      </DetailSection>

      <DetailSection label="提案内容">
        {candidate.proposal.kind === "event" ? (
          <EventProposal proposal={candidate.proposal} />
        ) : (
          <TicketProposal proposal={candidate.proposal} />
        )}
      </DetailSection>

      <DetailSection label="現在の対象">
        <CurrentTarget candidate={candidate} />
      </DetailSection>

      <DetailSection label="情報源">
        <p className="text-body-sm">
          {candidate.sourceId}・{formatObservedAt(candidate.observedAt)}
        </p>
        <p className="text-body-sm">
          公式ID: {candidate.officialExternalId ?? "なし"}
        </p>
        <p className="text-body-sm">
          根拠位置: <EvidenceSummary candidate={candidate} />
        </p>
      </DetailSection>

      <DetailSection label="照合結果">
        <p className="text-body-sm">
          決定的照合: {MATCH_LABELS[candidate.match.deterministicStatus]} /
          意味照合: {MATCH_LABELS[candidate.match.semanticStatus]}
        </p>
        {candidate.match.jev !== null ? (
          <div className="rounded-lg bg-muted p-sm text-body-sm">
            <p className="font-semibold">
              Jev参考情報（判定の根拠ではありません）
            </p>
            <p>
              {candidate.match.jev.provider} / {candidate.match.jev.model} /
              選択 {candidate.match.jev.choice}
            </p>
            {candidate.match.jev.confidence === undefined ? null : (
              <p>信頼度 {Math.round(candidate.match.jev.confidence * 100)}%</p>
            )}
          </div>
        ) : null}
      </DetailSection>
    </div>
  );
}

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
