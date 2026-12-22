import { describe, expect, it } from "vitest";
import {
  coreTitleKey,
  normalizeMatchText,
  routeClassOf,
  venueMatchKey,
  venueRelation,
} from "./event-match-key";

const LEGEND = "良イ音シヲlegendsongs2026";

describe("core title key (Issue #1166)", () => {
  it.each([
    // The four routes of 2026-12-29 「良イ音シヲ！LEGEND SONGS 2026」.
    ["12/29(火)『良イ音シヲ！LEGEND SONGS 2026』 出演決定！"],
    ["12/29(火)『良イ音シヲ！LEGEND SONGS 2026』天野ひかる・吉乃 桜出演決定！"],
    [
      "2026.12.29(火)『良イ音シヲ！LEGEND SONGS 2026』＠KANDA SQUARE HALLに出演いたします。",
    ],
    ["良イ音シヲ！LEGEND SONGS 2026"],
  ])("extracts the same core from %s", (title) => {
    expect(coreTitleKey(title)).toBe(LEGEND);
  });

  it("removes a leading date with a full-width weekday", () => {
    expect(
      coreTitleKey("2026/12/28（月）ASTROTRONIC - GRAND FINALE 2026 #1"),
    ).toBe(normalizeMatchText("ASTROTRONIC - GRAND FINALE 2026 #1"));
  });

  it("prefers 「…」 when 『…』 is absent", () => {
    expect(coreTitleKey("12/26(土)「大忘年会Mash UP！わが街編」出演決定")).toBe(
      normalizeMatchText("大忘年会Mash UP！わが街編"),
    );
  });

  it("removes ＠venue and announcement phrases without brackets", () => {
    expect(
      coreTitleKey("RISE with SHOBI＠YOANI Live Stationに出演いたします。"),
    ).toBe(normalizeMatchText("RISE with SHOBI"));
    expect(coreTitleKey("RISE with SHOBI 出演決定！")).toBe(
      normalizeMatchText("RISE with SHOBI"),
    );
  });

  it("keeps performer names outside brackets (semantic matching owns them)", () => {
    expect(coreTitleKey("天野ひかる 生誕祭 出演決定")).toBe(
      normalizeMatchText("天野ひかる 生誕祭"),
    );
  });

  it("never yields a core for an empty bracket or a date-only title", () => {
    expect(coreTitleKey("12/29(火)")).toBe("");
    expect(coreTitleKey("『』出演決定")).toBe("");
  });
});

describe("venue relation (Issue #1166)", () => {
  it("treats a missing venue as no information, not a mismatch", () => {
    expect(venueRelation(null, "KANDA SQUARE HALL")).toBe("unknown");
    expect(venueRelation("KANDA SQUARE HALL", undefined)).toBe("unknown");
    expect(venueRelation(" ", "KANDA SQUARE HALL")).toBe("unknown");
  });

  it("matches exact normalized venues and region-prefixed venues", () => {
    expect(
      venueRelation("KANDA SQUARE HALL", "ＫＡＮＤＡ　ＳＱＵＡＲＥ　ＨＡＬＬ"),
    ).toBe("same");
    expect(venueRelation("大阪・心斎橋SUNHALL", "心斎橋SUNHALL")).toBe("same");
    expect(venueMatchKey("東京・Spotify O-WEST")).toBe("spotifyowest");
  });

  it("keeps clearly different venues different", () => {
    expect(venueRelation("KANDA SQUARE HALL", "Zepp Shinjuku")).toBe(
      "different",
    );
    // A region word that is part of the venue name is not a prefix.
    expect(venueMatchKey("大阪城ホール")).toBe(
      normalizeMatchText("大阪城ホール"),
    );
  });
});

describe("route class", () => {
  it("classifies skiyaki notices separately from schedule routes", () => {
    expect(routeClassOf("skiyaki:memetokyo.jp:1")).toBe("notice");
    expect(routeClassOf("bitfan:sayostay:1")).toBe("schedule");
    expect(routeClassOf("tribe:chumtoto.example:1")).toBe("schedule");
    expect(routeClassOf("gcal:pupa:uid")).toBe("schedule");
    expect(routeClassOf(null)).toBe("schedule");
  });
});
