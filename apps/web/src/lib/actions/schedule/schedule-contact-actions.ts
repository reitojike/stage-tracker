"use server";

import { authActionClient } from "@/lib/safe-action";
import {
  affectedReadSurfaces,
  revalidateReadSurfaces,
} from "@/lib/revalidation";
import {
  contactAliasInputSchema,
  contactEmailInputSchema,
  contactInputSchema,
  contactRequestInputSchema,
  contactShareInputSchema,
} from "./schedule-contact-schemas";
import {
  acceptScheduleContactRequest,
  cancelScheduleContactRequest,
  declineScheduleContactRequest,
  setScheduleContactAlias,
  unlinkScheduleContact,
} from "./schedule-contact-write";
import {
  creationStoppedError,
  SCHEDULE_CONTACT_REQUEST_STOPPED_JA,
  SCHEDULE_SHARE_CREATION_STOPPED_JA,
} from "./schedule-creation-stopped";

// Prepared actions only; existing routes/components do not import this module.
// Authentication uses the existing session client; authorization and generations
// remain in the DB. No owner, actor or raw recipient UUID is accepted as input.
/**
 * 共有相手の新しい登録申請は停止済み（Issue #1036、Spec 013）。画面から申請
 * 導線を外したうえで、画面を経由しない呼び出しも DB に触れずに拒否する。
 * 送った申請の取消、届いた申請への回答、登録済み相手の管理は維持する。
 */
export const requestScheduleContactAction = authActionClient
  .inputSchema(contactEmailInputSchema)
  .action(async (): Promise<{ ok: true }> => {
    throw creationStoppedError(SCHEDULE_CONTACT_REQUEST_STOPPED_JA);
  });
export const cancelScheduleContactRequestAction = authActionClient
  .inputSchema(contactEmailInputSchema)
  .action(async ({ parsedInput, ctx }) => {
    await cancelScheduleContactRequest(
      ctx.supabase,
      parsedInput.recipientEmail,
    );
    revalidateReadSurfaces(affectedReadSurfaces.scheduleContactWrite());
    return { ok: true as const };
  });
export const acceptScheduleContactRequestAction = authActionClient
  .inputSchema(contactRequestInputSchema)
  .action(async ({ parsedInput, ctx }) => {
    await acceptScheduleContactRequest(ctx.supabase, parsedInput.requestId);
    revalidateReadSurfaces(affectedReadSurfaces.scheduleContactWrite());
    return { ok: true as const };
  });
export const declineScheduleContactRequestAction = authActionClient
  .inputSchema(contactRequestInputSchema)
  .action(async ({ parsedInput, ctx }) => {
    await declineScheduleContactRequest(ctx.supabase, parsedInput.requestId);
    revalidateReadSurfaces(affectedReadSurfaces.scheduleContactWrite());
    return { ok: true as const };
  });
export const setScheduleContactAliasAction = authActionClient
  .inputSchema(contactAliasInputSchema)
  .action(async ({ parsedInput, ctx }) => {
    await setScheduleContactAlias(
      ctx.supabase,
      parsedInput.contactId,
      parsedInput.alias,
    );
    revalidateReadSurfaces(affectedReadSurfaces.scheduleContactWrite());
    return { ok: true as const };
  });
export const unlinkScheduleContactAction = authActionClient
  .inputSchema(contactInputSchema)
  .action(async ({ parsedInput, ctx }) => {
    await unlinkScheduleContact(ctx.supabase, parsedInput.contactId);
    revalidateReadSurfaces(affectedReadSurfaces.scheduleContactUnlink());
    return { ok: true as const };
  });
/**
 * 個人予定の共有の新規付与は停止済み（Issue #1036、Spec 012）。画面から追加
 * 導線を外したうえで、画面を経由しない呼び出しも DB に触れずに拒否する。
 * 既存共有の解除・自己離脱は `schedule-share-actions.ts` で維持する。
 */
export const shareScheduleEntryWithContactAction = authActionClient
  .inputSchema(contactShareInputSchema)
  .action(async (): Promise<{ ok: true }> => {
    throw creationStoppedError(SCHEDULE_SHARE_CREATION_STOPPED_JA);
  });
