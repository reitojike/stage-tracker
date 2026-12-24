import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ManualImportSourceId,
  OfficialImportRunResult,
  OfficialImportRunResultState,
  TrialResultSourceId,
} from "@/lib/data/reads/official-import-run-result-types";
import { getOfficialSource } from "@/workflows/official-import/source-registry";
import {
  ManualShadowRun,
  RUN_RESULT_POLL_INTERVAL_MS,
  RUN_RESULT_POLL_LIMIT,
  type ManualShadowRunProps,
  type OfficialImportRunResultAction,
} from "./ManualShadowRun";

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

/** A source's row rendered from its registry entry, as page.tsx does. */
function SourceRun({
  sourceId,
  ...props
}: ManualShadowRunProps & { readonly sourceId: ManualImportSourceId }) {
  const source = getOfficialSource(sourceId);
  if (source?.screen.manualRun !== "shadow") {
    throw new Error(`No manual shadow run row: ${sourceId}`);
  }
  return (
    <ManualShadowRun
      {...props}
      kind="shadow"
      sourceId={sourceId}
      name={source.screen.name}
      note={source.screen.note}
    />
  );
}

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

/** The latest-run lines of the rendered source row. */
function runSummary() {
  return screen.getByTestId("official-import-run-result");
}

async function advancePoll() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(RUN_RESULT_POLL_INTERVAL_MS);
  });
}

describe("Kabuki manual shadow run", () => {
  it("starts only the Kabuki source once and reports the asynchronous handoff", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ status: 202 });
    vi.stubGlobal("fetch", fetchMock);
    render(
      <SourceRun sourceId="event.kabuki-bito.schedule" {...defaultProps} />,
    );

    const button = screen.getByRole("button", {
      name: "歌舞伎 公演情報をいま取得",
    });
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
    expect(button).toHaveTextContent("いま取得");
    expect(
      screen.getByRole("heading", { name: "歌舞伎 公演情報" }),
    ).toBeInTheDocument();
  });

  it("allows a retry after a rejected start without claiming that a run began", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ status: 403 })
      .mockResolvedValueOnce({ status: 202 });
    vi.stubGlobal("fetch", fetchMock);
    render(
      <SourceRun sourceId="event.kabuki-bito.schedule" {...defaultProps} />,
    );

    const button = screen.getByRole("button", {
      name: "歌舞伎 公演情報をいま取得",
    });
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
    render(<SourceRun sourceId="ticket.shochiku.schedule" {...defaultProps} />);

    fireEvent.click(
      screen.getByRole("button", { name: "歌舞伎 チケット販売情報をいま取得" }),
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
    expect(
      screen.getByRole("heading", { name: "歌舞伎 チケット販売情報" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Eventとの対応が不明なものは保留されます。"),
    ).toBeInTheDocument();
  });
});

describe("Takarazuka manual shadow runs", () => {
  it.each<[string, ManualImportSourceId]>([
    ["宝塚 公演情報をいま取得", "event.takarazuka.revue"],
    ["宝塚 チケット販売情報をいま取得", "ticket.takarazuka.revue-general-sale"],
    [
      "宝塚友の会 公演スケジュールPDFをいま取得",
      "ticket.takarazuka-friends.schedule-pdf",
    ],
    ["Vpass 宝塚（東）をいま取得", "ticket.vpass.takarazuka-east"],
    ["Vpass 宝塚（西）をいま取得", "ticket.vpass.takarazuka-west"],
  ])("starts only its own source", async (label, sourceId) => {
    const fetchMock = vi.fn().mockResolvedValue({ status: 202 });
    vi.stubGlobal("fetch", fetchMock);
    render(<SourceRun sourceId={sourceId} {...defaultProps} />);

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

describe("Schedule manual shadow runs", () => {
  it.each<[string, ManualImportSourceId]>([
    ["ミームトーキョーをいま取得", "event.meme-tokyo.calendar"],
    ["ARCANA PROJECTをいま取得", "event.arcana-project.calendar"],
    ["さよならステイチューンをいま取得", "event.sayostay.schedule"],
    ["CYNHNをいま取得", "event.cynhn.calendar"],
    ["ピューパ!!をいま取得", "event.pupa.schedule"],
    ["きゅるりんってしてみてをいま取得", "event.kyurushite.schedule"],
    ["ChumTotoをいま取得", "event.chumtoto.schedule"],
  ])(
    "starts only its own source and leaves review/apply manual",
    async (label, sourceId) => {
      const fetchMock = vi.fn().mockResolvedValue({ status: 202 });
      vi.stubGlobal("fetch", fetchMock);
      render(<SourceRun sourceId={sourceId} {...defaultProps} />);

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
      expect(
        screen.getByRole("heading", {
          name: label.replace(/をいま取得$/u, ""),
        }),
      ).toBeInTheDocument();
    },
  );

  it("reports a start that the source does not accept yet", async () => {
    // Until the source is enabled, the shadow route answers 404.
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ status: 404 }));
    render(
      <SourceRun sourceId="event.meme-tokyo.calendar" {...defaultProps} />,
    );

    const button = screen.getByRole("button", {
      name: "ミームトーキョーをいま取得",
    });
    fireEvent.click(button);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "取得を開始できませんでした",
    );
    expect(button).toBeEnabled();
  });
});

