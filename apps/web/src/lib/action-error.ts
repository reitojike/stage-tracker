import { UNKNOWN_RETRY_HINT_JA } from "@/lib/user-facing-copy";

/**
 * Server Action の共通 error kind 語彙。
 *
 * Event 固有のエラーは共通の kind を拡張する。中止済みの公演回への書き込み拒否は occurrence-canceled で表す。
 */
export const BASE_ACTION_ERROR_KINDS = [
  /** セッションが無い、または期限切れ。サインインへの誘導対象。 */
  "unauthenticated",
  /** 対象リソースが存在しない、または RLS 上見えない。 */
  "not-found",
  /** 権限が無い。真の権限判定は DB（RLS/RPC）が行い、action はその結果を
   * この kind へ変換するだけで、自ら権限判定はしない。 */
  "permission-denied",
  /** スキーマ形状では表現できない業務的な入力エラー
   * （next-safe-action 自身のスキーマ検証エラーとは別の経路）。 */
  "validation",
  /** 対象（occurrence）が実質的に中止済みであることを理由とした拒否
   * （SQLSTATE `90002`）。actor/入力自体は不正ではなく、対象の現在状態が
   * 理由という点で `validation` とは区別する（Issue #500）。 */
  "occurrence-canceled",
  /** 5xx・レート制限・ネットワーク断等、分類できない/一時的な失敗。
   * `unauthenticated` と明確に区別する。 */
  "failure",
] as const;

export type BaseActionErrorKind = (typeof BASE_ACTION_ERROR_KINDS)[number];

/**
 * Server Action の標準 error shape。feature 固有 kind が必要な場合は
 * 型引数で拡張する（例: `ActionErrorShape<"duplicate-occurrence">`）。
 */
export type ActionErrorShape<ExtraKind extends string = never> = {
  kind: BaseActionErrorKind | ExtraKind;
  message: string;
};

/**
 * Server Action 内から意図的に投げる、分類済みエラー。
 * `next-safe-action` の `handleServerError`（`src/lib/safe-action.ts`）が
 * これを `ActionErrorShape` へ変換して client へ返す。
 *
 * 分類されていない例外（バグ・想定外の infra 障害等）はこのクラスを経由
 * させず、`handleServerError` 側で一律 `failure` として扱う。DB/RLS の
 * 生エラーメッセージをそのまま client に見せないため。
 */
export class ActionError<ExtraKind extends string = never> extends Error {
  readonly kind: BaseActionErrorKind | ExtraKind;

  constructor(kind: BaseActionErrorKind | ExtraKind, message: string) {
    super(message);
    this.name = "ActionError";
    this.kind = kind;
  }
}

export function isActionError(error: unknown): error is ActionError<string> {
  if (!(error instanceof ActionError)) {
    return false;
  }
  return typeof error.kind === "string" && typeof error.message === "string";
}

export function isBaseActionError(
  error: unknown,
): error is ActionError<BaseActionErrorKind> {
  if (!isActionError(error)) {
    return false;
  }
  return BASE_ACTION_ERROR_KINDS.some((kind) => kind === error.kind);
}

/**
 * `failure`/`validation` kind の既定文言。write boundary ごとの
 * classifier（`lib/actions/postgrest-error.ts`、
 * `lib/actions/schedule/postgrest-error.ts`）が、DB/PostgREST の生
 * メッセージを client へ転記しないための固定 fallback として共有する
 * （Issue #500: 同一文言が classifier ごとに独立した literal として重複
 * していたための集約）。
 */
export const GENERIC_FAILURE_MESSAGE_JA = `処理に失敗しました。${UNKNOWN_RETRY_HINT_JA}`;
export const GENERIC_VALIDATION_MESSAGE_JA =
  "入力内容をご確認のうえ、再度お試しください。";
