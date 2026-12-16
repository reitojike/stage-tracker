"use client";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useAction } from "next-safe-action/hooks";
import { Button, Field, Input } from "@stage-tracker/ui";
import { cancelScheduleContactRequestAction } from "@/lib/actions/schedule/schedule-contact-actions";
import { fieldErrorMessage } from "@/lib/actions/validationErrors";

/**
 * 新しい登録の申請は停止済み（Issue #1036、Spec 013）のため、このフォームは
 * 送った申請の取消だけを扱う。取消は申請時に入力した完全一致メールで行い、
 * 受付結果から相手の存在や削除件数を知らせない。
 */
export function RequestContactForm() {
  const [email, setEmail] = useState("");
  const router = useRouter();
  const [notice, setNotice] = useState<string | null>(null);
  const cancel = useAction(cancelScheduleContactRequestAction, {
    onSuccess: () => {
      setEmail("");
      setNotice("取消の操作を受け付けました。");
      router.refresh();
    },
  });
  const busy = cancel.isExecuting;
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setNotice(null);
    cancel.reset();
    cancel.execute({ recipientEmail: email });
  }
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-sm">
      <Field
        id="contact-request-email"
        label="相手の登録メールアドレス"
        required
        description="送った申請を取り消すときは、申請時に入力したアドレスを指定してください。"
        error={
          fieldErrorMessage(cancel.result.validationErrors, "recipientEmail")
            ? "メールアドレスを確認してください。"
            : undefined
        }
      >
        <Input
          name="recipientEmail"
          value={email}
          onChange={(event) => setEmail(event.currentTarget.value)}
          type="email"
          autoComplete="off"
          required
          disabled={busy}
        />
      </Field>
      <div className="flex flex-wrap gap-sm">
        <Button type="submit" variant="outline" disabled={busy}>
          {busy ? "取消中…" : "申請を取り消す"}
        </Button>
      </div>
      {cancel.result.serverError ? (
        <p role="alert" className="text-body-sm text-destructive">
          {cancel.result.serverError.message}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="text-body-sm">
          {notice}
        </p>
      ) : null}
    </form>
  );
}