describe("latest run result", () => {
  it("distinguishes a completed run without changes from a failed run", () => {
    const { unmount } = render(
      <SourceRun
        sourceId="event.kabuki-bito.schedule"
        {...defaultProps}
        initialResult={{ kind: "loaded", run: completedRun() }}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "新しい候補はありません（変更なし）・保留ページ 0件",
    );
    expect(runSummary()).toHaveTextContent(
      "新しい候補はありません（変更なし）",
    );
    expect(runSummary()).toHaveTextContent("保留ページ 0件");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    unmount();

    render(
      <SourceRun
        sourceId="event.kabuki-bito.schedule"
        {...defaultProps}
        initialResult={{ kind: "loaded", run: failedRun(NEW_RUN_ID) }}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("取得できませんでした");
    expect(runSummary()).toHaveTextContent("取得できませんでした・");
    expect(runSummary()).toHaveTextContent("失敗した段階：公式情報の取得");
    expect(runSummary()).toHaveTextContent(
      "公式ページの形式を解釈できませんでした（解析失敗）",
    );
    expect(runSummary()).toHaveTextContent("候補は作成されていません");
    expect(
      screen.queryByText(/確認待ちの候補|新しい候補はありません/u),
    ).not.toBeInTheDocument();
  });

  it("shows candidate and held-page counts of a completed run", () => {
    render(
      <SourceRun
        sourceId="event.kabuki-bito.schedule"
        {...defaultProps}
        initialResult={{
          kind: "loaded",
          run: completedRun({ candidateCount: 3, heldPageCount: 2 }),
        }}
      />,
    );
    expect(runSummary()).toHaveTextContent("完了・2026/12/14 10:00");
    expect(runSummary()).toHaveTextContent("完了・");
    expect(runSummary()).toHaveTextContent("確認待ちの候補 3件");
    expect(runSummary()).toHaveTextContent("保留ページ 2件");
    expect(screen.getByRole("status")).not.toHaveTextContent("変更なし");
  });

  it("labels the weekly next-day retry run in every state (Issue #1136)", () => {
    const states: [OfficialImportRunResult, string][] = [
      [{ ...runningRun(NEW_RUN_ID), retry: true }, "実行中（再試行）・"],
      [
        { ...failedRun(NEW_RUN_ID), retry: true },
        "取得できませんでした（再試行）・",
      ],
      [{ ...completedRun(), retry: true }, "完了（再試行）・"],
    ];
    for (const [run, label] of states) {
      const { unmount } = render(
        <SourceRun
          sourceId="event.kabuki-bito.schedule"
          {...defaultProps}
          initialResult={{ kind: "loaded", run }}
        />,
      );
      expect(runSummary()).toHaveTextContent(label);
      unmount();
    }
    render(
      <SourceRun
        sourceId="event.kabuki-bito.schedule"
        {...defaultProps}
        initialResult={{ kind: "loaded", run: completedRun() }}
      />,
    );
    expect(runSummary()).not.toHaveTextContent("再試行");
  });

  it("reports an unreadable latest run instead of claiming no history", () => {
    render(
      <SourceRun
        sourceId="event.kabuki-bito.schedule"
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
      <SourceRun
        sourceId="event.kabuki-bito.schedule"
        initialResult={{ kind: "loaded", run: completedRun() }}
        runResultAction={action}
      />,
    );
    const button = screen.getByRole("button", {
      name: "歌舞伎 公演情報をいま取得",
    });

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
    expect(runSummary()).toHaveTextContent("完了・");
    expect(button).toBeDisabled();

    await advancePoll();
    expect(runSummary()).toHaveTextContent("実行中・");
    expect(button).toBeDisabled();
    expect(mockRefresh).not.toHaveBeenCalled();

    await advancePoll();
    expect(runSummary()).toHaveTextContent("完了・");
    expect(runSummary()).toHaveTextContent("確認待ちの候補 4件");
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
      <SourceRun
        sourceId="event.kabuki-bito.schedule"
        initialResult={NO_RUN}
        runResultAction={action}
      />,
    );

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "歌舞伎 公演情報をいま取得" }),
      );
    });
    await advancePoll();

    expect(screen.getByRole("alert")).toHaveTextContent("取得できませんでした");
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
      <SourceRun
        sourceId="event.kabuki-bito.schedule"
        initialResult={NO_RUN}
        runResultAction={action}
      />,
    );

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "歌舞伎 公演情報をいま取得" }),
      );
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
      <SourceRun
        sourceId="event.kabuki-bito.schedule"
        initialResult={{ kind: "loaded", run: runningRun(NEW_RUN_ID) }}
        runResultAction={action}
      />,
    );
    expect(
      screen.getByRole("button", { name: "歌舞伎 公演情報をいま取得" }),
    ).toBeDisabled();

    await advancePoll();
    expect(screen.getByRole("status")).toHaveTextContent("変更なし");
    expect(
      screen.getByRole("button", { name: "歌舞伎 公演情報をいま取得" }),
    ).toBeEnabled();
  });

  it("shows a newer server result after a refresh re-renders the page", () => {
    const { rerender } = render(
      <SourceRun
        sourceId="event.kabuki-bito.schedule"
        {...defaultProps}
        initialResult={{ kind: "loaded", run: completedRun() }}
      />,
    );
    expect(runSummary()).toHaveTextContent(
      "新しい候補はありません（変更なし）",
    );

    rerender(
      <SourceRun
        sourceId="event.kabuki-bito.schedule"
        {...defaultProps}
        initialResult={{
          kind: "loaded",
          run: completedRun({ runId: NEW_RUN_ID, candidateCount: 5 }),
        }}
      />,
    );
    expect(runSummary()).toHaveTextContent("確認待ちの候補 5件");
  });

  it("follows a running run that a refresh reveals", async () => {
    vi.useFakeTimers();
    const action = resultAction(
      completedRun({ runId: NEW_RUN_ID, candidateCount: 2 }),
    );
    const { rerender } = render(
      <SourceRun
        sourceId="event.kabuki-bito.schedule"
        initialResult={{ kind: "loaded", run: completedRun() }}
        runResultAction={action}
      />,
    );
    const button = screen.getByRole("button", {
      name: "歌舞伎 公演情報をいま取得",
    });
    await advancePoll();
    expect(action).not.toHaveBeenCalled();

    rerender(
      <SourceRun
        sourceId="event.kabuki-bito.schedule"
        initialResult={{ kind: "loaded", run: runningRun(NEW_RUN_ID) }}
        runResultAction={action}
      />,
    );
    expect(runSummary()).toHaveTextContent("実行中・");
    expect(button).toBeDisabled();

    await advancePoll();
    expect(action).toHaveBeenCalledTimes(1);
    expect(runSummary()).toHaveTextContent("確認待ちの候補 2件");
    expect(button).toBeEnabled();
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it("keeps waiting for a started run when a refresh still shows the old run", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ status: 202 }));
    const action = resultAction(
      runningRun(NEW_RUN_ID),
      completedRun({ runId: NEW_RUN_ID, candidateCount: 1 }),
    );
    const initial: OfficialImportRunResultState = {
      kind: "loaded",
      run: completedRun(),
    };
    const { rerender } = render(
      <SourceRun
        sourceId="event.kabuki-bito.schedule"
        initialResult={initial}
        runResultAction={action}
      />,
    );
    const button = screen.getByRole("button", {
      name: "歌舞伎 公演情報をいま取得",
    });
    await act(async () => {
      fireEvent.click(button);
    });

    // A refresh from elsewhere returns the pre-start run (new object).
    rerender(
      <SourceRun
        sourceId="event.kabuki-bito.schedule"
        initialResult={{ kind: "loaded", run: completedRun() }}
        runResultAction={action}
      />,
    );
    expect(
      screen.getByText(
        "取得を開始しました。結果が記録されると自動で表示します。",
      ),
    ).toBeInTheDocument();
    expect(button).toBeDisabled();

    await advancePoll();
    expect(runSummary()).toHaveTextContent("実行中・");
    await advancePoll();
    expect(runSummary()).toHaveTextContent("確認待ちの候補 1件");
    expect(button).toBeEnabled();
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it("ends the wait when a refresh already shows the started run", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ status: 202 }));
    const action = vi.fn<OfficialImportRunResultAction>();
    const { rerender } = render(
      <SourceRun
        sourceId="event.kabuki-bito.schedule"
        initialResult={{ kind: "loaded", run: completedRun() }}
        runResultAction={action}
      />,
    );
    const button = screen.getByRole("button", {
      name: "歌舞伎 公演情報をいま取得",
    });
    await act(async () => {
      fireEvent.click(button);
    });

    rerender(
      <SourceRun
        sourceId="event.kabuki-bito.schedule"
        initialResult={{ kind: "loaded", run: failedRun(NEW_RUN_ID) }}
        runResultAction={action}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("取得できませんでした");
    expect(button).toBeEnabled();

    await advancePoll();
    expect(action).not.toHaveBeenCalled();
  });

  it("does not restart polling when its own refresh returns the same result", async () => {
    vi.useFakeTimers();
    const done = completedRun({ runId: NEW_RUN_ID, candidateCount: 3 });
    const action = resultAction(done);
    const { rerender } = render(
      <SourceRun
        sourceId="event.kabuki-bito.schedule"
        initialResult={{ kind: "loaded", run: runningRun(NEW_RUN_ID) }}
        runResultAction={action}
      />,
    );
    await advancePoll();
    expect(mockRefresh).toHaveBeenCalledTimes(1);

    // The refresh re-renders with an equal (but new) server result.
    rerender(
      <SourceRun
        sourceId="event.kabuki-bito.schedule"
        initialResult={{ kind: "loaded", run: { ...done } }}
        runResultAction={action}
      />,
    );
    await advancePoll();
    expect(action).toHaveBeenCalledTimes(1);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(runSummary()).toHaveTextContent("確認待ちの候補 3件");
  });

  it("does not replace a loaded result with an unreadable refresh", () => {
    const { rerender } = render(
      <SourceRun
        sourceId="event.kabuki-bito.schedule"
        {...defaultProps}
        initialResult={{ kind: "loaded", run: completedRun() }}
      />,
    );
    rerender(
      <SourceRun
        sourceId="event.kabuki-bito.schedule"
        {...defaultProps}
        initialResult={{ kind: "unavailable" }}
      />,
    );
    expect(runSummary()).toHaveTextContent("完了・");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("does not poll when no run is pending", async () => {
    vi.useFakeTimers();
    const action = vi.fn<OfficialImportRunResultAction>();
    render(
      <SourceRun
        sourceId="event.kabuki-bito.schedule"
        initialResult={{ kind: "loaded", run: completedRun() }}
        runResultAction={action}
      />,
    );
    await advancePoll();
    expect(action).not.toHaveBeenCalled();
  });
});

