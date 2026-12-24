import { describe, expect, it } from "vitest";
import { dueScheduledSourceSlots } from "./schedule";
import { deriveOfficialImportScheduledRunId } from "./run-identity";
import {
  getOfficialSource,
  listScheduledShadowSources,
} from "./source-registry";

const cynhn = getOfficialSource("event.cynhn.calendar");
const kabuki = getOfficialSource("event.kabuki-bito.schedule");
const ticket = getOfficialSource("ticket.shochiku.schedule");
if (cynhn === null || kabuki === null || ticket === null)
  throw new Error("test source missing");
const daily = { ...cynhn, fetchCadenceHint: "daily" as const };
const weekly = { ...kabuki, fetchCadenceHint: "weekly" as const };

describe("official source schedule slots", () => {
  it("uses the Tokyo date and Saturday for weekly cadence", () => {
    expect(
      dueScheduledSourceSlots(
        [daily, weekly],
        new Date("2026-09-18T15:00:00.000Z"),
      ),
    ).toEqual([
      { source: daily, tokyoDate: "2026-09-19" },
      { source: weekly, tokyoDate: "2026-09-19" },
    ]);
    expect(
      dueScheduledSourceSlots(
        [daily, weekly],
        new Date("2026-09-19T15:00:00.000Z"),
      ),
    ).toEqual([{ source: daily, tokyoDate: "2026-09-20" }]);
  });

  it("selects both actual cleared sources in Event then Ticket order on Saturday", () => {
    expect(
      dueScheduledSourceSlots(
        [ticket, kabuki],
        new Date("2026-10-16T22:00:00.000Z"),
      ),
    ).toEqual([
      { source: kabuki, tokyoDate: "2026-10-17" },
      { source: ticket, tokyoDate: "2026-10-17" },
    ]);
  });

  it.each([17, 18, 19, 20, 21, 22])(
    "includes every cleared daily source in Event then Ticket order at the non-Saturday 22:00 UTC slot on October %i",
    (day) => {
      const tokyoDate = `2026-10-${day + 1}`;
      expect(
        dueScheduledSourceSlots(
          listScheduledShadowSources(),
          new Date(`2026-10-${day}T22:00:00.000Z`),
        ).map(({ source, tokyoDate }) => ({ sourceId: source.id, tokyoDate })),
      ).toEqual(
        [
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
        ].map((sourceId) => ({ sourceId, tokyoDate })),
      );
    },
  );

  it.each([17, 18, 19, 20, 21, 22])(
    "excludes the cleared sources at the 22:00 UTC slot on October %i once reverted to weekly",
    (day) => {
      expect(
        dueScheduledSourceSlots(
          listScheduledShadowSources().map((source) => ({
            ...source,
            fetchCadenceHint: "weekly" as const,
          })),
          new Date(`2026-10-${day}T22:00:00.000Z`),
        ),
      ).toEqual([]);
    },
  );

  it("keeps each source identity stable across duplicate Saturday deliveries", () => {
    const runIds = (clock: string) =>
      dueScheduledSourceSlots(
        listScheduledShadowSources(),
        new Date(clock),
      ).map(({ source, tokyoDate }) =>
        deriveOfficialImportScheduledRunId(source.id, tokyoDate),
      );
    const first = runIds("2026-10-16T22:00:00.000Z");
    expect(first).toHaveLength(13);
    expect(new Set(first).size).toBe(13);
    expect(runIds("2026-10-16T22:10:00.000Z")).toEqual(first);
    expect(runIds("2026-10-23T22:00:00.000Z")).toHaveLength(13);
    for (const next of runIds("2026-10-23T22:00:00.000Z")) {
      expect(first).not.toContain(next);
    }
  });

  it("rejects an invalid clock", () => {
    expect(() =>
      dueScheduledSourceSlots([daily], new Date("invalid")),
    ).toThrow();
  });

  it("includes Takarazuka, CYNHN, MEME TOKYO, Kyurushite, ChumToto, Sayonara Stay Tune, ARCANA PROJECT, and ピューパ!! Events before Tickets, including Vpass east/west, in the shared Saturday slot", () => {
    expect(
      dueScheduledSourceSlots(
        listScheduledShadowSources(),
        new Date("2026-10-16T22:00:00.000Z"),
      ).map(({ source, tokyoDate }) => ({ sourceId: source.id, tokyoDate })),
    ).toEqual([
      { sourceId: "event.kabuki-bito.schedule", tokyoDate: "2026-10-17" },
      { sourceId: "event.takarazuka.revue", tokyoDate: "2026-10-17" },
      { sourceId: "event.cynhn.calendar", tokyoDate: "2026-10-17" },
      { sourceId: "event.meme-tokyo.calendar", tokyoDate: "2026-10-17" },
      { sourceId: "event.kyurushite.schedule", tokyoDate: "2026-10-17" },
      { sourceId: "event.chumtoto.schedule", tokyoDate: "2026-10-17" },
      { sourceId: "event.sayostay.schedule", tokyoDate: "2026-10-17" },
      { sourceId: "event.arcana-project.calendar", tokyoDate: "2026-10-17" },
      { sourceId: "event.pupa.schedule", tokyoDate: "2026-10-17" },
      { sourceId: "ticket.shochiku.schedule", tokyoDate: "2026-10-17" },
      {
        sourceId: "ticket.takarazuka-friends.schedule-pdf",
        tokyoDate: "2026-10-17",
      },
      { sourceId: "ticket.vpass.takarazuka-east", tokyoDate: "2026-10-17" },
      { sourceId: "ticket.vpass.takarazuka-west", tokyoDate: "2026-10-17" },
    ]);
  });
});
