import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ok,
  err,
  personalScheduleEntrySchema,
  type PersonalScheduleEntry,
} from "@stage-tracker/domain";

const mockGetUser = vi.fn<() => Promise<unknown>>();
const mockListOwnPersonalSchedule =
  vi.fn<(client: unknown, ownerId: string) => Promise<unknown>>();
const fakeClient = { auth: { getUser: () => mockGetUser() } };

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: () => Promise.resolve(fakeClient),
}));
vi.mock("@/lib/data/reads/personalSchedule", () => ({
  listOwnPersonalSchedule: (client: unknown, ownerId: string) =>
    mockListOwnPersonalSchedule(client, ownerId),
}));

const { GET } = await import("./route");

const OWNER_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_USER_ID = "44444444-4444-4444-8444-444444444444";
const REQUEST_URL =
  "https://stage-tracker.test/mypage/schedule-export/download";

function entry(ownerId: string, id: string, title: string) {
  return personalScheduleEntrySchema.parse({
    id,
    ownerId,
    title,
    memo: null,
    blocking: true,
    temporal: {
      kind: "time-bounded",
      startsAt: "2026-03-10T19:00:00+09:00",
      endsAt: "2026-03-10T21:00:00+09:00",
    },
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  });
}

describe("/mypage/schedule-export/download", () => {
  beforeEach(() => {
    mockGetUser.mockReset();
    mockListOwnPersonalSchedule.mockReset();
  });

  it("認証済み本人の id で本人の予定だけを読み、ICS ファイルとして返す", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: OWNER_ID } },
      error: null,
    });
    const entries: PersonalScheduleEntry[] = [
      entry(OWNER_ID, "11111111-1111-4111-8111-111111111111", "自分の予定"),
      // 取得経路が誤って他人の行を返しても、書き出しには含めない。
      entry(
        OTHER_USER_ID,
        "99999999-9999-4999-8999-999999999999",
        "他人の予定",
      ),
    ];
    mockListOwnPersonalSchedule.mockResolvedValue(ok(entries));

    // query で別の利用者を指定しても、owner は session から決まる。
    const response = await GET(
      new NextRequest(`${REQUEST_URL}?ownerId=${OTHER_USER_ID}`),
    );

    expect(mockListOwnPersonalSchedule).toHaveBeenCalledTimes(1);
    expect(mockListOwnPersonalSchedule).toHaveBeenCalledWith(
      fakeClient,
      OWNER_ID,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "text/calendar; charset=utf-8",
    );
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="stage-tracker-personal-schedule.ics"',
    );
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const body = await response.text();
    expect(body.startsWith("BEGIN:VCALENDAR\r\n")).toBe(true);
    expect(body).toContain("SUMMARY:自分の予定\r\n");
    expect(body).toContain("DTSTART:20260310T100000Z\r\n");
    expect(body).not.toContain("他人の予定");
    expect(body.match(/BEGIN:VEVENT/gu)).toHaveLength(1);
  });

  it.each([
    { data: { user: null }, error: null },
    { data: { user: null }, error: new Error("session expired") },
    { data: { user: { id: "not-a-uuid" } }, error: null },
  ])(
    "本人を確認できない場合は予定を読まずサインインへ戻す (%#)",
    async (authResult) => {
      mockGetUser.mockResolvedValue(authResult);

      const response = await GET(new NextRequest(REQUEST_URL));

      expect(mockListOwnPersonalSchedule).not.toHaveBeenCalled();
      expect(response.status).toBe(303);
      expect(response.headers.get("location")).toBe(
        "https://stage-tracker.test/sign-in",
      );
      expect(response.headers.get("content-type")).toBeNull();
      expect(await response.text()).toBe("");
    },
  );

  it("読取に失敗した場合は空のファイルを返さず、書き出し画面で失敗を表示させる", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: OWNER_ID } },
      error: null,
    });
    mockListOwnPersonalSchedule.mockResolvedValue(
      err({ kind: "failure", message: "boom" }),
    );

    const response = await GET(new NextRequest(REQUEST_URL));

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      "https://stage-tracker.test/mypage/schedule-export?error=read-failed",
    );
  });
});
