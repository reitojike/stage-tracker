import { beforeEach, describe, expect, it, vi } from "vitest";
import { getOfficialSource } from "../source-registry";

const mocks = vi.hoisted(() => ({
  sources: vi.fn<() => unknown[]>(),
  load: vi.fn<
    (
      sourceIds: readonly string[],
      saturdayTokyoDate: string,
    ) => Promise<ReadonlyMap<string, unknown>>
  >(),
}));

vi.mock("../privileged/saturday-run-outcomes", () => ({
  loadSaturdayRunOutcomes: (sourceIds: readonly string[], date: string) =>
    mocks.load(sourceIds, date),
}));
vi.mock("../source-registry", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listScheduledShadowSources: () => mocks.sources(),
}));

const { resolveScheduledSourcesWithWeeklyRetry } =
  await import("./resolve-weekly-retry");

const kabuki = getOfficialSource("event.kabuki-bito.schedule");
const shochiku = getOfficialSource("ticket.shochiku.schedule");
if (kabuki === null || shochiku === null)
  throw new Error("test source missing");
const weeklyEvent = { ...kabuki, fetchCadenceHint: "weekly" as const };
const weeklyTicket = { ...shochiku, fetchCadenceHint: "weekly" as const };

describe("weekly next-day retry resolution step (Issue #1136)", () => {
  beforeEach(() => {
    mocks.sources.mockReset();
    mocks.load.mockReset();
    mocks.sources.mockReturnValue([weeklyTicket, weeklyEvent]);
  });

  it("reads the Saturday runs and adds only the transient failure as a retry", async () => {
    mocks.load.mockResolvedValue(
      new Map([
        [
          weeklyEvent.id,
          { status: "failed", failureClassification: "provider_unavailable" },
        ],
        [
          weeklyTicket.id,
          { status: "failed", failureClassification: "validation" },
        ],
      ]),
    );
    await expect(
      resolveScheduledSourcesWithWeeklyRetry("2026-10-17T22:00:00.000Z"),
    ).resolves.toEqual([
      { sourceId: weeklyEvent.id, tokyoDate: "2026-10-18", retry: true },
    ]);
    expect(mocks.load).toHaveBeenCalledWith(
      [weeklyTicket.id, weeklyEvent.id],
      "2026-10-17",
    );
  });

  it("does not read runs when the clock is not the Tokyo Sunday slot", async () => {
    await expect(
      resolveScheduledSourcesWithWeeklyRetry("2026-10-18T22:00:00.000Z"),
    ).resolves.toEqual([]);
    expect(mocks.load).not.toHaveBeenCalled();
  });

  it("propagates a failed read so the Workflow keeps only the normal slots", async () => {
    mocks.load.mockRejectedValue(new Error("unavailable"));
    await expect(
      resolveScheduledSourcesWithWeeklyRetry("2026-10-17T22:00:00.000Z"),
    ).rejects.toThrow("unavailable");
  });
});
