import { beforeEach, describe, expect, it, vi } from "vitest";
import { PERSONAL_SCHEDULE_CREATION_REJECTED_JA } from "./schedule-creation-stopped";

const USER = "44444444-4444-4444-8444-444444444444";
const ENTRY = "22222222-2222-4222-8222-222222222222";
const stub = { auth: { getUser: vi.fn() }, rpc: vi.fn(), from: vi.fn() };
const mocks = vi.hoisted(() => ({
  insert: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  redirect: vi.fn(),
  revalidate: vi.fn<(...args: unknown[]) => void>(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => stub,
}));
vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => mocks.revalidate(...args),
}));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("./schedule-entry-write", () => ({
  insertPersonalScheduleEntry: mocks.insert,
  updatePersonalScheduleEntry: mocks.update,
  deletePersonalScheduleEntry: mocks.remove,
}));
const actions = await import("./schedule-entry-actions");

const validInput = {
  title: "旅行",
  blocking: true,
  temporalMode: "all-day" as const,
  allDayStartsOn: "2026-03-05",
  allDayEndsOn: "2026-03-05",
};

beforeEach(() => {
  vi.clearAllMocks();
  stub.auth.getUser.mockResolvedValue({
    data: { user: { id: USER } },
    error: null,
  });
});

describe("personal schedule entry Server Actions (Issue #1036)", () => {
  it("rejects new entry creation without writing, revalidating or redirecting", async () => {
    const result = await actions.createScheduleEntryAction(validInput);
    expect(result?.serverError).toEqual({
      kind: "permission-denied",
      message: PERSONAL_SCHEDULE_CREATION_REJECTED_JA,
    });
    expect(result?.data).toBeUndefined();
    expect(mocks.insert).not.toHaveBeenCalled();
    expect(stub.from).not.toHaveBeenCalled();
    expect(stub.rpc).not.toHaveBeenCalled();
    expect(mocks.revalidate).not.toHaveBeenCalled();
    expect(mocks.redirect).not.toHaveBeenCalled();
  });

  it("still requires an authenticated caller before the stopped response", async () => {
    stub.auth.getUser.mockResolvedValue({ data: { user: null }, error: null });
    const result = await actions.createScheduleEntryAction(validInput);
    expect(result?.serverError).toMatchObject({ kind: "unauthenticated" });
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("keeps deleting an existing entry", async () => {
    await actions.deleteScheduleEntryAction({ entryId: ENTRY });
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith(stub, ENTRY);
    expect(mocks.revalidate).toHaveBeenCalled();
    expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith("/calendar");
  });

  it("keeps editing an existing entry", async () => {
    await actions.updateScheduleEntryAction({ ...validInput, entryId: ENTRY });
    expect(mocks.update).toHaveBeenCalledOnce();
    expect(mocks.update.mock.calls[0]?.[1]).toBe(ENTRY);
    expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith("/calendar");
  });
});
