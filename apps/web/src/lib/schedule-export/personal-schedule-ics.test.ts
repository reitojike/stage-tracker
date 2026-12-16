import { describe, expect, it } from "vitest";
import {
  personalScheduleEntrySchema,
  userIdSchema,
  type PersonalScheduleEntry,
} from "@stage-tracker/domain";
import {
  buildPersonalScheduleIcs,
  escapeIcsText,
  foldIcsLine,
} from "./personal-schedule-ics";

const OWNER_ID = userIdSchema.parse("22222222-2222-4222-8222-222222222222");
const OTHER_USER_ID = userIdSchema.parse(
  "44444444-4444-4444-8444-444444444444",
);
const GENERATED_AT = new Date("2026-12-16T01:02:03.456Z");

interface EntryInput {
  readonly id: string;
  readonly temporal: unknown;
  readonly ownerId?: string;
  readonly title?: string;
  readonly memo?: string | null;
  readonly blocking?: boolean;
}

function entry(overrides: EntryInput): PersonalScheduleEntry {
  return personalScheduleEntrySchema.parse({
    ownerId: OWNER_ID,
    title: "予定",
    memo: null,
    blocking: false,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  });
}

interface ParsedProperty {
  readonly name: string;
  readonly params: Readonly<Record<string, string>>;
  readonly value: string;
}

/** RFC 5545 の折り返しを戻し、VEVENT ごとのプロパティへ分解する（取り込み側の再現）。 */
function parseIcs(ics: string) {
  const unfolded = ics.replace(/\r\n[ \t]/gu, "");
  const lines = unfolded.split("\r\n").filter((line) => line !== "");
  const events: ParsedProperty[][] = [];
  const calendar: ParsedProperty[] = [];
  let current: ParsedProperty[] | null = null;
  for (const line of lines) {
    const colon = line.indexOf(":");
    const [name = "", ...paramParts] = line.slice(0, colon).split(";");
    const params: Record<string, string> = {};
    for (const part of paramParts) {
      const eq = part.indexOf("=");
      params[part.slice(0, eq)] = part.slice(eq + 1);
    }
    const property = { name, params, value: line.slice(colon + 1) };
    if (name === "BEGIN" && property.value === "VEVENT") {
      current = [];
    } else if (name === "END" && property.value === "VEVENT") {
      if (current !== null) events.push(current);
      current = null;
    } else if (current !== null) {
      current.push(property);
    } else {
      calendar.push(property);
    }
  }
  return { lines, calendar, events };
}

function prop(
  event: readonly ParsedProperty[] | undefined,
  name: string,
): ParsedProperty | undefined {
  return event?.find((property) => property.name === name);
}

/** プロパティの値を取り出す。存在しなければテストを失敗させる。 */
function value(
  event: readonly ParsedProperty[] | undefined,
  name: string,
): string {
  const property = prop(event, name);
  if (property === undefined) {
    throw new Error(`missing ${name}`);
  }
  return property.value;
}

function unescapeIcsText(value: string): string {
  return value.replace(/\\([\\;,nN])/gu, (_, char: string) =>
    char === "n" || char === "N" ? "\n" : char,
  );
}

/** ICS の UTC DATE-TIME（basic format）を epoch ms に戻す。 */
function parseUtcDateTime(raw: string): number {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/u.exec(raw);
  if (match === null) {
    throw new Error(`not a UTC DATE-TIME: ${raw}`);
  }
  const [y = 0, mo = 0, d = 0, h = 0, mi = 0, s = 0] = match
    .slice(1)
    .map(Number);
  return Date.UTC(y, mo - 1, d, h, mi, s);
}

