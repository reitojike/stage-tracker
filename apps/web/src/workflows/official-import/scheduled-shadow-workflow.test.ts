import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  run: vi.fn<
    (...args: unknown[]) => Promise<{ status: "completed" | "failed" }>
  >(),
  resolve:
    vi.fn<
      (
        clock: string,
      ) => Promise<{ sourceId: string; tokyoDate: string; retry?: true }[]>
    >(),
}));

vi.mock("./steps/run-shadow-source", () => ({
  runOfficialImportShadowSource: (...args: unknown[]) => mocks.run(...args),
}));
vi.mock("./steps/resolve-weekly-retry", () => ({
  resolveScheduledSourcesWithWeeklyRetry: (clock: string) =>
    mocks.resolve(clock),
}));

const { officialImportScheduledShadowWorkflow } =
  await import("./scheduled-shadow-workflow");

const sources = [
  { sourceId: "event.kabuki-bito.schedule", tokyoDate: "2026-09-27" },
  { sourceId: "ticket.shochiku.schedule", tokyoDate: "2026-09-27" },
] as const;

describe("scheduled official import Workflow", () => {
  beforeEach(() => {
    mocks.run.mockReset();
    mocks.run.mockResolvedValue({ status: "completed" });
    mocks.resolve.mockReset();
  });

  it("waits for Event acquisition before starting Ticket acquisition", async () => {
    let finishEvent: ((result: { status: "completed" }) => void) | undefined;
    mocks.run.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishEvent = resolve;
        }),
    );

    const execution = officialImportScheduledShadowWorkflow(sources);
    expect(mocks.run).toHaveBeenCalledTimes(1);
    expect(mocks.run).toHaveBeenNthCalledWith(
      1,
      "event.kabuki-bito.schedule",
      "2026-09-27",
    );
    finishEvent?.({ status: "completed" });
    await execution;
    expect(mocks.run).toHaveBeenNthCalledWith(
      2,
      "ticket.shochiku.schedule",
      "2026-09-27",
    );
  });

  it("still attempts Ticket acquisition after an Event failure", async () => {
    mocks.run.mockResolvedValueOnce({ status: "failed" });
    await expect(
      officialImportScheduledShadowWorkflow(sources),
    ).rejects.toThrow("One or more scheduled official imports failed");
    expect(mocks.run).toHaveBeenCalledTimes(2);
  });

  describe("weekly next-day retry (Issue #1136)", () => {
    it("runs the slots resolved with the retry, the retry under its own flag", async () => {
      mocks.resolve.mockResolvedValue([
        {
          sourceId: "event.kabuki-bito.schedule",
          tokyoDate: "2026-10-18",
          retry: true,
        },
        { sourceId: "ticket.shochiku.schedule", tokyoDate: "2026-10-18" },
      ]);
      await officialImportScheduledShadowWorkflow(
        [{ sourceId: "ticket.shochiku.schedule", tokyoDate: "2026-10-18" }],
        { clock: "2026-10-17T22:00:00.000Z" },
      );
      expect(mocks.resolve).toHaveBeenCalledWith("2026-10-17T22:00:00.000Z");
      expect(mocks.run.mock.calls).toEqual([
        ["event.kabuki-bito.schedule", "2026-10-18", true],
        ["ticket.shochiku.schedule", "2026-10-18"],
      ]);
    });

    it("keeps the normally due sources when the retry check fails", async () => {
      mocks.resolve.mockRejectedValue(new Error("read failed"));
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        await officialImportScheduledShadowWorkflow(
          [{ sourceId: "ticket.shochiku.schedule", tokyoDate: "2026-10-18" }],
          { clock: "2026-10-17T22:00:00.000Z" },
        );
        expect(log).toHaveBeenCalledOnce();
      } finally {
        log.mockRestore();
      }
      expect(mocks.run.mock.calls).toEqual([
        ["ticket.shochiku.schedule", "2026-10-18"],
      ]);
    });

    it("does not check the retry without the Cron request for it", async () => {
      await officialImportScheduledShadowWorkflow(sources);
      expect(mocks.resolve).not.toHaveBeenCalled();
    });
  });
});
