import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";
import { server } from "@/test/msw/server";
import {
  personalScheduleEntryIdSchema,
  scheduleShareIdSchema,
} from "@stage-tracker/domain";
import type { Database } from "@/lib/data/database.types";
import { removeScheduleShare } from "./schedule-share-write";

const SUPABASE_URL = "https://example-project.supabase.test";
const REST_URL = `${SUPABASE_URL}/rest/v1`;

function createTestClient(): SupabaseClient<Database> {
  return createClient<Database>(SUPABASE_URL, "anon-key", {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

const ENTRY_ID = personalScheduleEntryIdSchema.parse(
  "11111111-1111-4111-8111-111111111111",
);
const SHARE_ID = scheduleShareIdSchema.parse(
  "55555555-5555-4555-8555-555555555555",
);

afterEach(() => {
  server.resetHandlers();
});

describe("removeScheduleShare", () => {
  it("resolves when exactly one share row is deleted (owner-remove and self-leave share this same call)", async () => {
    server.use(
      http.delete(`${REST_URL}/personal_schedule_shares`, () =>
        HttpResponse.json([{ id: SHARE_ID }], { status: 200 }),
      ),
    );

    await expect(
      removeScheduleShare(createTestClient(), ENTRY_ID, SHARE_ID),
    ).resolves.toBeUndefined();
  });

  it("classifies a 0-row delete as not-found", async () => {
    server.use(
      http.delete(`${REST_URL}/personal_schedule_shares`, () =>
        HttpResponse.json([], { status: 200 }),
      ),
    );

    await expect(
      removeScheduleShare(createTestClient(), ENTRY_ID, SHARE_ID),
    ).rejects.toMatchObject({
      kind: "not-found",
    });
  });

  /**
   * finding 2 の回帰テスト: owner 解除の DELETE は `shareId` だけでなく
   * `entryId` も条件に持たなければならない。RLS は「caller が owner または
   * recipient である share」までしか絞らないため、mutation 自体が両方を
   * WHERE 句に持たないと、caller が owner である別 entry の shareId を
   * 渡した場合にも削除が成立してしまう（doc comment 参照）。ここでは
   * 実際に発行される DELETE request の query に両条件が乗ることを検証する
   * - MSW handler が模す PostgREST はサーバー側で絞り込みを行うため、
   * client がクエリを送っていなければこのテストは失敗する。
   */
  it("sends both schedule_entry_id and id as DELETE query filters", async () => {
    let capturedUrl: URL | undefined;
    server.use(
      http.delete(`${REST_URL}/personal_schedule_shares`, ({ request }) => {
        capturedUrl = new URL(request.url);
        return HttpResponse.json([{ id: SHARE_ID }], { status: 200 });
      }),
    );

    await removeScheduleShare(createTestClient(), ENTRY_ID, SHARE_ID);

    expect(capturedUrl?.searchParams.get("id")).toBe(`eq.${SHARE_ID}`);
    expect(capturedUrl?.searchParams.get("schedule_entry_id")).toBe(
      `eq.${ENTRY_ID}`,
    );
  });

  /**
   * 上と対称の否定側。MSW handler は実際の PostgREST の絞り込み挙動を
   * 忠実に再現する: query に `eq.` フィルタが**乗っていない**列は絞り込み
   * 対象外として全行通過させ、乗っている列だけ一致判定する（PostgREST の
   * 実際の意味論どおり）。この handler は `SHARE_ID` が実在は `ENTRY_ID` に
   * 属する行として振る舞う。
   *
   * DELETE に `schedule_entry_id` を条件として送らない実装（fix 前）だと、
   * caller が別 entry の `entryId`（`UNRELATED_ENTRY_ID`）を渡しても
   * `id=eq.SHARE_ID` にしか一致条件がないため削除が成立してしまう
   * （finding 2 が指摘した実害）。`schedule_entry_id` も条件に送る実装
   * （fix 後）では、`UNRELATED_ENTRY_ID` はこの行の実際の所属先と一致せず
   * 0 行になり `not-found` になる。
   */
  it("treats a mismatched entryId as a 0-row delete (not-found), not a successful delete of an unrelated share", async () => {
    server.use(
      http.delete(`${REST_URL}/personal_schedule_shares`, ({ request }) => {
        const url = new URL(request.url);
        const idFilter = url.searchParams.get("id");
        const entryFilter = url.searchParams.get("schedule_entry_id");
        const row = { id: SHARE_ID, entryId: ENTRY_ID };
        const matches =
          (idFilter === null || idFilter === `eq.${row.id}`) &&
          (entryFilter === null || entryFilter === `eq.${row.entryId}`);
        return HttpResponse.json(matches ? [{ id: row.id }] : [], {
          status: 200,
        });
      }),
    );

    const UNRELATED_ENTRY_ID = personalScheduleEntryIdSchema.parse(
      "77777777-7777-4777-8777-777777777777",
    );

    await expect(
      removeScheduleShare(createTestClient(), UNRELATED_ENTRY_ID, SHARE_ID),
    ).rejects.toMatchObject({
      kind: "not-found",
    });
  });
});
