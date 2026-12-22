import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/data/database.types";

/**
 * 画面側（`src/app/**`）が Supabase client を受け渡すときに使う client 型。
 *
 * generated `Database` 型と `@supabase/supabase-js` の型は infrastructure 層
 * （`src/lib/**`）だけで consume し、画面側はこのエイリアスだけを import する
 * （`docs/prd.md`）。`createSupabaseServerClient()` が返す client と同じ型で
 * あり、runtime の振る舞いには関与しない。
 */
export type AppSupabaseClient = SupabaseClient<Database>;

/** `AppSupabaseClient` の `auth`（GoTrue）client 型。 */
export type AppSupabaseAuthClient = AppSupabaseClient["auth"];
