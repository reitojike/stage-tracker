import { describe, expect, it } from "vitest";
import {
  MANUAL_IMPORT_SOURCE_IDS,
  TRIAL_RESULT_SOURCE_IDS,
} from "@/lib/data/reads/official-import-run-result-types";
import {
  OfficialSourceRegistryError,
  assertAllowedSourceUrl,
  getOfficialSource,
  isScheduledShadowSource,
  listManualRunSources,
  listOfficialSources,
  type OfficialSourceDefinition,
  listScheduledShadowSources,
  requireEnabledShadowSource,
} from "./source-registry";

describe("official source registry", () => {
  it("resolves a code-owned enabled shadow source by id", () => {
    const source = requireEnabledShadowSource("event.kabuki-bito.schedule");
    expect(source.domainKind).toBe("event");
    expect(source.adapter).toBe("http_html");
    expect(source.extractor).toBe("kabuki_bito");
    expect(source.canonicalUrl).toBe("https://www.kabuki-bito.jp/schedule/");
  });

  it("schedules only the cleared Kabuki Event, Takarazuka Event, CYNHN Event, MEME TOKYO Event, Kyurushite Event, ChumToto Event, Sayonara Stay Tune Event, ARCANA PROJECT Event, ピューパ!! Event, Shochiku Ticket, Takarazuka Friends PDF, and Vpass east/west sources daily", () => {
    expect(listScheduledShadowSources().map((source) => source.id)).toEqual([
      "event.kabuki-bito.schedule",
      "event.takarazuka.revue",
      "event.cynhn.calendar",
      "event.meme-tokyo.calendar",
      "event.kyurushite.schedule",
      "event.chumtoto.schedule",
      "event.sayostay.schedule",
      "event.arcana-project.calendar",
      "event.pupa.schedule",
      "ticket.shochiku.schedule",
      "ticket.takarazuka-friends.schedule-pdf",
      "ticket.vpass.takarazuka-east",
      "ticket.vpass.takarazuka-west",
    ]);
    expect(
      listOfficialSources()
        .filter(
          (source) =>
            source.id !== "event.kabuki-bito.schedule" &&
            source.id !== "event.takarazuka.revue" &&
            source.id !== "event.cynhn.calendar" &&
            source.id !== "event.meme-tokyo.calendar" &&
            source.id !== "event.kyurushite.schedule" &&
            source.id !== "event.chumtoto.schedule" &&
            source.id !== "event.sayostay.schedule" &&
            source.id !== "event.arcana-project.calendar" &&
            source.id !== "event.pupa.schedule" &&
            source.id !== "ticket.shochiku.schedule" &&
            source.id !== "ticket.takarazuka-friends.schedule-pdf" &&
            source.id !== "ticket.vpass.takarazuka-east" &&
            source.id !== "ticket.vpass.takarazuka-west",
        )
        .every((source) => !source.scheduledEnabled),
    ).toBe(true);
    // Temporary daily cadence (2026-12-22) applies to every scheduled source;
    // unscheduled sources keep the standing weekly default.
    expect(
      listOfficialSources().every((source) =>
        source.scheduledEnabled
          ? source.fetchCadenceHint === "daily"
          : source.fetchCadenceHint === "weekly",
      ),
    ).toBe(true);
    expect(
      getOfficialSource("event.kabuki-bito.schedule")?.fetchCadenceHint,
    ).toBe("daily");
    expect(
      getOfficialSource("ticket.shochiku.schedule")?.fetchCadenceHint,
    ).toBe("daily");
    expect(
      getOfficialSource("ticket.shochiku.schedule")?.fetchCadenceHint,
    ).toBe(getOfficialSource("event.kabuki-bito.schedule")?.fetchCadenceHint);
    expect(getOfficialSource("event.takarazuka.revue")?.fetchCadenceHint).toBe(
      "daily",
    );
    expect(requireEnabledShadowSource("event.takarazuka.revue")).toMatchObject({
      enabled: true,
      scheduledEnabled: true,
      shadow: true,
      policyState: "approved",
      fetchCadenceHint: "daily",
    });
    const approved = requireEnabledShadowSource("event.kabuki-bito.schedule");
    expect(isScheduledShadowSource(approved)).toBe(true);
    expect(
      isScheduledShadowSource({
        ...approved,
        scheduledEnabled: true,
        policyState: "planned",
      }),
    ).toBe(false);
    expect(
      isScheduledShadowSource({ ...approved, scheduledEnabled: false }),
    ).toBe(false);
  });

  it("rejects arbitrary ids and resolves only enabled, approved shadow sources", () => {
    expect(() =>
      requireEnabledShadowSource("https://attacker.example/source"),
    ).toThrow(OfficialSourceRegistryError);
    // No registered source is on hold since Vpass cleared its policy gate
    // (2026-12-24), so the resolver must agree with each source's own flags.
    for (const source of listOfficialSources()) {
      if (
        source.enabled &&
        source.shadow &&
        source.policyState === "approved"
      ) {
        expect(requireEnabledShadowSource(source.id)).toBe(source);
      } else {
        expect(() => requireEnabledShadowSource(source.id), source.id).toThrow(
          /not enabled for shadow runs/,
        );
      }
    }
  });

  it("schedules the Takarazuka Friends PDF daily", () => {
    const pdf = requireEnabledShadowSource(
      "ticket.takarazuka-friends.schedule-pdf",
    );
    expect(pdf).toMatchObject({
      enabled: true,
      scheduledEnabled: true,
      shadow: true,
      policyState: "approved",
      adapter: "pdf",
      extractor: "takarazuka_friends_pdf",
      fetchCadenceHint: "daily",
    });
    expect(isScheduledShadowSource(pdf)).toBe(true);
  });

  it.each(["ticket.vpass.takarazuka-east", "ticket.vpass.takarazuka-west"])(
    "schedules the Vpass source %s daily after its policy gate cleared",
    (id) => {
      const source = requireEnabledShadowSource(id);
      expect(source).toMatchObject({
        enabled: true,
        scheduledEnabled: true,
        shadow: true,
        policyState: "approved",
        fetchCadenceHint: "daily",
        adapter: "http_html",
        extractor: "ticket_foundation",
        domainKind: "ticket_opportunity",
      });
      expect(isScheduledShadowSource(source)).toBe(true);
    },
  );

  it("allows manual Takarazuka HTML general-sale shadow while keeping it unscheduled", () => {
    const source = getOfficialSource("ticket.takarazuka.revue-general-sale");
    expect(source).toMatchObject({
      adapter: "http_html",
      extractor: "takarazuka_general_sale",
      domainKind: "ticket_opportunity",
      enabled: true,
      scheduledEnabled: false,
      policyState: "approved",
      fetchCadenceHint: "weekly",
    });
    expect(
      isScheduledShadowSource(
        requireEnabledShadowSource("ticket.takarazuka.revue-general-sale"),
      ),
    ).toBe(false);
  });

  it("schedules Bitfan (Sayonara Stay Tune) daily with the exact schedule API path", () => {
    const source = requireEnabledShadowSource("event.sayostay.schedule");
    expect(source).toMatchObject({
      adapter: "http_json",
      extractor: "bitfan_schedules",
      enabled: true,
      scheduledEnabled: true,
      shadow: true,
      policyState: "approved",
      fetchCadenceHint: "daily",
    });
    expect(isScheduledShadowSource(source)).toBe(true);
    const api = "https://user-api.bitfan.id/fanclubs/sayostay/schedules";
    expect(assertAllowedSourceUrl(source, api)).toBe(api);
    expect(() => assertAllowedSourceUrl(source, api + "/other")).toThrow();
    expect(() =>
      assertAllowedSourceUrl(source, api.replace("user-api", "dashboard-api")),
    ).toThrow();
  });

  it.each(["event.kyurushite.schedule", "event.chumtoto.schedule"])(
    "schedules the WordPress API source %s daily",
    (id) => {
      const source = requireEnabledShadowSource(id);
      expect(source).toMatchObject({
        enabled: true,
        scheduledEnabled: true,
        policyState: "approved",
        fetchCadenceHint: "daily",
        adapter: "http_json",
        extractor: "wordpress_tribe_events",
      });
      expect(isScheduledShadowSource(source)).toBe(true);
    },
  );

  it("routes the ピューパ!! calendar feed and schedules it daily", () => {
    const source = getOfficialSource("event.pupa.schedule");
    if (source === null) throw new Error("test source is missing");
    expect(source).toMatchObject({
      canonicalUrl: "https://pupa11.com/schedule/",
      adapter: "calendar_feed",
      extractor: "google_calendar_ics",
      enabled: true,
      scheduledEnabled: true,
      shadow: true,
      policyState: "approved",
      fetchCadenceHint: "daily",
    });
    expect(isScheduledShadowSource(source)).toBe(true);
    expect(requireEnabledShadowSource(source.id)).toBe(source);
    const feed =
      "https://calendar.google.com/calendar/ical/pupa11music%40gmail.com/public/basic.ics";
    expect(assertAllowedSourceUrl(source, feed)).toBe(feed);
    expect(() =>
      assertAllowedSourceUrl(
        source,
        feed.replace("pupa11music%40gmail.com", "other%40gmail.com"),
      ),
    ).toThrow(OfficialSourceRegistryError);
    expect(() =>
      assertAllowedSourceUrl(source, feed.replace("basic.ics", "full.ics")),
    ).toThrow(OfficialSourceRegistryError);
  });

  it("schedules the CYNHN, MEME TOKYO, and ARCANA PROJECT SKIYAKI calendars daily", () => {
    const cynhn = requireEnabledShadowSource("event.cynhn.calendar");
    expect(cynhn).toMatchObject({
      id: "event.cynhn.calendar",
      enabled: true,
      shadow: true,
      scheduledEnabled: true,
      policyState: "approved",
      extractor: "skiyaki_calendar",
      fetchCadenceHint: "daily",
    });
    expect(isScheduledShadowSource(cynhn)).toBe(true);

    const meme = requireEnabledShadowSource("event.meme-tokyo.calendar");
    expect(meme).toMatchObject({
      id: "event.meme-tokyo.calendar",
      enabled: true,
      shadow: true,
      scheduledEnabled: true,
      policyState: "approved",
      extractor: "skiyaki_calendar",
      fetchCadenceHint: "daily",
    });
    expect(isScheduledShadowSource(meme)).toBe(true);

    const arcana = requireEnabledShadowSource("event.arcana-project.calendar");
    expect(arcana).toMatchObject({
      id: "event.arcana-project.calendar",
      enabled: true,
      shadow: true,
      scheduledEnabled: true,
      policyState: "approved",
      extractor: "skiyaki_calendar",
      fetchCadenceHint: "daily",
    });
    expect(isScheduledShadowSource(arcana)).toBe(true);
  });

  it("allowlists only the known Shochiku schedule pages", () => {
    const source = getOfficialSource("ticket.shochiku.schedule");
    if (source === null) throw new Error("test source is missing");
    expect(
      assertAllowedSourceUrl(
        source,
        "https://www1.ticket-web-shochiku.com/t/info/sale_schedule_east.html",
      ),
    ).toContain("sale_schedule_east.html");
    expect(() =>
      assertAllowedSourceUrl(
        source,
        "https://www1.ticket-web-shochiku.com/t/other.html",
      ),
    ).toThrow(OfficialSourceRegistryError);
    expect(
      assertAllowedSourceUrl(
        source,
        "https://www.kabuki-bito.jp/theaters/kabukiza/play/986",
      ),
    ).toContain("/play/986");
    expect(() =>
      assertAllowedSourceUrl(source, "https://www.kabuki-bito.jp/sitepolicy/"),
    ).toThrow(OfficialSourceRegistryError);
  });

  it("allows Vpass east detail pages at numeric root paths only", () => {
    const east = getOfficialSource("ticket.vpass.takarazuka-east");
    if (east === null) throw new Error("test source is missing");
    // The listing scope is unchanged by enabling the source.
    expect(
      assertAllowedSourceUrl(
        east,
        "https://www.vpassticket.jp/category/takarazuka-east/?page=2",
      ),
    ).toBe("https://www.vpassticket.jp/category/takarazuka-east/?page=2");
    expect(east).toMatchObject({
      enabled: true,
      scheduledEnabled: true,
      policyState: "approved",
    });
    expect(
      assertAllowedSourceUrl(east, "https://www.vpassticket.jp/270472/"),
    ).toBe("https://www.vpassticket.jp/270472/");
    expect(
      assertAllowedSourceUrl(east, "https://www.vpassticket.jp/270472/#top"),
    ).toBe("https://www.vpassticket.jp/270472/");
    for (const url of [
      "https://www.vpassticket.jp/270472",
      "https://www.vpassticket.jp/270472/extra/",
      "https://www.vpassticket.jp/270472a/",
      "https://www.vpassticket.jp/a270472/",
      "https://www.vpassticket.jp/27-0472/",
      "https://www.vpassticket.jp//",
      "https://www.vpassticket.jp/category/270472/",
      "https://www.vpassticket.jp/about/",
      "http://www.vpassticket.jp/270472/",
      "https://user@www.vpassticket.jp/270472/",
      "https://vpassticket.jp/270472/",
      "https://www.vpassticket.jp.attacker.example/270472/",
    ]) {
      expect(() => assertAllowedSourceUrl(east, url), url).toThrow(
        OfficialSourceRegistryError,
      );
    }
    expect(
      listOfficialSources()
        .filter((source) => source.allowedPathPatterns !== undefined)
        .map((source) => source.id),
    ).toEqual(["ticket.vpass.takarazuka-east", "ticket.vpass.takarazuka-west"]);
  });

  it("allows Vpass west detail pages in the same numeric root shape", () => {
    // Issue 1194: west shares the east detail-page scope.
    const west = getOfficialSource("ticket.vpass.takarazuka-west");
    if (west === null) throw new Error("test source is missing");
    expect(west).toMatchObject({
      enabled: true,
      scheduledEnabled: true,
      shadow: true,
      policyState: "approved",
      allowedPathPrefixes: ["/category/takarazuka-west/"],
    });
    expect(
      assertAllowedSourceUrl(
        west,
        "https://www.vpassticket.jp/category/takarazuka-west/?page=2",
      ),
    ).toBe("https://www.vpassticket.jp/category/takarazuka-west/?page=2");
    expect(
      assertAllowedSourceUrl(west, "https://www.vpassticket.jp/280001/"),
    ).toBe("https://www.vpassticket.jp/280001/");
    for (const url of [
      "https://www.vpassticket.jp/category/takarazuka-east/",
      "https://www.vpassticket.jp/280001",
      "https://www.vpassticket.jp/280001/extra/",
      "https://www.vpassticket.jp/280001a/",
      "https://www.vpassticket.jp//",
      "https://www.vpassticket.jp/category/280001/",
      "http://www.vpassticket.jp/280001/",
      "https://vpassticket.jp/280001/",
    ]) {
      expect(() => assertAllowedSourceUrl(west, url), url).toThrow(
        OfficialSourceRegistryError,
      );
    }
  });

  it.each([
    "http://www.kabuki-bito.jp/schedule/",
    "https://www.kabuki-bito.jp.attacker.example/schedule/",
    "https://www.kabuki-bito.jp/not-schedule/",
    "https://user@www.kabuki-bito.jp/schedule/",
  ])("rejects URL outside the bounded origin/path: %s", (url) => {
    const source = getOfficialSource("event.kabuki-bito.schedule");
    expect(source).not.toBeNull();
    if (source === null) throw new Error("test source is missing");
    expect(() => assertAllowedSourceUrl(source, url)).toThrow(
      OfficialSourceRegistryError,
    );
  });

  it("accepts only a URL under the registered path and removes fragments", () => {
    const source = getOfficialSource("event.kabuki-bito.schedule");
    if (source === null) throw new Error("test source is missing");
    expect(
      assertAllowedSourceUrl(
        source,
        "https://www.kabuki-bito.jp/schedule/2026/#oct",
      ),
    ).toBe("https://www.kabuki-bito.jp/schedule/2026/");
  });
});

