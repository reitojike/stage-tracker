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
  deriveOfficialImportScheduledRunId,
} from "../run-identity";
import {
  executeOfficialImportShadowRun,
  OfficialImportAttemptRetryError,
} from "../shadow-execution";
import { requireEnabledShadowSource } from "../source-registry";

export async function runOfficialImportShadowSource(
  sourceId: string,
  tokyoScheduleDate?: string,
) {
  "use step";

  return executeSource(requireEnabledShadowSource(sourceId), tokyoScheduleDate);
}

export async function runTrialShadowSource(sourceId: string) {
  "use step";
  return executeSource(requireTrialShadowSource(sourceId));
}

async function executeSource(
  source: OfficialSourceDefinition,
  tokyoScheduleDate?: string,
) {
  const { attempt, stepId } = getStepMetadata();
  const runId =
    tokyoScheduleDate === undefined
      ? deriveOfficialImportRunId(stepId)
      : deriveOfficialImportScheduledRunId(source.id, tokyoScheduleDate);
  const attemptToken = deriveOfficialImportAttemptToken(stepId, attempt);

  try {
    return await executeOfficialImportShadowRun(
      runId,
      attemptToken,
      source,
      getSourceFamilyAdapter(source.extractor),
      createFoundationCandidatePlanner(),
      createOfficialImportStagingRepository(),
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
