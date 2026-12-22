import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/data/database.types";
import type { AppSupabaseClient } from "@/lib/supabase/types";

/**
 * テスト用の Supabase client を生成する。
 *
 * 画面側（`src/app/**`）のテストが `@supabase/supabase-js` と generated
 * `Database` 型を直接 import せずに済むよう、test 基盤側で生成を引き受ける。
 * 通信は MSW（`@/test/msw/server`）か `vi.mock` で差し替える前提で、session
 * の永続化と自動 refresh は行わない。
 */
export function createTestSupabaseClient(url: string): AppSupabaseClient {
  return createClient<Database>(url, "anon-key", {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
