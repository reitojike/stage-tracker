import type { ReadState } from "@/lib/data/read-result";
import type { OfficialImportReviewCandidate } from "@/lib/data/reads/official-import-review-types";

export interface OfficialImportReviewQueueProps {
  readonly state: ReadState<readonly OfficialImportReviewCandidate[]>;
  readonly reviewAction: OfficialImportReviewAction;
  readonly applyAction: OfficialImportApplyAction;
  readonly dismissAction?: OfficialImportDismissAction | undefined;
  readonly bindAction?: OfficialImportBindAction | undefined;
  /** Confirms the merge target of an identity-held Event candidate. */
  readonly mergeAction?: OfficialImportBindAction | undefined;
  readonly lookupEventAction?: OfficialImportEventLookupAction | undefined;
  readonly applyStatusAction?: (input: {
    candidateId: string;
  }) => ReturnType<OfficialImportApplyResultAction>;
  readonly applyResultAction?: OfficialImportApplyResultAction | undefined;
}

export interface BindableEvent {
  readonly id: string;
  readonly title: string;
  readonly venue: string | null;
  readonly startsOn: string;
  readonly endsOn: string;
}

export interface StartedApplyRun {
  readonly candidateId: string;
  readonly workflowRunId: string;
  readonly title: string;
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
