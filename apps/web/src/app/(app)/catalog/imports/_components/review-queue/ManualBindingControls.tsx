"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AnchorButton, Button, Input } from "@stage-tracker/ui";
import type { OfficialImportReviewCandidate } from "@/lib/data/reads/official-import-review-types";
import type {
  BindableEvent,
  OfficialImportBindAction,
  OfficialImportEventLookupAction,
} from "./types";

function eventIdFromInput(value: string): string | null {
  const trimmed = value.trim();
  const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
  if (id.test(trimmed)) return trimmed;
  try {
    const url = new URL(trimmed);
    if (
      url.origin !== "https://stage-tracker.com" &&
      url.origin !== window.location.origin
    )
      return null;
    const match = /^\/catalog\/events\/([0-9a-f-]+)\/?$/iu.exec(url.pathname);
    return match !== null && id.test(match[1] ?? "")
      ? (match[1] ?? null)
      : null;
  } catch {
    return null;
  }
}

export interface BindingControlsCopy {
  readonly heading: string;
  readonly description: string;
  readonly suggestionHeading: string;
  readonly suggestionDescription: string;
  readonly confirmLabel: string;
  readonly failureMessage: string;
  readonly completedMessage: string | null;
}

const TICKET_BINDING_COPY: BindingControlsCopy = {
  heading: "既存Eventに紐づける",
  description:
    "公演名や期間が一致しない場合は、正しいEventを確認して指定できます。",
  suggestionHeading: "もしかしてこのEvent？",
  suggestionDescription:
    "会場と公演年から探した候補です。公演名・期間を元ページと照らして選んでください。",
  confirmLabel: "このEventに紐づけて承認",
  failureMessage: "紐づけを保存できませんでした。",
  completedMessage: null,
};

export const EVENT_MERGE_COPY: BindingControlsCopy = {
  heading: "既存イベントに統合する",
  description:
    "別の公式ページが同じ公演を掲載している場合は、統合先のイベントを確認して指定できます。統合先のタイトル・出典は保たれ、出演グループと公演回は追加されます。",
  suggestionHeading: "統合先の候補",
  suggestionDescription:
    "公演名の核・日付・会場の照合から示した候補です。昼夜公演など別の公演でないかを元ページと照らして選んでください。",
  confirmLabel: "このイベントを統合先に確定",
  failureMessage: "統合先を保存できませんでした。",
  completedMessage:
    "統合先を確定しました。この取り込み元を再取得すると、統合内容を確認して承認できる候補になります。",
};

export function ManualBindingControls({
  candidate,
  bindAction,
  lookupEventAction,
  copy = TICKET_BINDING_COPY,
}: {
  candidate: OfficialImportReviewCandidate;
  bindAction: OfficialImportBindAction;
  lookupEventAction: OfficialImportEventLookupAction;
  copy?: BindingControlsCopy;
}) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [preview, setPreview] = useState<BindableEvent | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [completed, setCompleted] = useState(false);

  function lookup() {
    const eventId = eventIdFromInput(value);
    setPreview(null);
    setErrorMessage(null);
    if (eventId === null) {
      setErrorMessage("EventのURLまたはIDを入力してください。");
      return;
    }
    startTransition(async () => {
      const result = await lookupEventAction({ eventId });
      if (result?.serverError || result?.validationErrors || !result?.data) {
        setErrorMessage(
          result?.serverError?.message ?? "Eventを確認できませんでした。",
        );
        return;
      }
      setPreview(result.data);
    });
  }

  function bind() {
    if (preview === null) return;
    setErrorMessage(null);
    startTransition(async () => {
      const result = await bindAction({
        candidateId: candidate.id,
        eventId: preview.id,
      });
      if (result?.serverError || result?.validationErrors || !result?.data) {
        setErrorMessage(result?.serverError?.message ?? copy.failureMessage);
        return;
      }
      setCompleted(true);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-xs rounded-lg border border-border p-sm">
      <p className="text-body-sm font-semibold">{copy.heading}</p>
      <p className="text-body-sm text-muted-foreground">{copy.description}</p>
      {(candidate.suggestedEvents?.length ?? 0) > 0 ? (
        <div className="flex flex-col gap-2xs">
          <p className="text-body-sm font-semibold">{copy.suggestionHeading}</p>
          <p className="text-body-sm text-muted-foreground">
            {copy.suggestionDescription}
          </p>
          {candidate.suggestedEvents?.map((event) => (
            <Button
              key={event.id}
              type="button"
              variant="outline"
              disabled={isPending || completed}
              onClick={() => {
                setValue(event.id);
                setPreview(event);
                setErrorMessage(null);
              }}
            >
              {event.title} / {event.venue ?? "会場未設定"} / {event.startsOn}〜
              {event.endsOn}
            </Button>
          ))}
        </div>
      ) : null}
      <label htmlFor={`binding-event-${candidate.id}`} className="text-body-sm">
        Event URL または ID
      </label>
      <Input
        id={`binding-event-${candidate.id}`}
        value={value}
        disabled={isPending || completed}
        onChange={(event) => {
          setValue(event.target.value);
          setPreview(null);
        }}
      />
      <div>
        <Button
          type="button"
          variant="outline"
          disabled={isPending || completed}
          onClick={lookup}
        >
          Eventを確認
        </Button>
      </div>
      {preview !== null ? (
        <div className="flex flex-col gap-2xs rounded-lg bg-muted p-sm text-body-sm">
          <p>
            {preview.title} / {preview.venue ?? "会場未設定"}
          </p>
          <p>
            {preview.startsOn}〜{preview.endsOn}
          </p>
          <AnchorButton
            href={`/catalog/events/${preview.id}`}
            target="_blank"
            rel="noreferrer noopener"
            variant="link"
            size="sm"
          >
            Event詳細を開く
          </AnchorButton>
          <Button
            type="button"
            disabled={isPending || completed}
            onClick={bind}
          >
            {copy.confirmLabel}
          </Button>
        </div>
      ) : null}
      {completed && copy.completedMessage !== null ? (
        <p role="status" className="text-body-sm">
          {copy.completedMessage}
        </p>
      ) : null}
      {errorMessage !== null ? (
        <p role="alert" className="text-body-sm text-destructive">
          {errorMessage}
        </p>
      ) : null}
    </div>
  );
}
