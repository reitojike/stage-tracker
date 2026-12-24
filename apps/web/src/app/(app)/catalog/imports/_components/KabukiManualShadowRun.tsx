"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import type {
  ManualImportSourceId,
  ResultSourceId,
  OfficialImportRunFailureClassification,
  OfficialImportRunFailurePhase,
  OfficialImportRunFailureReason,
  OfficialImportRunResult,
  OfficialImportRunResultState,
} from "@/lib/data/reads/official-import-run-result-types";

export type OfficialImportRunResultAction<
  T extends ResultSourceId = ManualImportSourceId,
> = (input: { readonly sourceId: T }) => Promise<
  | {
      readonly data?:
        { readonly run: OfficialImportRunResult | null } | undefined;
      readonly serverError?: unknown;
      readonly validationErrors?: unknown;
    }
  | undefined
>;

export interface ManualShadowRunProps<
  T extends ResultSourceId = ManualImportSourceId,
> {
  readonly initialResult: OfficialImportRunResultState;
  readonly runResultAction: OfficialImportRunResultAction<T>;
  /** Content that belongs to this source, such as its held-page report. */
  readonly children?: ReactNode;
}

/** Interval between reads of the latest run while a result is pending. */
export const RUN_RESULT_POLL_INTERVAL_MS = 5_000;
/** Reads per pending period (about 15 minutes) before asking for a reload. */
export const RUN_RESULT_POLL_LIMIT = 180;

const FAILURE_PHASE_LABELS: Record<OfficialImportRunFailurePhase, string> = {
  acquisition: "公式情報の取得",
  planning: "候補の作成（解析・照合）",
  publication: "候補の保存",
};

const FAILURE_REASON_LABELS: Record<OfficialImportRunFailureReason, string> = {
  source_fetch: "公式ページを取得できませんでした",
  unsupported_format: "公式ページの形式を解釈できませんでした",
  request_limit: "公式サイトへの取得の上限に達しました",
  provider_unavailable: "外部の照合サービスを利用できませんでした",
  validation: "取得した内容が検証を通りませんでした",
  unexpected: "想定外のエラーが発生しました",
};

const FAILURE_CLASSIFICATION_LABELS: Record<
  OfficialImportRunFailureClassification,
  string
> = {
  source_fetch: "取得失敗",
  source_parse: "解析失敗",
  provider_unavailable: "外部サービス利用不可",
  validation: "検証失敗",
  unexpected: "想定外のエラー",
};

