import { describe, expect, it } from "vitest";
import { buildCatalogBackHref, buildCatalogEditHref } from "./backHref";

describe("buildCatalogBackHref", () => {
  it("returns the plain /catalog path when no month/date are present", () => {
    expect(buildCatalogBackHref({})).toBe("/catalog");
  });

  it("preserves month and date query params", () => {
    expect(buildCatalogBackHref({ month: "2026-03", date: "2026-03-10" })).toBe(
      "/catalog?month=2026-03&date=2026-03-10",
    );
  });

  it("ignores an array value (multiple occurrences of the same param)", () => {
    expect(buildCatalogBackHref({ month: ["2026-03", "2026-04"] })).toBe(
      "/catalog",
    );
  });

  it("ignores an empty string value", () => {
    expect(buildCatalogBackHref({ month: "", date: "2026-03-10" })).toBe(
      "/catalog?date=2026-03-10",
    );
  });

  it("preserves list mode and keyword search query", () => {
    expect(buildCatalogBackHref({ mode: "list", q: "花組" })).toBe(
      "/catalog?mode=list&q=%E8%8A%B1%E7%B5%84",
    );
    expect(buildCatalogBackHref({ mode: "unknown", q: "   " })).toBe(
      "/catalog",
    );
  });
});

describe("buildCatalogEditHref", () => {
  it("preserves the catalog month/date context", () => {
    expect(
      buildCatalogEditHref("event-1", { month: "2026-03", date: "2026-03-10" }),
    ).toBe("/catalog/events/event-1/edit?month=2026-03&date=2026-03-10");
  });

  it("does not forward unrelated query parameters", () => {
    expect(
      buildCatalogEditHref("event-1", {
        month: "2026-03",
        occurrence: "occurrence-1",
      }),
    ).toBe("/catalog/events/event-1/edit?month=2026-03");
  });

  it("forwards list mode and search query to edit links", () => {
    expect(
      buildCatalogEditHref("event-1", { mode: "list", q: "南座" }),
    ).toBe("/catalog/events/event-1/edit?mode=list&q=%E5%8D%97%E5%BA%A7");
  });
});
