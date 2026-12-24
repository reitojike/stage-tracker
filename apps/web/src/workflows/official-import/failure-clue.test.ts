import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { SourceParseFailure } from "./acquisition";
import {
  createTerminalFailureClue,
  FAILURE_URL_SHAPES,
  safeFailureUrl,
} from "./failure-clue";
import {
  getOfficialSource,
  listOfficialSources,
  requireEnabledShadowSource,
  type OfficialSourceDefinition,
} from "./source-registry";
const kabuki = requireEnabledShadowSource("event.kabuki-bito.schedule");
// Looks up any registered source, whether or not it resolves for shadow runs.
const sourceById = (id: string): OfficialSourceDefinition => {
  const source = getOfficialSource(id);
  if (source === null) throw new Error(`unknown source ${id}`);
  return source;
};
const MIGRATION =
  "../../supabase/migrations/20261222130000_official_import_failure_clue_vpass_west_detail.sql";
const safe = "https://www.kabuki-bito.jp/theaters/kabukiza/play/986";
const NEW_SOURCE_CASES: readonly (readonly [string, string, string | null])[] =
  [
    [
      "event.cynhn.calendar",
      "https://cynhn.com/vertical_calendar/2027/1",
      "https://cynhn.com/vertical_calendar/2027/1",
    ],
    [
      "event.cynhn.calendar",
      "https://cynhn.com/contents/123456?utm=x#top",
      "https://cynhn.com/contents/123456",
    ],
    ["event.cynhn.calendar", "https://cynhn.com/news/1", null],
    ["event.cynhn.calendar", "https://cynhn.com/contents/1/2/3/4", null],
    [
      "event.meme-tokyo.calendar",
      "https://www.memetokyo.com/contents/777",
      "https://www.memetokyo.com/contents/777",
    ],
    [
      "event.meme-tokyo.calendar",
      "https://www.memetokyo.com/vertical_calendar/2027/1",
      null,
    ],
    [
      "event.kyurushite.schedule",
      "https://www.kyurushite.com/wp-json/tribe/events/v1/events/?page=2",
      "https://www.kyurushite.com/wp-json/tribe/events/v1/events/",
    ],
    [
      "event.kyurushite.schedule",
      "https://www.kyurushite.com/event/live-2027/",
      "https://www.kyurushite.com/event/live-2027/",
    ],
    [
      "event.kyurushite.schedule",
      "https://www.kyurushite.com/event/%E3%81%82/",
      null,
    ],
    [
      "event.chumtoto.schedule",
      "https://chumtoto.jp/wp-json/tribe/events/v1/events",
      "https://chumtoto.jp/wp-json/tribe/events/v1/events",
    ],
    [
      "event.chumtoto.schedule",
      "https://www.kyurushite.com/event/live-2027/",
      null,
    ],
    [
      "event.sayostay.schedule",
      "https://user-api.bitfan.id/fanclubs/sayostay/schedules?from_date=2027-01-01",
      "https://user-api.bitfan.id/fanclubs/sayostay/schedules",
    ],
    [
      "event.sayostay.schedule",
      "https://user-api.bitfan.id/fanclubs/other/schedules",
      null,
    ],
    [
      "event.arcana-project.calendar",
      "https://arcana-project.com/contents/98765",
      "https://arcana-project.com/contents/98765",
    ],
    [
      "event.arcana-project.calendar",
      "https://arcana-project.com/calendar/2027/1",
      null,
    ],
    [
      "event.pupa.schedule",
      "https://calendar.google.com/calendar/ical/pupa11music%40gmail.com/public/basic.ics",
      "https://calendar.google.com/calendar/ical/pupa11music%40gmail.com/public/basic.ics",
    ],
    [
      "event.pupa.schedule",
      "https://calendar.google.com/calendar/ical/other%40example.test/public/basic.ics",
      null,
    ],
    [
      "ticket.takarazuka-friends.schedule-pdf",
      "https://kageki.hankyu.co.jp/friends/pdf/schedule.pdf?v=2",
      "https://kageki.hankyu.co.jp/friends/pdf/schedule.pdf",
    ],
    [
      "ticket.takarazuka-friends.schedule-pdf",
      "https://kageki.hankyu.co.jp/sp/revue/index.html",
      null,
    ],
    [
      "ticket.vpass.takarazuka-east",
      "https://www.vpassticket.jp/270472/",
      "https://www.vpassticket.jp/270472/",
    ],
    [
      "ticket.vpass.takarazuka-east",
      "https://www.vpassticket.jp/category/takarazuka-east/page/2/",
      "https://www.vpassticket.jp/category/takarazuka-east/page/2/",
    ],
    [
      "ticket.vpass.takarazuka-west",
      "https://www.vpassticket.jp/280001/",
      "https://www.vpassticket.jp/280001/",
    ],
    [
      "ticket.vpass.takarazuka-west",
      "https://www.vpassticket.jp/280001/?utm=x#top",
      "https://www.vpassticket.jp/280001/",
    ],
    ["ticket.vpass.takarazuka-west", "https://www.vpassticket.jp/280001", null],
    [
      "ticket.vpass.takarazuka-west",
      "https://www.vpassticket.jp/12345678901/",
      null,
    ],
    [
      "ticket.vpass.takarazuka-west",
      "https://www.vpassticket.jp/category/takarazuka-west/",
      "https://www.vpassticket.jp/category/takarazuka-west/",
    ],
    [
      "ticket.vpass.takarazuka-west",
      "https://www.vpassticket.jp/category/takarazuka-east/",
      null,
    ],
  ];
