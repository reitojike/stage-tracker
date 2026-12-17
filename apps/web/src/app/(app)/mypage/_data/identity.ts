import { userIdSchema, type UserId } from "@stage-tracker/domain";

import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * `/mypage` が必要とする identity/権限 read。Auth account semantics are in
 * Spec 009; exact API orchestration remains route-local and reusable table
 * reads are kept in `lib/data`.
 */

export interface MyPageAccount {
  readonly userId: UserId;
  readonly email: string | null;
}

/** 認証済みでなければ `null`。Spec 009 owns account identity/access
 * semantics; email 取得失敗と識別情報行を出さない degradation/presentation
 * は current runtime/component behavior として `email: null` で表現する。 */
export async function getMyPageAccount(): Promise<MyPageAccount | null> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || user === null) {
    return null;
  }
  const parsedUserId = userIdSchema.safeParse(user.id);
  if (!parsedUserId.success) {
    return null;
  }
  return { userId: parsedUserId.data, email: user.email ?? null };
}
