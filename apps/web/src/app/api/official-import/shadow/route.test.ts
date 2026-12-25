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
  officialImportShadowWorkflow: vi.fn(),
}));
// Ids the registry lookup reports as policy-held. No registered source is on
// hold since Vpass cleared its gate, so a test marks one held explicitly.
const heldSourceIds = vi.hoisted(() => new Set<string>());
vi.mock(
  "@/workflows/official-import/source-registry",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@/workflows/official-import/source-registry")
      >();
    return {
      ...actual,
      getOfficialSource: (id: string) => {
        const source = actual.getOfficialSource(id);
        return source !== null && heldSourceIds.has(id)
          ? {
              ...source,
              enabled: false,
              scheduledEnabled: false,
              policyState: "hold" as const,
            }
          : source;
      },
    };
  },
);

const { POST } = await import("./route");

function request(body: unknown): Request {
  return new Request("https://stage-tracker.com/api/official-import/shadow", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/official-import/shadow", () => {
  beforeEach(() => {
    mockStart.mockReset();
    mockCreateSupabaseServerClient.mockReset();
    mockIsDesignatedCatalogCreator.mockReset();
    heldSourceIds.clear();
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

  it("starts an allowlisted source as a controlled shadow workflow", async () => {
    const response = await POST(
      request({ sourceId: "event.kabuki-bito.schedule" }),
    );

    expect(response.status).toBe(202);
    await expect(response.json()).resolves.toEqual({
      workflowRunId: "wrun_test",
      sourceId: "event.kabuki-bito.schedule",
      mode: "shadow",
    });
    expect(mockStart).toHaveBeenCalledOnce();
  });

  it("allows the Takarazuka general-sale source only through the creator-gated shadow route", async () => {
    mockIsDesignatedCatalogCreator.mockResolvedValueOnce(false);
    const denied = await POST(
      request({ sourceId: "ticket.takarazuka.revue-general-sale" }),
    );
    expect(denied.status).toBe(403);
    expect(mockStart).not.toHaveBeenCalled();

    const response = await POST(
      request({ sourceId: "ticket.takarazuka.revue-general-sale" }),
    );

    expect(response.status).toBe(202);
    expect(mockStart).toHaveBeenCalledOnce();
  });

  it("rejects arbitrary URL input before auth or workflow start", async () => {
    const response = await POST(
      request({
        sourceId: "event.kabuki-bito.schedule",
        url: "https://attacker.example/source",
      }),
    );

    expect(response.status).toBe(400);
    expect(mockCreateSupabaseServerClient).not.toHaveBeenCalled();
    expect(mockStart).not.toHaveBeenCalled();
  });

  it("rejects a policy-held source", async () => {
    heldSourceIds.add("ticket.vpass.takarazuka-east");
    const response = await POST(
      request({ sourceId: "ticket.vpass.takarazuka-east" }),
    );

    expect(response.status).toBe(404);
    expect(mockCreateSupabaseServerClient).not.toHaveBeenCalled();
    expect(mockStart).not.toHaveBeenCalled();
  });

  it.each(["ticket.vpass.takarazuka-east", "ticket.vpass.takarazuka-west"])(
    "starts the enabled Vpass source %s only for a designated catalog creator",
    async (sourceId) => {
      mockIsDesignatedCatalogCreator.mockResolvedValueOnce(false);
      expect((await POST(request({ sourceId }))).status).toBe(403);
      expect(mockStart).not.toHaveBeenCalled();

      const response = await POST(request({ sourceId }));
      expect(response.status).toBe(202);
      await expect(response.json()).resolves.toEqual({
        workflowRunId: "wrun_test",
        sourceId,
        mode: "shadow",
      });
      expect(mockStart).toHaveBeenCalledWith(expect.any(Function), [sourceId]);
    },
  );

  it("requires a designated catalog creator", async () => {
    mockIsDesignatedCatalogCreator.mockResolvedValue(false);

    const response = await POST(
      request({ sourceId: "event.kabuki-bito.schedule" }),
    );

    expect(response.status).toBe(403);
    expect(mockStart).not.toHaveBeenCalled();
  });
});
