import { describe, expect, it } from "vitest";
import { SourceParseFailure } from "../acquisition";
import { parseKabukiDetailedOccurrences } from "./kabuki-bito";
import { parseKabukiHeadlinePeriod } from "./kabuki-headline-period";

describe("verified Kabuki headline period", () => {
  it("expands standard parts and excludes full rest days and part-private dates", () => {
    const occurrences = parseKabukiHeadlinePeriod(
      "2026-12-01",
      "2026-12-24",
      "昼の部 午前10時30分～ 夜の部 午後4時～【休演】9日（水）、17日（木）【貸切】昼の部：12日（土）、19日（土）、20日（日）、夜の部：18日（金）",
    );
    expect(occurrences).toHaveLength(40);
    expect(occurrences.map((item) => item.startsAt)).not.toContain(
      "2026-12-18T16:00:00+09:00",
    );
  });

  it("allows slash separators only between completely parsed parts", () => {
    const occurrences = parseKabukiHeadlinePeriod(
      "2026-10-01",
      "2026-10-02",
      "昼の部 午前11時～ ／ 夜の部 午後4時～",
    );
    expect(occurrences).toHaveLength(4);
    expect(occurrences[1]?.startsAt).toBe("2026-10-01T16:00:00+09:00");
  });

  it("supports one unlabeled daily time and a fully recognized door note", () => {
    const occurrences = parseKabukiHeadlinePeriod(
      "2026-11-03",
      "2026-11-08",
      "午後1時～ ※開場は開演の1時間前を予定",
    );
    expect(occurrences).toHaveLength(6);
    expect(occurrences[0]?.startsAt).toBe("2026-11-03T13:00:00+09:00");
  });

  // Unnamed multi-clock headlines are accepted only on the verified calendar
  // path, where clock column headings confirm the mapping (2026-12-15).
  it("keeps several unlabeled clocks held without a calendar table", () => {
    expect(() =>
      parseKabukiHeadlinePeriod(
        "2026-11-03",
        "2026-11-08",
        "午前11時30分～ 午後4時30分～",
      ),
    ).toThrow(SourceParseFailure);
  });

  it("keeps the public part of a single-day private performance", () => {
    expect(
      parseKabukiHeadlinePeriod(
        "2026-11-01",
        "2026-11-01",
        "昼の部 午前11時～ 夜の部 午後4時～【貸切】昼の部：1日（日）",
      ).map((item) => item.startsAt),
    ).toEqual(["2026-11-01T16:00:00+09:00"]);
  });

  it("honors an explicit morning-only final day", () => {
    const occurrences = parseKabukiHeadlinePeriod(
      "2026-11-04",
      "2026-11-11",
      "昼の部 午前11時30分～ 夜の部 午後4時～ ※11日（水）は、午前の部のみ1回公演",
    );
    expect(occurrences).toHaveLength(15);
    expect(occurrences.map((item) => item.startsAt)).not.toContain(
      "2026-11-11T16:00:00+09:00",
    );
  });

  it("accepts a holiday weekday annotation only when it is fully recognized", () => {
    const occurrences = parseKabukiHeadlinePeriod(
      "2026-09-20",
      "2026-09-22",
      "昼の部 午前11時～ 夜の部 午後4時～【貸切】夜の部：21日（祝・月）",
    );
    expect(occurrences).toHaveLength(5);
    expect(occurrences.map((item) => item.startsAt)).not.toContain(
      "2026-09-21T16:00:00+09:00",
    );
  });

  it("keeps public performances on explicitly listed school-group days", () => {
    const occurrences = parseKabukiHeadlinePeriod(
      "2026-09-02",
      "2026-09-26",
      "昼の部 午前11時～ 夜の部 午後4時～〖休演〗9日（水）、18日（金）〖貸切〗※幕見席は営業 昼の部：25日（金） 夜の部：5日（土）、21日（祝・月） ※下記日程は学校団体様がいらっしゃいます 昼の部：2日（水）、4日（金）、16日（水）",
    );
    expect(occurrences).toHaveLength(43);
    expect(occurrences.map((item) => item.startsAt)).toContain(
      "2026-09-02T11:00:00+09:00",
    );
    expect(occurrences.map((item) => item.startsAt)).not.toContain(
      "2026-09-25T11:00:00+09:00",
    );
  });

  const octoberClosingNote =
    "終演予定時間：第一部 午後1時35分頃／第二部 午後5時05分頃／第三部 午後9時10分頃 ※終演予定時間は変更になる可能性があります";

  it("stages fully validated approximate closing times as occurrence ends", () => {
    const occurrences = parseKabukiHeadlinePeriod(
      "2026-10-02",
      "2026-10-20",
      `第一部 午前11時～ 第二部 午後2時30分～ 第三部 午後6時～〖休演〗9日（金） ※下記日程は学校団体様がいらっしゃいます 第一部：2日（金）、14日（水）、16日（金）、19日（月）、20日（火） 第二部：13日（火） ${octoberClosingNote}`,
    );
    expect(occurrences).toHaveLength(54);
    expect(occurrences[0]).toEqual({
      startsAt: "2026-10-02T11:00:00+09:00",
      endsAt: "2026-10-02T13:35:00+09:00",
    });
    expect(occurrences[1]?.endsAt).toBe("2026-10-02T17:05:00+09:00");
    expect(occurrences[2]?.endsAt).toBe("2026-10-02T21:10:00+09:00");
    expect(occurrences.map((item) => item.startsAt)).not.toContain(
      "2026-10-09T11:00:00+09:00",
    );
  });

  it.each([
    octoberClosingNote.replace("第一部 午後1時35分頃", "第一部 午後13時35分頃"),
    octoberClosingNote.replace("第一部 午後1時35分頃", "第一部 午後0時35分頃"),
    octoberClosingNote.replace("第三部 午後9時10分頃", "第三部 午後5時10分頃"),
    octoberClosingNote.replace("第二部 午後5時05分頃", "第二部 午後5時99分頃"),
    octoberClosingNote.replace("第二部", "昼の部"),
    octoberClosingNote.replace("第三部 午後9時10分頃", ""),
    `${octoberClosingNote} ※3日は中止`,
  ])("rejects inconsistent or extended closing-time notes: %s", (note) => {
    expect(() =>
      parseKabukiHeadlinePeriod(
        "2026-10-02",
        "2026-10-20",
        `第一部 午前11時～ 第二部 午後2時30分～ 第三部 午後6時～〖休演〗9日（金） ${note}`,
      ),
    ).toThrow(SourceParseFailure);
  });

  it.each([
    "昼の部：2日（木）",
    "昼の部：27日（日）",
    "午前の部：2日（水）",
    "昼の部：2日（水） 昼の部：4日（金）",
  ])("rejects inconsistent school-group dates or parts: %s", (dates) => {
    expect(() =>
      parseKabukiHeadlinePeriod(
        "2026-09-02",
        "2026-09-04",
        `昼の部 午前11時～ 夜の部 午後4時～ ※下記日程は学校団体様がいらっしゃいます ${dates}`,
      ),
    ).toThrow(SourceParseFailure);
  });

  it.each([
    "昼の部 午前11時～ 夜の部 午後4時～【休演】9日（木）",
    "昼の部 午前11時～ 夜の部 午後4時～【休演】日程詳細をご確認ください",
    "昼の部 午前11時～ 夜の部 午後4時～ ※台風のため3日の公演は中止",
    "昼の部 午前11時～ 夜の部 午後4時～ ※現地時間",
    "昼の部 午前11時～ ／ 夜の部 午後4時～ 2日は午後5時～",
    "昼の部 午前11時～ 夜の部 午後4時～【休演】2日（金・昼の部のみ休演）",
    "昼の部 午前13時～ 夜の部 午後4時～",
  ])("fails closed for unknown or inconsistent schedule text: %s", (text) => {
    expect(() =>
      parseKabukiHeadlinePeriod("2026-10-01", "2026-10-03", text),
    ).toThrow(SourceParseFailure);
  });

  // Observed on play/997 (歌舞伎座, 2027-01-02～26) after normalizedText().
  const kimonoDayTimetable =
    "昼の部 午前11時～ 夜の部 午後4時30分～ 【休演】8日（金）、18日（月） ※24日（日）昼・夜の部は「歌舞伎座 着物の日」です。皆様ぜひ、お着物でご観劇ください 終演予定時間： 昼の部 午後3時35分頃／夜の部 午後9時5分頃 ※終演予定時間は変更になる可能性があります";

  it("skips a verified kimono-day notice after the rest-day list", () => {
    const occurrences = parseKabukiDetailedOccurrences(
      "2027-01-02",
      "2027-01-26",
      kimonoDayTimetable,
    );
    expect(occurrences).toHaveLength(46);
    const starts = occurrences.map((item) => item.startsAt);
    expect(starts).not.toContain("2027-01-08T11:00:00+09:00");
    expect(starts).not.toContain("2027-01-18T16:30:00+09:00");
    expect(occurrences).toContainEqual({
      startsAt: "2027-01-24T16:30:00+09:00",
      endsAt: "2027-01-24T21:05:00+09:00",
    });
  });

  // Observed on play/1002 (日生劇場, 2027-04-07～25) after normalizedText().
  const tentativeTimetable =
    "昼の部 午前11時30分～ 夜の部 午後4時～ 【休演】15日（木） ※夜の部の開演時間は予定です";

  it("skips a tentative opening-time notice for a parsed part", () => {
    const occurrences = parseKabukiDetailedOccurrences(
      "2027-04-07",
      "2027-04-25",
      tentativeTimetable,
    );
    expect(occurrences).toHaveLength(36);
    const starts = occurrences.map((item) => item.startsAt);
    expect(starts).not.toContain("2027-04-15T11:30:00+09:00");
    expect(starts).toContain("2027-04-25T16:00:00+09:00");
  });

  it.each([
    [
      "notice date is a rest day",
      kimonoDayTimetable.replace("※24日（日）", "※18日（月）"),
    ],
    [
      "notice date is outside the period",
      kimonoDayTimetable.replace("※24日（日）", "※28日（木）"),
    ],
    [
      "notice weekday is wrong",
      kimonoDayTimetable.replace("※24日（日）", "※24日（月）"),
    ],
    [
      "notice date has no weekday",
      kimonoDayTimetable.replace("※24日（日）", "※24日"),
    ],
    [
      "notice names an unknown part",
      kimonoDayTimetable.replace("昼・夜の部は", "昼・朝の部は"),
    ],
    [
      "notice repeats a part",
      kimonoDayTimetable.replace("昼・夜の部は", "昼・昼の部は"),
    ],
    ["notice names no part", kimonoDayTimetable.replace("昼・夜の部は", "は")],
    [
      "notice event is not a kimono day",
      kimonoDayTimetable.replace("「歌舞伎座 着物の日」", "「休演」"),
    ],
    [
      "notice asks for something else",
      kimonoDayTimetable.replace("お着物でご観劇ください", "ご来場ください"),
    ],
    [
      "notice has trailing text",
      kimonoDayTimetable.replace(
        "お着物でご観劇ください",
        "お着物でご観劇ください ※昼の部は中止",
      ),
    ],
    [
      "notice duplicated",
      kimonoDayTimetable.replace(
        "※24日（日）",
        "※24日（日）昼・夜の部は「歌舞伎座 着物の日」です。皆様ぜひ、お着物でご観劇ください ※24日（日）",
      ),
    ],
  ])("fails closed for an unverified kimono-day notice: %s", (_, text) => {
    expect(() =>
      parseKabukiDetailedOccurrences("2027-01-02", "2027-01-26", text),
    ).toThrow(SourceParseFailure);
  });

  it("fails closed when the kimono day is private for a named part", () => {
    expect(() =>
      parseKabukiHeadlinePeriod(
        "2027-01-02",
        "2027-01-26",
        "昼の部 午前11時～ 夜の部 午後4時30分～ 【休演】8日（金） 【貸切】夜の部：24日（日） ※24日（日）昼・夜の部は「歌舞伎座 着物の日」です。皆様ぜひ、お着物でご観劇ください",
      ),
    ).toThrow(SourceParseFailure);
  });

  it.each([
    ["unknown part", tentativeTimetable.replace("※夜の部", "※朝の部")],
    [
      "different wording",
      tentativeTimetable.replace("開演時間は予定です", "開演時間は未定です"),
    ],
    ["trailing text", `${tentativeTimetable} ※15日は中止`],
    [
      "notice before the rest-day list",
      "昼の部 午前11時30分～ 夜の部 午後4時～ ※夜の部の開演時間は予定です 【休演】15日（木）",
    ],
    ["duplicated notice", `${tentativeTimetable} ※夜の部の開演時間は予定です`],
    [
      "notice on a single unlabeled time",
      "午後1時～ ※夜の部の開演時間は予定です",
    ],
  ])("fails closed for an unverified tentative-time notice: %s", (_, text) => {
    expect(() =>
      parseKabukiDetailedOccurrences("2027-04-07", "2027-04-25", text),
    ).toThrow(SourceParseFailure);
  });

  it("does not turn a table-bearing page into a standard-time period", () => {
    expect(() =>
      parseKabukiDetailedOccurrences(
        "2026-10-01",
        "2026-10-02",
        "昼の部 午前11時～",
        '<table class="type-calendar"><tr><td>varying</td></tr></table>',
      ),
    ).toThrow(SourceParseFailure);
  });

  // Observed on play/1011 (御園座, 2027-01-03～05) after normalizedText().
  const dailyClosingTimetable =
    "午後2時～ 終演予定時間： 3日 午後4時40分頃／4日 午後4時35分頃／5日 午後4時40分頃 ※終演予定時間は変更になる可能性があります";

  it("stages verified daily approximate closing times for a single unlabeled performance", () => {
    const occurrences = parseKabukiHeadlinePeriod(
      "2027-01-03",
      "2027-01-05",
      dailyClosingTimetable,
    );
    expect(occurrences).toEqual([
      {
        startsAt: "2027-01-03T14:00:00+09:00",
        endsAt: "2027-01-03T16:40:00+09:00",
      },
      {
        startsAt: "2027-01-04T14:00:00+09:00",
        endsAt: "2027-01-04T16:35:00+09:00",
      },
      {
        startsAt: "2027-01-05T14:00:00+09:00",
        endsAt: "2027-01-05T16:40:00+09:00",
      },
    ]);
  });

  it("validates weekday annotations on daily approximate closing times", () => {
    const occurrences = parseKabukiHeadlinePeriod(
      "2027-01-03",
      "2027-01-05",
      "午後2時～ 終演予定時間：3日（日） 午後4時40分頃／4日（月） 午後4時35分頃／5日（火） 午後4時頃 ※終演予定時間は変更になる可能性があります",
    );
    expect(occurrences.map((item) => item.endsAt)).toEqual([
      "2027-01-03T16:40:00+09:00",
      "2027-01-04T16:35:00+09:00",
      "2027-01-05T16:00:00+09:00",
    ]);
  });

  it.each([
    [
      "missing a date in the range",
      "午後2時～ 終演予定時間：3日 午後4時40分頃／5日 午後4時40分頃 ※終演予定時間は変更になる可能性があります",
    ],
    [
      "duplicate date",
      "午後2時～ 終演予定時間：3日 午後4時40分頃／3日 午後4時35分頃／5日 午後4時40分頃 ※終演予定時間は変更になる可能性があります",
    ],
    [
      "date outside the range",
      "午後2時～ 終演予定時間：3日 午後4時40分頃／4日 午後4時35分頃／6日 午後4時40分頃 ※終演予定時間は変更になる可能性があります",
    ],
    [
      "wrong weekday annotation",
      "午後2時～ 終演予定時間：3日（月） 午後4時40分頃／4日（月） 午後4時35分頃／5日（火） 午後4時40分頃 ※終演予定時間は変更になる可能性があります",
    ],
    [
      "closing time not after opening",
      "午後2時～ 終演予定時間：3日 午後2時00分頃／4日 午後4時35分頃／5日 午後4時40分頃 ※終演予定時間は変更になる可能性があります",
    ],
    [
      "invalid hour",
      "午後2時～ 終演予定時間：3日 午後13時40分頃／4日 午後4時35分頃／5日 午後4時40分頃 ※終演予定時間は変更になる可能性があります",
    ],
    [
      "single closing time without date",
      "午後2時～ 終演予定時間：午後4時40分頃 ※終演予定時間は変更になる可能性があります",
    ],
    ["trailing unknown text", `${dailyClosingTimetable} ※4日は中止`],
    [
      "combined with rest day",
      "午後2時～ 【休演】4日（月） 終演予定時間：3日 午後4時40分頃／4日 午後4時35分頃／5日 午後4時40分頃 ※終演予定時間は変更になる可能性があります",
    ],
    [
      "multi-part schedule with daily closing times",
      "昼の部 午前11時～ 夜の部 午後4時～ 終演予定時間：3日 午後4時40分頃／4日 午後4時35分頃／5日 午後4時40分頃 ※終演予定時間は変更になる可能性があります",
    ],
  ])("fails closed for invalid daily closing times: %s", (_, text) => {
    expect(() =>
      parseKabukiHeadlinePeriod("2027-01-03", "2027-01-05", text),
    ).toThrow(SourceParseFailure);
  });

  it("rejects ambiguous day numbers across a month-spanning daily closing list", () => {
    expect(() =>
      parseKabukiHeadlinePeriod(
        "2027-01-03",
        "2027-02-03",
        "午後2時～ 終演予定時間：3日 午後4時40分頃 ※終演予定時間は変更になる可能性があります",
      ),
    ).toThrow(SourceParseFailure);
  });

  // Observed on play/1007 (博多座, 2027-06-05～26) after normalizedText().
  const partialUndecidedTimetable =
    "昼の部 午前11時～ 夜の部 決定次第お知らせいたします";

  it("stages only published parts and reports undecided parts", () => {
    let reportedUndecided: readonly string[] = [];
    let reportedParts: unknown = null;
    const occurrences = parseKabukiHeadlinePeriod(
      "2027-06-05",
      "2027-06-26",
      partialUndecidedTimetable,
      (parts) => {
        reportedParts = parts;
      },
      (parts) => {
        reportedUndecided = parts;
      },
    );
    expect(occurrences).toHaveLength(22);
    expect(occurrences[0]).toEqual({
      startsAt: "2027-06-05T11:00:00+09:00",
      endsAt: null,
    });
    expect(occurrences[21]).toEqual({
      startsAt: "2027-06-26T11:00:00+09:00",
      endsAt: null,
    });
    expect(reportedUndecided).toEqual(["夜の部"]);
    expect(reportedParts).toBeNull();
  });

  it("supports an undecided first part and rest days alongside a published part", () => {
    let reportedUndecided: readonly string[] = [];
    const occurrences = parseKabukiHeadlinePeriod(
      "2027-06-05",
      "2027-06-07",
      "昼の部 決定次第お知らせいたします 夜の部 午後4時～ 【休演】6日（日）",
      undefined,
      (parts) => {
        reportedUndecided = parts;
      },
    );
    expect(occurrences.map((item) => item.startsAt)).toEqual([
      "2027-06-05T16:00:00+09:00",
      "2027-06-07T16:00:00+09:00",
    ]);
    expect(reportedUndecided).toEqual(["昼の部"]);
  });

  it.each([
    [
      "all parts undecided",
      "昼の部 決定次第お知らせいたします 夜の部 決定次第お知らせいたします",
    ],
    [
      "duplicate part name across decided and undecided",
      "昼の部 午前11時～ 昼の部 決定次第お知らせいたします",
    ],
    [
      "duplicate undecided part",
      "昼の部 午前11時～ 夜の部 決定次第お知らせいたします 夜の部 決定次第お知らせいたします",
    ],
    ["unrecognized undecided wording", "昼の部 午前11時～ 夜の部 未定"],
    [
      "unlabeled clock mixed with undecided named part",
      "午前11時～ 夜の部 決定次第お知らせいたします",
    ],
    [
      "undecided part with closing time note",
      "昼の部 午前11時～ 夜の部 決定次第お知らせいたします 終演予定時間：昼の部 午後3時頃 ※終演予定時間は変更になる可能性があります",
    ],
    [
      "undecided part with unlabeled private day",
      "昼の部 午前11時～ 夜の部 決定次第お知らせいたします 【貸切】6日（日）",
    ],
    [
      "private day targeting undecided part",
      "昼の部 午前11時～ 夜の部 決定次第お知らせいたします 【貸切】夜の部：6日（日）",
    ],
    [
      "tentative notice targeting undecided part",
      "昼の部 午前11時～ 夜の部 決定次第お知らせいたします ※夜の部の開演時間は予定です",
    ],
    [
      "morning-only notice with undecided part",
      "昼の部 午前11時～ 夜の部 決定次第お知らせいたします ※7日（月）は、午前の部のみ1回公演",
    ],
  ])("fails closed for unsupported undecided-part text: %s", (_, text) => {
    expect(() =>
      parseKabukiHeadlinePeriod("2027-06-05", "2027-06-07", text),
    ).toThrow(SourceParseFailure);
  });
});
