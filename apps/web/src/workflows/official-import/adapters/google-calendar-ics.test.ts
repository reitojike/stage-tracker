import { createHash } from "node:crypto";
import type { EventDurableCandidate } from "@stage-tracker/official-import/durable-candidate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SourceFetchFailure,
  SourceParseFailure,
  type EventAcquisitionDraft,
  type OfficialImportCandidatePlanner,
} from "../acquisition";
import {
  executeOfficialImportShadowRun,
  type OfficialImportStagingRepository,
} from "../shadow-execution";
import { getOfficialSource } from "../source-registry";
import {
  createGoogleCalendarIcsAdapter,
  parseCalendarFeed,
} from "./google-calendar-ics";
import { fetchOfficialCalendarOnce, type OfficialHtmlDocument } from "./http";

const source = (() => {
  const registered = getOfficialSource("event.pupa.schedule");
  if (registered === null) throw new Error("test source missing");
  return registered;
})();
const FEED_URL =
  "https://calendar.google.com/calendar/ical/pupa11music%40gmail.com/public/basic.ics";
/** 2026-12-15 22:00 JST. */
const NOW = new Date("2026-12-15T13:00:00Z");
const SENTINEL = "RAW_DESCRIPTION_SENTINEL";

interface EventFixture {
  readonly uid: string;
  readonly summary: string;
  readonly start?: string;
  readonly end?: string;
  readonly description?: string;
  readonly dtstamp?: string;
  readonly extra?: readonly string[];
}

function vevent({
  uid,
  summary,
  start = "DTSTART;VALUE=DATE:20261226",
  end = "DTEND;VALUE=DATE:20261227",
  description,
  dtstamp = "20261215T130000Z",
  extra = [],
}: EventFixture): string[] {
  return [
    "BEGIN:VEVENT",
    start,
    end,
    `DTSTAMP:${dtstamp}`,
    `UID:${uid}`,
    "CREATED:20261101T000000Z",
    "LAST-MODIFIED:20261101T000000Z",
    "SEQUENCE:0",
    "STATUS:CONFIRMED",
    `SUMMARY:${summary}`,
    ...(description === undefined ? [] : [`DESCRIPTION:${description}`]),
    "TRANSP:TRANSPARENT",
    ...extra,
    "END:VEVENT",
  ];
}

function ics(
  events: readonly EventFixture[],
  header: readonly string[] = ["X-WR-TIMEZONE:Asia/Tokyo"],
): string {
  return (
    [
      "BEGIN:VCALENDAR",
      "PRODID:-//Google Inc//Google Calendar 70.9054//EN",
      "VERSION:2.0",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      "X-WR-CALNAME:synthetic",
      ...header,
      ...events.flatMap(vevent),
      "END:VCALENDAR",
    ].join("\r\n") + "\r\n"
  );
}

function document(url: string, body: string): OfficialHtmlDocument {
  return {
    url,
    body,
    observedAt: NOW.toISOString(),
    contentHash: createHash("sha256").update(body).digest("hex"),
    etag: null,
    lastModified: null,
  };
}

function adapterFor(body: string | (() => string)) {
  const requests: string[] = [];
  const adapter = createGoogleCalendarIcsAdapter(
    async (_source, url) => {
      requests.push(url);
      return document(url, typeof body === "string" ? body : body());
    },
    () => NOW,
  );
  return { requests, run: () => adapter.acquire(source) };
}

async function eventDrafts(body: string): Promise<EventAcquisitionDraft[]> {
  const drafts = await adapterFor(body).run();
  return drafts.map((draft) => {
    if (draft.candidateKind !== "event") throw new Error("not an event");
    return draft;
  });
}

const timedLive: EventFixture = {
  uid: "afternoon-1@google.com",
  summary: "昼 テストホールＡ",
  description: `🗓️12/26(土)📍テストホールＡ\\nOPEN 11:10/START 11:40\\n🎫前売 3\\,000円\\n特典：${SENTINEL}\\n🎤12:05～`,
};
const allDayLive: EventFixture = {
  uid: "evening-1@google.com",
  summary: "夜 テストホールＢ",
  description: `📍テストホールＢ\\n${SENTINEL}`,
};

