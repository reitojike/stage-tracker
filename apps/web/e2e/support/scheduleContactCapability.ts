import type { Page } from "@playwright/test";
import { createServerClient } from "@supabase/ssr";
import type { Database } from "../../src/lib/data/database.types";
import { readLocalSupabaseStatus } from "./localSupabase";

async function actorClient(page: Page, expectedUserId: string) {
  const status = readLocalSupabaseStatus();
  const client = createServerClient<Database>(status.apiUrl, status.anonKey, {
    cookies: { getAll: async () => page.context().cookies() },
  });
  const { data: identity, error: identityError } = await client.auth.getUser();
  if (identityError || identity.user?.id !== expectedUserId)
    throw new Error("capability caller does not match the signed-in actor");
  return client;
}

/** Read with the actor's UI-issued session, never the fixture service role. */
export async function readScheduleContactCapability(
  page: Page,
  expectedUserId: string,
): Promise<boolean> {
  const client = await actorClient(page, expectedUserId);
  const { data, error } = await client.rpc(
    "schedule_contact_registration_enabled",
  );
  if (error || typeof data !== "boolean")
    throw new Error("schedule contact capability could not be read");
  return data;
}

/**
 * Seeds a pending registration request as the signed-in requester through the
 * DB's own consent RPC (with the actor's UI-issued session, never the service
 * role). The app no longer offers new requests (Issue #1036); this stands in
 * for a request sent before the stop so the recipient's maintained accept UI
 * can still be exercised.
 */
export async function seedPendingContactRequestAsActor(
  page: Page,
  requesterUserId: string,
  recipientEmail: string,
): Promise<void> {
  const client = await actorClient(page, requesterUserId);
  const { error } = await client.rpc("request_schedule_contact_by_email", {
    p_recipient_email: recipientEmail,
  });
  if (error)
    throw new Error(`could not seed pending contact request: ${error.message}`);
}