describe("buildPersonalScheduleIcs", () => {
  it("書き出した ICS を読み戻すと、終日・時刻指定の日時とタイトルが再現される", () => {
    const ics = buildPersonalScheduleIcs(
      [
        entry({
          id: "33333333-3333-4333-8333-333333333333",
          title: "仕事（夜）",
          blocking: true,
          temporal: {
            kind: "time-bounded",
            startsAt: "2026-03-10T19:00:00+09:00",
            endsAt: "2026-03-10T23:30:00+09:00",
          },
        }),
        entry({
          id: "11111111-1111-4111-8111-111111111111",
          title: "旅行",
          temporal: {
            kind: "all-day",
            startsOn: "2026-03-05",
            endsOn: "2026-03-07",
          },
        }),
        entry({
          id: "55555555-5555-4555-8555-555555555555",
          title: "通院",
          temporal: {
            kind: "all-day",
            startsOn: "2026-12-31",
            endsOn: "2026-12-31",
          },
        }),
      ],
      { ownerId: OWNER_ID, generatedAt: GENERATED_AT },
    );
    const { events } = parseIcs(ics);

    expect(events).toHaveLength(3);
    // 開始日時順に並ぶ。
    const [trip, work, clinic] = events;

    // 複数日の終日: DTEND は終了日の翌日（RFC 5545 の排他的終了）。
    expect(prop(trip, "SUMMARY")?.value).toBe("旅行");
    expect(prop(trip, "DTSTART")).toEqual({
      name: "DTSTART",
      params: { VALUE: "DATE" },
      value: "20260305",
    });
    expect(prop(trip, "DTEND")).toEqual({
      name: "DTEND",
      params: { VALUE: "DATE" },
      value: "20260308",
    });

    // 時刻指定: UTC で書き出し、Asia/Tokyo の元の instant と一致する。
    expect(prop(work, "SUMMARY")?.value).toBe("仕事（夜）");
    expect(prop(work, "DTSTART")?.params).toEqual({});
    expect(prop(work, "DTSTART")?.value).toBe("20260310T100000Z");
    expect(parseUtcDateTime(value(work, "DTSTART"))).toBe(
      Date.parse("2026-03-10T19:00:00+09:00"),
    );
    expect(parseUtcDateTime(value(work, "DTEND"))).toBe(
      Date.parse("2026-03-10T23:30:00+09:00"),
    );

    // 単日の終日（年末）: 翌日が翌年になる。
    expect(prop(clinic, "DTSTART")?.value).toBe("20261231");
    expect(prop(clinic, "DTEND")?.value).toBe("20270101");
  });

  it("終了未確定の時刻指定には DTEND を書かず、暗黙の終了時刻を補わない", () => {
    const ics = buildPersonalScheduleIcs(
      [
        entry({
          id: "33333333-3333-4333-8333-333333333333",
          temporal: {
            kind: "time-bounded",
            startsAt: "2026-04-01T00:15:00Z",
            endsAt: null,
          },
        }),
      ],
      { ownerId: OWNER_ID, generatedAt: GENERATED_AT },
    );
    const [event] = parseIcs(ics).events;

    expect(prop(event, "DTSTART")?.value).toBe("20260401T001500Z");
    expect(prop(event, "DTEND")).toBeUndefined();
    expect(prop(event, "DURATION")).toBeUndefined();
  });

  it("blocking を TRANSP（予定あり／空き時間）へ写す", () => {
    const ics = buildPersonalScheduleIcs(
      [
        entry({
          id: "11111111-1111-4111-8111-111111111111",
          blocking: true,
          temporal: {
            kind: "all-day",
            startsOn: "2026-03-05",
            endsOn: "2026-03-05",
          },
        }),
        entry({
          id: "33333333-3333-4333-8333-333333333333",
          blocking: false,
          temporal: {
            kind: "all-day",
            startsOn: "2026-03-06",
            endsOn: "2026-03-06",
          },
        }),
      ],
      { ownerId: OWNER_ID, generatedAt: GENERATED_AT },
    );
    const [blocking, nonBlocking] = parseIcs(ics).events;

    expect(prop(blocking, "TRANSP")?.value).toBe("OPAQUE");
    expect(prop(nonBlocking, "TRANSP")?.value).toBe("TRANSPARENT");
  });

  it("他の利用者が owner の予定（共有を受けた予定を含む）は書き出さない", () => {
    const ics = buildPersonalScheduleIcs(
      [
        entry({
          id: "11111111-1111-4111-8111-111111111111",
          title: "自分の予定",
          temporal: {
            kind: "all-day",
            startsOn: "2026-03-05",
            endsOn: "2026-03-05",
          },
        }),
        entry({
          id: "99999999-9999-4999-8999-999999999999",
          ownerId: OTHER_USER_ID,
          title: "共有された他人の予定",
          memo: "他人のメモ",
          temporal: {
            kind: "time-bounded",
            startsAt: "2026-03-05T10:00:00Z",
            endsAt: null,
          },
        }),
      ],
      { ownerId: OWNER_ID, generatedAt: GENERATED_AT },
    );
    const { events } = parseIcs(ics);

    expect(events).toHaveLength(1);
    expect(prop(events[0], "SUMMARY")?.value).toBe("自分の予定");
    expect(ics).not.toContain("99999999-9999-4999-8999-999999999999");
    expect(ics).not.toContain("共有された他人の予定");
    expect(ics).not.toContain("他人のメモ");
  });

  it("本人以外の予定しかない場合は予定を含まない有効なカレンダーになる", () => {
    const ics = buildPersonalScheduleIcs(
      [
        entry({
          id: "99999999-9999-4999-8999-999999999999",
          ownerId: OTHER_USER_ID,
          temporal: {
            kind: "all-day",
            startsOn: "2026-03-05",
            endsOn: "2026-03-05",
          },
        }),
      ],
      { ownerId: OWNER_ID, generatedAt: GENERATED_AT },
    );

    expect(ics).toBe(
      [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//stage-tracker//Personal Schedule Export//JA",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        "END:VCALENDAR",
        "",
      ].join("\r\n"),
    );
  });

  it("RFC 5545 の必須項目・CRLF・行長を守り、特殊文字を含むタイトルとメモを読み戻せる", () => {
    const title = "観劇; 友人と, 遠征\\メモ参照 ".concat("あ".repeat(40));
    const memo = "1行目\n2行目\r\n3行目";
    const ics = buildPersonalScheduleIcs(
      [
        entry({
          id: "11111111-1111-4111-8111-111111111111",
          title,
          memo,
          temporal: {
            kind: "all-day",
            startsOn: "2026-03-05",
            endsOn: "2026-03-05",
          },
        }),
      ],
      { ownerId: OWNER_ID, generatedAt: GENERATED_AT },
    );

    expect(ics.endsWith("\r\n")).toBe(true);
    expect(ics.replace(/\r\n/gu, "")).not.toMatch(/[\r\n]/u);
    const encoder = new TextEncoder();
    for (const physicalLine of ics.split("\r\n")) {
      expect(encoder.encode(physicalLine).length).toBeLessThanOrEqual(75);
    }

    const { calendar, events } = parseIcs(ics);
    expect(prop(calendar, "VERSION")?.value).toBe("2.0");
    expect(prop(calendar, "PRODID")?.value).toBeTruthy();
    const [event] = events;
    expect(prop(event, "UID")?.value).toBe(
      "11111111-1111-4111-8111-111111111111@personal-schedule.stage-tracker",
    );
    expect(prop(event, "DTSTAMP")?.value).toBe("20261216T010203Z");
    expect(unescapeIcsText(value(event, "SUMMARY"))).toBe(title);
    expect(unescapeIcsText(value(event, "DESCRIPTION"))).toBe(
      "1行目\n2行目\n3行目",
    );
  });

  it("メモがない予定には DESCRIPTION を書かない", () => {
    const ics = buildPersonalScheduleIcs(
      [
        entry({
          id: "11111111-1111-4111-8111-111111111111",
          temporal: {
            kind: "all-day",
            startsOn: "2026-03-05",
            endsOn: "2026-03-05",
          },
        }),
      ],
      { ownerId: OWNER_ID, generatedAt: GENERATED_AT },
    );

    expect(prop(parseIcs(ics).events[0], "DESCRIPTION")).toBeUndefined();
  });
});

describe("escapeIcsText", () => {
  it("バックスラッシュ・セミコロン・カンマ・改行を escape する", () => {
    expect(escapeIcsText("a\\b;c,d\ne\r\nf")).toBe("a\\\\b\\;c\\,d\\ne\\nf");
  });
});

describe("foldIcsLine", () => {
  it("75 octet 以内の行はそのまま返す", () => {
    const line = "x".repeat(75);
    expect(foldIcsLine(line)).toBe(line);
  });

  it("多バイト文字の途中で折らず、継続行を空白で始める", () => {
    const line = `SUMMARY:${"劇".repeat(30)}`;
    const folded = foldIcsLine(line);
    const physical = folded.split("\r\n");

    expect(physical.length).toBeGreaterThan(1);
    for (const [index, part] of physical.entries()) {
      expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(75);
      if (index > 0) expect(part.startsWith(" ")).toBe(true);
    }
    expect(folded.replace(/\r\n /gu, "")).toBe(line);
  });
});
