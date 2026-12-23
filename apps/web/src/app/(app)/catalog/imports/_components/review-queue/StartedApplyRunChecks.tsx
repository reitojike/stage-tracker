"use client";

import { useState, useTransition } from "react";
import { Button } from "@stage-tracker/ui";
import type { OfficialImportApplyResultAction, StartedApplyRun } from "./types";

interface ApplyResultMessage {
  readonly role: "status" | "alert";
  readonly text: string;
}

const APPLY_RESULT_UNCONFIRMED: ApplyResultMessage = {
  role: "alert",
  text: "反映結果を確認できませんでした。画面を更新して候補の状態を確認してください。",
};

function applyResultMessage(outcome: string): ApplyResultMessage {
  if (outcome === "pending") {
    return {
      role: "status",
      text: "反映処理はまだ完了していません。しばらくしてから再度確認してください。",
    };
  }
  if (outcome === "applied") {
    return {
      role: "status",
      text: "カタログへの反映を確認しました。画面を更新すると一覧に反映されます。",
    };
  }
  if (outcome === "freshness_refused") {
    return {
      role: "alert",
      text: "最新の公式情報として扱えないため、この候補は反映しませんでした。新しい候補を取り込み、再確認してください。",
    };
  }
  if (outcome === "not_applied") {
    return {
      role: "alert",
      text: "反映は完了しませんでした。画面を更新して候補の状態を確認してください。",
    };
  }
  return APPLY_RESULT_UNCONFIRMED;
}

// A manual, single read of one started run. It never starts another run.
// Rendered by the queue so the check survives the candidate row leaving it.
export function StartedApplyRunCheck({
  title,
  read,
}: {
  title: string;
  read: () => ReturnType<OfficialImportApplyResultAction>;
}) {
  const [isPending, startTransition] = useTransition();
  const [resultMessage, setResultMessage] = useState<ApplyResultMessage | null>(
    null,
  );

  function checkResult() {
    setResultMessage(null);
    startTransition(async () => {
      let result: Awaited<ReturnType<OfficialImportApplyResultAction>>;
      try {
        result = await read();
      } catch {
        // Fixed clue only; the rejected request's detail is not surfaced.
        console.warn("[official import apply result] check request failed");
        setResultMessage(APPLY_RESULT_UNCONFIRMED);
        return;
      }
      // Server errors are never copied to the UI; the result stays unconfirmed.
      if (result?.serverError || result?.validationErrors || !result?.data) {
        setResultMessage(APPLY_RESULT_UNCONFIRMED);
        return;
      }
      setResultMessage(applyResultMessage(result.data.outcome));
    });
  }

  return (
    <li className="flex flex-col gap-2xs">
      <p className="text-body-sm">{title}</p>
      <div>
        <Button
          type="button"
          variant="outline"
          disabled={isPending}
          onClick={checkResult}
        >
          反映結果を確認
        </Button>
      </div>
      {resultMessage === null ? null : (
        <p
          role={resultMessage.role}
          className={
            resultMessage.role === "alert"
              ? "text-body-sm text-destructive"
              : "text-body-sm"
          }
        >
          {resultMessage.text}
        </p>
      )}
    </li>
  );
}

export function StartedApplyRunChecks({
  runs,
  applyResultAction,
}: {
  runs: readonly StartedApplyRun[];
  applyResultAction: OfficialImportApplyResultAction;
}) {
  return (
    <section className="flex flex-col gap-xs" aria-label="開始した反映処理">
      <h2 className="font-semibold">開始した反映処理</h2>
      <p className="text-body-sm text-muted-foreground">
        再読み込み後は、一覧で反映処理中の候補を確認できます。
      </p>
      <ul className="flex flex-col gap-sm">
        {runs.map((run) => (
          <StartedApplyRunCheck
            key={run.workflowRunId}
            title={run.title}
            read={() =>
              applyResultAction({
                candidateId: run.candidateId,
                workflowRunId: run.workflowRunId,
              })
            }
          />
        ))}
      </ul>
    </section>
  );
}
