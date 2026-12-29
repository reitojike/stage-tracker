import { describe, expect, it, vi } from "vitest";
import { SourceParseFailure } from "../acquisition";
import { parseKabukiDetailedOccurrences } from "./kabuki-bito";
import { parseKabukiVerifiedCalendar } from "./kabuki-verified-calendar";

const HEADLINE =
  "第一部 午前11時～ 第二部 午後4時～ 〖休演〗日程詳細をご確認ください";
const NORMAL = [
  ["11：00", "16：00"],
  ["11：00", "-"],
  ["貸切", "16：00"],
];

function calendarHtml(
  mobile: readonly (readonly string[])[] = NORMAL,
  desktop: readonly (readonly string[])[] = mobile,
  labels: readonly string[] = ["第一部", "第二部"],
): string {
  const weekdays = ["日", "月", "火", "水", "木", "金", "土"];
  const days = ["木", "金", "土"];
  const mobileRows = mobile
    .map(
      (parts, index) =>
        `<tr><th>${index + 1}<br />（${days[index]}）</th>${parts.map((part) => `<td>${part}</td>`).join("")}</tr>`,
    )
    .join("");
  const desktopDates = ["", "", "", "", "1", "2", "3"]
    .map((day) => `<td>${day}</td>`)
    .join("");
  const desktopTimes = [
    ...Array.from({ length: 4 }, () => "<td></td>"),
    ...desktop.map(
      (parts) =>
        `<td>${parts.map((part) => `<span class="span">${part}</span>`).join("")}</td>`,
    ),
  ].join("");
  return `<section id="schedule">
    <h3>日程詳細</h3>
    <h4 class="view-pc">2026年10月</h4>
    <table class="type-calendar view-pc">
      <tr class="type-day"><th rowspan="2"></th>${weekdays.map((day) => `<th>${day}</th>`).join("")}</tr>
      <tr class="type-day">${desktopDates}</tr>
      <tr><td>${labels.map((label) => `<span class="span">${label}</span>`).join("")}</td>${desktopTimes}</tr>
    </table>
    <h4 class="view-sp">2026年10月</h4>
    <table class="type-calendar view-sp">
      <tr><th></th>${labels.map((label) => `<th>${label}</th>`).join("")}</tr>
      ${mobileRows}
    </table>
  </section>`;
}

function parse(html = calendarHtml(), headline = HEADLINE) {
  return parseKabukiDetailedOccurrences(
    "2026-10-01",
    "2026-10-03",
    headline,
    html,
  );
}

