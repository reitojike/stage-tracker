import { describe, expect, it } from "vitest";
import {
  OfficialSourceRegistryError,
  assertAllowedSourceUrl,
  getOfficialSource,
  isScheduledShadowSource,
  listOfficialSources,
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

  it("schedules only the cleared Kabuki Event, Takarazuka Event, CYNHN Event, MEME TOKYO Event, Kyurushite Event, Sayonara Stay Tune Event, ARCANA PROJECT Event, ピューパ!! Event, Shochiku Ticket, and Takarazuka Friends PDF sources weekly", () => {
    expect(listScheduledShadowSources().map((source) => source.id)).toEqual([
      "event.kabuki-bito.schedule",
      "event.takarazuka.revue",
      "event.cynhn.calendar",
      "event.meme-tokyo.calendar",
      "event.kyurushite.schedule",
      "event.sayostay.schedule",
      "event.arcana-project.calendar",
      "event.pupa.schedule",
      "ticket.shochiku.schedule",
      "ticket.takarazuka-friends.schedule-pdf",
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
            source.id !== "event.sayostay.schedule" &&
            source.id !== "event.arcana-project.calendar" &&
            source.id !== "event.pupa.schedule" &&
            source.id !== "ticket.shochiku.schedule" &&
            source.id !== "ticket.takarazuka-friends.schedule-pdf",
        )
        .every((source) => !source.scheduledEnabled),
    ).toBe(true);
    expect(
      listOfficialSources().every(
        (source) => source.fetchCadenceHint === "weekly",
      ),
    ).toBe(true);
    expect(
      getOfficialSource("event.kabuki-bito.schedule")?.fetchCadenceHint,
    ).toBe("weekly");
    expect(
      getOfficialSource("ticket.shochiku.schedule")?.fetchCadenceHint,
    ).toBe("weekly");
    expect(
      getOfficialSource("ticket.shochiku.schedule")?.fetchCadenceHint,
    ).toBe(getOfficialSource("event.kabuki-bito.schedule")?.fetchCadenceHint);
    expect(getOfficialSource("event.takarazuka.revue")?.fetchCadenceHint).toBe(
      "weekly",
    );
    expect(requireEnabledShadowSource("event.takarazuka.revue")).toMatchObject({
      enabled: true,
      scheduledEnabled: true,
      shadow: true,
      policyState: "approved",
      fetchCadenceHint: "weekly",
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

  it("rejects arbitrary ids and policy-held sources", () => {
    expect(() =>
      requireEnabledShadowSource("https://attacker.example/source"),
    ).toThrow(OfficialSourceRegistryError);
    expect(() =>
      requireEnabledShadowSource("ticket.vpass.takarazuka-east"),
    ).toThrow(/not enabled for shadow runs/);
  });

  it("schedules the Takarazuka Friends PDF weekly while keeping Vpass disabled until its gate clears", () => {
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
      fetchCadenceHint: "weekly",
    });
    expect(isScheduledShadowSource(pdf)).toBe(true);
    const vpass = getOfficialSource("ticket.vpass.takarazuka-east");
    expect(vpass).toMatchObject({ enabled: false, policyState: "hold" });
  });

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

  it("schedules Bitfan (Sayonara Stay Tune) weekly with the exact schedule API path", () => {
    const source = requireEnabledShadowSource("event.sayostay.schedule");
    expect(source).toMatchObject({
      adapter: "http_json",
      extractor: "bitfan_schedules",
      enabled: true,
      scheduledEnabled: true,
      shadow: true,
      policyState: "approved",
      fetchCadenceHint: "weekly",
    });
    expect(isScheduledShadowSource(source)).toBe(true);
    const api = "https://user-api.bitfan.id/fanclubs/sayostay/schedules";
    expect(assertAllowedSourceUrl(source, api)).toBe(api);
    expect(() => assertAllowedSourceUrl(source, api + "/other")).toThrow();
    expect(() =>
      assertAllowedSourceUrl(source, api.replace("user-api", "dashboard-api")),
    ).toThrow();
  });

  it("schedules only Kyurushite among the WordPress API sources", () => {
    const source = requireEnabledShadowSource("event.kyurushite.schedule");
    expect(source).toMatchObject({
      enabled: true,
      scheduledEnabled: true,
      policyState: "approved",
      fetchCadenceHint: "weekly",
      adapter: "http_json",
      extractor: "wordpress_tribe_events",
    });
    expect(isScheduledShadowSource(source)).toBe(true);

    const id = "event.chumtoto.schedule";
    expect(getOfficialSource(id)).toMatchObject({
      enabled: false,
      scheduledEnabled: false,
      policyState: "planned",
      adapter: "http_json",
      extractor: "wordpress_tribe_events",
    });
    expect(() => requireEnabledShadowSource(id)).toThrow(
      OfficialSourceRegistryError,
    );
  });

  it("routes the ピューパ!! calendar feed and schedules it weekly", () => {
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
      fetchCadenceHint: "weekly",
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

  it("schedules the CYNHN, MEME TOKYO, and ARCANA PROJECT SKIYAKI calendars weekly", () => {
    const cynhn = requireEnabledShadowSource("event.cynhn.calendar");
    expect(cynhn).toMatchObject({
      id: "event.cynhn.calendar",
      enabled: true,
      shadow: true,
      scheduledEnabled: true,
      policyState: "approved",
      extractor: "skiyaki_calendar",
      fetchCadenceHint: "weekly",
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
      fetchCadenceHint: "weekly",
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
      fetchCadenceHint: "weekly",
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