function formatDateTime(value: string): string {
  return new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function RunResultSummary({
  state,
}: {
  readonly state: OfficialImportRunResultState;
}) {
  if (state.kind === "unavailable") {
    return (
      <p role="alert" className="text-label text-destructive">
        直近の実行結果を読み込めませんでした。
      </p>
    );
  }
  const run = state.run;
  if (run === null) {
    return (
      <p className="text-label text-muted-foreground">
        まだ実行の記録はありません。
      </p>
    );
  }
  const startedAt = formatDateTime(run.startedAt);
  // The one next-day retry of a weekly source after a transient failure.
  const retry = run.retry === true ? "（再試行）" : "";
  if (run.status === "running") {
    return (
      <div
        className="flex flex-col gap-2xs"
        data-testid="official-import-run-result"
      >
        <p role="status" className="text-label text-muted-foreground">
          実行中{retry}・{startedAt}
        </p>
        <p className="text-label text-text-tertiary">
          完了すると自動で結果を表示します。
        </p>
      </div>
    );
  }
  if (run.status === "failed") {
    return (
      <div
        className="flex flex-col gap-2xs"
        data-testid="official-import-run-result"
      >
        <p role="alert" className="text-label font-bold text-destructive">
          取得できませんでした{retry}・{startedAt}
        </p>
        <p className="text-label text-text-tertiary">
          {run.failureReason === null
            ? "失敗の理由は記録されていません"
            : FAILURE_REASON_LABELS[run.failureReason]}
          （{FAILURE_CLASSIFICATION_LABELS[run.failureClassification]}）
        </p>
        <p className="text-label text-text-tertiary">
          失敗した段階：
          {run.failurePhase === null
            ? "記録なし"
            : FAILURE_PHASE_LABELS[run.failurePhase]}
          。候補は作成されていません。
        </p>
      </div>
    );
  }
  return (
    <div
      className="flex flex-col gap-2xs"
      data-testid="official-import-run-result"
    >
      <p className="text-label text-muted-foreground">
        完了{retry}・{startedAt}
      </p>
      <p role="status" className="text-label text-muted-foreground">
        {run.candidateCount === 0
          ? "新しい候補はありません（変更なし）"
          : `確認待ちの候補 ${run.candidateCount}件`}
        ・保留ページ {run.heldPageCount}件
      </p>
    </div>
  );
}

function latestRunId(state: OfficialImportRunResultState): string | null {
  return state.kind === "loaded" && state.run !== null ? state.run.runId : null;
}

function sameResult(
  a: OfficialImportRunResultState,
  b: OfficialImportRunResultState,
): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function ManualShadowRun<T extends ResultSourceId>({
  endpoint = "/api/official-import/shadow",
  sourceId,
  headingId,
  name,
  note,
  initialResult,
  runResultAction,
  children,
}: ManualShadowRunProps<T> & {
  readonly endpoint?:
    "/api/official-import/shadow" | "/api/official-import/shadow-trial";
  readonly sourceId: T;
  readonly headingId: string;
  /** Source name shown in the row, e.g. "宝塚 公演情報". */
  readonly name: string;
  /** A source-specific operating note, when one is needed. */
  readonly note?: string | undefined;
}) {
  const router = useRouter();
  const inFlight = useRef(false);
  const [startStatus, setStartStatus] = useState<
    "idle" | "starting" | "started" | "failed"
  >("idle");
  const [result, setResult] =
    useState<OfficialImportRunResultState>(initialResult);
  // Run that was latest when this page started a run; a different run ID
  // is the first evidence that the started run has been recorded.
  const [baselineRunId, setBaselineRunId] = useState<string | null>(null);
  const [pollExhausted, setPollExhausted] = useState(false);
  const [pollFailed, setPollFailed] = useState(false);
  // Last server result applied to `result`; a server re-render (for example
  // router.refresh() after a review action or our own poll) passes a new one.
  const [appliedInitialResult, setAppliedInitialResult] =
    useState<OfficialImportRunResultState>(initialResult);

  if (initialResult !== appliedInitialResult) {
    setAppliedInitialResult(initialResult);
    // While a run started here is not yet recorded, a server result that
    // still shows the pre-start run (or could not be read) is not newer
    // than what the polling is waiting for; keep waiting.
    const stillAwaitingStartedRun =
      startStatus === "started" &&
      (initialResult.kind !== "loaded" ||
        latestRunId(initialResult) === baselineRunId);
    // An unreadable server result does not replace a loaded one, matching
    // how a failed poll keeps the last result.
    const readable =
      initialResult.kind === "loaded" || result.kind !== "loaded";
    if (!stillAwaitingStartedRun && readable) {
      if (startStatus === "started") setStartStatus("idle");
      if (!sameResult(initialResult, result)) {
        setResult(initialResult);
        setPollExhausted(false);
        setPollFailed(false);
      }
    }
  }

  // Allow a new start once this page is no longer starting or awaiting one.
  useEffect(() => {
    if (startStatus === "idle" || startStatus === "failed") {
      inFlight.current = false;
    }
  }, [startStatus]);

  const awaitingStartedRun = startStatus === "started";
  const latestIsRunning =
    result.kind === "loaded" && result.run?.status === "running";
  const shouldPoll = !pollExhausted && (awaitingStartedRun || latestIsRunning);

  useEffect(() => {
    if (!shouldPoll) return;
    let cancelled = false;
    let polls = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function poll() {
      polls += 1;
      let next: OfficialImportRunResultState | null = null;
      try {
        const response = await runResultAction({ sourceId });
        if (
          response?.data !== undefined &&
          response.serverError === undefined &&
          response.validationErrors === undefined
        ) {
          next = { kind: "loaded", run: response.data.run };
        }
      } catch {
        next = null;
      }
      if (cancelled) return;
      if (next === null) {
        setPollFailed(true);
      } else {
        setPollFailed(false);
        // Until the started run is recorded, the latest run is still the
        // one shown before the start; keep that result and poll again.
        const startedRunRecorded =
          !awaitingStartedRun || latestRunId(next) !== baselineRunId;
        if (startedRunRecorded) {
          setResult(next);
          if (awaitingStartedRun) {
            inFlight.current = false;
            setStartStatus("idle");
          }
          if (next.kind === "loaded" && next.run?.status !== "running") {
            // Refresh server-rendered candidates and held-page reports.
            router.refresh();
            return;
          }
        }
      }
      if (polls >= RUN_RESULT_POLL_LIMIT) {
        setPollExhausted(true);
        return;
      }
      timer = setTimeout(poll, RUN_RESULT_POLL_INTERVAL_MS);
    }

    timer = setTimeout(poll, RUN_RESULT_POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [
    shouldPoll,
    awaitingStartedRun,
    baselineRunId,
    runResultAction,
    sourceId,
    router,
  ]);

  async function start() {
    if (inFlight.current || startStatus === "started" || latestIsRunning) {
      return;
    }
    inFlight.current = true;
    setStartStatus("starting");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceId }),
      });
      if (response.status !== 202) throw new Error("shadow start failed");
      setBaselineRunId(latestRunId(result));
      setPollExhausted(false);
      setPollFailed(false);
      setStartStatus("started");
    } catch {
      inFlight.current = false;
      setStartStatus("failed");
    }
  }

  return (
    <section aria-labelledby={headingId} className="border-b border-border">
      {/* Values transcribed from the design mock (html/07b-imports-sources.html). */}
      <div className="grid min-h-[56px] grid-cols-[1fr_auto] items-center gap-sm py-[6px]">
        <div className="flex min-w-0 flex-col gap-2xs">
          <h2 id={headingId} className="text-body-sm font-normal">
            {name}
          </h2>
          <RunResultSummary state={result} />
          {note === undefined ? null : (
            <p className="text-label text-text-tertiary">{note}</p>
          )}
          {startStatus === "started" ? (
            <p role="status" className="text-label">
              取得を開始しました。結果が記録されると自動で表示します。
            </p>
          ) : null}
          {startStatus === "failed" ? (
            <p role="alert" className="text-label text-destructive">
              取得を開始できませんでした。権限と通信状態を確認してください。
            </p>
          ) : null}
          {pollFailed && !pollExhausted ? (
            <p className="text-label text-muted-foreground">
              実行結果の確認に失敗しました。自動で再確認します。
            </p>
          ) : null}
          {pollExhausted ? (
            <p className="text-label text-muted-foreground">
              結果の自動確認を終了しました。画面を更新して結果を確認してください。
            </p>
          ) : null}
        </div>
        <button
          type="button"
          aria-label={`${name}をいま取得`}
          disabled={
            startStatus === "starting" ||
            startStatus === "started" ||
            latestIsRunning
          }
          onClick={start}
          className="relative min-h-[36px] rounded-[4px] border border-input bg-card px-[10px] text-[13px] whitespace-nowrap text-foreground outline-none after:absolute after:inset-x-0 after:top-1/2 after:h-[44px] after:-translate-y-1/2 hover:bg-muted active:bg-surface-active disabled:opacity-(--opacity-disabled) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {startStatus === "starting" ? "取得を開始中…" : "いま取得"}
        </button>
      </div>
      {children}
    </section>
  );
}

