import "server-only";
import { createPrivateKey } from "node:crypto";
import { z } from "zod";
import { env } from "@/env";

/**
 * Google カレンダー登録（Spec 014 GCR-018）に使うサービスアカウント資格情報。
 *
 * このディレクトリ（`src/lib/google-calendar/privileged`）が
 * `STAGE_TRACKER_GOOGLE_CALENDAR_SERVICE_ACCOUNT_KEY` を読む唯一の場所であり、
 * `apps/web/eslint/google-calendar-boundary.mjs` が `src/lib/google-calendar/**`
 * の外からの import と、privileged の外からの当該変数の参照を拒否する。
 *
 * ここでは資格情報のパースと fail-closed な取得だけを行う。Google Calendar API
 * の呼び出し（予定の登録）は同じディレクトリの insert.ts が担う。
 */
export type GoogleCalendarServiceAccountCredentials = Readonly<{
  clientEmail: string;
  privateKey: string;
}>;

const SERVICE_ACCOUNT_EMAIL_PATTERN =
  /^[^@\s]+@[^@\s]+\.iam\.gserviceaccount\.com$/;

const serviceAccountKeySchema = z.object({
  type: z.literal("service_account"),
  client_email: z.string().regex(SERVICE_ACCOUNT_EMAIL_PATTERN),
  private_key: z.string().min(1),
});

/**
 * 資格情報が無い・壊れている場合の例外。メッセージには鍵の内容も検証エラーの
 * 詳細（入力値を含み得る）も入れない。
 */
export class GoogleCalendarCredentialError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GoogleCalendarCredentialError";
  }
}

const INVALID_MESSAGE = "Google Calendar service account credential is invalid";

function isUsablePrivateKey(pem: string): boolean {
  try {
    return createPrivateKey({ key: pem, format: "pem" }).type === "private";
  } catch {
    return false;
  }
}

/**
 * Google Cloud が発行するサービスアカウント鍵 JSON を検証して必要な 2 項目だけを
 * 取り出す。JSON でない、`type` が `service_account` でない、`client_email` が
 * サービスアカウントのアドレスでない、`private_key` が PEM 秘密鍵として読めない、
 * のいずれかで {@link GoogleCalendarCredentialError} を投げる。
 */
export function parseGoogleCalendarServiceAccountKey(
  raw: string,
): GoogleCalendarServiceAccountCredentials {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new GoogleCalendarCredentialError(INVALID_MESSAGE);
  }
  const parsed = serviceAccountKeySchema.safeParse(json);
  if (!parsed.success || !isUsablePrivateKey(parsed.data.private_key)) {
    throw new GoogleCalendarCredentialError(INVALID_MESSAGE);
  }
  return Object.freeze({
    clientEmail: parsed.data.client_email,
    privateKey: parsed.data.private_key,
  });
}

/**
 * 実行環境に設定されたサービスアカウント資格情報を返す。未設定（Preview / CI /
 * local の通常状態）または不正な場合は {@link GoogleCalendarCredentialError} を
 * 投げ、Google カレンダーへは到達しない（fail-closed）。
 */
export function getGoogleCalendarServiceAccountCredentials(): GoogleCalendarServiceAccountCredentials {
  const raw = env.STAGE_TRACKER_GOOGLE_CALENDAR_SERVICE_ACCOUNT_KEY;
  if (raw === undefined) {
    throw new GoogleCalendarCredentialError(
      "Google Calendar service account credential is not configured",
    );
  }
  return parseGoogleCalendarServiceAccountKey(raw);
}
