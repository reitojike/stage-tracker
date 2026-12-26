import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import OfficialImportReviewPage from "./page";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const mockGetUser = vi.fn();
const mockIsCreator = vi.fn();
const mockLoadQueue = vi.fn();
const mockLoadHeldPages = vi.fn();
const mockLoadTicketHeldPages = vi.fn();
const mockLoadLatestTicketRun = vi.fn();
const mockLoadRunResult =
  vi.fn<
    (
      client: unknown,
      sourceId: string,
    ) => Promise<{ ok: true; value: unknown } | { ok: false; error: unknown }>
  >();
const mockLoadRunResults = vi.fn();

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
  readOfficialImportApplyStatusAction: vi.fn(),
}));
vi.mock("@/lib/actions/officialImportRunResult.actions", () => ({
  checkOfficialImportRunResultAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));
// The page reads every source's latest run through one batched read; each
// source's result is still decided per source by `mockLoadRunResult`.
vi.mock("@/lib/data/reads/official-import-run-result", () => ({
  loadLatestOfficialImportRunResults: async (
    client: unknown,
    sourceIds: readonly string[],
  ) => {
    mockLoadRunResults(client, sourceIds);
    const entries = await Promise.all(
      sourceIds.map(async (sourceId) => {
        const result = await mockLoadRunResult(client, sourceId);
        return [
          sourceId,
          result.ok
            ? { kind: "loaded", run: result.value }
            : { kind: "unavailable" },
        ] as const;
      }),
    );
    return new Map(entries);
  },
}));
vi.mock("@/workflows/official-import/apply-workflow", () => ({
  officialImportApplyWorkflow: vi.fn(),
}));

vi.mock("@/lib/data/reads/official-import-review", () => ({
  loadOfficialImportReviewQueue: (...args: unknown[]) => {
    const result: unknown = mockLoadQueue(...args);
    return result;
  },
}));
vi.mock("@/lib/data/reads/official-import-held-pages", () => ({
  loadLatestTakarazukaHeldPageReport: async () => ({
    ok: true,
    value: {
      runId: "run",
      startedAt: "2026-12-19T00:00:00Z",
      pages: [
        {
          canonicalUrl:
            "https://kageki.hankyu.co.jp/sp/revue/2027/undated/index.html",
          officialExternalId: "2027:undated",
          title: "未定公演",
          startsOn: null,
          endsOn: null,
          reasonCode: "source_parse",
        },
      ],
    },
  }),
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

const reviewCandidate = {
  id: "33333333-3333-4333-8333-333333333333",
  kind: "event",
  sourceId: "event.takarazuka.revue",
  canonicalUrl: "https://example.test/revue",
  observedAt: "2026-12-14T01:00:00.000Z",
  officialExternalId: null,
  recoveryReviewRequired: false,
  recoveryHoldRunId: null,
  reviewStatus: "pending",
  applyStatus: "not_started",
  applyFailureClassification: null,
  runId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  applyLeaseExpiresAt: null,
  proposal: {
    kind: "event",
    sourceKey: "takarazuka:review",
    title: "レビュー対象公演",
    venue: null,
    memo: null,
    sourceUrl: null,
    startsOn: "2027-02-06",
    endsOn: "2027-03-15",
    occurrences: [],
    genre: "takarazuka",
    groups: [],
  },
  currentEvent: null,
  currentTicketOpportunity: null,
  plan: {
    action: "create",
    hasChanges: true,
    changes: ["新しいイベントを作成"],
  },
  evidence: {},
  match: {
    deterministicStatus: "unmatched",
    semanticStatus: "not_used",
    jev: null,
  },
  blockedReason: null,
};

describe("OfficialImportReviewPage", () => {
  beforeEach(() => {
    mockGetUser.mockReset();
    mockIsCreator.mockReset();
    mockLoadQueue.mockReset();
    mockLoadHeldPages.mockReset();
    mockLoadTicketHeldPages.mockReset();
    mockLoadLatestTicketRun.mockReset();
    mockLoadRunResult.mockReset();
    mockLoadRunResults.mockReset();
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
    expect(mockLoadRunResults).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: "歌舞伎 公演情報をいま取得" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "歌舞伎 チケット販売情報をいま取得",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "宝塚 公演情報をいま取得" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "宝塚 チケット販売情報をいま取得",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "宝塚友の会 公演スケジュールPDFをいま取得",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "ミームトーキョーをいま取得",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "ARCANA PROJECTをいま取得",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "さよならステイチューンをいま取得",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "CYNHNをいま取得",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "ピューパ!!をいま取得",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "きゅるりんってしてみてをいま取得",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: "ChumTotoをいま取得",
      }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Vpass 宝塚（東）をいま取得" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Vpass 宝塚（西）をいま取得" }),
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
    expect(screen.getByRole("link", { name: "マイページ" })).toHaveAttribute(
      "href",
      "/mypage",
    );
    const reviewTab = screen.getByRole("tab", { name: "確認待ち" });
    const sourcesTab = screen.getByRole("tab", { name: "取得の状況" });
    // An empty queue shows no count, and no run failed.
    expect(reviewTab).toHaveAttribute("aria-selected", "true");
    expect(sourcesTab).toHaveAttribute("aria-selected", "false");
    expect(screen.getByText("確認待ちの候補はありません")).toBeInTheDocument();
    // The manual fetches live on the 取得の状況 tab.
    expect(
      screen.queryByRole("button", { name: "歌舞伎 公演情報をいま取得" }),
    ).not.toBeInTheDocument();
    fireEvent.click(sourcesTab);
    expect(sourcesTab).toHaveAttribute("aria-selected", "true");
    expect(
      screen.getByText(
        "取得した内容は確認待ちの候補になります。自動で承認・反映はしません。",
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "歌舞伎 公演情報をいま取得" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "歌舞伎 チケット販売情報をいま取得" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "宝塚 公演情報をいま取得" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "宝塚 チケット販売情報をいま取得" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "宝塚友の会 公演スケジュールPDFをいま取得",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "ミームトーキョーをいま取得" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "ARCANA PROJECTをいま取得",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "さよならステイチューンをいま取得",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "CYNHNをいま取得",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "ピューパ!!をいま取得",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "きゅるりんってしてみてをいま取得",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "ChumTotoをいま取得",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Vpass 宝塚（東）をいま取得" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Vpass 宝塚（西）をいま取得" }),
    ).toBeInTheDocument();
    // The trial-only note no longer appears now that Vpass is enabled.
    expect(screen.queryByText(/試験取得のみ/u)).not.toBeInTheDocument();
    expect(mockLoadQueue).toHaveBeenCalledTimes(1);
    expect(mockLoadHeldPages).toHaveBeenCalledTimes(1);
    expect(mockLoadTicketHeldPages).toHaveBeenCalledTimes(1);
    expect(mockLoadLatestTicketRun).toHaveBeenCalledTimes(1);
    // One batched read covers every row, in screen order.
    expect(mockLoadRunResults).toHaveBeenCalledOnce();
    const rowSourceIds = [
      "event.takarazuka.revue",
      "ticket.takarazuka.revue-general-sale",
      "ticket.takarazuka-friends.schedule-pdf",
      "ticket.vpass.takarazuka-east",
      "ticket.vpass.takarazuka-west",
      "event.kabuki-bito.schedule",
      "ticket.shochiku.schedule",
      "event.meme-tokyo.calendar",
      "event.arcana-project.calendar",
      "event.sayostay.schedule",
      "event.cynhn.calendar",
      "event.pupa.schedule",
      "event.kyurushite.schedule",
      "event.chumtoto.schedule",
    ];
    expect(mockLoadRunResults.mock.calls[0]?.[1]).toEqual(rowSourceIds);
    expect(
      mockLoadRunResult.mock.calls.map((call: unknown[]) => call[1]),
    ).toEqual(rowSourceIds);
    // Rows keep the screen order the registry declares.
    expect(
      screen
        .getAllByRole("region")
        .map((region) => region.getAttribute("aria-labelledby"))
        .filter((id) => id?.startsWith("official-source-run-")),
    ).toEqual(
      rowSourceIds.map(
        (id) => `official-source-run-${id.replaceAll(".", "-")}`,
      ),
    );
    expect(screen.getAllByText("まだ実行の記録はありません。")).toHaveLength(
      14,
    );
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
      screen.getAllByText("新しい候補はありません（変更なし）・保留ページ 0件"),
    ).toHaveLength(13);
    expect(
      screen.getByText("直近の実行結果を読み込めませんでした。"),
    ).toBeInTheDocument();
    // An unreadable result is not counted as a failed run.
    expect(screen.getByRole("tab", { name: "取得の状況" }).textContent).toBe(
      "取得の状況",
    );
  });

  it("counts review rows and failed sources on the tabs", async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID } } });
    mockIsCreator.mockResolvedValue(true);
    mockLoadQueue.mockResolvedValue({ ok: true, value: [reviewCandidate] });
    mockLoadHeldPages.mockResolvedValue({ ok: true, value: null });
    mockLoadTicketHeldPages.mockResolvedValue({ ok: true, value: null });
    mockLoadLatestTicketRun.mockResolvedValue({ ok: true, value: null });
    mockLoadRunResult.mockImplementation(
      async (_client: unknown, sourceId: string) => ({
        ok: true,
        value:
          sourceId === "event.kabuki-bito.schedule"
            ? {
                sourceId,
                runId: "22222222-2222-4222-8222-222222222222",
                startedAt: "2026-12-14T01:00:00Z",
                finishedAt: "2026-12-14T01:05:00Z",
                status: "failed",
                failureClassification: "source_parse",
                failurePhase: "acquisition",
                failureReason: "unsupported_format",
              }
            : null,
      }),
    );

    render(await OfficialImportReviewPage());

    expect(screen.getByRole("tab", { name: "確認待ち 1" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(
      screen.getByRole("tab", { name: "取得の状況 失敗 1" }),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("list", { name: "確認待ちの候補" })).getByRole(
        "button",
        { name: /レビュー対象公演/u },
      ),
    ).toBeInTheDocument();
  });

  it.each([
    [
      "宝塚友の会 公演スケジュールPDF",
      "ticket.takarazuka-friends.schedule-pdf",
    ],
    ["CYNHN", "event.cynhn.calendar"],
    ["ピューパ!!", "event.pupa.schedule"],
    ["きゅるりんってしてみて", "event.kyurushite.schedule"],
    ["ChumToto", "event.chumtoto.schedule"],
    ["Vpass 宝塚（東）", "ticket.vpass.takarazuka-east"],
    ["Vpass 宝塚（西）", "ticket.vpass.takarazuka-west"],
  ])(
    "includes %s in the failed source count and shows its latest run result",
    async (name, id) => {
      mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID } } });
      mockIsCreator.mockResolvedValue(true);
      mockLoadQueue.mockResolvedValue({ ok: true, value: [] });
      mockLoadHeldPages.mockResolvedValue({ ok: true, value: null });
      mockLoadTicketHeldPages.mockResolvedValue({ ok: true, value: null });
      mockLoadLatestTicketRun.mockResolvedValue({ ok: true, value: null });
      mockLoadRunResult.mockImplementation(
        async (_client: unknown, sourceId: string) => ({
          ok: true,
          value:
            sourceId === id
              ? {
                  sourceId,
                  runId: "22222222-2222-4222-8222-222222222222",
                  startedAt: "2026-12-14T01:00:00Z",
                  finishedAt: "2026-12-14T01:05:00Z",
                  status: "failed",
                  failureClassification: "source_fetch",
                  failurePhase: "acquisition",
                  failureReason: "source_fetch",
                }
              : null,
        }),
      );

      render(await OfficialImportReviewPage());

      const sourcesTab = screen.getByRole("tab", { name: "取得の状況 失敗 1" });
      expect(sourcesTab).toBeInTheDocument();
      fireEvent.click(sourcesTab);

      const row = screen.getByRole("region", { name });
      expect(within(row).getByRole("alert")).toHaveTextContent(
        "取得できませんでした",
      );
      expect(
        within(row).getByRole("button", { name: `${name}をいま取得` }),
      ).toBeInTheDocument();
    },
  );

  it("keeps each held-page report with its source on the 取得の状況 tab", async () => {
    mockGetUser.mockResolvedValue({ data: { user: { id: USER_ID } } });
    mockIsCreator.mockResolvedValue(true);
    mockLoadQueue.mockResolvedValue({ ok: true, value: [] });
    mockLoadHeldPages.mockResolvedValue({ ok: true, value: null });
    mockLoadTicketHeldPages.mockResolvedValue({ ok: true, value: null });
    mockLoadLatestTicketRun.mockResolvedValue({ ok: true, value: null });
    mockLoadRunResult.mockResolvedValue({ ok: true, value: null });

    render(await OfficialImportReviewPage());
    fireEvent.click(screen.getByRole("tab", { name: "取得の状況" }));

    const revue = screen.getByRole("region", { name: "宝塚 公演情報" });
    expect(
      within(revue).getByRole("link", { name: "未定公演" }),
    ).toBeInTheDocument();
    expect(revue).toHaveTextContent("公演期間不明");
    const kabuki = screen.getByRole("region", { name: "歌舞伎 公演情報" });
    expect(
      within(kabuki).getByRole("heading", { name: "歌舞伎の要確認ページ" }),
    ).toBeInTheDocument();
    const ticket = screen.getByRole("region", {
      name: "歌舞伎 チケット販売情報",
    });
    expect(
      within(ticket).getByRole("heading", {
        name: "チケット販売情報の要確認ページ",
      }),
    ).toBeInTheDocument();
  });

  it("requires authentication", async () => {
    mockGetUser.mockResolvedValue({ data: { user: null } });

    render(await OfficialImportReviewPage());

    expect(screen.getByText("サインインが必要です")).toBeInTheDocument();
    expect(mockIsCreator).not.toHaveBeenCalled();
  });
});