describe("verified Kabuki daily calendar", () => {
  it("identifies only explicit cells at the published part clocks for end-time matching", () => {
    expect(
      parseKabukiVerifiedCalendar(
        "2026-10-01",
        "2026-10-03",
        HEADLINE,
        calendarHtml(),
      ).hasOnlyHeadlineClocks,
    ).toBe(true);
    expect(
      parseKabukiVerifiedCalendar(
        "2026-10-01",
        "2026-10-03",
        HEADLINE,
        calendarHtml([
          ["11：00", "16：00"],
          ["12：30", "-"],
          ["貸切", "16：00"],
        ]),
      ).hasOnlyHeadlineClocks,
    ).toBe(false);
    expect(
      parseKabukiVerifiedCalendar(
        "2026-10-01",
        "2026-10-03",
        HEADLINE,
        calendarHtml([
          ["Aプロ", "16：00"],
          ["Bプロ", "-"],
          ["貸切", "16：00"],
        ]),
      ).hasOnlyHeadlineClocks,
    ).toBe(false);
  });

  it("takes exact showtimes from agreeing PC/mobile tables and omits only closed/private parts", () => {
    expect(parse().map((item) => item.startsAt)).toEqual([
      "2026-10-01T11:00:00+09:00",
      "2026-10-01T16:00:00+09:00",
      "2026-10-02T11:00:00+09:00",
      "2026-10-03T16:00:00+09:00",
    ]);
  });

  it("uses a verified day-specific clock rather than repeating the headline time", () => {
    const changed = [
      ["11：00", "16：00"],
      ["12：30", "16：00"],
      ["11：00", "16：00"],
    ];
    expect(parse(calendarHtml(changed)).map((item) => item.startsAt)).toContain(
      "2026-10-02T12:30:00+09:00",
    );
  });

  it("keeps a marked exact clock and reports its matching non-scheduling note", () => {
    const cells = [
      ["11：00", "16：00"],
      ["11：00", "16：00★"],
      ["貸切", "16：00"],
    ];
    const headline =
      "第一部 午前11時～ 第二部 午後4時～ 〖休演・貸切〗日程詳細をご確認ください ※2日（金）第二部は「着物で歌舞伎」です。皆様、お着物でご観劇ください";
    const html = calendarHtml(cells).replace(
      "</section>",
      '<p class="schedule-footer">★2日（金）第二部は「着物で歌舞伎」です。皆様、お着物でご観劇ください</p></section>',
    );
    const onAnnotation = vi.fn();
    const occurrences = parseKabukiDetailedOccurrences(
      "2026-10-01",
      "2026-10-03",
      headline,
      html,
      onAnnotation,
    );
    expect(occurrences.map((item) => item.startsAt)).toContain(
      "2026-10-02T16:00:00+09:00",
    );
    expect(onAnnotation).toHaveBeenCalledOnce();
  });

  it("holds an unmatched or schedule-changing marked note", () => {
    const cells = [
      ["11：00", "16：00"],
      ["11：00", "16：00★"],
      ["貸切", "16：00"],
    ];
    const base =
      "第一部 午前11時～ 第二部 午後4時～ 〖休演・貸切〗日程詳細をご確認ください";
    const html = calendarHtml(cells).replace(
      "</section>",
      '<p class="schedule-footer">★2日（金）第二部は「着物で歌舞伎」です。皆様、お着物でご観劇ください</p></section>',
    );
    expect(() => parse(html, base)).toThrow(SourceParseFailure);
    expect(() =>
      parse(
        calendarHtml(cells, NORMAL),
        `${base} ※2日（金）第二部は「着物で歌舞伎」です。皆様、お着物でご観劇ください`,
      ),
    ).toThrow(SourceParseFailure);
    expect(() =>
      parse(
        html,
        `${base} ※3日（土）第二部は「着物で歌舞伎」です。皆様、お着物でご観劇ください`,
      ),
    ).toThrow(SourceParseFailure);
    expect(() =>
      parse(
        calendarHtml(cells).replace(
          "</section>",
          '<p class="schedule-footer">★2日（金）第二部は午後5時開演に変更します</p></section>',
        ),
        `${base} ※2日（金）第二部は午後5時開演に変更します`,
      ),
    ).toThrow(SourceParseFailure);
    expect(() =>
      parse(
        calendarHtml(cells).replace(
          "</section>",
          '<p class="schedule-footer">★2日（金）第二部は通常より遅れて始まります</p></section>',
        ),
        `${base} ※2日（金）第二部は通常より遅れて始まります`,
      ),
    ).toThrow(SourceParseFailure);
  });

  it("maps program and circle markers to explicitly stated part clocks", () => {
    const cells = [
      ["Aプロ", "〇"],
      ["Bプロ", "〇"],
      ["-", "-"],
    ];
    expect(parse(calendarHtml(cells)).map((item) => item.startsAt)).toEqual([
      "2026-10-01T11:00:00+09:00",
      "2026-10-01T16:00:00+09:00",
      "2026-10-02T11:00:00+09:00",
      "2026-10-02T16:00:00+09:00",
    ]);
  });

  it("keeps an explicit changed clock authoritative beside symbolic cells", () => {
    const cells = [
      ["〇", "16：00"],
      ["12：30", "16：00"],
      ["-", "-"],
    ];
    expect(parse(calendarHtml(cells)).map((item) => item.startsAt)).toContain(
      "2026-10-02T12:30:00+09:00",
    );
  });

  it("uses a stated single clock for circle markers, but excludes private and closed dates", () => {
    const cells = [["〇"], ["貸切"], ["-"]];
    const html = calendarHtml(cells, cells, ["14：00"]);
    expect(
      parse(
        html,
        "午後2時～※当初の発表から公演日程を変更しております 〖休演・貸切〗日程詳細をご確認ください",
      ),
    ).toEqual([{ startsAt: "2026-10-01T14:00:00+09:00", endsAt: null }]);
  });

  it("allows only a non-date-specific informational schedule footer", () => {
    const html = calendarHtml().replace(
      "</section>",
      '<p class="schedule-footer">※貸切公演が入る場合があります</p></section>',
    );
    expect(parse(html)).toHaveLength(4);
  });

  it("checks explicit rest and part-private notes against the day table", () => {
    const cells = [
      ["A", "A"],
      ["-", "-"],
      ["貸切", "B"],
    ];
    const headline =
      "昼の部 午前11時～ 夜の部 午後4時～ 〖休演〗2日（金）〖貸切〗※幕見席は営業 昼の部：3日（土）";
    expect(
      parse(calendarHtml(cells, cells, ["昼の部", "夜の部"]), headline).map(
        (item) => item.startsAt,
      ),
    ).toEqual([
      "2026-10-01T11:00:00+09:00",
      "2026-10-01T16:00:00+09:00",
      "2026-10-03T16:00:00+09:00",
    ]);
  });

  it("rejects a table that contradicts an explicit private-day note", () => {
    const cells = [
      ["A", "A"],
      ["-", "-"],
      ["A", "B"],
    ];
    const headline =
      "昼の部 午前11時～ 夜の部 午後4時～ 〖休演〗2日（金）〖貸切〗※幕見席は営業 昼の部：3日（土）";
    expect(() =>
      parse(calendarHtml(cells, cells, ["昼の部", "夜の部"]), headline),
    ).toThrow(SourceParseFailure);
  });

  it("checks listed rest days against the table and takes private parts from the table", () => {
    const cells = [
      ["〇", "A"],
      ["-", "-"],
      ["貸切", "B"],
    ];
    const headline =
      "昼の部 午前11時～ 夜の部 午後4時～ 【休演】2日（金） 【貸切】日程詳細をご確認ください";
    expect(
      parse(calendarHtml(cells, cells, ["昼の部", "夜の部"]), headline).map(
        (item) => item.startsAt,
      ),
    ).toEqual([
      "2026-10-01T11:00:00+09:00",
      "2026-10-01T16:00:00+09:00",
      "2026-10-03T16:00:00+09:00",
    ]);
    expect(
      parse(
        calendarHtml(cells, cells, ["昼の部", "夜の部"]),
        "昼の部 午前11時～ 夜の部 午後4時～ 〖休演〗2日（金）〖貸切〗日程詳細をご確認ください",
      ),
    ).toHaveLength(3);
  });

  it.each([
    ["a listed rest day that still has a performance", "1日（木）"],
    ["an unlisted all-closed day", "3日（土）"],
    ["a rest day outside the performance range", "2日（金）、4日（日）"],
    ["a wrong weekday on a rest day", "2日（土）"],
    ["an unread note after the rest days", "2日（金） ※3日は中止"],
  ])(
    "fails closed for a mixed rest/private note with %s",
    (_name, closedDays) => {
      const cells = [
        ["〇", "A"],
        ["-", "-"],
        ["貸切", "B"],
      ];
      expect(() =>
        parse(
          calendarHtml(cells, cells, ["昼の部", "夜の部"]),
          `昼の部 午前11時～ 夜の部 午後4時～ 【休演】${closedDays} 【貸切】日程詳細をご確認ください`,
        ),
      ).toThrow(SourceParseFailure);
    },
  );

  it("fails closed for a mixed rest/private note with trailing or marked content", () => {
    const cells = [
      ["〇", "A"],
      ["-", "-"],
      ["貸切", "16：00★"],
    ];
    const html = calendarHtml(cells, cells, ["昼の部", "夜の部"]);
    const headline =
      "昼の部 午前11時～ 夜の部 午後4時～ 【休演】2日（金） 【貸切】日程詳細をご確認ください";
    expect(() => parse(html, headline)).toThrow(SourceParseFailure);
    const unmarked = calendarHtml(
      [
        ["〇", "A"],
        ["-", "-"],
        ["貸切", "B"],
      ],
      undefined,
      ["昼の部", "夜の部"],
    );
    expect(() =>
      parse(unmarked, `${headline} ※夜の部 午後5時～に変更`),
    ).toThrow(SourceParseFailure);
    expect(() =>
      parse(
        unmarked,
        `${headline} ※下記日程は学校団体様がいらっしゃいます 昼の部：1日（木）`,
      ),
    ).toThrow(SourceParseFailure);
  });

  it("keeps verified private dates when a school-group note follows", () => {
    const cells = [
      ["A", "A"],
      ["-", "-"],
      ["貸切", "B"],
    ];
    const html = calendarHtml(cells, cells);
    const headline =
      "第一部 午前11時～ 第二部 午後4時～ 〖休演〗2日（金）〖貸切〗※幕見席は営業 第一部：3日（土）";
    const withSchoolGroup = `${headline} ※下記日程は学校団体様がいらっしゃいます 第一部：1日（木） 第二部：3日（土）`;
    expect(parse(html, withSchoolGroup).map((item) => item.startsAt)).toEqual([
      "2026-10-01T11:00:00+09:00",
      "2026-10-01T16:00:00+09:00",
      "2026-10-03T16:00:00+09:00",
    ]);
    expect(() =>
      parse(
        html,
        `${headline} ※下記日程は学校団体様がいらっしゃいます 第一部：4日（日）`,
      ),
    ).toThrow(SourceParseFailure);
  });

  // "貸切予定" (a tentative private part) means no public performance, the same
  // as "貸切" (owner decision, 2026-12-15).
  describe("tentative private cells", () => {
    const tentative = [
      ["11：00", "16：00"],
      ["11：00", "-"],
      ["貸切予定", "16：00"],
    ];

    it("reads 貸切予定 exactly as 貸切, including the headline-clock check", () => {
      const result = parseKabukiVerifiedCalendar(
        "2026-10-01",
        "2026-10-03",
        HEADLINE,
        calendarHtml(tentative),
      );
      expect(result).toEqual(
        parseKabukiVerifiedCalendar(
          "2026-10-01",
          "2026-10-03",
          HEADLINE,
          calendarHtml(),
        ),
      );
      expect(result.hasOnlyHeadlineClocks).toBe(true);
      expect(
        parse(calendarHtml(tentative)).map((item) => item.startsAt),
      ).toEqual([
        "2026-10-01T11:00:00+09:00",
        "2026-10-01T16:00:00+09:00",
        "2026-10-02T11:00:00+09:00",
        "2026-10-03T16:00:00+09:00",
      ]);
    });

    it("takes a tentative private part from the table when the note defers to it", () => {
      const cells = [
        ["〇", "A"],
        ["-", "-"],
        ["貸切予定", "B"],
      ];
      const html = calendarHtml(cells, cells, ["昼の部", "夜の部"]);
      const expected = [
        "2026-10-01T11:00:00+09:00",
        "2026-10-01T16:00:00+09:00",
        "2026-10-03T16:00:00+09:00",
      ];
      for (const headline of [
        "昼の部 午前11時～ 夜の部 午後4時～ 【休演・貸切】日程詳細をご確認ください",
        "昼の部 午前11時～ 夜の部 午後4時～ 【休演】2日（金） 【貸切】日程詳細をご確認ください",
      ])
        expect(parse(html, headline).map((item) => item.startsAt)).toEqual(
          expected,
        );
    });

    it("matches a tentative private cell to a private day listed in the note", () => {
      const cells = [
        ["A", "貸切"],
        ["-", "-"],
        ["貸切予定", "B"],
      ];
      const html = calendarHtml(cells, cells, ["昼の部", "夜の部"]);
      const prefix =
        "昼の部 午前11時～ 夜の部 午後4時～ 〖休演〗2日（金）〖貸切〗※幕見席は営業 ";
      const listed = `${prefix}昼の部：3日（土） 夜の部：1日（木）`;
      expect(parse(html, listed).map((item) => item.startsAt)).toEqual([
        "2026-10-01T11:00:00+09:00",
        "2026-10-03T16:00:00+09:00",
      ]);
      // A listed note must list every private cell, tentative or not; a
      // tentative cell missing from the list stays held.
      expect(() => parse(html, `${prefix}夜の部：1日（木）`)).toThrow(
        SourceParseFailure,
      );
      // A listed private day must still be private in the table.
      expect(() =>
        parse(
          calendarHtml(
            [
              ["A", "貸切"],
              ["-", "-"],
              ["A", "B"],
            ],
            undefined,
            ["昼の部", "夜の部"],
          ),
          listed,
        ),
      ).toThrow(SourceParseFailure);
    });

    it("treats tentative and confirmed private cells as agreeing across views", () => {
      const confirmed = [
        ["〇", "A"],
        ["-", "-"],
        ["貸切", "B"],
      ];
      const pending = [
        ["〇", "A"],
        ["-", "-"],
        ["貸切予定", "B"],
      ];
      expect(
        parse(
          calendarHtml(pending, confirmed, ["昼の部", "夜の部"]),
          "昼の部 午前11時～ 夜の部 午後4時～ 【休演・貸切】日程詳細をご確認ください",
        ),
      ).toHaveLength(3);
    });

    it.each([
      [
        "a tentative cell beside a performing view",
        [["〇", "A"]],
        [["貸切予定", "A"]],
      ],
      ["a bracketed tentative wording", [["貸切（予定）", "A"]], undefined],
      ["a tentative wording with a suffix", [["貸切予定日", "A"]], undefined],
      ["a bare tentative wording", [["予定", "A"]], undefined],
      ["a marked tentative cell", [["貸切予定★", "A"]], undefined],
    ])("fails closed for %s", (_name, first, desktopFirst) => {
      const rest = [
        ["-", "-"],
        ["〇", "B"],
      ];
      expect(() =>
        parse(
          calendarHtml(
            [...first, ...rest],
            desktopFirst === undefined ? undefined : [...desktopFirst, ...rest],
            ["昼の部", "夜の部"],
          ),
          "昼の部 午前11時～ 夜の部 午後4時～ 【休演・貸切】日程詳細をご確認ください",
        ),
      ).toThrow(SourceParseFailure);
    });
  });

  it.each([
    [
      "conflicting views",
      calendarHtml(NORMAL, [["11：00", "17：00"], ...NORMAL.slice(1)]),
      HEADLINE,
    ],
    [
      "unmapped symbol",
      calendarHtml([["11：00", "◎"], ...NORMAL.slice(1)]),
      HEADLINE,
    ],
    [
      "conflicting program markers",
      calendarHtml(
        [["A", "B"], ...NORMAL.slice(1)],
        [["B", "B"], ...NORMAL.slice(1)],
      ),
      HEADLINE,
    ],
    ["missing mobile day", calendarHtml(NORMAL.slice(0, 2)), HEADLINE],
    [
      "wrong month heading",
      calendarHtml().replace(
        'class="view-sp">2026年10月',
        'class="view-sp">2026年11月',
      ),
      HEADLINE,
    ],
    [
      "wrong weekday",
      calendarHtml().replace("1<br />（木）", "1<br />（金）"),
      HEADLINE,
    ],
    [
      "unparsed change note",
      calendarHtml(),
      `${HEADLINE} ※第二部 午後5時～に変更`,
    ],
    ["unparsed part-only note", calendarHtml(), `${HEADLINE} ※2日は第一部のみ`],
    [
      "school-group note with a date outside the performance range",
      calendarHtml(),
      `${HEADLINE} ※下記日程は学校団体様がいらっしゃいます 第一部：4日（日）`,
    ],
    [
      "unverified informational note with a trailing clock change",
      calendarHtml(
        [
          ["A", "A"],
          ["-", "-"],
          ["貸切", "B"],
        ],
        [
          ["A", "A"],
          ["-", "-"],
          ["貸切", "B"],
        ],
        ["昼の部", "夜の部"],
      ),
      "昼の部 午前11時～ 夜の部 午後4時～ 〖休演〗2日（金）〖貸切〗※幕見席は営業 昼の部：3日（土） 昼の部では、古式に則り、説明・開演（午前11時）に先立ち、説明・説明 ※夜公演は午後5時に開演",
    ],
    ["local clock disclaimer", calendarHtml(), `${HEADLINE} ※現地時間`],
    [
      "unread schedule footnote",
      calendarHtml().replace("</section>", "<p>※3日は中止</p></section>"),
      HEADLINE,
    ],
    [
      "unverified evening-part footer without a numeric clock",
      calendarHtml().replace(
        "</section>",
        '<p class="schedule-footer">※夜の部は、通常より遅く上演いたします</p></section>',
      ),
      HEADLINE,
    ],
    [
      "unwrapped schedule footnote",
      calendarHtml().replace("</section>", "※3日は中止</section>"),
      HEADLINE,
    ],
    [
      "additional calendar outside the schedule",
      `${calendarHtml()}<table class="type-calendar"><tr><td>changed</td></tr></table>`,
      HEADLINE,
    ],
    [
      "unsupported caption inside an otherwise valid table",
      calendarHtml().replace(
        '<table class="type-calendar view-sp">',
        '<table class="type-calendar view-sp"><caption>補足</caption>',
      ),
      HEADLINE,
    ],
  ])("fails closed for %s", (_name, html, headline) => {
    expect(() => parse(html, headline)).toThrow(SourceParseFailure);
  });
});