export function KabukiManualShadowRun(props: ManualShadowRunProps) {
  return (
    <ManualShadowRun
      {...props}
      sourceId="event.kabuki-bito.schedule"
      headingId="kabuki-run-heading"
      name="歌舞伎 公演情報"
    />
  );
}

export function ShochikuTicketManualShadowRun(props: ManualShadowRunProps) {
  return (
    <ManualShadowRun
      {...props}
      sourceId="ticket.shochiku.schedule"
      headingId="shochiku-ticket-run-heading"
      name="歌舞伎 チケット販売情報"
      note="Eventとの対応が不明なものは保留されます。"
    />
  );
}

export function TakarazukaEventManualShadowRun(props: ManualShadowRunProps) {
  return (
    <ManualShadowRun
      {...props}
      sourceId="event.takarazuka.revue"
      headingId="takarazuka-event-run-heading"
      name="宝塚 公演情報"
    />
  );
}

export function TakarazukaTicketManualShadowRun(props: ManualShadowRunProps) {
  return (
    <ManualShadowRun
      {...props}
      sourceId="ticket.takarazuka.revue-general-sale"
      headingId="takarazuka-ticket-run-heading"
      name="宝塚 チケット販売情報"
      note="先に宝塚の公演候補を確認・反映し、変更なしの再取得を確認してください。"
    />
  );
}

