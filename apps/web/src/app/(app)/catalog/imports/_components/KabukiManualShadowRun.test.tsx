import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  OfficialImportRunResult,
  OfficialImportRunResultState,
} from "../_lib/run-result-types";
import {
  KabukiManualShadowRun,
  RUN_RESULT_POLL_INTERVAL_MS,
  RUN_RESULT_POLL_LIMIT,
  ShochikuTicketManualShadowRun,
  TakarazukaEventManualShadowRun,
  TakarazukaTicketManualShadowRun,
  type OfficialImportRunResultAction,
} from "./KabukiManualShadowRun";

const mockRefresh = vi.fn();
// Next's router instance is stable across renders; keep the mock stable too.
const mockRouter = { refresh: mockRefresh };
vi.mock("next/navigation", () => ({
  useRouter: () => mockRouter,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  mockRefresh.mockReset();
});

const NO_RUN: OfficialImportRunResultState = { kind: "loaded", run: null };
const OLD_RUN_ID = "11111111-1111-4111-8111-111111111111";
const NEW_RUN_ID = "22222222-2222-4222-8222-222222222222";

function completedRun(
  overrides: Partial<{
    runId: string;
    candidateCount: number;
    heldPageCount: number;
  }> = {},
): OfficialImportRunResult {
  return {
    sourceId: "event.kabuki-bito.schedule",
    runId: overrides.runId ?? OLD_RUN_ID,
    startedAt: "2026-12-14T01:00:00Z",
    finishedAt: "2026-12-14T01:05:00Z",
    status: "completed",
    candidateCount: overrides.candidateCount ?? 0,
    heldPageCount: overrides.heldPageCount ?? 0,
  };
}

function runningRun(runId: string): OfficialImportRunResult {
  return {
    sourceId: "event.kabuki-bito.schedule",
    runId,
    startedAt: "2026-12-14T02:00:00Z",
    finishedAt: null,
    status: "running",
  };
}

function failedRun(runId: string): OfficialImportRunResult {
  return {
    sourceId: "event.kabuki-bito.schedule",
    runId,
    startedAt: "2026-12-14T02:00:00Z",
    finishedAt: "2026-12-14T02:01:00Z",
    status: "failed",
    failureClassification: "source_parse",
    failurePhase: "acquisition",
    failureReason: "unsupported_format",
  };
}

function resultAction(
  ...runs: (OfficialImportRunResult | null)[]
): ReturnType<typeof vi.fn<OfficialImportRunResultAction>> {
  const action = vi.fn<OfficialImportRunResultAction>();
  for (const run of runs) action.mockResolvedValueOnce({ data: { run } });
  return action;
}

const defaultProps = {
  initialResult: NO_RUN,
  runResultAction: vi.fn<OfficialImportRunResultAction>(),
};

async function advancePoll() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(RUN_RESULT_POLL_INTERVAL_MS);
  });
}

describe("Kabuki manual shadow run", () => {
  it("starts only the Kabuki source once and reports the asynchronous handoff", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ status: 202 });
    vi.stubGlobal("fetch", fetchMock);
    render(<KabukiManualShadowRun {...defaultProps} />);

    const button = screen.getByRole("button", { name: "歌舞伎を手動取得" });
    fireEvent.click(button);
    fireEvent.click(button);

    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      "/api/official-import/shadow",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceId: "event.kabuki-bito.schedule" }),
      },
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "取得を開始しました",
    );
    expect(button).toBeDisabled();
    expect(screen.getByText(/自動承認・反映はしません/u)).toBeInTheDocument();
  });

  it("allows a retry after a rejected start without claiming that a run began", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ status: 403 })
      .mockResolvedValueOnce({ status: 202 });
    vi.stubGlobal("fetch", fetchMock);
    render(<KabukiManualShadowRun {...defaultProps} />);

    const button = screen.getByRole("button", { name: "歌舞伎を手動取得" });
    fireEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "取得を開始できませんでした",
    );
    expect(button).toBeEnabled();

    fireEvent.click(button);
    expect(await screen.findByRole("status")).toHaveTextContent(
      "取得を開始しました",
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("Shochiku ticket manual shadow run", () => {
  it("starts only the ticket source and leaves review/apply manual", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ status: 202 });
    vi.stubGlobal("fetch", fetchMock);
    render(<ShochikuTicketManualShadowRun {...defaultProps} />);

    fireEvent.click(
      screen.getByRole("button", { name: "チケット販売情報を手動取得" }),
    );
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      "/api/official-import/shadow",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceId: "ticket.shochiku.schedule" }),
      },
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "取得を開始しました",
    );
    expect(screen.getByText(/自動承認・反映はしません/u)).toBeInTheDocument();
  });
});