// Synthetic markup reproducing the month-crossing shape observed on the
// Shinbashi Enbujo page for 2027-03-31 to 04-24 (checked 2026-12-15): one
// PC/SP calendar pair per month, published as PC March, PC April, SP March,
// SP April, with the same element classes as the page. It contains scheduling
// facts only and is not a saved official page. The page's unnamed two-clock
// headline and clock column headings are restored in the tests near the end;
// the named form here gives the same performances. The page's 4/3
// evening "貸切予定" cell is written here as "貸切"; the tests at the end
// restore it as published and expect the same result.
const CROSSING_START = "2027-03-31";
const CROSSING_END = "2027-04-24";
const CROSSING_MONTHS = ["2027-03", "2027-04"];
const CROSSING_LABELS = ["昼の部", "夜の部"];
const CROSSING_BASE = "昼の部 午前11時30分～ 夜の部 午後4時30分～";
const CROSSING_HEADLINE = `${CROSSING_BASE} 【休演・貸切】日程詳細をご確認ください`;
const CROSSING_END_BLOCK =
  "終演予定時間：昼の部 午後2時30分頃／夜の部 午後7時30分頃 ※終演予定時間は変更になる可能性があります";
const WEEKDAY_NAMES = [..."日月火水木金土"];
// [day part, evening part] by date, from the published calendar.
const CROSSING_CELLS: Readonly<Record<string, readonly string[]>> = {
  "2027-03-31": ["〇", "-"],
  "2027-04-01": ["〇", "〇"],
  "2027-04-02": ["〇", "-"],
  "2027-04-03": ["〇", "貸切"],
  "2027-04-04": ["〇", "〇"],
  "2027-04-05": ["-", "-"],
  "2027-04-06": ["〇", "〇"],
  "2027-04-07": ["〇", "〇"],
  "2027-04-08": ["〇", "-"],
  "2027-04-09": ["〇", "〇"],
  "2027-04-10": ["〇", "貸切"],
  "2027-04-11": ["〇", "-"],
  "2027-04-12": ["〇", "〇"],
  "2027-04-13": ["-", "-"],
  "2027-04-14": ["〇", "-"],
  "2027-04-15": ["〇", "〇"],
  "2027-04-16": ["〇", "-"],
  "2027-04-17": ["〇", "〇"],
  "2027-04-18": ["〇", "貸切"],
  "2027-04-19": ["-", "-"],
  "2027-04-20": ["貸切", "〇"],
  "2027-04-21": ["〇", "-"],
  "2027-04-22": ["〇", "〇"],
  "2027-04-23": ["〇", "貸切"],
  "2027-04-24": ["〇", "-"],
};