describe("bounded terminal clues", () => {
  it.each<readonly [string, string, string | null]>([
    ["event.kabuki-bito.schedule", safe, safe],
    [
      "event.kabuki-bito.schedule",
      "https://www.kabuki-bito.jp/schedule/?email=private@example.test#private",
      "https://www.kabuki-bito.jp/schedule/",
    ],
    [
      "ticket.shochiku.schedule",
      "https://www1.ticket-web-shochiku.com/t/info/sale_schedule_east.html",
      "https://www1.ticket-web-shochiku.com/t/info/sale_schedule_east.html",
    ],
    ["ticket.shochiku.schedule", safe, safe],
    [
      "event.takarazuka.revue",
      "https://kageki.hankyu.co.jp/sp/revue/2027/example/schedule_tokyo.html",
      "https://kageki.hankyu.co.jp/sp/revue/2027/example/schedule_tokyo.html",
    ],
    [
      "ticket.takarazuka.revue-general-sale",
      "https://kageki.hankyu.co.jp/sp/revue/2027/example/ticket_takarazuka.html",
      "https://kageki.hankyu.co.jp/sp/revue/2027/example/ticket_takarazuka.html",
    ],
    [
      "ticket.takarazuka.revue-general-sale",
      "https://kageki.hankyu.co.jp/revue/2027/example/ticket_tokyo.html",
      null,
    ],
    [
      "event.takarazuka.revue",
      "https://kageki.hankyu.co.jp/sp/revue/2027/example/schedule_other.html",
      null,
    ],
    [
      "event.kabuki-bito.schedule",
      "https://www1.ticket-web-shochiku.com/t/info/schedule.html",
      null,
    ],
    ...NEW_SOURCE_CASES,
  ])("keeps only source locators %s %s", (id, url, expected) =>
    expect(safeFailureUrl(sourceById(id), url)).toBe(expected),
  );
  it.each([
    null,
    undefined,
    {},
    "RAW_SENTINEL",
    "https://evil.test/private",
    "https://user:secret@www.kabuki-bito.jp/schedule/",
    "https://www.kabuki-bito.jp/theaters/other/play/%70rivate",
    safe + "a".repeat(3000),
  ])("drops unsafe/invalid values %j", (value) =>
    expect(safeFailureUrl(kabuki, value)).toBeNull(),
  );
  it("does not read arbitrary exception text", () => {
    const error = {
      get message() {
        throw new Error("RAW_SENTINEL");
      },
      url: "https://evil.test/private",
      stack: "RAW_SENTINEL",
    };
    expect(
      createTerminalFailureClue(kabuki, error, "unexpected", "planning", safe),
    ).toEqual({ phase: "planning", reason: "unexpected", url: safe });
  });
  it("drops construction faults without masking classification", () => {
    const error = new SourceParseFailure(safe);
    Object.defineProperty(error, "canonicalUrl", {
      get() {
        throw new Error("RAW_SENTINEL");
      },
    });
    expect(
      createTerminalFailureClue(
        kabuki,
        error,
        "source_parse",
        "acquisition",
        null,
      ),
    ).toBeUndefined();
  });
  it.each(["ticket.vpass.takarazuka-east", "ticket.vpass.takarazuka-west"])(
    "keeps the numeric detail page of a %s parse failure",
    (id) => {
      const url = "https://www.vpassticket.jp/280001/";
      expect(
        createTerminalFailureClue(
          sourceById(id),
          new SourceParseFailure(url),
          "source_parse",
          "acquisition",
          null,
        ),
      ).toEqual({ phase: "acquisition", reason: "unsupported_format", url });
    },
  );
  it("publication cannot use previous item URL", () =>
    expect(
      createTerminalFailureClue(
        kabuki,
        new SourceParseFailure(safe),
        "source_parse",
        "publication",
        safe,
      ),
    ).toEqual({
      phase: "publication",
      reason: "unsupported_format",
      url: null,
    }));
  it("defines a failure URL shape for every registry source", () => {
    const ids = listOfficialSources().map((source) => source.id);
    expect(ids).toHaveLength(14);
    expect(Object.keys(FAILURE_URL_SHAPES).sort()).toEqual([...ids].sort());
    for (const source of listOfficialSources())
      expect(safeFailureUrl(source, source.canonicalUrl)).toBe(
        source.canonicalUrl,
      );
  });
  it("keeps SQL CHECK, RPC and runtime locator shapes in parity", () => {
    const sql = readFileSync(resolve(process.cwd(), MIGRATION), "utf8");
    const branches = (column: string) =>
      new Map(
        [
          ...sql.matchAll(
            new RegExp(`^ {6}when '([^']+)' then (${column} ~ .+?)$`, "gm"),
          ),
        ].map((match) => [match[1] ?? "", match[2] ?? ""]),
      );
    const check = branches("failure_url");
    const rpc = branches("p_failure_url");
    expect([...check.keys()].sort()).toEqual(
      listOfficialSources()
        .map((source) => source.id)
        .sort(),
    );
    for (const [id, shape] of Object.entries(FAILURE_URL_SHAPES)) {
      const expected = (column: string) =>
        shape.patterns
          .map((pattern) => `${column} ~ '${pattern}'`)
          .join(" or ") +
        (shape.requiredPrefix === undefined
          ? ""
          : ` and ${column} like '${shape.requiredPrefix}%'`);
      expect(check.get(id), id).toBe(expected("failure_url"));
      expect(rpc.get(id), id).toBe(expected("p_failure_url"));
    }

    // Evaluate the SQL text itself against the runtime for a shared corpus.
    const sqlAllows = (id: string, url: string) => {
      const expr = check.get(id) ?? "";
      const patterns = [...expr.matchAll(/failure_url ~ '([^']+)'/g)].map(
        (match) => new RegExp(match[1] ?? "$^"),
      );
      const prefixes = [...expr.matchAll(/failure_url like '([^']+)%'/g)].map(
        (match) => match[1] ?? "",
      );
      return (
        url.length >= 1 &&
        url.length <= 2048 &&
        patterns.some((pattern) => pattern.test(url)) &&
        prefixes.every((prefix) => url.startsWith(prefix))
      );
    };
    const corpus = [
      ...new Set([
        safe,
        safe + "?private=yes",
        "https://www.kabuki-bito.jp/schedule/",
        "https://www1.ticket-web-shochiku.com/t/info/sale_schedule_west.html",
        "https://kageki.hankyu.co.jp/sp/revue/2027/example/schedule_tokyo.html",
        "https://kageki.hankyu.co.jp/sp/revue/2027/example/schedule_other.html",
        "https://kageki.hankyu.co.jp/revue/2027/example/ticket_tokyo.html",
        "https://evil.test/private",
        ...listOfficialSources().map((source) => source.canonicalUrl),
        ...NEW_SOURCE_CASES.map(([, url]) => url),
      ]),
    ];
    for (const source of listOfficialSources())
      for (const url of corpus) {
        const canonical = safeFailureUrl(source, url);
        if (canonical !== null)
          expect(sqlAllows(source.id, canonical), `${source.id} ${url}`).toBe(
            true,
          );
        if (URL.canParse(url) && new URL(url).href === url && !/[?#]/.test(url))
          expect(canonical !== null, `${source.id} ${url}`).toBe(
            sqlAllows(source.id, url),
          );
      }
  });
});
