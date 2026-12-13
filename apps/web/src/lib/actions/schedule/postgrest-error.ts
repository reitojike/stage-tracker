import type { PostgrestError } from "@supabase/supabase-js";
import {
  ActionError,
  GENERIC_FAILURE_MESSAGE_JA,
  type BaseActionErrorKind,
} from "@/lib/action-error";

/**
 * PostgREST 呼び出しの失敗を `ActionError` へ分類する、この write 層の
 * 唯一の判定場所。エラー分類を `error.message.includes(...)` の文字列
 * マッチングで行わず、
 * PostgREST の HTTP status と Postgres の SQLSTATE（`error.code`）という
 * 構造化された情報だけで判定する（read boundary の
 * `lib/data/supabase-select.ts` の `classifyPostgrestError` と対の write 版）。
 *
 * `error.message`（PostgREST/Postgres の生メッセージ）は `ActionError.message`
 * （client にそのまま渡る - `action-error.ts` の doc comment、
 * `safe-action.ts` の `toActionErrorShape` 参照）へ絶対に転記しない。M6a の
 * PR #381 review finding 2 が read boundary の `ReadState` から生メッセージを
 * 型で締め出したのと同じ理由で、write boundary の `ActionError.message` も
 * 常に固定の安全な文言にする - `console.error` がサーバーログへ生詳細を
 * 残す唯一の経路である（`./supabase-select.ts`/`classifyPostgrestError` と
 * 同じパターン）。
 */
const PERMISSION_DENIED_POSTGRES_CODES: ReadonlySet<string> = new Set([
  "42501",
]);

/**
 * `PGRST116`（PostgREST が `.single()`/`.maybeSingle()` で 0 行または複数行を
 * 検出した場合のコード）は、この write 層では常に「`.eq('id', ...)` 指定の
 * UPDATE/DELETE が 0 行にしか一致しなかった」ケースにのみ現れる
 * （呼び出し側は必ず単一 id で絞り込むため「複数行」は起こらない）。
 * 0 行の理由は「そもそも存在しない」と「RLS が見せない（所有者不一致）」の
 * 両方があり得るが、区別できない/しないのは意図的: normal detail read で
 * existing but non-visible entry と nonexistent entry を non-owner に区別させない
 * Spec 012 PSH-017 の privacy boundary を write 側でも一貫させ、`not-found` へ
 * 畳み込む。`PGRST116` / 0-row の write 分類自体はこの runtime module の
 * mechanical contract であり、RLS policy は DB boundary が所有する。
 */
const SINGLE_ROW_NOT_MATCHED_CODE = "PGRST116";

const PERMISSION_DENIED_MESSAGE_JA = "権限がありません。";

/**
 * 通常のテーブル write（INSERT/UPDATE/DELETE、`personal_schedule_entries` /
 * `personal_schedule_shares` への直接操作）の失敗分類。
 */
export function classifyWritePostgrestError(
  error: PostgrestError,
  status: number,
): ActionError {
  let kind: BaseActionErrorKind;
  let message: string;
  if (status === 401) {
    kind = "unauthenticated";
    message = "サインインが必要です。";
  } else if (error.code === SINGLE_ROW_NOT_MATCHED_CODE) {
    kind = "not-found";
    message = "対象が見つかりませんでした。";
  } else if (
    status === 403 ||
    PERMISSION_DENIED_POSTGRES_CODES.has(error.code)
  ) {
    kind = "permission-denied";
    message = PERMISSION_DENIED_MESSAGE_JA;
  } else {
    kind = "failure";
    // 生の PostgREST メッセージはここでのみ console.error へ残し、
    // ActionError.message には転記しない（このファイル冒頭の doc comment
    // 参照）。
    console.error("[schedule write] unclassified PostgREST error", {
      status,
      code: error.code,
      message: error.message,
    });
    message = GENERIC_FAILURE_MESSAGE_JA;
  }
  // `<never>` を明示: `let` 変数への分岐代入は制御フロー解析で実際に
  // 代入された literal の union へ narrow されるため、`kind` の宣言型
  // （`BaseActionErrorKind`）だけでは `ActionError` のジェネリック推論を
  // 防げない。明示的な型引数でこの関数の宣言どおり常に
  // `ActionError`（= `ActionError<never>`）を返す。
  return new ActionError<never>(kind, message);
}
