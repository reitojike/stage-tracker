"use client";
import { useEffect, useState } from "react";
import { Button } from "@stage-tracker/ui";
import { registerCalendar } from "@/lib/actions/registerCalendar";

const messages = {
  success: "Google カレンダーに登録しました。",
  missing:
    "専用の Google カレンダーが未登録です。管理者に登録を依頼してください。",
  failed:
    "登録を確認できませんでした。再度押す前に Google カレンダーをご確認ください。",
};

export function RegisterCalendarButton({
  occurrenceId,
}: {
  occurrenceId: string;
}) {
  const [state, setState] = useState<keyof typeof messages | "pending" | null>(
    null,
  );
  useEffect(() => {
    if (!state || state === "pending") return;
    const timer = setTimeout(() => setState(null), 8000);
    return () => clearTimeout(timer);
  }, [state]);

  async function submit() {
    setState("pending");
    try {
      setState(await registerCalendar(occurrenceId));
    } catch {
      setState("failed");
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-sm">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={state === "pending"}
        onClick={submit}
        aria-description="Google カレンダーに1件追加します。後の変更や中止は反映されません。"
      >
        {state === "pending" ? "登録中…" : "参加する"}
      </Button>
      <span role="status" className="text-body-sm">
        {state && state !== "pending" ? messages[state] : null}
      </span>
    </div>
  );
}
