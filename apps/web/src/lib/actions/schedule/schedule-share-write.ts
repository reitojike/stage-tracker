import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  ScheduleShareId,
  PersonalScheduleEntryId,
} from "@stage-tracker/domain";
import type { Database } from "@/lib/data/database.types";
import { ActionError } from "@/lib/action-error";
import { classifyWritePostgrestError } from "./postgrest-error";

/**
 * `personal_schedule_shares` の write 層。owner による recipient の解除と、
 * 非owner の自己離脱をここに集約する（共有相手の追加はこの層の責務ではない）。
 *
 * `removeScheduleShare` は owner-as-remover と self-as-leaver の両方で
 * **同一の DB 操作**（`personal_schedule_shares` の DELETE、対象は
 * `entryId` + `shareId` の組）であることに注意 - RLS の
 * `personal_schedule_shares_delete_owner_or_self`
 * が「owner 自身の share row 削除」と「recipient 自身の self-leave」の
 * 両方を1つの USING 句で許可しているのと対称。呼び出し元
 * （`schedule-share-actions.ts` の2つの Server Action）は同じ関数を呼ぶが、
 * 「delete-as-owner」と「self-leave」という product 上別の operation
 * である区別は、呼び出し元の action 名・呼び出し元の caller 制約
 * （このタスクの報告「自己離脱と削除の区別」参照）で表現する。
 */

/**
 * owner が entry の recipient を除去する場合と、recipient が自分自身を
 * 除去する場合の両方が使う共通 DELETE（doc comment 上部参照）。
 *
 * `entryId` と `shareId` の両方を DELETE の条件に入れる。RLS は「呼び出し元が
 * その share の owner または recipient 本人であること」までしか enforce
 * せず、「呼び出し元が指定した `entryId` にその `shareId` が属している
 * こと」までは保証しない。`entryId` を revalidate 用の値として受け取るだけで
 * WHERE 句に使わないと、caller が owner である別 entry の shareId を渡した
 * 場合に、その shareId が実在すれば削除自体は成功してしまい、無関係な
 * entry の path を revalidate することになる。`.eq("schedule_entry_id",
 * entryId)` を足すことで、shareId が指定した entryId に属していない限り
 * 0 行 DELETE（= 下の `not-found`）にする。
 */
export async function removeScheduleShare(
  client: SupabaseClient<Database>,
  entryId: PersonalScheduleEntryId,
  shareId: ScheduleShareId,
): Promise<void> {
  const { data, error, status } = await client
    .from("personal_schedule_shares")
    .delete()
    .eq("id", shareId)
    .eq("schedule_entry_id", entryId)
    .select("id");

  if (error !== null) {
    throw classifyWritePostgrestError(error, status);
  }
  if (data.length === 0) {
    throw new ActionError("not-found", "対象の共有が見つかりませんでした。");
  }
}
