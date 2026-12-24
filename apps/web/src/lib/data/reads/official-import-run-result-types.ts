export const MANUAL_IMPORT_SOURCE_IDS = [
  "event.takarazuka.revue",
  "ticket.takarazuka.revue-general-sale",
  "ticket.takarazuka-friends.schedule-pdf",
  "event.kabuki-bito.schedule",
  "ticket.shochiku.schedule",
  "event.meme-tokyo.calendar",
  "event.arcana-project.calendar",
  "event.sayostay.schedule",
  "event.cynhn.calendar",
  "event.pupa.schedule",
  "event.kyurushite.schedule",
  "event.chumtoto.schedule",
  "ticket.vpass.takarazuka-east",
  "ticket.vpass.takarazuka-west",
] as const;

export type ManualImportSourceId = (typeof MANUAL_IMPORT_SOURCE_IDS)[number];

/** Source ids accepted by checkTrialRunResultAction (shadow-trial runs). */
export const TRIAL_RESULT_SOURCE_IDS = [
  "ticket.vpass.takarazuka-east",
  "ticket.vpass.takarazuka-west",
] as const;

export type TrialResultSourceId = (typeof TRIAL_RESULT_SOURCE_IDS)[number];

export function isManualImportSourceId(
  value: string,
): value is ManualImportSourceId {
  return MANUAL_IMPORT_SOURCE_IDS.some((sourceId) => sourceId === value);
}

export function isTrialResultSourceId(
  value: string,
): value is TrialResultSourceId {
  return TRIAL_RESULT_SOURCE_IDS.some((sourceId) => sourceId === value);
}

export type OfficialImportRunFailureClassification =
  | "source_fetch"
  | "source_parse"
  | "provider_unavailable"
  | "validation"
  | "unexpected";

export type OfficialImportRunFailurePhase =
  "acquisition" | "planning" | "publication";

export type OfficialImportRunFailureReason =
  | "source_fetch"
  | "unsupported_format"
  | "request_limit"
  | "provider_unavailable"
  | "validation"
  | "unexpected";

export type ResultSourceId = ManualImportSourceId | TrialResultSourceId;

interface RunResultBase {
  readonly sourceId: ResultSourceId;
  readonly runId: string;
  readonly startedAt: string;
  /** The one next-day retry of a weekly source; absent on every other run. */
  readonly retry?: true;
}

export type OfficialImportRunResult =
  | (RunResultBase & {
      readonly status: "running";
      readonly finishedAt: null;
    })
  | (RunResultBase & {
      readonly status: "completed";
      readonly finishedAt: string;
      readonly candidateCount: number;
      readonly heldPageCount: number;
    })
  | (RunResultBase & {
      readonly status: "failed";
      readonly finishedAt: string;
      readonly failureClassification: OfficialImportRunFailureClassification;
      readonly failurePhase: OfficialImportRunFailurePhase | null;
      readonly failureReason: OfficialImportRunFailureReason | null;
    });

/** Server-read state handed to the client panel for one source. */
export type OfficialImportRunResultState =
  | { readonly kind: "loaded"; readonly run: OfficialImportRunResult | null }
  | { readonly kind: "unavailable" };
