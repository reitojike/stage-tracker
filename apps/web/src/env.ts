import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";

function isPostgresConnectionUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "postgres:" || parsed.protocol === "postgresql:";
  } catch {
    return false;
  }
}

/**
 * 型付き環境変数スキーマ。
 *
 * 通常の browser / Route Handler / Server Action / Server Component は anon
 * key + Auth/RLS の境界を維持する。official ingestion Workflow だけが
 * Production-only の dedicated Supabase secret key を使い、その client は
 * `src/workflows/official-import/privileged` に隔離する。Catalog Read API v1 は
 * Production-only の固定 Bearer トークンと読み取り専用 DB ロール
 * (`catalog_api_reader`) 用の Postgres 接続文字列を使う。Spec 014 の Google
 * カレンダー登録は Production-only のサービスアカウント鍵（Google Cloud が発行する
 * JSON をそのまま 1 変数に入れる）を使い、その資格情報の読み取りは
 * `src/lib/google-calendar/privileged` に隔離する。いずれも build/CI では
 * 不要なので optional とし、実行時に専用境界が fail-closed する。
 */
export const env = createEnv({
  server: {
    STAGE_TRACKER_INGESTION_SUPABASE_SECRET_KEY: z
      .string()
      .startsWith("sb_secret_")
      .optional(),
    STAGE_TRACKER_CATALOG_API_TOKEN: z.string().min(32).optional(),
    STAGE_TRACKER_CATALOG_API_TOKEN_PREVIOUS: z.string().min(32).optional(),
    STAGE_TRACKER_CATALOG_API_DATABASE_URL: z
      .string()
      .refine(isPostgresConnectionUrl, {
        message: "Must be a valid postgres:// or postgresql:// URL",
      })
      .optional(),
    JEV_API_KEY: z.string().min(1).optional(),
    FIRECRAWL_API_KEY: z.string().min(1).optional(),
    CRON_SECRET: z.string().min(32).optional(),
    // 形式（JSON・service_account・PEM 秘密鍵）の検証は privileged module が
    // 実行時に行う。ここで厳密に検証すると、鍵の設定ミスだけで Google カレンダー
    // 登録と無関係な全画面の起動まで止まるため、存在の型付けに留める。
    STAGE_TRACKER_GOOGLE_CALENDAR_SERVICE_ACCOUNT_KEY: z
      .string()
      .min(1)
      .optional(),
  },
  client: {
    NEXT_PUBLIC_SUPABASE_URL: z.url(),
    NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
  },
  experimental__runtimeEnv: {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  },
  // CI のビルド（lint/typecheck/build を含む）や env 未設定のローカル環境で
  // `pnpm run build` 自体を壊さないための慣用的な逃げ道。実行時に本当に
  // Supabase へ接続する経路（Server Action 実行等）は検証をスキップしても
  // 依然として失敗するので、これは「ビルドを通す」以上の意味を持たない。
  skipValidation:
    process.env.SKIP_ENV_VALIDATION === "1" ||
    process.env.SKIP_ENV_VALIDATION === "true",
  emptyStringAsUndefined: true,
});