/** Enabled, approved sources whose screen row cannot start a manual run. */
function sourcesMissingManualRun(
  sources: readonly OfficialSourceDefinition[],
): string[] {
  return sources
    .filter(
      (source) =>
        source.enabled &&
        source.policyState === "approved" &&
        source.screen.manualRun !== "shadow",
    )
    .map((source) => source.id);
}

describe("official source screen rows", () => {
  it("gives every enabled, approved source a manual shadow run row", () => {
    // Adding a source and its manual-fetch button go together.
    expect(
      listOfficialSources().filter(
        (source) => source.enabled && source.policyState === "approved",
      ).length,
    ).toBeGreaterThan(0);
    expect(sourcesMissingManualRun(listOfficialSources())).toEqual([]);
  });

  it("catches an enabled, approved source added without its manual run row", () => {
    const kabuki = getOfficialSource("event.kabuki-bito.schedule");
    if (kabuki === null) throw new Error("test source is missing");
    const withoutRow: OfficialSourceDefinition = {
      ...kabuki,
      id: "event.added-without-row.schedule",
      screen: { ...kabuki.screen, manualRun: null },
    };
    const asTrial: OfficialSourceDefinition = {
      ...kabuki,
      id: "event.added-as-trial.schedule",
      screen: { ...kabuki.screen, manualRun: "trial" },
    };
    expect(
      sourcesMissingManualRun([...listOfficialSources(), withoutRow, asTrial]),
    ).toEqual([withoutRow.id, asTrial.id]);
  });

  it("offers a trial row only for held sources outside review", () => {
    for (const source of listOfficialSources()) {
      if (source.screen.manualRun !== "trial") continue;
      expect(source).toMatchObject({
        enabled: false,
        scheduledEnabled: false,
        policyState: "hold",
      });
    }
  });

  it("keeps the run-result source ids aligned with the registry rows", () => {
    const idsOf = (kind: "shadow" | "trial") =>
      listOfficialSources()
        .filter((source) => source.screen.manualRun === kind)
        .map((source) => source.id)
        .sort();
    expect(idsOf("shadow")).toEqual([...MANUAL_IMPORT_SOURCE_IDS].sort());
    // No registered source is on hold since Vpass moved to regular manual runs,
    // while checkTrialRunResultAction still accepts the Vpass ids; any trial
    // row added later must be in TRIAL_RESULT_SOURCE_IDS.
    expect(idsOf("trial")).toEqual([]);
    for (const id of idsOf("trial")) {
      expect(TRIAL_RESULT_SOURCE_IDS).toContain(id);
    }
    for (const id of TRIAL_RESULT_SOURCE_IDS) {
      expect(getOfficialSource(id)).not.toBeNull();
    }
  });

  it("lists manual-run rows in their declared screen order", () => {
    const rows = listManualRunSources();
    expect(rows.map((source) => source.id)).toEqual([
      "event.takarazuka.revue",
      "ticket.takarazuka.revue-general-sale",
      "ticket.takarazuka-friends.schedule-pdf",
      "ticket.vpass.takarazuka-east",
      "ticket.vpass.takarazuka-west",
      "event.kabuki-bito.schedule",
      "ticket.shochiku.schedule",
      "event.meme-tokyo.calendar",
      "event.arcana-project.calendar",
      "event.sayostay.schedule",
      "event.cynhn.calendar",
      "event.pupa.schedule",
      "event.kyurushite.schedule",
      "event.chumtoto.schedule",
    ]);
    const orders = listOfficialSources().map((source) => source.screen.order);
    expect(new Set(orders).size).toBe(orders.length);
    const names = listOfficialSources().map((source) => source.screen.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it("places each held-page report in its own source row", () => {
    expect(
      listOfficialSources()
        .filter((source) => source.screen.heldReport !== null)
        .map((source) => [source.id, source.screen.heldReport]),
    ).toEqual([
      ["event.kabuki-bito.schedule", "kabuki_event"],
      ["event.takarazuka.revue", "takarazuka_event"],
      ["ticket.shochiku.schedule", "shochiku_ticket"],
    ]);
  });
});
