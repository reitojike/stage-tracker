import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import {
  RUN_RESULT_POLL_INTERVAL_MS,
  VpassWestManualShadowRun,
} from "./KabukiManualShadowRun";
const router = { refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const base = {
  sourceId: "ticket.vpass.takarazuka-west",
  runId: "manual",
  startedAt: "2026-12-19T00:00:00Z",
  finishedAt: "2026-12-19T00:01:00Z",
} as const;
it("starts only the standard shadow endpoint and polls the candidate count", async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn().mockResolvedValue({ status: 202 });
  vi.stubGlobal("fetch", fetcher);
  const action = vi.fn().mockResolvedValue({
    data: {
      run: {
        ...base,
        status: "completed",
        candidateCount: 3,
        heldPageCount: 0,
      },
    },
  });
  render(
    <VpassWestManualShadowRun
      initialResult={{ kind: "loaded", run: null }}
      runResultAction={action}
    />,
  );
  await act(async () => {
    fireEvent.click(
      screen.getByRole("button", { name: "Vpass 宝塚（西）をいま取得" }),
    );
  });
  expect(fetcher).toHaveBeenCalledWith(
    "/api/official-import/shadow",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ sourceId: base.sourceId }),
    }),
  );
  await act(async () => {
    await vi.advanceTimersByTimeAsync(RUN_RESULT_POLL_INTERVAL_MS);
  });
  expect(action).toHaveBeenCalledWith({ sourceId: base.sourceId });
  expect(screen.getByText(/確認待ちの候補 3件/u)).toBeInTheDocument();
  expect(
    screen.getByRole("heading", { name: "Vpass 宝塚（西）" }),
  ).toBeInTheDocument();
  expect(screen.queryByText(/試験取得のみ/u)).not.toBeInTheDocument();
});
it("shows failure classification and phase", () => {
  render(
    <VpassWestManualShadowRun
      initialResult={{
        kind: "loaded",
        run: {
          ...base,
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
  expect(screen.getByText(/失敗した段階：公式情報の取得/u)).toBeInTheDocument();
});
