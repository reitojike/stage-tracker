export type EventWriteExtraKind = "duplicate-occurrence" | "delete-blocked";

/** `./event-write-feedback.ts` が operation 別の文言解決に再利用する
 * ため export する（SQLSTATE 集合自体は write boundary 全体で共有）。 */
export const INSUFFICIENT_PRIVILEGE = "42501";

/** NOT NULL / FK / CHECK / 不正な日時・数値表現、加えて
 * `create_event`/`import_event_with_occurrences` 系が使う `22004`
 * （invalid_parameter_value 相当のカスタム用途）。 */
export const VALIDATION_CODES = new Set([
  "23502",
  "23503",
  "23514",
  "22007",
  "22008",
  "22P02",
  "22004",
]);

export const UNIQUE_VIOLATION = "23505";

/** delete-blocked（Issue #124）: 参加/招待データが存在するための削除拒否。 */
export const DELETE_BLOCKED = "90001";

export const EFFECTIVELY_CANCELED = "90002";

/** Issue #79 の `(event_id, starts_at)` 一意制約違反。`event-write-feedback.ts`
 * の operation 別文言でも同じ基底文言を使うため export する
 * （Issue #500: 同一文言の重複 literal 解消）。 */
export const DUPLICATE_OCCURRENCE_MESSAGE_JA =
  "同じ開始日時の公演回が既に登録されています。";

export interface RawPostgrestLikeError {
  readonly code?: string | null;
  readonly message: string;
}