export function TakarazukaFriendsManualShadowRun(props: ManualShadowRunProps) {
  return (
    <ManualShadowRun
      {...props}
      sourceId="ticket.takarazuka-friends.schedule-pdf"
      headingId="takarazuka-friends-run-heading"
      name="宝塚友の会 公演スケジュールPDF"
    />
  );
}

export function MemeTokyoManualShadowRun(props: ManualShadowRunProps) {
  return (
    <ManualShadowRun
      {...props}
      sourceId="event.meme-tokyo.calendar"
      headingId="meme-tokyo-run-heading"
      name="ミームトーキョー"
    />
  );
}

export function ArcanaProjectManualShadowRun(props: ManualShadowRunProps) {
  return (
    <ManualShadowRun
      {...props}
      sourceId="event.arcana-project.calendar"
      headingId="arcana-project-run-heading"
      name="ARCANA PROJECT"
    />
  );
}

export function SayonaraStayTuneManualShadowRun(props: ManualShadowRunProps) {
  return (
    <ManualShadowRun
      {...props}
      sourceId="event.sayostay.schedule"
      headingId="sayostay-run-heading"
      name="さよならステイチューン"
    />
  );
}

export function CynhnManualShadowRun(props: ManualShadowRunProps) {
  return (
    <ManualShadowRun
      {...props}
      sourceId="event.cynhn.calendar"
      headingId="cynhn-run-heading"
      name="CYNHN"
    />
  );
}

export function PupaManualShadowRun(props: ManualShadowRunProps) {
  return (
    <ManualShadowRun
      {...props}
      sourceId="event.pupa.schedule"
      headingId="pupa-run-heading"
      name="ピューパ!!"
    />
  );
}

export function KyurushiteManualShadowRun(props: ManualShadowRunProps) {
  return (
    <ManualShadowRun
      {...props}
      sourceId="event.kyurushite.schedule"
      headingId="kyurushite-run-heading"
      name="きゅるりんってしてみて"
    />
  );
}

export function ChumTotoManualShadowRun(props: ManualShadowRunProps) {
  return (
    <ManualShadowRun
      {...props}
      sourceId="event.chumtoto.schedule"
      headingId="chumtoto-run-heading"
      name="ChumToto"
    />
  );
}

export function VpassEastManualShadowRun(props: ManualShadowRunProps) {
  return (
    <ManualShadowRun
      {...props}
      sourceId="ticket.vpass.takarazuka-east"
      headingId="vpass-east-run-heading"
      name="Vpass 宝塚（東）"
    />
  );
}

export function VpassWestManualShadowRun(props: ManualShadowRunProps) {
  return (
    <ManualShadowRun
      {...props}
      sourceId="ticket.vpass.takarazuka-west"
      headingId="vpass-west-run-heading"
      name="Vpass 宝塚（西）"
    />
  );
}
