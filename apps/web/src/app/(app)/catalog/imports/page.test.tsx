import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import OfficialImportReviewPage from "./page";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const mockGetUser = vi.fn();
const mockIsCreator = vi.fn();
const mockLoadQueue = vi.fn();
const mockLoadHeldPages = vi.fn();
const mockLoadTicketHeldPages = vi.fn();
const mockLoadLatestTicketRun = vi.fn();
const mockLoadRunResult = vi.fn();

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: vi.fn(async () => ({
    auth: { getUser: mockGetUser },
  })),
}));

vi.mock("@/lib/data/creator-capability", () => ({
  isDesignatedCatalogCreator: (...args: unknown[]) => {
    const result: unknown = mockIsCreator(...args);
    return result;
  },
}));

vi.mock("@/lib/actions/officialImportApply.actions", () => ({
  startOfficialImportApplyAction: vi.fn(),
  checkOfficialImportApplyResultAction: vi.fn(),
}));
vi.mock("@/lib/actions/officialImportRunResult.actions", () => ({
  checkOfficialImportRunResultAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("./_lib/run-result-loader", () => ({
  loadLatestOfficialImportRunResult: (...args: unknown[]) => {
    const result: unknown = mockLoadRunResult(...args);
    return result;
  },
}));
vi.mock("@/workflows/official-import/apply-workflow", () => ({
  officialImportApplyWorkflow: vi.fn(),
}));

vi.mock("./_lib/review-loader", () => ({
  loadOfficialImportReviewQueue: (...args: unknown[]) => {
    const result: unknown = mockLoadQueue(...args);
    return result;
  },
}));
vi.mock("./_lib/held-page-loader", () => ({
  loadLatestKabukiHeldPageReport: (...args: unknown[]) => {
    const result: unknown = mockLoadHeldPages(...args);
    return result;
  },
  loadLatestShochikuTicketHeldPageReport: (...args: unknown[]) => {
    const result: unknown = mockLoadTicketHeldPages(...args);
    return result;
  },
  loadLatestShochikuTicketRun: (...args: unknown[]) => {
    const result: unknown = mockLoadLatestTicketRun(...args);
    return result;
  },
}));

describe("OfficialImportReviewPage", () => {
  beforeEach(() => {
    mockGetUser.mockReset();
    mockIsCreator.mockReset();
    mockLoadQueue.mockReset();
    mockLoadHeldPages.mockReset();
    mockLoadTicketHeldPages.mockReset();
    mockLoadLatestTicketRun.mockReset();
    mockLoadRunResult.mockReset();
  });

  it("does not read or render the queue for a non-creator", async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID } } });
    mockIsCreator.mockResolvedValue(false);

    render(await OfficialImportReviewPage());

    expect(
      screen.getByText("公式情報を確認する権限がありません"),
    ).toBeInTheDocument();
    expect(mockLoadQueue).not.toHaveBeenCalled();
    expect(mockLoadHeldPages).not.toHaveBeenCalled();
    expect(mockLoadTicketHeldPages).not.toHaveBeenCalled();
    expect(mockLoadLatestTicketRun).not.toHaveBeenCalled();
    expect(mockLoadRunResult).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: "歌舞伎を手動取得" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "チケット販売情報を手動取得" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "宝塚の公演情報を手動取得" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "宝塚のチケット販売情報を手動取得",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "MEME TOKYO.の公演情報を手動取得",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "ARCANA PROJECTの公演情報を手動取得",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "さよならステイチューンの公演情報を手動取得",
      }),
    ).not.toBeInTheDocument();
  });

  it("renders the creator queue through the ordinary authenticated client", async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID } } });
    mockIsCreator.mockResolvedValue(true);
    mockLoadQueue.mockResolvedValue({ ok: true, value: [] });
    mockLoadHeldPages.mockResolvedValue({ ok: true, value: null });
    mockLoadTicketHeldPages.mockResolvedValue({ ok: true, value: null });
    mockLoadLatestTicketRun.mockResolvedValue({ ok: true, value: null });
    mockLoadRunResult.mockResolvedValue({ ok: true, value: null });

    render(await OfficialImportReviewPage());

    expect(
      screen.getByRole("heading", { name: "公式情報の確認" }),
    ).toBeInTheDocument();
    expect(screen.getByText("確認待ちの候補はありません")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "歌舞伎を手動取得" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "チケット販売情報を手動取得" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "宝塚の公演情報を手動取得" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "宝塚のチケット販売情報を手動取得" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "MEME TOKYO.の公演情報を手動取得" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "ARCANA PROJECTの公演情報を手動取得",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "さよならステイチューンの公演情報を手動取得",
      }),
    ).toBeInTheDocument();
    expect(mockLoadQueue).toHaveBeenCalledTimes(1);
    expect(mockLoadHeldPages).toHaveBeenCalledTimes(1);
    expect(mockLoadTicketHeldPages).toHaveBeenCalledTimes(1);
    expect(mockLoadLatestTicketRun).toHaveBeenCalledTimes(1);
    expect(
      mockLoadRunResult.mock.calls.map((call: unknown[]) => call[1]),
    ).toEqual([
      "event.kabuki-bito.schedule",
      "ticket.shochiku.schedule",
      "event.takarazuka.revue",
      "ticket.takarazuka.revue-general-sale",
      "event.meme-tokyo.calendar",
      "event.arcana-project.calendar",
      "event.sayostay.schedule",
    ]);
    expect(screen.getAllByText("まだ実行の記録はありません。")).toHaveLength(7);
  });

  it("shows each source's latest run result, keeping read failures per source", async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID } } });
    mockIsCreator.mockResolvedValue(true);
    mockLoadQueue.mockResolvedValue({ ok: true, value: [] });
    mockLoadHeldPages.mockResolvedValue({ ok: true, value: null });
    mockLoadTicketHeldPages.mockResolvedValue({ ok: true, value: null });
    mockLoadLatestTicketRun.mockResolvedValue({ ok: true, value: null });
    mockLoadRunResult.mockImplementation(
      async (_client: unknown, sourceId: string) =>
        sourceId === "ticket.shochiku.schedule"
          ? { ok: false, error: { kind: "failure" } }
          : {
              ok: true,
              value: {
                sourceId,
                runId: "22222222-2222-4222-8222-222222222222",
                startedAt: "2026-12-14T01:00:00Z",
                finishedAt: "2026-12-14T01:05:00Z",
                status: "completed",
                candidateCount: 0,
                heldPageCount: 0,
              },
            },
    );

    render(await OfficialImportReviewPage());

    expect(
      screen.getAllByText("完了しました。新しい候補はありません（変更なし）。"),
    ).toHaveLength(6);
    expect(
      screen.getByText("直近の実行結果を読み込めませんでした。"),
    ).toBeInTheDocument();
  });

  it("requires authentication", async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });

    render(await OfficialImportReviewPage());

    expect(screen.getByText("サインインが必要です")).toBeInTheDocument();
    expect(mockIsCreator).not.toHaveBeenCalled();
  });
});
