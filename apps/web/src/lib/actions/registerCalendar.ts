"use server";
import { occurrenceIdSchema } from "@stage-tracker/domain";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { registerCalendarEvent } from "@/lib/google-calendar/register";

export async function registerCalendar(
  occurrenceId: string,
): Promise<"success" | "missing" | "failed"> {
  try {
    const id = occurrenceIdSchema.parse(occurrenceId);
    const client = await createSupabaseServerClient();
    const {
      data: { user },
      error,
    } = await client.auth.getUser();
    if (error || !user) return "failed";
    const target = await client
      .from("google_calendar_targets")
      .select("calendar_id")
      .eq("user_id", user.id)
      .maybeSingle();
    if (target.error) return "failed";
    if (!target.data) return "missing";
    const occurrence = await client
      .from("event_occurrences")
      .select(
        "id,event_id,starts_at,ends_at,doors_at,events!inner(title,venue,source_url)",
      )
      .eq("id", id)
      .single();
    if (occurrence.error || !occurrence.data) return "failed";
    return (await registerCalendarEvent(
      target.data.calendar_id,
      occurrence.data,
    ))
      ? "success"
      : "failed";
  } catch {
    // 外部エラーには登録先や資格情報が含まれ得る。
    return "failed";
  }
}