describe("Vpass manual shadow runs", () => {
  const manualBase = {
    runId: "manual",
    startedAt: "2026-12-19T00:00:00Z",
    finishedAt: "2026-12-19T00:01:00Z",
  } as const;

  it.each<[string, ManualImportSourceId]>([
    ["Vpass 宝塚（東）", "ticket.vpass.takarazuka-east"],
    ["Vpass 宝塚（西）", "ticket.vpass.takarazuka-west"],
  ])(
    "%s starts only the standard shadow endpoint and polls the candidate count",
    async (name, sourceId) => {
      vi.useFakeTimers();
      const fetcher = vi.fn().mockResolvedValue({ status: 202 });
      vi.stubGlobal("fetch", fetcher);
      const action = vi.fn().mockResolvedValue({
        data: {
          run: {
            ...manualBase,
            sourceId,
            status: "completed",
            candidateCount: 3,
            heldPageCount: 0,
          },
        },
      });
      render(
        <SourceRun
          sourceId={sourceId}
          initialResult={{ kind: "loaded", run: null }}
          runResultAction={action}
        />,
      );
      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: `${name}をいま取得` }),
        );
      });
      expect(fetcher).toHaveBeenCalledWith(
        "/api/official-import/shadow",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ sourceId }),
        }),
      );
      await advancePoll();
      expect(action).toHaveBeenCalledWith({ sourceId });
      expect(screen.getByText(/確認待ちの候補 3件/u)).toBeInTheDocument();
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
      expect(screen.queryByText(/試験取得のみ/u)).not.toBeInTheDocument();
    },
  );

  it.each<ManualImportSourceId>([
    "ticket.vpass.takarazuka-east",
    "ticket.vpass.takarazuka-west",
  ])("%s shows failure classification and phase", (sourceId) => {
    render(
      <SourceRun
        sourceId={sourceId}
        initialResult={{
          kind: "loaded",
          run: {
            ...manualBase,
            sourceId,
            status: "failed",
            failureReason: "unsupported_format",
            failureClassification: "source_parse",
            failurePhase: "acquisition",
          },
        }}
        runResultAction={vi.fn()}
      />,
    );
    expect(screen.getByText(/解析失敗/u)).toBeInTheDocument();
    expect(
      screen.getByText(/失敗した段階：公式情報の取得/u),
    ).toBeInTheDocument();
  });
});

