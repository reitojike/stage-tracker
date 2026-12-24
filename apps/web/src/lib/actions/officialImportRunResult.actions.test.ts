import { beforeEach, describe, expect, it, vi } from "vitest";

const USER_ID = "22222222-2222-4222-8222-222222222222";
const RUN_ID = "11111111-1111-4111-8111-111111111111";

const mockGetUser = vi.fn();
const mockIsCreator = vi.fn<(...args: unknown[]) => Promise<boolean>>();
const mockLoad = vi.fn();
const supabaseStub = { auth: { getUser: mockGetUser } };

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(async () => supabaseStub),
}));
vi.mock("@/lib/data/creator-capability", () => ({
  isDesignatedCatalogCreator: (...args: unknown[]) => mockIsCreator(...args),
}));
vi.mock("@/lib/data/reads/official-import-run-result", () => ({
  loadLatestOfficialImportRunResult: (...args: unknown[]) => {
    const result: unknown = mockLoad(...args);
    return result;
  },
}));

const { checkOfficialImportRunResultAction, checkTrialRunResultAction } =
  await import("./officialImportRunResult.actions.js");

describe("checkOfficialImportRunResultAction", () => {
  beforeEach(() => {
    mockGetUser.mockReset();
    mockIsCreator.mockReset();
    mockLoad.mockReset();
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID } } });
    mockIsCreator.mockResolvedValue(true);
  });

  it("returns the latest run of a manual-run source for a creator", async () => {
    const run = {
      sourceId: "event.takarazuka.revue",
      runId: RUN_ID,
      startedAt: "2026-12-14T01:00:00Z",
      finishedAt: null,
      status: "running",
    };
    mockLoad.mockResolvedValue({ ok: true, value: run });

    const result = await checkOfficialImportRunResultAction({
      sourceId: "event.takarazuka.revue",
    });

    expect(result?.data).toEqual({ run });
    expect(mockLoad).toHaveBeenCalledExactlyOnceWith(
      supabaseStub,
      "event.takarazuka.revue",
    );
  });

  it.each([
    "event.meme-tokyo.calendar",
    "event.arcana-project.calendar",
    "event.sayostay.schedule",
    "event.cynhn.calendar",
    "event.pupa.schedule",
    "event.kyurushite.schedule",
    "event.chumtoto.schedule",
    "ticket.takarazuka-friends.schedule-pdf",
    "ticket.vpass.takarazuka-east",
    "ticket.vpass.takarazuka-west",
  ] as const)("accepts the manual import source %s", async (sourceId) => {
    mockLoad.mockResolvedValue({ ok: true, value: null });

    const result = await checkOfficialImportRunResultAction({ sourceId });

    expect(result?.data).toEqual({ run: null });
    expect(mockLoad).toHaveBeenCalledExactlyOnceWith(supabaseStub, sourceId);
  });

  it.each([
    "ticket.vpass.takarazuka-east",
    "ticket.vpass.takarazuka-west",
  ] as const)(
    "keeps results of %s creator-only through both the regular and the trial action",
    async (sourceId) => {
      // Vpass moved to the regular manual import (2026-12-24); the regular
      // action is creator-only for it like every other manual source.
      mockIsCreator.mockResolvedValueOnce(false);
      expect(
        (await checkOfficialImportRunResultAction({ sourceId }))?.serverError,
      ).toMatchObject({ kind: "permission-denied" });
      mockIsCreator.mockResolvedValueOnce(false);
      expect(
        (await checkTrialRunResultAction({ sourceId }))?.serverError,
      ).toMatchObject({ kind: "permission-denied" });
      expect(mockLoad).not.toHaveBeenCalled();
      mockLoad.mockResolvedValue({ ok: true, value: null });
      expect((await checkTrialRunResultAction({ sourceId }))?.data).toEqual({
        run: null,
      });
      expect(mockLoad).toHaveBeenCalledExactlyOnceWith(supabaseStub, sourceId);
    },
  );
  it("does not read runs for a non-creator", async () => {
    mockIsCreator.mockResolvedValue(false);

    const result = await checkOfficialImportRunResultAction({
      sourceId: "event.kabuki-bito.schedule",
    });

    expect(result?.data).toBeUndefined();
    expect(result?.serverError).toMatchObject({ kind: "permission-denied" });
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it("rejects a source without a manual run button", async () => {
    // Client input is untrusted at runtime; method bivariance lets the test
    // send a source ID that the static input type would reject.
    const untrustedClient: {
      check(input: {
        sourceId: string;
      }): ReturnType<typeof checkOfficialImportRunResultAction>;
    } = { check: checkOfficialImportRunResultAction };
    const result = await untrustedClient.check({
      sourceId: "ticket.vpass.friends",
    });

    expect(result?.validationErrors).toBeDefined();
    expect(mockLoad).not.toHaveBeenCalled();
  });

  it("does not turn a read failure into an empty history", async () => {
    mockLoad.mockResolvedValue({ ok: false, error: { kind: "failure" } });

    const result = await checkOfficialImportRunResultAction({
      sourceId: "ticket.shochiku.schedule",
    });

    expect(result?.data).toBeUndefined();
    expect(result?.serverError).toMatchObject({ kind: "failure" });
  });
});