type CrossingRows = ReadonlyMap<string, readonly string[]>;

function crossingRows(
  overrides: Readonly<Record<string, readonly string[]>> = {},
): CrossingRows {
  return new Map(
    Object.entries({ ...CROSSING_CELLS, ...overrides }).sort(([a], [b]) =>
      a.localeCompare(b),
    ),
  );
}

function utcDay(date: string): Date {
  return new Date(`${date}T00:00:00Z`);
}

function weekdayClass(prefix: string, date: Date): string {
  const weekday = date.getUTCDay();
  return `${prefix} ${weekday === 0 ? "type-sun" : weekday === 6 ? "type-sat" : "type-weekday"}`;
}

function spans(values: readonly string[]): string {
  return values.map((value) => `<span class="span">${value}</span>`).join("");
}

function inMonth(rows: CrossingRows, yearMonth: string) {
  return [...rows].filter(([date]) => date.startsWith(`${yearMonth}-`));
}

function heading(view: "view-pc" | "view-sp", yearMonth: string): string {
  const [year, month] = yearMonth.split("-").map(Number);
  return `<h4 class="ttl type-center ${view}">${year}年${month}月</h4>`;
}

function desktopMonth(
  yearMonth: string,
  rows: CrossingRows = crossingRows(),
  labels: readonly string[] = CROSSING_LABELS,
): string {
  const days = inMonth(rows, yearMonth);
  const last = utcDay(days[days.length - 1]?.[0] ?? "");
  const cursor = utcDay(days[0]?.[0] ?? "");
  cursor.setUTCDate(cursor.getUTCDate() - cursor.getUTCDay());
  const weeks: string[] = [];
  while (cursor <= last) {
    const dayCells: string[] = [];
    const timeCells: string[] = [];
    for (let weekday = 0; weekday < 7; weekday += 1) {
      const date = cursor.toISOString().slice(0, 10);
      const cellsForDate = date.startsWith(`${yearMonth}-`)
        ? rows.get(date)
        : undefined;
      dayCells.push(
        `<td class="${weekdayClass("td", cursor)}">${cellsForDate === undefined ? "" : cursor.getUTCDate()}</td>`,
      );
      timeCells.push(
        `<td class="td">${cellsForDate === undefined ? "" : spans(cellsForDate)}</td>`,
      );
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
    weeks.push(
      `<tr class="tr type-day">${weeks.length === 0 ? "" : '<td class="td"></td>'}${dayCells.join("")}</tr><tr class="tr"><td class="td">${spans(labels)}</td>${timeCells.join("")}</tr>`,
    );
  }
  return `${heading("view-pc", yearMonth)}
    <table class="table type-calendar view-pc">
      <tr class="tr type-day"><th class="th" rowspan="2"></th>${WEEKDAY_NAMES.map(
        (day, index) =>
          `<th class="${index === 0 ? "th type-sun" : index === 6 ? "th type-sat" : "th"}">${day}</th>`,
      ).join("")}</tr>
      ${weeks.join("")}
    </table>`;
}

function mobileMonth(
  yearMonth: string,
  rows: CrossingRows = crossingRows(),
  labels: readonly string[] = CROSSING_LABELS,
): string {
  const body = inMonth(rows, yearMonth)
    .map(([date, cellsForDate]) => {
      const day = utcDay(date);
      return `<tr class="tr"><th class="' . ${weekdayClass("th type-day", day)} . '">${day.getUTCDate()}<br />（${WEEKDAY_NAMES[day.getUTCDay()]}）</th>${cellsForDate.map((cell) => `<td class="td">${cell}</td>`).join("")}</tr>`;
    })
    .join("");
  return `${heading("view-sp", yearMonth)}
    <table class="table type-calendar view-sp">
      <thead><tr class="tr"><th class="th"></th>${labels.map((label) => `<th class="th">${label}</th>`).join("")}</tr></thead>
      ${body}
    </table>`;
}

function crossingBlocks(
  mobile: CrossingRows = crossingRows(),
  desktop: CrossingRows = mobile,
): string[] {
  return [
    ...CROSSING_MONTHS.map((yearMonth) => desktopMonth(yearMonth, desktop)),
    ...CROSSING_MONTHS.map((yearMonth) => mobileMonth(yearMonth, mobile)),
  ];
}

function crossingHtml(blocks = crossingBlocks(), footer = ""): string {
  return `<section class="js-ancher-section" id="schedule"><h3 class="ttl type-iconlr type-center type-main-34">日程詳細</h3>${blocks.join("")}${footer}</section>`;
}

function parseCrossing(html = crossingHtml(), headline = CROSSING_HEADLINE) {
  return parseKabukiDetailedOccurrences(
    CROSSING_START,
    CROSSING_END,
    headline,
    html,
  );
}

function expectedCrossingStarts(rows: CrossingRows = crossingRows()): string[] {
  return [...rows].flatMap(([date, cellsForDate]) =>
    cellsForDate.flatMap((cell, index) =>
      cell === "〇"
        ? [`${date}T${index === 0 ? "11:30" : "16:30"}:00+09:00`]
        : [],
    ),
  );
}

describe("verified Kabuki daily calendar across a month boundary", () => {
  it("reads PC March/April then SP March/April and joins every day once", () => {
    const html = crossingHtml();
    expect(html.match(/<table /gu)).toHaveLength(4);
    const onAnnotation = vi.fn();
    const occurrences = parseKabukiDetailedOccurrences(
      CROSSING_START,
      CROSSING_END,
      CROSSING_HEADLINE,
      html,
      onAnnotation,
    );
    const startsAt = occurrences.map((item) => item.startsAt);
    // 25 days: 21 daytime and 10 evening public performances.
    expect(startsAt).toHaveLength(31);
    expect(startsAt).toEqual(expectedCrossingStarts());
    expect(startsAt.slice(0, 3)).toEqual([
      "2027-03-31T11:30:00+09:00",
      "2027-04-01T11:30:00+09:00",
      "2027-04-01T16:30:00+09:00",
    ]);
    expect(startsAt[startsAt.length - 1]).toBe("2027-04-24T11:30:00+09:00");
    expect(new Set(startsAt).size).toBe(startsAt.length);
    expect(occurrences.every((item) => item.endsAt === null)).toBe(true);
    expect(onAnnotation).not.toHaveBeenCalled();
  });

  it("accepts the generic private-performance footer after the last SP month", () => {
    expect(
      parseCrossing(
        crossingHtml(
          crossingBlocks(),
          '<p class="schedule-footer">※貸切公演が入る場合があります</p>',
        ),
      ).map((item) => item.startsAt),
    ).toEqual(expectedCrossingStarts());
  });

  it("applies a closing-time block to performances in both months", () => {
    const occurrences = parseCrossing(
      crossingHtml(),
      `${CROSSING_BASE} 【休演・貸切】日程詳細をご確認ください ${CROSSING_END_BLOCK}`,
    );
    expect(occurrences[0]).toEqual({
      startsAt: "2027-03-31T11:30:00+09:00",
      endsAt: "2027-03-31T14:30:00+09:00",
    });
    expect(occurrences[2]).toEqual({
      startsAt: "2027-04-01T16:30:00+09:00",
      endsAt: "2027-04-01T19:30:00+09:00",
    });
  });

  it("keeps a day-specific clock from either month's table pair", () => {
    for (const date of ["2027-03-31", "2027-04-22"]) {
      const rows = crossingRows({ [date]: ["12：30", "〇"] });
      expect(
        parseCrossing(crossingHtml(crossingBlocks(rows))).map(
          (item) => item.startsAt,
        ),
      ).toContain(`${date}T12:30:00+09:00`);
    }
  });

  it("checks listed closed days against all-closed rows in both months", () => {
    expect(
      parseCrossing(
        crossingHtml(),
        `${CROSSING_BASE} 【休演】5日（月）、13日（火）、19日（月） 【貸切】日程詳細をご確認ください`,
      ),
    ).toHaveLength(31);
  });

  it.each([
    [
      "a listed closed day that performs in the first month",
      "31日（水）、5日（月）、13日（火）、19日（月）",
    ],
    ["an unlisted all-closed day in the second month", "5日（月）、13日（火）"],
    [
      "a closed day outside the range",
      "5日（月）、13日（火）、19日（月）、25日（日）",
    ],
    [
      "a closed day with the wrong weekday",
      "5日（火）、13日（火）、19日（月）",
    ],
  ])("fails closed for %s", (_name, closedDays) => {
    expect(() =>
      parseCrossing(
        crossingHtml(),
        `${CROSSING_BASE} 【休演】${closedDays} 【貸切】日程詳細をご確認ください`,
      ),
    ).toThrow(SourceParseFailure);
  });

  it.each([
    [
      "a missing second-month PC table",
      () => crossingHtml(crossingBlocks().filter((_, index) => index !== 1)),
    ],
    [
      "a missing first-month SP table",
      () => crossingHtml(crossingBlocks().filter((_, index) => index !== 2)),
    ],
    [
      "only the first month's pair",
      () => {
        const [pcMarch, , spMarch] = crossingBlocks();
        return crossingHtml([pcMarch ?? "", spMarch ?? ""]);
      },
    ],
    [
      "PC/SP pairs interleaved by month",
      () => {
        const [pcMarch, pcApril, spMarch, spApril] = crossingBlocks();
        return crossingHtml([
          pcMarch ?? "",
          spMarch ?? "",
          pcApril ?? "",
          spApril ?? "",
        ]);
      },
    ],
    [
      "PC months in reverse order",
      () => {
        const [pcMarch, pcApril, spMarch, spApril] = crossingBlocks();
        return crossingHtml([
          pcApril ?? "",
          pcMarch ?? "",
          spMarch ?? "",
          spApril ?? "",
        ]);
      },
    ],
    [
      "SP views before PC views",
      () => {
        const [pcMarch, pcApril, spMarch, spApril] = crossingBlocks();
        return crossingHtml([
          spMarch ?? "",
          spApril ?? "",
          pcMarch ?? "",
          pcApril ?? "",
        ]);
      },
    ],
    [
      "a repeated month instead of the second month",
      () => {
        const [pcMarch, , spMarch] = crossingBlocks();
        return crossingHtml([
          pcMarch ?? "",
          pcMarch ?? "",
          spMarch ?? "",
          spMarch ?? "",
        ]);
      },
    ],
    [
      "a second-month SP heading that names the first month",
      () =>
        crossingHtml(
          crossingBlocks().map((block, index) =>
            index === 3 ? block.replace("2027年4月", "2027年3月") : block,
          ),
        ),
    ],
    [
      "a second-month SP heading without its view class",
      () =>
        crossingHtml(
          crossingBlocks().map((block, index) =>
            index === 3
              ? block.replace('ttl type-center view-sp"', 'ttl type-center"')
              : block,
          ),
        ),
    ],
    [
      "a PC/SP disagreement only in the second month",
      () =>
        crossingHtml(
          crossingBlocks(
            crossingRows(),
            crossingRows({ "2027-04-20": ["〇", "〇"] }),
          ),
        ),
    ],
    [
      "a PC/SP disagreement on the first month's only day",
      () =>
        crossingHtml(
          crossingBlocks(
            crossingRows(),
            crossingRows({ "2027-03-31": ["〇", "〇"] }),
          ),
        ),
    ],
    [
      "the boundary day repeated at the start of the second SP month",
      () =>
        crossingHtml(
          crossingBlocks().map((block, index) =>
            index === 3
              ? block.replace(
                  '<tr class="tr"><th class="\' . th type-day type-weekday . \'">1<br />',
                  '<tr class="tr"><th class="\' . th type-day type-weekday . \'">31<br />（水）</th><td class="td">〇</td><td class="td">-</td></tr><tr class="tr"><th class="\' . th type-day type-weekday . \'">1<br />',
                )
              : block,
          ),
        ),
    ],
    [
      "the boundary day missing from both views",
      () =>
        crossingHtml([
          ...CROSSING_MONTHS.map((yearMonth) =>
            desktopMonth(
              yearMonth,
              new Map(
                [...crossingRows()].filter(([date]) => date !== "2027-04-01"),
              ),
            ),
          ),
          ...CROSSING_MONTHS.map((yearMonth) =>
            mobileMonth(
              yearMonth,
              new Map(
                [...crossingRows()].filter(([date]) => date !== "2027-04-01"),
              ),
            ),
          ),
        ]),
    ],
    [
      "a first-month table that also lists a second-month day",
      () =>
        crossingHtml(
          crossingBlocks().map((block, index) =>
            index === 2
              ? block.replace(
                  "</table>",
                  '<tr class="tr"><th class="\' . th type-day type-weekday . \'">1<br />（木）</th><td class="td">〇</td><td class="td">〇</td></tr></table>',
                )
              : block,
          ),
        ),
    ],
    [
      "an extra calendar table outside the schedule section",
      () =>
        `${crossingHtml()}<table class="table type-calendar view-sp"><tr><td>changed</td></tr></table>`,
    ],
    [
      "a footer between the PC and SP months",
      () => {
        const [pcMarch, pcApril, spMarch, spApril] = crossingBlocks();
        return crossingHtml([
          pcMarch ?? "",
          pcApril ?? "",
          '<p class="schedule-footer">※貸切公演が入る場合があります</p>',
          spMarch ?? "",
          spApril ?? "",
        ]);
      },
    ],
  ])("fails closed for %s", (_name, html) => {
    expect(() => parseCrossing(html())).toThrow(SourceParseFailure);
  });

  it("fails closed when a closing-time block meets a changed clock in either month", () => {
    for (const date of ["2027-03-31", "2027-04-20"]) {
      expect(() =>
        parseCrossing(
          crossingHtml(
            crossingBlocks(crossingRows({ [date]: ["12：30", "〇"] })),
          ),
          `${CROSSING_BASE} 【休演・貸切】日程詳細をご確認ください ${CROSSING_END_BLOCK}`,
        ),
      ).toThrow(SourceParseFailure);
    }
  });

  const UNNAMED_LABELS = ["11：30", "16：30"];
  const UNNAMED_HEADLINE =
    "午前11時30分～ 午後4時30分～ 【休演・貸切】日程詳細をご確認ください";

  function unnamedHtml(
    labels: readonly string[] = UNNAMED_LABELS,
    rows: CrossingRows = crossingRows(),
  ): string {
    return crossingHtml([
      ...CROSSING_MONTHS.map((yearMonth) =>
        desktopMonth(yearMonth, rows, labels),
      ),
      ...CROSSING_MONTHS.map((yearMonth) =>
        mobileMonth(yearMonth, rows, labels),
      ),
    ]);
  }

  // This test used to expect SourceParseFailure ("keeps the page's unnamed
  // two-clock headline held until that grammar is reviewed"). The owner
  // decided on 2026-12-15 to accept an unnamed headline with several clocks,
  // pairing its clocks in order with the table's clock column headings, so it
  // now checks that the page's headline and columns are read.
  it("reads the page's unnamed two-clock headline against its clock columns", () => {
    const html = unnamedHtml();
    expect(html).toContain('<th class="th">11：30</th>');
    expect(html).toContain('<span class="span">16：30</span>');
    const onHeadlineParts = vi.fn();
    const occurrences = parseKabukiDetailedOccurrences(
      CROSSING_START,
      CROSSING_END,
      UNNAMED_HEADLINE,
      html,
      undefined,
      onHeadlineParts,
    );
    const startsAt = occurrences.map((item) => item.startsAt);
    // All 25 days are read (a missing day would fail), giving the same 31
    // public performances (21 daytime, 10 evening) as the named fixture.
    expect(startsAt).toHaveLength(31);
    expect(startsAt).toEqual(expectedCrossingStarts());
    expect(new Set(startsAt).size).toBe(startsAt.length);
    expect(new Set(startsAt.map((value) => value.slice(0, 10))).size).toBe(22);
    expect(startsAt[0]).toBe("2027-03-31T11:30:00+09:00");
    expect(startsAt[startsAt.length - 1]).toBe("2027-04-24T11:30:00+09:00");
    expect(occurrences.every((item) => item.endsAt === null)).toBe(true);
    expect(onHeadlineParts).toHaveBeenCalledWith([
      { name: "11：30", clock: { hour: 11, minute: 30 } },
      { name: "16：30", clock: { hour: 16, minute: 30 } },
    ]);
  });

  it("reads the unnamed headline with the page's tentative private cell and listed closed days", () => {
    const rows = crossingRows({ "2027-04-03": ["〇", "貸切予定"] });
    expect(
      parseCrossing(unnamedHtml(UNNAMED_LABELS, rows), UNNAMED_HEADLINE).map(
        (item) => item.startsAt,
      ),
    ).toEqual(expectedCrossingStarts());
    expect(
      parseCrossing(
        unnamedHtml(),
        "午前11時30分～ 午後4時30分～ 【休演】5日（月）、13日（火）、19日（月） 【貸切】日程詳細をご確認ください",
      ),
    ).toHaveLength(31);
  });

  it.each([
    ["columns in the reverse order", ["16：30", "11：30"], UNNAMED_HEADLINE],
    ["a column at another clock", ["11：30", "16：00"], UNNAMED_HEADLINE],
    ["part-name columns", CROSSING_LABELS, UNNAMED_HEADLINE],
    [
      "a headline clock without a column",
      UNNAMED_LABELS,
      "午前11時30分～ 午後4時30分～ 午後6時～ 【休演・貸切】日程詳細をご確認ください",
    ],
    [
      "a headline missing one column's clock",
      UNNAMED_LABELS,
      "午前11時30分～ 【休演・貸切】日程詳細をご確認ください",
    ],
    [
      "headline clocks in descending order",
      ["16：30", "11：30"],
      "午後4時30分～ 午前11時30分～ 【休演・貸切】日程詳細をご確認ください",
    ],
    [
      "a repeated headline clock",
      ["11：30", "11：30"],
      "午前11時30分～ 午前11時30分～ 【休演・貸切】日程詳細をご確認ください",
    ],
    [
      "a headline naming only one of the clocks",
      UNNAMED_LABELS,
      "昼の部 午前11時30分～ 午後4時30分～ 【休演・貸切】日程詳細をご確認ください",
    ],
    [
      "extra text between the clocks",
      UNNAMED_LABELS,
      "午前11時30分～ または 午後4時30分～ 【休演・貸切】日程詳細をご確認ください",
    ],
    [
      "a part-named closing-time block",
      UNNAMED_LABELS,
      `${UNNAMED_HEADLINE} ${CROSSING_END_BLOCK}`,
    ],
  ])(
    "fails closed for an unnamed two-clock headline with %s",
    (_name, labels, headline) => {
      expect(() => parseCrossing(unnamedHtml(labels), headline)).toThrow(
        SourceParseFailure,
      );
    },
  );

  // This test used to expect SourceParseFailure ("keeps a tentative private
  // cell held until its meaning is reviewed"). The owner decided on
  // 2026-12-15 that "貸切予定" means no public performance, like "貸切", so
  // it now checks that the page's tentative cell is read as private.
  it("reads the page's tentative private cell as private, like 貸切", () => {
    const rows = crossingRows({ "2027-04-03": ["〇", "貸切予定"] });
    const html = crossingHtml(crossingBlocks(rows));
    expect(html).toContain("貸切予定");
    const startsAt = parseCrossing(html).map((item) => item.startsAt);
    // All 25 days are read (a missing day would fail), giving the same 31
    // public performances as the fixture that writes the cell as "貸切".
    expect(startsAt).toHaveLength(31);
    expect(startsAt).toEqual(expectedCrossingStarts());
    expect(new Set(startsAt).size).toBe(startsAt.length);
    expect(startsAt).toContain("2027-04-03T11:30:00+09:00");
    expect(startsAt).not.toContain("2027-04-03T16:30:00+09:00");
    expect(new Set(startsAt.map((value) => value.slice(0, 10))).size).toBe(22);
  });

  it("keeps the tentative private cell private under the other verified notes", () => {
    const html = crossingHtml(
      crossingBlocks(crossingRows({ "2027-04-03": ["〇", "貸切予定"] })),
    );
    const listedClosedDays = parseCrossing(
      html,
      `${CROSSING_BASE} 【休演】5日（月）、13日（火）、19日（月） 【貸切】日程詳細をご確認ください`,
    ).map((item) => item.startsAt);
    expect(listedClosedDays).toEqual(expectedCrossingStarts());
    const closing = parseCrossing(
      html,
      `${CROSSING_BASE} 【休演・貸切】日程詳細をご確認ください ${CROSSING_END_BLOCK}`,
    );
    expect(closing).toHaveLength(31);
    expect(
      closing.some((item) => item.startsAt === "2027-04-03T16:30:00+09:00"),
    ).toBe(false);
  });

  it("fails closed when only one view marks the boundary-month day as tentative private", () => {
    expect(() =>
      parseCrossing(
        crossingHtml(
          crossingBlocks(
            crossingRows({ "2027-04-03": ["〇", "貸切予定"] }),
            crossingRows({ "2027-04-03": ["〇", "〇"] }),
          ),
        ),
      ),
    ).toThrow(SourceParseFailure);
  });
});

describe("verified Kabuki calendar with cast-specific private parts", () => {
  const headline =
    "昼の部 午前11時～ 夜の部 午後4時～ 〖休演〗7日（木）、14日（木）、21日（木） 〖貸切〗日程詳細をご確認ください";
  const labels = ["昼の部", "夜の部"];
  function januaryRows(privateToken = "貸切(A)"): CrossingRows {
    return new Map(
      Array.from({ length: 25 }, (_, index) => {
        const day = index + 3;
        const date = `2027-01-${String(day).padStart(2, "0")}`;
        const cells = [7, 14, 21].includes(day)
          ? ["-", "-"]
          : [
              day === 13 ? "貸切" : "〇",
              day === 19 ? privateToken : day % 2 === 1 ? "A" : "B",
            ];
        return [date, cells] as const;
      }),
    );
  }
  function parseJanuary(mobile: CrossingRows, desktop = mobile) {
    return parseKabukiDetailedOccurrences(
      "2027-01-03",
      "2027-01-27",
      headline,
      crossingHtml([
        desktopMonth("2027-01", desktop, labels),
        mobileMonth("2027-01", mobile, labels),
      ]),
    );
  }
  it.each(["貸切(A)", "貸切(B)", "貸切（A）", "貸切（B）"])(
    "omits %s and preserves all 42 public performances",
    (privateToken) => {
      const rows = januaryRows(privateToken);
      const expected = [...rows].flatMap(([date, cells]) =>
        cells.flatMap((cell, index) =>
          ["〇", "A", "B"].includes(cell)
            ? [
                {
                  startsAt: `${date}T${index === 0 ? "11:00" : "16:00"}:00+09:00`,
                  endsAt: null,
                },
              ]
            : [],
        ),
      );
      expect(expected).toHaveLength(42);
      expect(parseJanuary(rows)).toEqual(expected);
      expect(expected.map((item) => item.startsAt)).not.toContain(
        "2027-01-13T11:00:00+09:00",
      );
      expect(expected.map((item) => item.startsAt)).not.toContain(
        "2027-01-19T16:00:00+09:00",
      );
    },
  );
  it.each(["貸切(C)", "貸切(Aプロ)", "貸切(A)予定", "貸切（A)", "貸切(A)★"])(
    "rejects unsupported private remark %s",
    (privateToken) => {
      expect(() => parseJanuary(januaryRows(privateToken))).toThrow(
        SourceParseFailure,
      );
    },
  );
  it("holds when only one view excludes the evening performance", () => {
    expect(() => parseJanuary(januaryRows(), januaryRows("A"))).toThrow(
      SourceParseFailure,
    );
    expect(() => parseJanuary(januaryRows("A"), januaryRows())).toThrow(
      SourceParseFailure,
    );
  });
});
