import { ActionError } from "@/lib/action-error";

/**
 * 個人予定・予定の共有・共有相手登録の新規作成停止（Issue #1036）。
 * Spec 007 / 012 / 013 の「新規作成の停止」段階の現行動作を表す固定文言。
 * 予定の管理と共有は Google カレンダー側へ寄せる（Spec 014 と同じ表記）。
 *
 * 画面の案内と Server Action の拒否理由で同じ文言を使い、
 * 画面を経由しない呼び出しでも同じ理由が返るようにする。
 */
export const PERSONAL_SCHEDULE_CREATION_STOPPED_TITLE_JA =
  "個人予定の新規作成は終了しました";
export const PERSONAL_SCHEDULE_GOOGLE_CALENDAR_GUIDANCE_JA =
  "新しい予定は Google カレンダーに登録してください。";
export const PERSONAL_SCHEDULE_CREATION_STOPPED_JA = `${PERSONAL_SCHEDULE_GOOGLE_CALENDAR_GUIDANCE_JA}登録済みの予定は引き続き確認・削除できます。`;
/** Server Action の拒否理由（画面を経由しない呼び出し向け）。 */
export const PERSONAL_SCHEDULE_CREATION_REJECTED_JA = `${PERSONAL_SCHEDULE_CREATION_STOPPED_TITLE_JA}。${PERSONAL_SCHEDULE_GOOGLE_CALENDAR_GUIDANCE_JA}`;
export const SCHEDULE_SHARE_CREATION_STOPPED_JA =
  "新しい共有の追加は終了しました。予定の共有は Google カレンダーで行ってください。既存の共有は確認・解除できます。";
export const SCHEDULE_CONTACT_REQUEST_STOPPED_JA =
  "新しい登録の申請は終了しました。予定の共有は Google カレンダーで行ってください。";

/** 停止対象の Server Action が DB に触れる前に投げる拒否。 */
export function creationStoppedError(message: string): ActionError {
  return new ActionError<never>("permission-denied", message);
}
