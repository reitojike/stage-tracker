import { requireTrialShadowSource } from "../trial-source";
import type { OfficialSourceDefinition } from "../source-registry";
import { getStepMetadata, RetryableError } from "workflow";
import {
  createFoundationCandidatePlanner,
  getSourceFamilyAdapter,
} from "../adapter-registry";
import { createOfficialImportStagingRepository } from "../privileged/staging-repository";
import {
  deriveOfficialImportAttemptToken,
  deriveOfficialImportRunId,
  deriveOfficialImportScheduledRetryRunId,
  deriveOfficialImportScheduledRunId,
} from "../run-identity";
import {
  executeOfficialImportShadowRun,
  OfficialImportAttemptRetryError,
} from "../shadow-execution";
import { requireEnabledShadowSource } from "../source-registry";

/** `scheduledRetry` marks the one next-day retry slot of a weekly source. */
export async function runOfficialImportShadowSource(
  sourceId: string,
  tokyoScheduleDate?: string,
  scheduledRetry?: true,
) {
  "use step";

  return executeSource(
    requireEnabledShadowSource(sourceId),
    tokyoScheduleDate,
    scheduledRetry === true,
  );
}

export async function runTrialShadowSource(sourceId: string) {
  "use step";
  return executeSource(requireTrialShadowSource(sourceId));
}

async function executeSource(
  source: OfficialSourceDefinition,
  tokyoScheduleDate?: string,
  scheduledRetry = false,
) {
  const { attempt, maxAttempts, stepId } = getStepMetadata();
  const runId =
    tokyoScheduleDate === undefined
      ? deriveOfficialImportRunId(stepId)
      : scheduledRetry
        ? deriveOfficialImportScheduledRetryRunId(source.id, tokyoScheduleDate)
        : deriveOfficialImportScheduledRunId(source.id, tokyoScheduleDate);
  const attemptToken = deriveOfficialImportAttemptToken(stepId, attempt);
  // After this attempt the Workflow fails the step instead of retrying it.
  const finalAttempt =
    Number.isSafeInteger(maxAttempts) && attempt >= maxAttempts;

  try {
    return await executeOfficialImportShadowRun(
      runId,
      attemptToken,
      source,
      getSourceFamilyAdapter(source.extractor),
      createFoundationCandidatePlanner(),
      createOfficialImportStagingRepository(),
      undefined,
      finalAttempt,
    );
  } catch (error) {
    if (!(error instanceof OfficialImportAttemptRetryError)) throw error;

    const retryAfter =
      error.retryAfterMs ?? Math.min(1_000 * 2 ** (attempt - 1), 30_000);
    console.warn("Official import shadow attempt will retry", {
      attempt,
      reason: error.reason,
      runId,
      sourceId: source.id,
    });
    throw new RetryableError("Official import shadow attempt will retry", {
      retryAfter,
    });
  }
}