describe("Takarazuka manual shadow runs", () => {
  it.each([
    [
      TakarazukaEventManualShadowRun,
      "宝塚の公演情報を手動取得",
      "event.takarazuka.revue",
    ],
    [
      TakarazukaTicketManualShadowRun,
      "宝塚のチケット販売情報を手動取得",
      "ticket.takarazuka.revue-general-sale",
    ],
  ])("starts only its own source", async (Component, label, sourceId) => {
    const fetchMock = vi.fn().mockResolvedValue({ status: 202 });
    vi.stubGlobal("fetch", fetchMock);
    render(<Component {...defaultProps} />);

    fireEvent.click(screen.getByRole("button", { name: label }));
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      "/api/official-import/shadow",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceId }),
      },
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "取得を開始しました",
    );
    if (sourceId === "ticket.takarazuka.revue-general-sale") {
      expect(screen.getByText(/変更なしの再取得を確認/u)).toBeInTheDocument();
    }
  });
});

describe("latest run result", () => {
  it("distinguishes a completed run without changes from a failed run", () => {
    const { unmount } = render(
      <KabukiManualShadowRun
        {...defaultProps}
        initialResult={{ kind: "loaded", run: completedRun() }}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "完了しました。新しい候補はありません（変更なし）。",
    );
    expect(screen.getByText("生成された候補").nextSibling).toHaveTextContent(
      "0件",
    );
    expect(screen.getByText("保留ページ").nextSibling).toHaveTextContent("0件");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    unmount();

    render(
      <KabukiManualShadowRun
        {...defaultProps}
        initialResult={{ kind: "loaded", run: failedRun(NEW_RUN_ID) }}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "この実行は失敗しました",
    );
    expect(screen.getByText("状態").nextSibling).toHaveTextContent("失敗");
    expect(screen.getByText("失敗した段階").nextSibling).toHaveTextContent(
      "公式情報の取得",
    );
    expect(screen.getByText("失敗の理由").nextSibling).toHaveTextContent(
      "公式ページの形式を解釈できませんでした（解析失敗）",
    );
    expect(screen.queryByText("生成された候補")).not.toBeInTheDocument();
  });

  it("shows candidate and held-page counts of a completed run", () => {
    render(
      <KabukiManualShadowRun
        {...defaultProps}
        initialResult={{
          kind: "loaded",
          run: completedRun({ candidateCount: 3, heldPageCount: 2 }),
        }}
      />,
    );
    expect(screen.getByText("実行日時").nextSibling).toHaveTextContent(
      "2026/12/14 10:00",
    );
    expect(screen.getByText("状態").nextSibling).toHaveTextContent("完了");
    expect(screen.getByText("生成された候補").nextSibling).toHaveTextContent(
      "3件",
    );
    expect(screen.getByText("保留ページ").nextSibling).toHaveTextContent("2件");
    expect(screen.getByRole("status")).not.toHaveTextContent("変更なし");
  });

  it("reports an unreadable latest run instead of claiming no history", () => {
    render(
      <KabukiManualShadowRun
        {...defaultProps}
        initialResult={{ kind: "unavailable" }}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "直近の実行結果を読み込めませんでした。",
    );
  });

  it("polls after a manual start until the started run finishes", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ status: 202 }));
    const action = resultAction(
      completedRun(), // the started run is not recorded yet
      runningRun(NEW_RUN_ID),
      completedRun({ runId: NEW_RUN_ID, candidateCount: 4, heldPageCount: 1 }),
    );
    render(
      <KabukiManualShadowRun
        initialResult={{ kind: "loaded", run: completedRun() }}
        runResultAction={action}
      />,
    );
    const button = screen.getByRole("button", { name: "歌舞伎を手動取得" });

    await act(async () => {
      fireEvent.click(button);
    });
    expect(
      screen.getByText(
        "取得を開始しました。結果が記録されると自動で表示します。",
      ),
    ).toBeInTheDocument();
    expect(button).toBeDisabled();

    await advancePoll();
    expect(action).toHaveBeenLastCalledWith({
      sourceId: "event.kabuki-bito.schedule",
    });
    expect(screen.getByText("状態").nextSibling).toHaveTextContent("完了");
    expect(button).toBeDisabled();

    await advancePoll();
    expect(screen.getByText("状態").nextSibling).toHaveTextContent("実行中");
    expect(button).toBeDisabled();
    expect(mockRefresh).not.toHaveBeenCalled();

    await advancePoll();
    expect(screen.getByText("状態").nextSibling).toHaveTextContent("完了");
    expect(screen.getByText("生成された候補").nextSibling).toHaveTextContent(
      "4件",
    );
    expect(button).toBeEnabled();
    expect(mockRefresh).toHaveBeenCalledTimes(1);

    await advancePoll();
    expect(action).toHaveBeenCalledTimes(3);
  });

  it("shows a failed started run without a manual reload", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ status: 202 }));
    const action = resultAction(failedRun(NEW_RUN_ID));
    render(
      <KabukiManualShadowRun initialResult={NO_RUN} runResultAction={action} />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "歌舞伎を手動取得" }));
    });
    await advancePoll();

    expect(screen.getByRole("alert")).toHaveTextContent(
      "この実行は失敗しました",
    );
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it("keeps polling through a failed read and stops at the limit", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ status: 202 }));
    const action = vi
      .fn<OfficialImportRunResultAction>()
      .mockResolvedValueOnce({ serverError: { message: "x" } })
      .mockResolvedValue({ data: { run: null } });
    render(
      <KabukiManualShadowRun initialResult={NO_RUN} runResultAction={action} />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "歌舞伎を手動取得" }));
    });
    await advancePoll();
    expect(
      screen.getByText("実行結果の確認に失敗しました。自動で再確認します。"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/x/u)).not.toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(
        RUN_RESULT_POLL_INTERVAL_MS * RUN_RESULT_POLL_LIMIT,
      );
    });
    expect(action).toHaveBeenCalledTimes(RUN_RESULT_POLL_LIMIT);
    expect(
      screen.getByText(
        "結果の自動確認を終了しました。画面を更新して結果を確認してください。",
      ),
    ).toBeInTheDocument();
  });

  it("follows a run that is already running when the page opens", async () => {
    vi.useFakeTimers();
    const action = resultAction(
      completedRun({ runId: NEW_RUN_ID, candidateCount: 0 }),
    );
    render(
      <KabukiManualShadowRun
        initialResult={{ kind: "loaded", run: runningRun(NEW_RUN_ID) }}
        runResultAction={action}
      />,
    );
    expect(
      screen.getByRole("button", { name: "歌舞伎を手動取得" }),
    ).toBeDisabled();

    await advancePoll();
    expect(screen.getByRole("status")).toHaveTextContent("変更なし");
    expect(
      screen.getByRole("button", { name: "歌舞伎を手動取得" }),
    ).toBeEnabled();
  });

  it("does not poll when no run is pending", async () => {
    vi.useFakeTimers();
    const action = vi.fn<OfficialImportRunResultAction>();
    render(
      <KabukiManualShadowRun
        initialResult={{ kind: "loaded", run: completedRun() }}
        runResultAction={action}
      />,
    );
    await advancePoll();
    expect(action).not.toHaveBeenCalled();
  });
});
