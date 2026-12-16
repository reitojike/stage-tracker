import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../src/lib/data/database.types";
import { readLocalSupabaseStatus } from "./localSupabase";

/**
 * Service-role Supabase client for E2E test-data setup/teardown only - the
 * app under test never uses this key (`apps/web/src/env.ts` only accepts
 * the anon key). Every journey in this suite still authenticates and acts
 * through the real app UI; this client exists solely because public
 * signup is disabled (`supabase/config.toml` `enable_signup = false`), so
 * admin-provisioning is the only way to create an account for a journey to
 * sign in with. It also seeds shared-catalog rows (Event/
 * Occurrence) directly for journeys whose subject is *not* Event creation
 * itself (participation/invitation) so each journey stays self-contained
 * instead of depending on another journey's writes.
 */
export function createE2eAdminClient(): SupabaseClient<Database> {
  const status = readLocalSupabaseStatus();
  return createClient<Database>(status.apiUrl, status.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

/**
 * Fixture only for a pre-P3 local database, where shares have no accepted
 * contact binding. Its historical JSON shape intentionally does not use the
 * current generated Insert type. The normal enabled-contact fixture remains
 * typed, and the database's P3/P4 guards must still reject this legacy payload.
 */
export async function seedLegacyScheduleShare(
  scheduleEntryId: string,
  recipientUserId: string,
): Promise<void> {
  const status = readLocalSupabaseStatus();
  if (
    !["127.0.0.1", "localhost", "[::1]"].includes(
      new URL(status.apiUrl).hostname,
    )
  )
    throw new Error("legacy share fixtures require a local Supabase API");
  const response = await fetch(
    `${status.apiUrl}/rest/v1/personal_schedule_shares`,
    {
      method: "POST",
      redirect: "error",
      headers: {
        apikey: status.serviceRoleKey,
        Authorization: `Bearer ${status.serviceRoleKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        schedule_entry_id: scheduleEntryId,
        shared_with_user_id: recipientUserId,
      }),
    },
  );
  if (!response.ok)
    throw new Error(
      `legacy fixture insert failed with HTTP ${response.status}`,
    );
}

/**
 * Seeds an existing all-day Personal Schedule entry. New entry creation is
 * stopped in the app (Issue #1036), so journeys that exercise the maintained
 * operations on existing entries (view / edit / delete / share revoke /
 * self-leave) start from a pre-existing row instead of the create UI.
 */
export async function seedPersonalScheduleEntry(
  admin: SupabaseClient<Database>,
  ownerId: string,
  title: string,
  tokyoDate: string,
): Promise<string> {
  const { data, error } = await admin
    .from("personal_schedule_entries")
    .insert({
      owner_id: ownerId,
      title,
      blocking: true,
      is_all_day: true,
      starts_on: tokyoDate,
      ends_on: tokyoDate,
    })
    .select("id")
    .single();
  if (error || !data)
    throw new Error(
      `could not seed personal schedule entry: ${error?.message ?? "missing entry"}`,
    );
  return data.id;
}

/**
 * Seeds an existing share bound to the current accepted contact generation
 * between the entry owner and the recipient. New share grants are stopped in
 * the app (Issue #1036); this stands in for a share that existed before.
 */
export async function seedContactScheduleShare(
  admin: SupabaseClient<Database>,
  scheduleEntryId: string,
  ownerId: string,
  recipientUserId: string,
): Promise<void> {
  const [userLowId, userHighId] = [ownerId, recipientUserId].sort();
  if (!userLowId || !userHighId)
    throw new Error("missing contact participants");
  const { data: contact, error: contactError } = await admin
    .from("schedule_contacts")
    .select("id")
    .eq("user_low_id", userLowId)
    .eq("user_high_id", userHighId)
    .single();
  if (contactError || !contact)
    throw new Error(
      `missing accepted contact generation: ${contactError?.message ?? "none"}`,
    );
  const { error } = await admin.from("personal_schedule_shares").insert({
    schedule_entry_id: scheduleEntryId,
    shared_with_user_id: recipientUserId,
    contact_id: contact.id,
  });
  if (error) throw new Error(`could not seed share: ${error.message}`);
}

export interface ProvisionedActor {
  readonly userId: string;
  readonly email: string;
}

/**
 * Admin-provisions an account with no password. Signing in as this actor
 * always goes through the real `/sign-in` -> Mailpit -> `/auth/confirm`
 * path (`e2e/support/signIn.ts`), never a Supabase SDK session shortcut.
 */
export async function provisionActor(
  admin: SupabaseClient<Database>,
  emailPrefix: string,
): Promise<ProvisionedActor> {
  const email = `${emailPrefix}-${String(Date.now())}-${Math.random().toString(36).slice(2)}@example.test`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
  });
  if (error || data.user === null) {
    throw new Error(
      `failed to provision e2e actor ${email}: ${error?.message ?? "unknown error"}`,
    );
  }
  return { userId: data.user.id, email };
}

/** Best-effort teardown - logs rather than throws so one leftover fixture
 * never masks the journey's own pass/fail result. */
export async function deleteActor(
  admin: SupabaseClient<Database>,
  userId: string,
): Promise<void> {
  const { error } = await admin.auth.admin.deleteUser(userId);
  if (error) {
    console.warn(
      `[e2e cleanup] failed to delete actor ${userId}: ${error.message}`,
    );
  }
}

/**
 * Grants designated catalog creator membership required by Spec 005: an upsert into
 * `public.catalog_creators`, never a hard-coded user id.
 */
export async function grantCatalogCreator(
  admin: SupabaseClient<Database>,
  userId: string,
): Promise<void> {
  const { error } = await admin
    .from("catalog_creators")
    .upsert({ user_id: userId }, { onConflict: "user_id" });
  if (error) {
    throw new Error(
      `failed to grant catalog creator to ${userId}: ${error.message}`,
    );
  }
}
