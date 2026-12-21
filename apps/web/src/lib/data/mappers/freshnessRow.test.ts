import { describe, expect, it } from "vitest";
import { instantSchema } from "@stage-tracker/domain";
import { mapCatalogFreshnessFacts } from "./freshnessRow";

const createdAt = instantSchema.parse("2026-12-01T00:00:00Z");
const row = {
  content_changed_at: "2026-12-10T00:00:00Z",
  source_url: "https://official.example/event/1",
  last_checked_at: "2026-12-19T00:00:00Z",
};

describe("mapCatalogFreshnessFacts", () => {
  it("maps a freshness row into the shared derivation input", () => {
    expect(
      mapCatalogFreshnessFacts("event_freshness", "id", createdAt, row),
    ).toEqual({
      ok: true,
      value: {
        createdAt,
        contentChangedAt: instantSchema.parse("2026-12-10T00:00:00Z"),
        sourceCheck: {
          sourceUrl: "https://official.example/event/1",
          checkedAt: instantSchema.parse("2026-12-19T00:00:00Z"),
        },
      },
    });
  });

  it.each([null, undefined, []])(
    "treats a missing row (%j) as no change and no check",
    (embed) => {
      expect(
        mapCatalogFreshnessFacts("event_freshness", "id", createdAt, embed),
      ).toEqual({
        ok: true,
        value: { createdAt, contentChangedAt: null, sourceCheck: null },
      });
    },
  );

  it("accepts a one-element array embed", () => {
    const result = mapCatalogFreshnessFacts(
      "event_freshness",
      "id",
      createdAt,
      [row],
    );
    expect(result.ok && result.value.sourceCheck?.checkedAt).toBe(
      instantSchema.parse("2026-12-19T00:00:00Z"),
    );
  });

  it("exposes no source check before the first official comparison", () => {
    const result = mapCatalogFreshnessFacts(
      "event_freshness",
      "id",
      createdAt,
      { content_changed_at: null, source_url: null, last_checked_at: null },
    );
    expect(result.ok && result.value.sourceCheck).toBeNull();
  });

  it.each(["content_changed_at", "last_checked_at"] as const)(
    "fails on a malformed %s",
    (column) => {
      const result = mapCatalogFreshnessFacts(
        "ticket_opportunity_freshness",
        "id-1",
        createdAt,
        { ...row, [column]: "yesterday" },
      );
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error).toContain(
          `ticket_opportunity_freshness id=id-1 ${column}`,
        );
      }
    },
  );
});
