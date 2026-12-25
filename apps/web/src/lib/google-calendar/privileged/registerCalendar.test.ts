// @vitest-environment node
import { generateKeyPairSync } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { Readable } from "node:stream";
import { format } from "node:util";
import { createClient } from "@supabase/supabase-js";
import { http, HttpResponse } from "msw";
import { afterEach, expect, it, vi } from "vitest";
import { server } from "@/test/msw/server";
import { registerCalendar } from "@/lib/actions/registerCalendar";
import { getGoogleCalendarServiceAccountCredentials } from "./service-account";

vi.mock("server-only", () => ({}));
vi.mock("./service-account", () => ({
  getGoogleCalendarServiceAccountCredentials: vi.fn(),
}));
const request = vi.hoisted(() => vi.fn());
vi.mock("node:https", () => ({ default: { request } }));
const factory = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: factory,
}));

const occurrence = "11111111-1111-4111-8111-111111111111";
const calendar = "fake-owner@group.calendar.google.com";
const eventId = "fake-created-id";
const base = "https://example-project.supabase.test";
const privateKey = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
}).privateKey;

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function setup(user: string | null, status = 200) {
  const db = new DatabaseSync(":memory:");
  db.exec(`create table targets(user_id text,calendar_id text);
 insert into targets values ('other','other@group.calendar.google.com'),('owner','${calendar}');
 create table occurrences(id text);insert into occurrences values ('${occurrence}');`);
  const count = () =>
    db
      .prepare(
        "select (select count(*) from targets) as targets, (select count(*) from occurrences) as occurrences",
      )
      .get();
  const client = createClient(base, "test-anon-key", {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  Object.assign(client.auth, {
    getUser: async () => ({
      data: { user: user ? { id: user } : null },
      error: null,
    }),
  });
  factory.mockResolvedValue(client);
  vi.mocked(getGoogleCalendarServiceAccountCredentials).mockReturnValue({
    clientEmail: "test@example.iam.gserviceaccount.com",
    privateKey,
  });
  const queries: string[] = [];
  const posts: string[] = [];
  const bodies: unknown[] = [];
  server.use(
    http.all(`${base}/rest/v1/*`, ({ request }) => {
      const url = new URL(request.url);
      queries.push(request.method + " " + url.pathname);
      if (request.method !== "GET")
        return new HttpResponse(null, { status: 403 });
      if (url.pathname.endsWith("/google_calendar_targets")) {
        const filter = url.searchParams.get("user_id");
        const rows = db
          .prepare("select calendar_id from targets where 'eq.' || user_id = ?")
          .all(filter);
        return HttpResponse.json(rows);
      }
      const row = db
        .prepare("select id from occurrences where 'eq.' || id = ?")
        .get(url.searchParams.get("id"));
      return row
        ? HttpResponse.json({
            ...row,
            event_id: "play",
            starts_at: "2026-12-23T03:00:00Z",
            ends_at: null,
            doors_at: null,
            events: { title: "公演", venue: null, source_url: null },
          })
        : new HttpResponse(null, { status: 406 });
    }),
    http.post("https://oauth2.googleapis.com/token", () =>
      HttpResponse.json({ access_token: "test-token" }),
    ),
  );
  request.mockImplementation(
    (
      url: string,
      _options: unknown,
      respond: (response: Readable & { statusCode: number }) => void,
    ) => {
      posts.push(url);
      return {
        on: vi.fn(),
        end(body: string) {
          const parsed: unknown = JSON.parse(body);
          bodies.push(parsed);
          const response = Readable.from([
            JSON.stringify({ id: eventId, calendar }),
          ]);
          respond(Object.assign(response, { statusCode: status }));
        },
      };
    },
  );
  return { queries, posts, bodies, count, db };
}

it.each([200, 429, 503])(
  "本人の宛先だけに1回送信し、行数・ログに記録を残さない (%i)",
  async (status) => {
    const { queries, posts, bodies, count, db } = setup("owner", status);
    const logs = ["log", "info", "warn", "error", "debug"] as const;
    const spies = logs.map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {}),
    );
    const before = count();
    expect(await registerCalendar(occurrence)).toBe(
      status === 200 ? "success" : "failed",
    );
    expect(count()).toEqual(before);
    expect(queries).toEqual([
      "GET /rest/v1/google_calendar_targets",
      "GET /rest/v1/event_occurrences",
    ]);
    expect(posts).toEqual([
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendar)}/events`,
    ]);
    const signal: unknown = expect.any(AbortSignal);
    expect(request).toHaveBeenCalledWith(
      posts[0],
      expect.objectContaining({
        method: "POST",
        signal,
        headers: {
          Authorization: "Bearer test-token",
          "Content-Type": "application/json",
        },
      }),
      expect.any(Function),
    );
    expect(bodies).toEqual([expect.objectContaining({ summary: "公演" })]);
    const output = spies
      .flatMap((spy) =>
        spy.mock.calls.map((args: unknown[]) => format(...args)),
      )
      .join("\n");
    for (const value of [calendar, encodeURIComponent(calendar), eventId])
      expect(output).not.toContain(value);
    db.close();
  },
);
it.each([
  ["unregistered", "missing"],
  [null, "failed"],
] as const)(
  "利用者 %s の登録先がないとき外部通信しない",
  async (user, result) => {
    const { queries, posts, db } = setup(user);
    expect(await registerCalendar(occurrence)).toBe(result);
    expect(queries).toHaveLength(user ? 1 : 0);
    expect(getGoogleCalendarServiceAccountCredentials).not.toHaveBeenCalled();
    expect(posts).toEqual([]);
    db.close();
  },
);

it("登録先の読み取り障害は未登録と区別する", async () => {
  const { posts, db } = setup("owner");
  server.use(
    http.get(
      `${base}/rest/v1/google_calendar_targets`,
      () => new HttpResponse(null, { status: 403 }),
    ),
  );
  expect(await registerCalendar(occurrence)).toBe("failed");
  expect(getGoogleCalendarServiceAccountCredentials).not.toHaveBeenCalled();
  expect(posts).toEqual([]);
  db.close();
});

it("タイムアウト時に再送しない", async () => {
  const { posts, db } = setup("owner");
  const timeout = vi
    .spyOn(AbortSignal, "timeout")
    .mockReturnValue(AbortSignal.abort());
  expect(await registerCalendar(occurrence)).toBe("failed");
  expect(timeout).toHaveBeenCalledWith(10000);
  expect(posts).toEqual([]);
  db.close();
});