describe("Google Calendar ICS adapter", () => {
  beforeEach(() => {
    vi.spyOn(console, "info").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("requests only the exact public feed URL", async () => {
    const acquisition = adapterFor(ics([timedLive]));
    await acquisition.run();
    expect(acquisition.requests).toEqual([FEED_URL]);
  });

  it("creates an all-day live as an Event without inventing a time", async () => {
    const [draft] = await eventDrafts(ics([allDayLive]));
    expect(draft).toMatchObject({
      candidateKind: "event",
      canonicalUrl: "https://pupa11.com/schedule/",
      officialExternalId: "evening-1@google.com",
      etag: null,
      lastModified: null,
      evidenceLocator: {
        fragmentId: "evening-1@google.com",
        rowLabel: "2026-12-26",
      },
      proposal: {
        sourceKey: "gcal:pupa:evening-1@google.com",
        title: "夜 テストホールＢ",
        venue: "テストホールＢ",
        sourceUrl: "https://pupa11.com/schedule/",
        startsOn: "2026-12-26",
        endsOn: "2026-12-26",
        occurrences: [],
        genre: "idol",
        groups: [{ key: "idol-pupa", displayName: "ピューパ!!" }],
      },
    });
  });

  it("creates an Occurrence only from an explicit START in the description", async () => {
    const [draft] = await eventDrafts(ics([timedLive]));
    expect(draft?.proposal.occurrences).toEqual([
      {
        doorsAt: "2026-12-26T11:10:00+09:00",
        startsAt: "2026-12-26T11:40:00+09:00",
        endsAt: null,
      },
    ]);
  });

  it.each([
    ["Japanese labels", "開場18:30/開演19:00", "18:30", "19:00"],
    ["a combined OPEN/START", "OPEN/START 18:00", null, "18:00"],
    ["a START without OPEN", "START 17:00", null, "17:00"],
    ["an OPEN/START clock pair", "OPEN/START 18:00/18:30", "18:00", "18:30"],
    [
      "a spaced full-width OPEN/START pair",
      "OPEN ／ START 18:00 ／ 18:30",
      "18:00",
      "18:30",
    ],
    ["a Japanese 開場/開演 pair", "開場/開演 17:30/18:00", "17:30", "18:00"],
    ["OP and ST abbreviations", "OP 16:00 / ST 16:20", "16:00", "16:20"],
    ["an OP/ST clock pair", "OP/ST 16:00/16:20", "16:00", "16:20"],
    ["an ST without OP", "ST 17:00", null, "17:00"],
    [
      "an OPEN/START pair with a stated START",
      "OPEN/START 18:00/18:30\\n開演18:30",
      "18:00",
      "18:30",
    ],
  ])("reads %s", async (_label, line, doors, start) => {
    const [draft] = await eventDrafts(
      ics([{ ...allDayLive, description: `📍テストホールＢ\\n${line}` }]),
    );
    expect(draft?.proposal.occurrences).toEqual([
      {
        doorsAt: doors === null ? null : `2026-12-26T${doors}:00+09:00`,
        startsAt: `2026-12-26T${start}:00+09:00`,
        endsAt: null,
      },
    ]);
  });

  it.each([
    ["a tentative START", "開場18:30/開演19:00(予定)"],
    [
      "two different START times",
      "DAYTIME 開場12:00/開演12:30\\nNIGHT 開場18:00/開演18:30",
    ],
    ["an OPEN time only", "OPEN 18:00"],
    ["a START offset without a clock", "※START30分前より入場"],
    ["an out-of-range START", "START 25:00"],
    ["a tentative OPEN", "OPEN 18:00(予定)/START 18:30"],
    [
      "a tentative OPEN in full-width brackets",
      "OPEN 18:00（予定）\\nSTART 18:30",
    ],
    ["a tentative Japanese 開場", "開場18:00 予定/開演18:30"],
    ["a tentative OPEN in a clock pair", "OPEN/START 18:00(予定)/18:30"],
    ["a tentative START in a clock pair", "OPEN/START 18:00/18:30(予定)"],
    ["a tentative OP", "OP 16:00(予定) / ST 16:20"],
    ["a tentative ST", "OP 16:00 / ST 16:20(予定)"],
    ["two different ST times", "OP 12:00 / ST 12:30\\nOP 18:00 / ST 18:30"],
    [
      "a clock pair conflicting with a single START",
      "OPEN/START 18:00/18:30\\nSTART 19:00",
    ],
  ])("keeps the Event-only shape for %s", async (_label, line) => {
    const [draft] = await eventDrafts(
      ics([{ ...allDayLive, description: `📍テストホールＢ\\n${line}` }]),
    );
    expect(draft?.proposal.occurrences).toEqual([]);
  });

  it("does not project a time onto every day of a multi-day entry", async () => {
    const [draft] = await eventDrafts(
      ics([
        {
          ...timedLive,
          start: "DTSTART;VALUE=DATE:20261226",
          end: "DTEND;VALUE=DATE:20261228",
        },
      ]),
    );
    expect(draft?.proposal).toMatchObject({
      startsOn: "2026-12-26",
      endsOn: "2026-12-27",
      occurrences: [],
    });
    expect(draft?.evidenceLocator?.rowLabel).toBe("2026-12-26/2026-12-27");
  });

  it("reads a UTC entry as its Tokyo calendar date", async () => {
    const [draft] = await eventDrafts(
      ics([
        {
          ...allDayLive,
          start: "DTSTART:20261226T150000Z",
          end: "DTEND:20261226T170000Z",
        },
      ]),
    );
    expect(draft?.proposal).toMatchObject({
      startsOn: "2026-12-27",
      endsOn: "2026-12-27",
      occurrences: [],
    });
  });

  it("keeps only facts: no description prose, perks, or addresses", async () => {
    const drafts = await eventDrafts(
      ics([
        timedLive,
        {
          uid: "address-1@google.com",
          summary: "夜 テストホールＣ",
          description: "📍東京都テスト区1-2-3 テストビル3階\\nSTART 19:00",
        },
      ]),
    );
    const serialized = JSON.stringify(drafts);
    expect(serialized).not.toContain(SENTINEL);
    expect(serialized).not.toContain("前売");
    expect(serialized).not.toContain("🎤");
    expect(serialized).not.toContain("東京都");
    expect(
      drafts.find(
        (draft) => draft.officialExternalId === "address-1@google.com",
      )?.proposal.venue,
    ).toBeNull();
  });

  it("separates a same-day matinee and evening by UID", async () => {
    const drafts = await eventDrafts(ics([allDayLive, timedLive]));
    expect(
      drafts.map((draft) => [
        draft.officialExternalId,
        draft.proposal.sourceKey,
        draft.proposal.startsOn,
        draft.proposal.venue,
      ]),
    ).toEqual([
      [
        "afternoon-1@google.com",
        "gcal:pupa:afternoon-1@google.com",
        "2026-12-26",
        "テストホールＡ",
      ],
      [
        "evening-1@google.com",
        "gcal:pupa:evening-1@google.com",
        "2026-12-26",
        "テストホールＢ",
      ],
    ]);
    expect(new Set(drafts.map((draft) => draft.contentHash)).size).toBe(2);
  });

  it("ignores DTSTAMP and feed order when hashing each Event", async () => {
    const first = await eventDrafts(ics([timedLive, allDayLive]));
    const second = await eventDrafts(
      ics([
        { ...allDayLive, dtstamp: "20261216T010203Z" },
        { ...timedLive, dtstamp: "20261216T010203Z" },
      ]),
    );
    const identity = (drafts: readonly EventAcquisitionDraft[]) =>
      drafts.map((draft) => ({
        officialExternalId: draft.officialExternalId,
        contentHash: draft.contentHash,
        proposal: draft.proposal,
      }));
    expect(identity(second)).toEqual(identity(first));
  });

  it("changes only the edited Event hash", async () => {
    const first = await eventDrafts(ics([timedLive, allDayLive]));
    const second = await eventDrafts(
      ics([
        timedLive,
        { ...allDayLive, description: "📍テストホールＢ\\nSTART 18:00" },
      ]),
    );
    expect(second[0]?.contentHash).toBe(first[0]?.contentHash);
    expect(second[1]?.contentHash).not.toBe(first[1]?.contentHash);
  });

  it("excludes past entries by the Tokyo fetch date", async () => {
    const drafts = await eventDrafts(
      ics([
        {
          ...allDayLive,
          uid: "past@google.com",
          start: "DTSTART;VALUE=DATE:20261214",
          end: "DTEND;VALUE=DATE:20261215",
        },
        {
          ...allDayLive,
          uid: "today@google.com",
          start: "DTSTART;VALUE=DATE:20261215",
          end: "DTEND;VALUE=DATE:20261216",
        },
        {
          ...allDayLive,
          uid: "ongoing@google.com",
          start: "DTSTART;VALUE=DATE:20261213",
          end: "DTEND;VALUE=DATE:20261216",
        },
      ]),
    );
    expect(drafts.map((draft) => draft.officialExternalId)).toEqual([
      "ongoing@google.com",
      "today@google.com",
    ]);
  });

  it.each([
    "🤍🎂オフ会予定",
    "夜 BDオフ会",
    "🎅🏻チェキ会/渋谷",
    "チェキ会予定🎃",
    "配信予定",
    "昼 YouTube配信",
    "‪💚 🎧予定",
    "🎧メンバーDJ/テストバー",
    "【主催】トークイベント【年末予定】",
    "昼 メンバートーク/テストホールＡ",
    "夕 メンバーラジオ出演",
    "昼 メンバーソロ/テストホールＡ",
    "春M3💿️テスト展示場",
    "夜 1日店長",
    "【主催】テストホールＡ【会談】",
  ])(
    "excludes a non-live entry even with live evidence: %s",
    async (summary) => {
      const drafts = await eventDrafts(
        ics([
          {
            uid: "non-live@google.com",
            summary,
            description: "📍テストホールＡ\\n開場18:30/開演19:00",
          },
        ]),
      );
      expect(drafts).toEqual([]);
    },
  );

  it.each([
    ["a bare planned live", "ライブ予定", undefined],
    [
      "a planned live with a part and trip note",
      "昼 ライブ予定(遠征)",
      undefined,
    ],
    ["a planned live with prose only", "【主催】ライブ予定", "詳細は後日"],
  ])(
    "includes %s as a date-only Event without time or venue",
    async (_label, summary, description) => {
      const drafts = await eventDrafts(
        ics([
          {
            uid: "planned@google.com",
            summary,
            ...(description === undefined ? {} : { description }),
          },
        ]),
      );
      expect(drafts).toHaveLength(1);
      expect(drafts[0]).toMatchObject({
        candidateKind: "event",
        officialExternalId: "planned@google.com",
        proposal: {
          sourceKey: "gcal:pupa:planned@google.com",
          title: summary,
          venue: null,
          startsOn: "2026-12-26",
          endsOn: "2026-12-26",
          occurrences: [],
        },
      });
    },
  );

  it.each([
    ["オフ会 ライブ予定", undefined],
    ["【オフ会あり】昼 ライブ予定", undefined],
    ["ライブ予定(配信)", undefined],
    ["夜 ライブ予定【チェキ会】", "📍テストホールＡ\\n開場18:30/開演19:00"],
  ])(
    "still excludes a planned live with a non-live word: %s",
    async (summary, description) => {
      const drafts = await eventDrafts(
        ics([
          {
            uid: "planned-non-live@google.com",
            summary,
            ...(description === undefined ? {} : { description }),
          },
        ]),
      );
      expect(drafts).toEqual([]);
    },
  );

  it.each([
    ["a planned one-man", "ワンマン予定"],
    ["a planned festival", "昼 フェス予定"],
    ["a planned tour stop", "【主催】ツアー予定"],
    ["a planned LIVE in Latin letters", "LIVE予定"],
    ["a planned birthday live", "生誕祭予定"],
  ])(
    "excludes %s: only the literal ライブ予定 counts as evidence",
    async (_label, summary) => {
      const drafts = await eventDrafts(
        ics([{ uid: "planned-other@google.com", summary }]),
      );
      expect(drafts).toEqual([]);
    },
  );

  it.each([
    [
      "a venue name without corroboration",
      "【主催】テストホールＡ【🎂】",
      "詳細は後日",
    ],
    ["a venue name without description", "夜 テストホールＡ", undefined],
  ])(
    "excludes %s without live evidence",
    async (_label, summary, description) => {
      const drafts = await eventDrafts(
        ics([
          {
            uid: "ambiguous@google.com",
            summary,
            ...(description === undefined ? {} : { description }),
          },
        ]),
      );
      expect(drafts).toEqual([]);
    },
  );

  it.each([
    ["a live word", "【ワンマン】テストホールＡ", undefined, "テストホールＡ"],
    [
      "a tour word",
      "【主催】昼 テストホールＡ【ツアー初日】",
      undefined,
      "テストホールＡ",
    ],
    ["an explicit performance time", "ライブ予定", "開場18:30/開演19:00", null],
    [
      "a matching 📍 venue",
      "【主催】テストホールＡ【企画】",
      "📍テストホールＡ",
      "テストホールＡ",
    ],
  ])("includes a live with %s", async (_label, summary, description, venue) => {
    const [draft] = await eventDrafts(
      ics([
        {
          uid: "live@google.com",
          summary,
          ...(description === undefined ? {} : { description }),
        },
      ]),
    );
    expect(draft?.proposal).toMatchObject({ title: summary, venue });
  });

  it("does not take a 📍 venue that differs from the SUMMARY", async () => {
    const [draft] = await eventDrafts(
      ics([
        {
          ...timedLive,
          description: "📍別のテスト会場\\nSTART 19:00",
        },
      ]),
    );
    expect(draft?.proposal.venue).toBeNull();
  });

  it.each([
    [
      "a venue in brackets with a tour annotation",
      "【主催】渋谷WOMB【東名阪ツアーファイナル】",
      "OPEN 18:00 / START 18:30",
      "渋谷WOMB",
    ],
    [
      "a venue with a part-of-day prefix and a Latin name",
      "【主催】昼 大阪LiveHouse ANIMA【💜🎂】",
      "開場15:00/開演15:30",
      "大阪LiveHouse ANIMA",
    ],
    [
      "a venue behind a bare organiser prefix",
      "昼 主催 新宿ACE",
      "START 19:00",
      "新宿ACE",
    ],
    [
      "a venue with a multi-word Latin name",
      "【主催】昼 名古屋RAD NINE【東名阪ツアー初日】",
      "OP 16:00 / ST 16:20",
      "名古屋RAD NINE",
    ],
  ])(
    "takes %s from the SUMMARY alone when it is venue-shaped",
    async (_label, summary, description, venue) => {
      const [draft] = await eventDrafts(
        ics([{ uid: "summary-venue@google.com", summary, description }]),
      );
      expect(draft?.proposal.venue).toBe(venue);
    },
  );

  it.each([
    ["a hiragana-led event phrase", "夜 おいしいレシピ", "START 19:00"],
    ["a bare Latin event title", "epic", "START 19:00"],
    [
      "a long event title naming a venue at the end",
      "おいしいレシピ 第10回 ～吉祥寺NEPOアニバーサリーSP～",
      "START 19:00",
    ],
  ])(
    "does not take %s as a SUMMARY-only venue",
    async (_label, summary, description) => {
      const [draft] = await eventDrafts(
        ics([{ uid: "summary-not-venue@google.com", summary, description }]),
      );
      expect(draft?.proposal.venue).toBeNull();
    },
  );

  it.each([
    ["a bare live word", "単独", undefined],
    ["a short kanji-led event phrase", "【ワンマン】新曲お披露目", undefined],
    ["a kanji-only event phrase", "単独公演", undefined],
    [
      "a venue marked as planned in parentheses",
      "渋谷WOMB（予定）",
      "ST 19:00",
    ],
    [
      "a venue marked as being arranged in parentheses",
      "渋谷WOMB（会場調整中）",
      "ST 19:00",
    ],
    [
      "a venue marked as undecided in brackets",
      "【会場未定】テストホールＡ",
      "START 19:00",
    ],
  ])(
    "stages %s without a SUMMARY-only venue",
    async (_label, summary, description) => {
      const [draft] = await eventDrafts(
        ics([
          {
            uid: "summary-no-evidence@google.com",
            summary,
            ...(description === undefined ? {} : { description }),
          },
        ]),
      );
      expect(draft).toBeDefined();
      expect(draft?.proposal.venue).toBeNull();
    },
  );

  it("does not adopt a SUMMARY venue when a 📍 names a different venue", async () => {
    const [draft] = await eventDrafts(
      ics([
        {
          uid: "conflicting-pin@google.com",
          summary: "【主催】渋谷WOMB【東名阪ツアーファイナル】",
          description: "📍別のテスト会場\\nOPEN 18:00 / START 18:30",
        },
      ]),
    );
    expect(draft?.proposal.venue).toBeNull();
  });

  it.each([
    [
      "several 📍 lines naming other venues",
      "📍別のテスト会場\\n📍さらに別の会場\\nSTART 19:00",
    ],
    [
      "several 📍 lines including the SUMMARY venue",
      "📍渋谷WOMB\\n📍別のテスト会場\\nSTART 19:00",
    ],
  ])(
    "does not adopt a SUMMARY venue when %s disagree",
    async (_label, description) => {
      const [draft] = await eventDrafts(
        ics([
          {
            uid: "multiple-pins@google.com",
            summary: "渋谷WOMB",
            description,
          },
        ]),
      );
      expect(draft).toBeDefined();
      expect(draft?.proposal.venue).toBeNull();
    },
  );

  it("reads folded lines, TEXT escapes, and HTML line breaks", async () => {
    const body = ics([
      {
        uid: "folded@google.com",
        summary: "夜 テストホールＢ\\, 追加公演",
        description: "📍テストホールＢ<br>OPEN 18:00 / STA\r\n RT 18:30\\;\\\\",
      },
    ]);
    const [event] = parseCalendarFeed(body);
    expect(event).toMatchObject({
      summary: "夜 テストホールＢ, 追加公演",
      description: "📍テストホールＢ<br>OPEN 18:00 / START 18:30;\\",
    });
    const [draft] = await eventDrafts(body);
    expect(draft?.proposal.occurrences).toEqual([
      {
        doorsAt: "2026-12-26T18:00:00+09:00",
        startsAt: "2026-12-26T18:30:00+09:00",
        endsAt: null,
      },
    ]);
  });

  it.each([
    [
      "a TZID start",
      ics([{ ...timedLive, start: "DTSTART;TZID=Asia/Tokyo:20261226T180000" }]),
    ],
    [
      "a floating start",
      ics([
        {
          ...timedLive,
          start: "DTSTART:20261226T180000",
          end: "DTEND:20261226T200000",
        },
      ]),
    ],
    [
      "a recurrence rule",
      ics([{ ...timedLive, extra: ["RRULE:FREQ=WEEKLY"] }]),
    ],
    [
      "a recurrence override",
      ics([
        {
          ...timedLive,
          extra: ["RECURRENCE-ID;VALUE=DATE:20261226"],
        },
      ]),
    ],
    ["a DURATION", ics([{ ...timedLive, extra: ["DURATION:P1D"] }])],
    [
      "mixed date forms",
      ics([{ ...timedLive, end: "DTEND:20261226T120000Z" }]),
    ],
    [
      "an empty all-day range",
      ics([{ ...timedLive, end: "DTEND;VALUE=DATE:20261226" }]),
    ],
    [
      "a cancelled status",
      ics([{ ...timedLive, extra: ["STATUS:CANCELLED"] }]),
    ],
    [
      "a duplicate UID",
      ics([timedLive, { ...allDayLive, uid: timedLive.uid }]),
    ],
    ["an unknown TEXT escape", ics([{ ...timedLive, summary: "夜 \\x" }])],
    [
      "a VTIMEZONE",
      ics(
        [timedLive],
        ["X-WR-TIMEZONE:Asia/Tokyo", "BEGIN:VTIMEZONE", "END:VTIMEZONE"],
      ),
    ],
    [
      "a nested alarm",
      ics([{ ...timedLive, extra: ["BEGIN:VALARM", "END:VALARM"] }]),
    ],
    ["a missing calendar time zone", ics([timedLive], [])],
    ["another calendar time zone", ics([timedLive], ["X-WR-TIMEZONE:UTC"])],
    ["a truncated calendar", ics([timedLive]).replace("END:VCALENDAR\r\n", "")],
    ["an HTML page", "<!doctype html><html></html>"],
  ])("fails the whole feed closed on %s", async (_label, body) => {
    await expect(adapterFor(body).run()).rejects.toMatchObject({
      name: "SourceParseFailure",
      canonicalUrl: FEED_URL,
    });
  });

  it("fails closed even when the unsupported entry is in the past", async () => {
    await expect(
      adapterFor(
        ics([
          timedLive,
          {
            ...allDayLive,
            uid: "old@google.com",
            start: "DTSTART;TZID=Asia/Tokyo:20200101T180000",
            end: "DTEND;TZID=Asia/Tokyo:20200101T200000",
          },
        ]),
      ).run(),
    ).rejects.toBeInstanceOf(SourceParseFailure);
  });

  it("refuses a source other than the registered calendar", async () => {
    const other = getOfficialSource("event.cynhn.calendar");
    if (other === null) throw new Error("test source missing");
    const acquisition = createGoogleCalendarIcsAdapter(async () => {
      throw new Error("must not fetch");
    });
    await expect(acquisition.acquire(other)).rejects.toBeInstanceOf(
      SourceParseFailure,
    );
  });
});

describe("Google Calendar ICS fetch guard", () => {
  it("accepts only an exact text/calendar 200 response", async () => {
    const transport = vi.fn<typeof fetch>(
      async () =>
        new Response("BEGIN:VCALENDAR", {
          headers: { "Content-Type": "text/calendar; charset=utf-8" },
        }),
    );
    const fetched = await fetchOfficialCalendarOnce(
      source,
      FEED_URL,
      transport,
    );
    expect(fetched.url).toBe(FEED_URL);
    expect(transport).toHaveBeenCalledWith(
      FEED_URL,
      expect.objectContaining({
        redirect: "manual",
        credentials: "omit",
        cache: "no-store",
        headers: { Accept: "text/calendar" },
      }),
    );
  });

  it.each([
    ["an HTML response", 200, "text/html"],
    ["a redirect", 302, "text/calendar"],
    ["a server error", 500, "text/calendar"],
  ])("rejects %s", async (_label, status, contentType) => {
    const transport = vi.fn<typeof fetch>(
      async () =>
        new Response(status === 302 ? null : "BEGIN:VCALENDAR", {
          status,
          headers: { "Content-Type": contentType, Location: FEED_URL },
        }),
    );
    await expect(
      fetchOfficialCalendarOnce(source, FEED_URL, transport),
    ).rejects.toBeInstanceOf(SourceFetchFailure);
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("rejects an oversized feed", async () => {
    const transport = vi.fn<typeof fetch>(
      async () =>
        new Response("x", {
          headers: {
            "Content-Type": "text/calendar",
            "Content-Length": "2000001",
          },
        }),
    );
    await expect(
      fetchOfficialCalendarOnce(source, FEED_URL, transport),
    ).rejects.toBeInstanceOf(SourceFetchFailure);
  });

  it.each([
    "https://calendar.google.com/calendar/ical/other%40gmail.com/public/basic.ics",
    "https://calendar.google.com/calendar/ical/pupa11music%40gmail.com/private-x/basic.ics",
    "https://calendar.google.com.attacker.example/calendar/ical/pupa11music%40gmail.com/public/basic.ics",
  ])("never requests a URL outside the exact feed path: %s", async (url) => {
    const transport = vi.fn<typeof fetch>();
    await expect(
      fetchOfficialCalendarOnce(source, url, transport),
    ).rejects.toThrow(/outside the allowlisted/);
    expect(transport).not.toHaveBeenCalled();
  });
});

/**
 * Local shadow-equivalent run. It mirrors the documented commit suppression
 * key (official ID, content hash, proposal version, and plan fingerprint).
 */
describe("Google Calendar ICS shadow-equivalent rerun", () => {
  beforeEach(() => {
    vi.spyOn(console, "info").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function suppressingRepository() {
    const stored: EventDurableCandidate[] = [];
    const repository: OfficialImportStagingRepository = {
      prepareRun: async () => ({ status: "ready" }),
      commitCandidates: async (_runId, _sourceId, _token, candidates) => {
        let inserted = 0;
        for (const candidate of candidates) {
          if (candidate.candidateKind !== "event") continue;
          const unchanged = stored.some(
            (prior) =>
              prior.officialExternalId === candidate.officialExternalId &&
              prior.contentHash === candidate.contentHash &&
              prior.proposalVersion === candidate.proposalVersion &&
              prior.planFingerprint === candidate.planFingerprint,
          );
          if (!unchanged) {
            stored.push(candidate);
            inserted += 1;
          }
        }
        return inserted;
      },
      releaseRun: async () => "released",
      failRun: async () => "failed",
      recordSourceChecks: async () => 0,
    };
    return { repository, stored };
  }

  const planner: OfficialImportCandidatePlanner = {
    async planEvent(_source, draft) {
      return {
        plan: { action: "create", detailsChanged: true, rangeChanged: true },
        planFingerprint: createHash("sha256")
          .update(JSON.stringify(draft.proposal))
          .digest("hex"),
        deterministicMatchStatus: "unmatched",
      };
    },
    async planTicketOpportunity() {
      throw new Error("not used");
    },
  };

  it("stages new lives once and zero candidates on an unchanged refetch", async () => {
    const feeds = [
      ics([
        timedLive,
        allDayLive,
        { uid: "offkai@google.com", summary: "🤍🎂オフ会予定" },
        { uid: "placeholder@google.com", summary: "ライブ予定" },
      ]),
      // Same content: new DTSTAMP and a reordered feed.
      ics([
        {
          uid: "placeholder@google.com",
          summary: "ライブ予定",
          dtstamp: "20261216T000000Z",
        },
        { ...allDayLive, dtstamp: "20261216T000000Z" },
        {
          uid: "offkai@google.com",
          summary: "🤍🎂オフ会予定",
          dtstamp: "20261216T000000Z",
        },
        { ...timedLive, dtstamp: "20261216T000000Z" },
      ]),
    ];
    let fetches = 0;
    const acquisition = createGoogleCalendarIcsAdapter(
      async (_source, url) => document(url, feeds[fetches++] ?? ""),
      () => NOW,
    );
    const { repository, stored } = suppressingRepository();
    const results = [];
    for (const runId of [
      "00000000-0000-4000-8000-000000000361",
      "00000000-0000-4000-8000-000000000362",
    ]) {
      results.push(
        await executeOfficialImportShadowRun(
          runId,
          "a".repeat(64),
          source,
          acquisition,
          planner,
          repository,
        ),
      );
    }
    expect(results.map((result) => result.status)).toEqual([
      "completed",
      "completed",
    ]);
    // The off-kai entry stays excluded; the bare ライブ予定 is a date-only live.
    expect(results.map((result) => result.candidateCount)).toEqual([3, 0]);
    expect(
      stored.map((candidate) => candidate.officialExternalId).sort(),
    ).toEqual([
      "afternoon-1@google.com",
      "evening-1@google.com",
      "placeholder@google.com",
    ]);
    expect(JSON.stringify(stored)).not.toContain(SENTINEL);
  });
});
