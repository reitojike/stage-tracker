import { describe, expect, it } from "vitest";
import { redactObservabilityUrl } from "./vercel-observability-url";

describe("redactObservabilityUrl", () => {
  it("drops the auth callback, including a token in its query", () => {
    expect(
      redactObservabilityUrl(
        "https://stage-tracker.example/auth/confirm?token_hash=secret&type=email",
      ),
    ).toBeNull();
  });

  it("removes sign-in values", () => {
    expect(
      redactObservabilityUrl(
        "https://stage-tracker.example/sign-in?email=a%40b.test",
      ),
    ).toBe("https://stage-tracker.example/sign-in");
  });

  it("normalizes event IDs while preserving route identity", () => {
    expect(
      redactObservabilityUrl(
        "https://stage-tracker.example/catalog/events/event-secret?occurrence=occurrence-secret",
      ),
    ).toBe("https://stage-tracker.example/catalog/events/[eventId]");
    expect(
      redactObservabilityUrl(
        "https://stage-tracker.example/catalog/events/event-secret?mode=list&q=%E8%8A%B1%E7%B5%84",
      ),
    ).toBe("https://stage-tracker.example/catalog/events/[eventId]");
    expect(
      redactObservabilityUrl(
        "https://stage-tracker.example/catalog/events/event-secret/edit?month=2026-09",
      ),
    ).toBe("https://stage-tracker.example/catalog/events/[eventId]/edit");
  });

  it("drops free-text catalog search queries while keeping mode and date filters", () => {
    expect(
      redactObservabilityUrl(
        "https://stage-tracker.example/catalog?mode=list&q=%E8%8A%B1%E7%B5%84",
      ),
    ).toBe("https://stage-tracker.example/catalog?mode=list");
    expect(
      redactObservabilityUrl(
        "https://stage-tracker.example/catalog?q=personal+query",
      ),
    ).toBe("https://stage-tracker.example/catalog");
    expect(
      redactObservabilityUrl(
        "https://stage-tracker.example/catalog?month=2026-09&q=secret&date=2026-09-10",
      ),
    ).toBe(
      "https://stage-tracker.example/catalog?month=2026-09&date=2026-09-10",
    );
    expect(
      redactObservabilityUrl(
        "https://stage-tracker.example/catalog/?mode=list&q=secret",
      ),
    ).toBe("https://stage-tracker.example/catalog/?mode=list");
  });

  it("leaves non-sensitive routes and their date filters unchanged", () => {
    const urls = [
      "https://stage-tracker.example/catalog/events/new?month=2026-09",
      "https://stage-tracker.example/catalog?month=2026-09",
      "https://stage-tracker.example/catalog?mode=list",
    ];
    for (const url of urls) {
      expect(redactObservabilityUrl(url)).toBe(url);
    }
  });

  it("drops malformed URLs instead of sending unknown content", () => {
    expect(redactObservabilityUrl("not a URL?token=secret")).toBeNull();
  });
});
