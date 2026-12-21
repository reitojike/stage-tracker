import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SourceFetchFailure, SourceParseFailure } from "../acquisition";
import { requireEnabledShadowSource } from "../source-registry";
import { createBitfanSchedulesAdapter } from "./bitfan-schedules";

const source = requireEnabledShadowSource("event.sayostay.schedule");
const row = {
  id: 1,
  title: "Synthetic   event",
  start_datetime: "2026-12-31T00:00:00.000+09:00",
  end_datetime: "2027-01-01T23:59:59.000+09:00",
  all_day_flag: true,
  location: "Synthetic hall",
  show_status: true,
};

function meta(sub: string | null = null, lifetime = 3600) {
  const header = Buffer.from(JSON.stringify({ alg: "RS256" })).toString(
    "base64url",
  );
  const payload = Buffer.from(
    JSON.stringify({ sub, exp: Date.now() / 1000 + lifetime }),
  ).toString("base64url");
  return `<meta name="jwt-token" content="${header}.${payload}.ZHVtbXk">`;
}

function mockRun(html = meta(), ...responses: Response[]) {
  const transport = vi.fn<typeof fetch>();
  transport.mockResolvedValueOnce(
    new Response(html, { headers: { "Content-Type": "text/html" } }),
  );
  for (const response of responses) transport.mockResolvedValueOnce(response);
  for (let index = responses.length; index < 3; index++) {
    transport.mockResolvedValueOnce(Response.json({ schedules: [] }));
  }
  const pause = vi.fn(async () => {});
  const adapter = createBitfanSchedulesAdapter(transport, pause);
  return { transport, pause, run: () => adapter.acquire(source) };
}

