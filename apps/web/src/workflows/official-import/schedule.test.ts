import { describe, expect, it } from "vitest";
import {
  dueScheduledSourceSlots,
  weeklyRetryLookup,
  type SaturdayRunOutcome,
} from "./schedule";
import {
  deriveOfficialImportScheduledRetryRunId,
  deriveOfficialImportScheduledRunId,
} from "./run-identity";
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

describe("weekly next-day retry (Issue #1136)", () => {
  const weeklyTicket = { ...ticket, fetchCadenceHint: "weekly" as const };
  // Friday 22:00 UTC = Saturday 07:00 JST; Saturday 22:00 UTC = Sunday 07:00 JST.
  const SATURDAY_SLOT = new Date("2026-10-16T22:00:00.000Z");
  const SUNDAY_SLOT = new Date("2026-10-17T22:00:00.000Z");
  const MONDAY_SLOT = new Date("2026-10-18T22:00:00.000Z");
  const failed = (
    failureClassification: SaturdayRunOutcome["failureClassification"],
  ): SaturdayRunOutcome => ({ status: "failed", failureClassification });

  it("asks for the Saturday outcome of weekly sources only on the Tokyo Sunday slot", () => {
    expect(weeklyRetryLookup([daily, weekly], SUNDAY_SLOT)).toEqual({
      saturdayTokyoDate: "2026-10-17",
      sourceIds: [weekly.id],
    });
    expect(weeklyRetryLookup([daily, weekly], SATURDAY_SLOT)).toBeNull();
    expect(weeklyRetryLookup([daily, weekly], MONDAY_SLOT)).toBeNull();
    expect(weeklyRetryLookup([daily], SUNDAY_SLOT)).toBeNull();
    expect(() => weeklyRetryLookup([weekly], new Date("invalid"))).toThrow();
  });

  it.each(["source_fetch", "provider_unavailable"] as const)(
    "retries a weekly source once on Sunday after a transient %s failure",
    (classification) => {
      expect(
        dueScheduledSourceSlots(
          [daily, weekly],
          SUNDAY_SLOT,
          new Map([[weekly.id, failed(classification)]]),
        ),
      ).toEqual([
        { source: daily, tokyoDate: "2026-10-18" },
        { source: weekly, tokyoDate: "2026-10-18", retry: true },
      ]);
    },
  );

  it.each(["source_parse", "validation", "unexpected"] as const)(
    "does not retry a structural or unexpected %s failure",
    (classification) => {
      expect(
        dueScheduledSourceSlots(
          [weekly],
          SUNDAY_SLOT,
          new Map([[weekly.id, failed(classification)]]),
        ),
      ).toEqual([]);
    },
  );

  it("does not retry a completed, still running, or missing Saturday run", () => {
    expect(
      dueScheduledSourceSlots(
        [weekly, weeklyTicket],
        SUNDAY_SLOT,
        new Map<string, SaturdayRunOutcome>([
          [weekly.id, { status: "completed", failureClassification: null }],
          [weeklyTicket.id, { status: "running", failureClassification: null }],
        ]),
      ),
    ).toEqual([]);
    expect(dueScheduledSourceSlots([weekly], SUNDAY_SLOT)).toEqual([]);
  });

  it("never extends the retry to a daily source", () => {
    expect(
      dueScheduledSourceSlots(
        [daily],
        SUNDAY_SLOT,
        new Map([[daily.id, failed("source_fetch")]]),
      ),
    ).toEqual([{ source: daily, tokyoDate: "2026-10-18" }]);
  });

  it("retries only on Sunday, so a failed retry is not retried on Monday or later", () => {
    const outcomes = new Map([[weekly.id, failed("source_fetch")]]);
    for (const clock of [
      MONDAY_SLOT,
      new Date("2026-10-19T22:00:00.000Z"),
      new Date("2026-10-22T22:00:00.000Z"),
    ]) {
      expect(dueScheduledSourceSlots([weekly], clock, outcomes)).toEqual([]);
    }
    // Saturday itself is the normal slot, never a retry.
    expect(dueScheduledSourceSlots([weekly], SATURDAY_SLOT, outcomes)).toEqual([
      { source: weekly, tokyoDate: "2026-10-17" },
    ]);
  });

  it("keeps Event retries before Ticket retries and normal Ticket slots", () => {
    expect(
      dueScheduledSourceSlots(
        [
          weeklyTicket,
          { ...ticket, id: "ticket.daily", fetchCadenceHint: "daily" as const },
          weekly,
        ],
        SUNDAY_SLOT,
        new Map([
          [weekly.id, failed("source_fetch")],
          [weeklyTicket.id, failed("provider_unavailable")],
        ]),
      ).map(({ source, retry }) => ({ sourceId: source.id, retry })),
    ).toEqual([
      { sourceId: weekly.id, retry: true },
      { sourceId: weeklyTicket.id, retry: true },
      { sourceId: "ticket.daily", retry: undefined },
    ]);
  });

  it("gives the retry its own identity, stable across duplicate Sunday deliveries", () => {
    const retryIds = (clock: string) =>
      dueScheduledSourceSlots(
        [weekly],
        new Date(clock),
        new Map([[weekly.id, failed("source_fetch")]]),
      ).map(({ source, tokyoDate }) =>
        deriveOfficialImportScheduledRetryRunId(source.id, tokyoDate),
      );
    const first = retryIds("2026-10-17T22:00:00.000Z");
    expect(first).toHaveLength(1);
    expect(retryIds("2026-10-17T22:10:00.000Z")).toEqual(first);
    expect(first).not.toContain(
      deriveOfficialImportScheduledRunId(weekly.id, "2026-10-17"),
    );
    expect(first).not.toContain(
      deriveOfficialImportScheduledRunId(weekly.id, "2026-10-18"),
    );
  });
});
