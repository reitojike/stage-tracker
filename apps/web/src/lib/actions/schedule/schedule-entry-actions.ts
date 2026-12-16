"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { personalScheduleEntryIdSchema } from "@stage-tracker/domain";
import { authActionClient } from "@/lib/safe-action";
import {
  normalizeMemo,
  parseScheduleEntryTemporal,
  scheduleEntryFormSchema,
  scheduleEntryFormWithIdSchema,
} from "./schedule-entry-form";
import {
  deletePersonalScheduleEntry,
  updatePersonalScheduleEntry,
} from "./schedule-entry-write";
import {
  creationStoppedError,
  PERSONAL_SCHEDULE_CREATION_REJECTED_JA,
} from "./schedule-creation-stopped";
import { ActionError } from "@/lib/action-error";
import {
  affectedReadSurfaces,
  revalidateReadSurfaces,
} from "@/lib/revalidation";

/**
 * Schedule-entry lifecycle semantics are defined by Spec 007. The runtime
 * contract is that these actions successfully redirect to `/calendar`;
 * create/update/delete all converge on that destination.
 */
const CALENDAR_PATH = "/calendar";

function resolveTemporalOrThrow(
  input: z.infer<typeof scheduleEntryFormSchema>,
) {
  const result = parseScheduleEntryTemporal(input);
  if (!result.ok) {
    // `scheduleEntryFormSchema` の `superRefine` が既に同じ関数で検証済み
    // のため、通常はここに到達しない。到達した場合は入力とスキーマの
    // 検証ロジックが乖離したバグであり、`validation` として拒否する
    // （黙って進めない）。
    throw new ActionError("validation", result.error.message);
  }
  return result.value;
}

/**
 * 個人予定の新規作成は停止済み（Issue #1036、Spec 007）。画面から作成導線を
 * 外したうえで、画面を経由しない呼び出しも DB に触れずに拒否する。
 * 既存予定の編集・削除は下の action で従来どおり扱う。
 */
export const createScheduleEntryAction = authActionClient
  .inputSchema(scheduleEntryFormSchema)
  .action(async () => {
    throw creationStoppedError(PERSONAL_SCHEDULE_CREATION_REJECTED_JA);
  });

export const updateScheduleEntryAction = authActionClient
  .inputSchema(scheduleEntryFormWithIdSchema)
  .action(async ({ parsedInput, ctx }) => {
    const temporal = resolveTemporalOrThrow(parsedInput);
    await updatePersonalScheduleEntry(ctx.supabase, parsedInput.entryId, {
      title: parsedInput.title,
      memo: normalizeMemo(parsedInput.memo),
      blocking: parsedInput.blocking,
      temporal,
    });
    revalidateReadSurfaces(
      affectedReadSurfaces.scheduleEntryWrite(parsedInput.entryId),
    );
    redirect(CALENDAR_PATH);
  });

const deleteScheduleEntryInputSchema = z.object({
  entryId: personalScheduleEntryIdSchema,
});

export const deleteScheduleEntryAction = authActionClient
  .inputSchema(deleteScheduleEntryInputSchema)
  .action(async ({ parsedInput, ctx }) => {
    await deletePersonalScheduleEntry(ctx.supabase, parsedInput.entryId);
    revalidateReadSurfaces(
      affectedReadSurfaces.scheduleEntryDelete(parsedInput.entryId),
    );
    redirect(CALENDAR_PATH);
  });
