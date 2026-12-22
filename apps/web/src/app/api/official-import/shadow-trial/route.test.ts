import { beforeEach, describe, expect, it, vi } from "vitest";

const mockStart = vi.fn<(...args: unknown[]) => Promise<{ runId: string }>>();
const mockCreateSupabaseServerClient = vi.fn<() => Promise<unknown>>();
const mockIsDesignatedCatalogCreator =
  vi.fn<(...args: unknown[]) => Promise<boolean>>();

vi.mock("workflow/api", () => ({
  start: (...args: unknown[]) => mockStart(...args),
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: () => mockCreateSupabaseServerClient(),
}));
vi.mock("@/lib/data/creator-capability", () => ({
  isDesignatedCatalogCreator: (...args: unknown[]) =>
    mockIsDesignatedCatalogCreator(...args),
}));
vi.mock("@/workflows/official-import/shadow-workflow", () => ({
  trialShadowWorkflow: vi.fn(),
}));

const { POST } = await import("./route");

function request(body: unknown): Request {
  return new Request(
    "https://stage-tracker.com/api/official-import/shadow-trial",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  );
}

describe("POST /api/official-import/shadow-trial", () => {
  beforeEach(() => {
    mockStart.mockReset();
    mockCreateSupabaseServerClient.mockReset();
    mockIsDesignatedCatalogCreator.mockReset();
    mockStart.mockResolvedValue({ runId: "wrun_test" });
    mockCreateSupabaseServerClient.mockResolvedValue({
      auth: {
        getUser: vi.fn(async () => ({
          data: { user: { id: "00000000-0000-4000-8000-000000000001" } },
          error: null,
        })),
      },
    });
    mockIsDesignatedCatalogCreator.mockResolvedValue(true);
  });

  const sourceId = "ticket.vpass.takarazuka-east";
  const westSourceId = "ticket.vpass.takarazuka-west";
  it.each(["event.kabuki-bito.schedule", "unknown"])(
    "rejects %s before auth",
    async (id) => {
      expect((await POST(request({ sourceId: id }))).status).toBe(404);
      expect(mockCreateSupabaseServerClient).not.toHaveBeenCalled();
      expect(mockStart).not.toHaveBeenCalled();
    },
  );
  it("only starts the east trial for a signed-in designated creator", async () => {
    mockCreateSupabaseServerClient.mockResolvedValueOnce({
      auth: { getUser: async () => ({ data: { user: null }, error: null }) },
    });
    expect((await POST(request({ sourceId }))).status).toBe(401);
    mockIsDesignatedCatalogCreator.mockResolvedValueOnce(false);
    expect((await POST(request({ sourceId }))).status).toBe(403);
    expect(mockStart).not.toHaveBeenCalled();
    expect((await POST(request({ sourceId }))).status).toBe(202);
    expect(mockStart).toHaveBeenCalledWith(expect.any(Function), [sourceId]);
  });
  it("starts the west trial the same way as the east trial", async () => {
    mockCreateSupabaseServerClient.mockResolvedValueOnce({
      auth: { getUser: async () => ({ data: { user: null }, error: null }) },
    });
    expect((await POST(request({ sourceId: westSourceId }))).status).toBe(401);
    mockIsDesignatedCatalogCreator.mockResolvedValueOnce(false);
    expect((await POST(request({ sourceId: westSourceId }))).status).toBe(403);
    expect(mockStart).not.toHaveBeenCalled();
    expect((await POST(request({ sourceId: westSourceId }))).status).toBe(202);
    expect(mockStart).toHaveBeenCalledWith(expect.any(Function), [
      westSourceId,
    ]);
  });
  it("keeps the trial and enabled resolvers separate", async () => {
    const { requireTrialShadowSource } =
      await import("@/workflows/official-import/trial-source");
    const { requireEnabledShadowSource } =
      await import("@/workflows/official-import/source-registry");
    expect(requireTrialShadowSource(sourceId)).toMatchObject({
      enabled: false,
      policyState: "hold",
      scheduledEnabled: false,
    });
    expect(() => requireEnabledShadowSource(sourceId)).toThrow();
    expect(requireTrialShadowSource(westSourceId)).toMatchObject({
      enabled: false,
      policyState: "hold",
      scheduledEnabled: false,
    });
    expect(() => requireEnabledShadowSource(westSourceId)).toThrow();
    expect(() =>
      requireTrialShadowSource("event.kabuki-bito.schedule"),
    ).toThrow();
  });
});
