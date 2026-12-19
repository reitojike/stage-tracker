import {
  runTrialShadowSource,
  runOfficialImportShadowSource,
} from "./steps/run-shadow-source";

export async function officialImportShadowWorkflow(
  sourceId: string,
  tokyoScheduleDate?: string,
) {
  "use workflow";

  return runOfficialImportShadowSource(sourceId, tokyoScheduleDate);
}

export async function trialShadowWorkflow(sourceId: string) {
  "use workflow";
  return runTrialShadowSource(sourceId);
}
