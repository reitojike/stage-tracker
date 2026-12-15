"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button, SectionHeading } from "@stage-tracker/ui";
import type {
  ManualImportSourceId,
  OfficialImportRunFailureClassification,
  OfficialImportRunFailurePhase,
  OfficialImportRunFailureReason,
  OfficialImportRunResult,
  OfficialImportRunResultState,
} from "../_lib/run-result-types";

export type OfficialImportRunResultAction = (input: {
  readonly sourceId: ManualImportSourceId;
}) => Promise<
  | {
      readonly data?:
        { readonly run: OfficialImportRunResult | null } | undefined;
      readonly serverError?: unknown;
      readonly validationErrors?: unknown;
    }
  | undefined
>;

export interface ManualShadowRunProps {
  readonly initialResult: OfficialImportRunResultState;
  readonly runResultAction: OfficialImportRunResultAction;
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
      <p role="alert" className="text-body-sm text-destructive">
        直近の実行結果を読み込めませんでした。
      </p>
    );
  }
  const run = state.run;
  if (run === null) {
    return (
      <p className="text-body-sm text-muted-foreground">
        まだ実行の記録はありません。
      </p>
    );
  }
  return (
    <div
      className="flex flex-col gap-2xs"
      data-testid="official-import-run-result"
    >
      <dl className="grid grid-cols-[auto_1fr] gap-x-sm gap-y-2xs text-body-sm">
        <dt className="text-muted-foreground">実行日時</dt>
        <dd>{formatDateTime(run.startedAt)}</dd>
        <dt className="text-muted-foreground">状態</dt>
        <dd>
          {run.status === "running"
            ? "実行中"
            : run.status === "completed"
              ? "完了"
              : "失敗"}
        </dd>
        {run.status === "completed" ? (
          <>
            <dt className="text-muted-foreground">生成された候補</dt>
            <dd>{run.candidateCount}件</dd>
            <dt className="text-muted-foreground">保留ページ</dt>
            <dd>{run.heldPageCount}件</dd>
          </>
        ) : null}
        {run.status === "failed" ? (
          <>
            <dt className="text-muted-foreground">失敗した段階</dt>
            <dd>
              {run.failurePhase === null
                ? "記録なし"
                : FAILURE_PHASE_LABELS[run.failurePhase]}
            </dd>
            <dt className="text-muted-foreground">失敗の理由</dt>
            <dd>
              {run.failureReason === null
                ? "記録なし"
                : FAILURE_REASON_LABELS[run.failureReason]}
              （{FAILURE_CLASSIFICATION_LABELS[run.failureClassification]}）
            </dd>
          </>
        ) : null}
      </dl>
      {run.status === "running" ? (
        <p role="status" className="text-body-sm">
          実行中です。完了すると自動で結果を表示します。
        </p>
      ) : run.status === "failed" ? (
        <p role="alert" className="text-body-sm text-destructive">
          この実行は失敗しました。候補は作成されていません。
        </p>
      ) : run.candidateCount === 0 ? (
        <p role="status" className="text-body-sm">
          完了しました。新しい候補はありません（変更なし）。
        </p>
      ) : (
        <p role="status" className="text-body-sm">
          完了しました。確認待ちの候補を下の一覧で確認してください。
        </p>
      )}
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

function ManualShadowRun({
  sourceId,
  headingId,
  heading,
  label,
  description,
  initialResult,
  runResultAction,
}: ManualShadowRunProps & {
  readonly sourceId: ManualImportSourceId;
  readonly headingId: string;
  readonly heading: string;
  readonly label: string;
  readonly description: string;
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
      const response = await fetch("/api/official-import/shadow", {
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
    <section className="flex flex-col gap-sm" aria-labelledby={headingId}>
      <div className="flex flex-col gap-2xs">
        <SectionHeading id={headingId}>{heading}</SectionHeading>
        <p className="text-body-sm text-muted-foreground">{description}</p>
      </div>
      <div>
        <Button
          type="button"
          disabled={
            startStatus === "starting" ||
            startStatus === "started" ||
            latestIsRunning
          }
          onClick={start}
        >
          {startStatus === "starting" ? "取得を開始中…" : label}
        </Button>
      </div>
      {startStatus === "started" ? (
        <p role="status" className="text-body-sm">
          取得を開始しました。結果が記録されると自動で表示します。
        </p>
      ) : null}
      {startStatus === "failed" ? (
        <p role="alert" className="text-body-sm text-destructive">
          取得を開始できませんでした。権限と通信状態を確認してください。
        </p>
      ) : null}
      <div className="flex flex-col gap-2xs">
        <h3 className="text-body-sm font-semibold">直近の実行結果</h3>
        <RunResultSummary state={result} />
      </div>
      {pollFailed && !pollExhausted ? (
        <p className="text-body-sm text-muted-foreground">
          実行結果の確認に失敗しました。自動で再確認します。
        </p>
      ) : null}
      {pollExhausted ? (
        <p className="text-body-sm text-muted-foreground">
          結果の自動確認を終了しました。画面を更新して結果を確認してください。
        </p>
      ) : null}
    </section>
  );
}

export function KabukiManualShadowRun(props: ManualShadowRunProps) {
  return (
    <ManualShadowRun
      {...props}
      sourceId="event.kabuki-bito.schedule"
      headingId="kabuki-run-heading"
      heading="歌舞伎の手動取得"
      label="歌舞伎を手動取得"
      description="公式情報を一度だけ確認し、解析できた内容を確認待ち候補にします。自動承認・反映はしません。実行結果はこの欄に自動で表示され、完了すると候補と保留ページの表示も更新されます。"
    />
  );
}

export function ShochikuTicketManualShadowRun(props: ManualShadowRunProps) {
  return (
    <ManualShadowRun
      {...props}
      sourceId="ticket.shochiku.schedule"
      headingId="shochiku-ticket-run-heading"
      heading="チケット販売情報の手動取得"
      label="チケット販売情報を手動取得"
      description="歌舞伎美人の発売情報とチケットWeb松竹の詳細日程を読み、確認待ち候補にします。Eventとの対応が不明なものは保留され、自動承認・反映はしません。"
    />
  );
}

export function TakarazukaEventManualShadowRun(props: ManualShadowRunProps) {
  return (
    <ManualShadowRun
      {...props}
      sourceId="event.takarazuka.revue"
      headingId="takarazuka-event-run-heading"
      heading="宝塚の公演情報の手動取得"
      label="宝塚の公演情報を手動取得"
      description="宝塚大劇場・東京宝塚劇場の公式公演情報を確認待ち候補にします。自動承認・反映はしません。日別表が未掲載の公演は開演日時なしのEvent候補です。"
    />
  );
}

export function TakarazukaTicketManualShadowRun(props: ManualShadowRunProps) {
  return (
    <ManualShadowRun
      {...props}
      sourceId="ticket.takarazuka.revue-general-sale"
      headingId="takarazuka-ticket-run-heading"
      heading="宝塚のチケット販売情報の手動取得"
      label="宝塚のチケット販売情報を手動取得"
      description="先に宝塚の公演候補を確認・反映し、変更なしの再取得を確認してください。公式公演一覧の一般前売日と、公開済み公演別ページの友の会・共通ID＋抽選日程を確認待ち候補にします。未掲載情報は推測せず、自動承認・反映もしません。"
    />
  );
}

export function MemeTokyoManualShadowRun(props: ManualShadowRunProps) {
  return (
    <ManualShadowRun
      {...props}
      sourceId="event.meme-tokyo.calendar"
      headingId="meme-tokyo-run-heading"
      heading="MEME TOKYO.の公演情報の手動取得"
      label="MEME TOKYO.の公演情報を手動取得"
      description="MEME TOKYO.公式サイトのカレンダー（SKIYAKI）を一度だけ確認し、解析できた公演情報を確認待ち候補にします。自動承認・反映はしません。"
    />
  );
}

export function ArcanaProjectManualShadowRun(props: ManualShadowRunProps) {
  return (
    <ManualShadowRun
      {...props}
      sourceId="event.arcana-project.calendar"
      headingId="arcana-project-run-heading"
      heading="ARCANA PROJECTの公演情報の手動取得"
      label="ARCANA PROJECTの公演情報を手動取得"
      description="ARCANA PROJECT公式サイトのカレンダー（SKIYAKI）を一度だけ確認し、解析できた公演情報を確認待ち候補にします。自動承認・反映はしません。"
    />
  );
}

export function SayonaraStayTuneManualShadowRun(props: ManualShadowRunProps) {
  return (
    <ManualShadowRun
      {...props}
      sourceId="event.sayostay.schedule"
      headingId="sayostay-run-heading"
      heading="さよならステイチューンの公演情報の手動取得"
      label="さよならステイチューンの公演情報を手動取得"
      description="さよならステイチューン公式サイトのスケジュール（Bitfan）を一度だけ確認し、解析できた公演情報を確認待ち候補にします。自動承認・反映はしません。"
    />
  );
}
