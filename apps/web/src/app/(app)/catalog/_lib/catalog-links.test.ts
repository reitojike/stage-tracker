import { describe, expect, it } from "vitest";
import { tokyoCalendarDateSchema } from "@stage-tracker/domain";
import {
  catalogDayHref,
  catalogEventHref,
  catalogHref,
  catalogListEventHref,
  catalogMonthHref,
  normalizeCatalogQuery,
  parseCatalogMode,
} from "./catalog-links";

describe("parseCatalogMode", () => {
  it("returns list only for 'list' and falls back to calendar otherwise", () => {
    expect(parseCatalogMode("list")).toBe("list");
    expect(parseCatalogMode("calendar")).toBe("calendar");
    expect(parseCatalogMode(undefined)).toBe("calendar");
    expect(parseCatalogMode("unknown")).toBe("calendar");
  });
});

describe("normalizeCatalogQuery", () => {
  it("trims ASCII and full-width surrounding spaces", () => {
    expect(normalizeCatalogQuery(undefined)).toBe("");
    expect(normalizeCatalogQuery("  　花組 宝塚　 ")).toBe("花組 宝塚");
    expect(normalizeCatalogQuery("   ")).toBe("");
  });
});

describe("catalogHref / catalogMonthHref / catalogDayHref", () => {
  it("builds list URLs with optional q", () => {
    expect(catalogHref({ mode: "list" })).toBe("/catalog?mode=list");
    expect(catalogHref({ mode: "list", query: "  花組  " })).toBe(
      "/catalog?mode=list&q=%E8%8A%B1%E7%B5%84",
    );
  });

  it("builds calendar month and day URLs preserving optional q", () => {
    expect(catalogMonthHref({ year: 2026, month: 3 })).toBe(
      "/catalog?month=2026-03",
    );
    expect(catalogMonthHref({ year: 2026, month: 3 }, "花組")).toBe(
      "/catalog?month=2026-03&q=%E8%8A%B1%E7%B5%84",
    );
    expect(
      catalogDayHref(tokyoCalendarDateSchema.parse("2026-04-02"), "南座"),
    ).toBe("/catalog?month=2026-04&date=2026-04-02&q=%E5%8D%97%E5%BA%A7");
  });

  it("builds event detail URLs for both calendar and list modes", () => {
    expect(
      catalogEventHref(
        "event-1",
        { year: 2026, month: 3 },
        tokyoCalendarDateSchema.parse("2026-03-10"),
        "occ-1",
        "花組",
      ),
    ).toBe(
      "/catalog/events/event-1?month=2026-03&date=2026-03-10&q=%E8%8A%B1%E7%B5%84&occurrence=occ-1",
    );
    expect(catalogListEventHref("event-1")).toBe(
      "/catalog/events/event-1?mode=list",
    );
    expect(catalogListEventHref("event-1", "花組")).toBe(
      "/catalog/events/event-1?mode=list&q=%E8%8A%B1%E7%B5%84",
    );
  });
});