describe("Bitfan schedules adapter", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-30T15:00:00Z"));
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("fetches a fresh token every run and hashes only normalized Event facts", async () => {
    const acquisition = mockRun(
      undefined,
      Response.json({
        schedules: [
          { ...row, body: "ignored prose", address: "ignored address" },
        ],
      }),
      Response.json({ schedules: [row] }),
    );
    const first = await acquisition.run();
    vi.setSystemTime(new Date("2026-12-01T15:00:00Z"));
    acquisition.transport
      .mockResolvedValueOnce(
        new Response(meta(), { headers: { "Content-Type": "text/html" } }),
      )
      .mockResolvedValueOnce(
        Response.json({
          schedules: [
            {
              ...row,
              body: "changed prose",
              external_url: "https://example.com",
              encoded_repeat_token: "ignored",
            },
          ],
        }),
      )
      .mockResolvedValueOnce(Response.json({ schedules: [] }))
      .mockResolvedValueOnce(Response.json({ schedules: [] }));
    const [changed] = await acquisition.run();
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({
      candidateKind: "event",
      officialExternalId: "1",
      canonicalUrl: source.canonicalUrl,
      proposal: {
        sourceKey: "bitfan:sayostay:1",
        title: "Synthetic event",
        venue: "Synthetic hall",
        sourceUrl: source.canonicalUrl,
        startsOn: "2026-12-31",
        endsOn: "2027-01-01",
        occurrences: [],
        genre: "idol",
        groups: [
          { key: "idol-sayostay", displayName: "さよならステイチューン" },
        ],
      },
    });
    expect(JSON.stringify(first)).not.toContain("ignored");
    expect(first[0]?.contentHash).toBe(changed?.contentHash);
    expect(first[0]?.observedAt).not.toBe(changed?.observedAt);
    expect(
      acquisition.transport.mock.calls.slice(0, 4).map(([url]) => String(url)),
    ).toEqual([
      source.canonicalUrl,
      "https://user-api.bitfan.id/fanclubs/sayostay/schedules?from_date=2026-12-01&to_date=2026-12-31",
      "https://user-api.bitfan.id/fanclubs/sayostay/schedules?from_date=2027-01-01&to_date=2027-01-31",
      "https://user-api.bitfan.id/fanclubs/sayostay/schedules?from_date=2027-02-01&to_date=2027-02-28",
    ]);
    expect(acquisition.transport).toHaveBeenCalledTimes(8);
    expect(acquisition.pause).toHaveBeenCalledTimes(4);
    expect(acquisition.transport.mock.calls[4]?.[0]).toBe(source.canonicalUrl);
    const firstHeaders = new Headers(
      acquisition.transport.mock.calls[1]?.[1]?.headers,
    );
    const secondHeaders = new Headers(
      acquisition.transport.mock.calls[5]?.[1]?.headers,
    );
    expect(firstHeaders.get("Authorization")?.startsWith("Bearer ")).toBe(true);
    expect(
      firstHeaders.get("Authorization") === secondHeaders.get("Authorization"),
    ).toBe(false);
  });

  it("records only counts for skipped rows", async () => {
    const { run } = mockRun(
      undefined,
      Response.json({
        schedules: [
          { ...row, title: "イベント予定" },
          { ...row, id: 2, title: "ライブ予定" },
          { ...row, id: 4, location: null },
          { ...row, id: 5, all_day_flag: false, location: null },
        ],
      }),
    );
    await expect(run()).resolves.toEqual([]);
    expect(console.info).toHaveBeenCalledWith(
      "Official Bitfan schedule skips",
      {
        placeholder: 2,
        missingVenue: 2,
      },
    );
  });

  it("eventizes timed rows with a venue as occurrences", async () => {
    const timed = {
      ...row,
      id: 7,
      title: "Timed   live",
      start_datetime: "2027-01-10T18:00:00.000+09:00",
      end_datetime: "2027-01-10T20:00:00.000+09:00",
      all_day_flag: false,
      location: "Synthetic live house",
    };
    const openEnded = {
      ...timed,
      id: 8,
      title: "Open-ended live",
      start_datetime: "2027-01-11T19:00:00.000+09:00",
      end_datetime: null,
    };
    const { run } = mockRun(
      undefined,
      Response.json({ schedules: [timed, openEnded] }),
    );
    const drafts = await run();
    expect(drafts).toHaveLength(2);
    expect(drafts[0]).toMatchObject({
      candidateKind: "event",
      officialExternalId: "7",
      proposal: {
        sourceKey: "bitfan:sayostay:7",
        title: "Timed live",
        venue: "Synthetic live house",
        startsOn: "2027-01-10",
        endsOn: "2027-01-10",
        occurrences: [
          {
            doorsAt: null,
            startsAt: "2027-01-10T18:00:00.000+09:00",
            endsAt: "2027-01-10T20:00:00.000+09:00",
          },
        ],
        genre: "idol",
        groups: [
          { key: "idol-sayostay", displayName: "さよならステイチューン" },
        ],
      },
    });
    expect(drafts[1]).toMatchObject({
      officialExternalId: "8",
      proposal: {
        startsOn: "2027-01-11",
        endsOn: "2027-01-11",
        occurrences: [
          {
            doorsAt: null,
            startsAt: "2027-01-11T19:00:00.000+09:00",
            endsAt: null,
          },
        ],
      },
    });
    expect(console.info).toHaveBeenCalledWith(
      "Official Bitfan schedule skips",
      { placeholder: 0, missingVenue: 0 },
    );
  });

  it.each([
    ["missing meta", (): string => ""],
    ["duplicate meta", () => meta() + meta()],
    ["empty content", (): string => '<meta name="jwt-token" content="">'],
    [
      "malformed token",
      (): string => '<meta name="jwt-token" content="bad.token">',
    ],
    ["nonanonymous claim", () => meta("member")],
    ["near expiry", () => meta(null, 299)],
  ] as const)(
    "stops before API access for %s",
    async (_, html: () => string) => {
      const { run, transport } = mockRun(html());
      await expect(run()).rejects.toBeInstanceOf(SourceFetchFailure);
      expect(transport).toHaveBeenCalledTimes(1);
    },
  );

  it.each([401, 403, 500, 302, 206])(
    "stops without retry for HTTP %i",
    async (status) => {
      const { run, transport } = mockRun(
        undefined,
        new Response(null, {
          status,
          headers: {
            Location: "https://example.com/",
            "Content-Type": "application/json",
          },
        }),
      );
      await expect(run()).rejects.toBeInstanceOf(SourceFetchFailure);
      expect(transport).toHaveBeenCalledTimes(2);
      expect(transport.mock.calls[1]?.[1]).toMatchObject({
        redirect: "manual",
        credentials: "omit",
        cache: "no-store",
      });
    },
  );

  it("rejects a misleading API content type", async () => {
    const { run, transport } = mockRun(
      undefined,
      new Response('{"schedules":[]}', {
        headers: { "Content-Type": "text/plain; subtype=application/json" },
      }),
    );
    await expect(run()).rejects.toBeInstanceOf(SourceFetchFailure);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("stops without retry on a transport timeout", async () => {
    const { run, transport } = mockRun();
    transport
      .mockReset()
      .mockResolvedValueOnce(
        new Response(meta(), { headers: { "Content-Type": "text/html" } }),
      )
      .mockRejectedValueOnce(new DOMException("Timed out", "TimeoutError"));
    await expect(run()).rejects.toBeInstanceOf(SourceFetchFailure);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["unexpected envelope", { data: { schedules: [] } }],
    [
      "wrong offset",
      { schedules: [{ ...row, start_datetime: "2026-12-31T00:00:00.000Z" }] },
    ],
    [
      "invalid calendar date",
      {
        schedules: [
          { ...row, start_datetime: "2026-11-31T00:00:00.000+09:00" },
        ],
      },
    ],
    [
      "invalid all-day shape",
      {
        schedules: [{ ...row, end_datetime: "2027-01-01T00:00:00.000+09:00" }],
      },
    ],
    ["unpublished row", { schedules: [{ ...row, show_status: false }] }],
    ["invalid id", { schedules: [{ ...row, id: 0 }] }],
    ["same-month repeated id", { schedules: [row, row] }],
    [
      "request ceiling",
      {
        schedules: Array.from({ length: 100 }, (_, index) => ({
          ...row,
          id: index + 1,
        })),
      },
    ],
  ] as const)("stops for %s", async (_, payload) => {
    const { run, transport } = mockRun(undefined, Response.json(payload));
    await expect(run()).rejects.toBeInstanceOf(SourceParseFailure);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("fails the entire run when facts differ across months", async () => {
    const { run, transport } = mockRun(
      undefined,
      Response.json({ schedules: [row] }),
      Response.json({ schedules: [{ ...row, title: "Changed title" }] }),
    );
    await expect(run()).rejects.toBeInstanceOf(SourceParseFailure);
    expect(transport).toHaveBeenCalledTimes(3);
  });
});
