import { NextResponse, type NextRequest } from "next/server";
import { userIdSchema } from "@stage-tracker/domain";
import { listOwnPersonalSchedule } from "@/lib/data/reads/personalSchedule";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  buildPersonalScheduleIcs,
  PERSONAL_SCHEDULE_ICS_CONTENT_TYPE,
  PERSONAL_SCHEDULE_ICS_FILENAME,
} from "@/lib/schedule-export/personal-schedule-ics";
import { SCHEDULE_EXPORT_FAILED_QUERY } from "../export-copy";

export const dynamic = "force-dynamic";

/**
 * 本人の個人予定を ICS ファイルとして返す（Spec 007 の移行手段の段階）。
 *
 * 到達可能性は `proxy.ts` の default-deny で保証されるが、書き出し対象の
 * owner はこの handler 自身が認証済み session（`auth.getUser()`）から決める。
 * request の query 等から owner を受け取らないため、他の利用者の予定を
 * 指定して書き出す経路はない。読取は `listOwnPersonalSchedule`
 * （`owner_id` の明示条件 + RLS）で本人の entry に限定する。
 *
 * 読取に失敗した場合は空のファイルを返さず（0件と区別できなくなるため）、
 * 書き出し画面へ戻して失敗を表示する。
 */
export async function GET(request: NextRequest): Promise<Response> {
  const client = await createSupabaseServerClient();
  const {
    data: { user },
    error,
  } = await client.auth.getUser();
  const parsedUserId =
    error || user === null ? null : userIdSchema.safeParse(user.id);
  if (parsedUserId === null || !parsedUserId.success) {
    return redirectTo(request, "/sign-in");
  }

  const ownerId = parsedUserId.data;
  const entries = await listOwnPersonalSchedule(client, ownerId);
  if (!entries.ok) {
    return redirectTo(
      request,
      `/mypage/schedule-export?${SCHEDULE_EXPORT_FAILED_QUERY}`,
    );
  }

  const body = buildPersonalScheduleIcs(entries.value, {
    ownerId,
    generatedAt: new Date(),
  });
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": PERSONAL_SCHEDULE_ICS_CONTENT_TYPE,
      "content-disposition": `attachment; filename="${PERSONAL_SCHEDULE_ICS_FILENAME}"`,
      "cache-control": "private, no-store",
    },
  });
}

function redirectTo(request: NextRequest, path: string): NextResponse {
  const response = NextResponse.redirect(new URL(path, request.url), 303);
  response.headers.set("cache-control", "private, no-store");
  return response;
}
