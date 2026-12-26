"use client";

import type { ReactNode } from "react";
import { isRenderableHttpUrl } from "@stage-tracker/domain";
import type {
  EventReviewOccurrence,
  EventReviewProposal,
  OfficialImportReviewCandidate,
  TicketOpportunityReviewProposal,
} from "@/lib/data/reads/official-import-review-types";
import {
  distinctStartTimes,
  eventClassificationLabel,
  formatProposalPeriod,
} from "../../_lib/review-display";
import {
  EVENT_MERGE_COPY,
  ManualBindingControls,
} from "./ManualBindingControls";
import type {
  OfficialImportBindAction,
  OfficialImportEventLookupAction,
} from "./types";

const MATCH_LABELS = {
  unresolved: "未解決",
  matched: "一致",
  unmatched: "一致なし",
  ambiguous: "候補が複数",
  not_used: "未使用",
  low_confidence: "低信頼度",
} as const;

const RECOVERY_REVIEW_REQUIRED_MESSAGE = "再確認が必要です。";

function formatObservedAt(value: string): string {
  return new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

const occurrenceTime = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  dateStyle: "medium",
  timeStyle: "short",
});

export function formatOccurrenceTime(value: string | null): string {
  return value === null ? "未設定" : occurrenceTime.format(new Date(value));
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

export function milestoneWhen(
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

export function CandidateDetails({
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