describe("shadow trial rows", () => {
  const trialBase = {
    runId: "trial",
    startedAt: "2026-12-19T00:00:00Z",
    finishedAt: "2026-12-19T00:01:00Z",
  } as const;

  it.each<[string, TrialResultSourceId]>([
    ["Vpass 宝塚（東）影試験", "ticket.vpass.takarazuka-east"],
    ["Vpass 宝塚（西）影試験", "ticket.vpass.takarazuka-west"],
  ])(
    "%s starts only the trial endpoint and polls the candidate count",
    async (name, sourceId) => {
      vi.useFakeTimers();
      const fetcher = vi.fn().mockResolvedValue({ status: 202 });
      vi.stubGlobal("fetch", fetcher);
      const action = vi.fn().mockResolvedValue({
        data: {
          run: {
            ...trialBase,
            sourceId,
            status: "completed",
            candidateCount: 3,
            heldPageCount: 0,
          },
        },
      });
      render(
        <ManualShadowRun
          kind="trial"
          sourceId={sourceId}
          name={name}
          note="試験取得のみ。候補は反映されません。"
          initialResult={{ kind: "loaded", run: null }}
          runResultAction={action}
        />,
      );
      expect(
        screen.getByText("試験取得のみ。候補は反映されません。"),
      ).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(
          screen.getByRole("button", { name: `${name}をいま取得` }),
        );
      });
      expect(fetcher).toHaveBeenCalledWith(
        "/api/official-import/shadow-trial",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ sourceId }),
        }),
      );
      await advancePoll();
      expect(action).toHaveBeenCalledWith({ sourceId });
      expect(screen.getByText(/確認待ちの候補 3件/u)).toBeInTheDocument();
    },
  );

  it.each<TrialResultSourceId>([
    "ticket.vpass.takarazuka-east",
    "ticket.vpass.takarazuka-west",
  ])("%s shows failure classification and phase", (sourceId) => {
    render(
      <ManualShadowRun
        kind="trial"
        sourceId={sourceId}
        name="影試験"
        initialResult={{
          kind: "loaded",
          run: {
            ...trialBase,
            sourceId,
            status: "failed",
            failureReason: "unsupported_format",
            failureClassification: "source_parse",
            failurePhase: "acquisition",
          },
        }}
        runResultAction={vi.fn()}
      />,
    );
    expect(screen.getByText(/解析失敗/u)).toBeInTheDocument();
    expect(
      screen.getByText(/失敗した段階：公式情報の取得/u),
    ).toBeInTheDocument();
  });
});
