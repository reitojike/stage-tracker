import {
  AnchorButton,
  BackLink,
  PageHeading,
  SectionHeading,
  StatePanel,
} from "@stage-tracker/ui";
import { READ_FAILURE_RETRY_HINT_JA } from "@/app/_lib/read-state";
import {
  SCHEDULE_EXPORT_DOWNLOAD_LABEL_JA,
  SCHEDULE_EXPORT_DOWNLOAD_PATH,
  SCHEDULE_EXPORT_FAILED_TITLE_JA,
  SCHEDULE_EXPORT_IMPORT_HEADING_JA,
  SCHEDULE_EXPORT_IMPORT_NOTE_JA,
  SCHEDULE_EXPORT_IMPORT_STEPS_JA,
  SCHEDULE_EXPORT_INTRO_JA,
  SCHEDULE_EXPORT_SHARING_HEADING_JA,
  SCHEDULE_EXPORT_SHARING_OWNER_JA,
  SCHEDULE_EXPORT_SHARING_RECIPIENT_JA,
  SCHEDULE_EXPORT_TITLE_JA,
} from "./export-copy";

type ScheduleExportPageProps = {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/**
 * 個人予定の書き出し画面（Spec 007 の移行手段、Spec 012 の共有の切り替え案内）。
 * 到達可能性は `proxy.ts` の default-deny で保証される。ファイルの中身は
 * `./download/route.ts` が認証済み本人の予定だけから作るため、この画面自身は
 * 予定を読まない。
 */
export default async function ScheduleExportPage({
  searchParams,
}: ScheduleExportPageProps) {
  const { error } = await searchParams;
  const readFailed = error === "read-failed";

  return (
    <div className="flex flex-col gap-section">
      <div className="flex flex-col gap-md">
        <BackLink href="/mypage">マイページへ戻る</BackLink>
        <PageHeading>{SCHEDULE_EXPORT_TITLE_JA}</PageHeading>
        <p className="text-body-sm text-muted-foreground">
          {SCHEDULE_EXPORT_INTRO_JA}
        </p>
        {readFailed ? (
          <StatePanel
            variant="error"
            title={SCHEDULE_EXPORT_FAILED_TITLE_JA}
            description={READ_FAILURE_RETRY_HINT_JA}
          />
        ) : null}
        <AnchorButton href={SCHEDULE_EXPORT_DOWNLOAD_PATH} download>
          {SCHEDULE_EXPORT_DOWNLOAD_LABEL_JA}
        </AnchorButton>
      </div>
      <section
        className="flex flex-col gap-sm"
        aria-labelledby="schedule-export-import-heading"
      >
        <SectionHeading id="schedule-export-import-heading">
          {SCHEDULE_EXPORT_IMPORT_HEADING_JA}
        </SectionHeading>
        <ol className="flex list-decimal flex-col gap-xs pl-lg text-body-sm">
          {SCHEDULE_EXPORT_IMPORT_STEPS_JA.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <p className="text-body-sm text-muted-foreground">
          {SCHEDULE_EXPORT_IMPORT_NOTE_JA}
        </p>
      </section>
      <section
        className="flex flex-col gap-sm"
        aria-labelledby="schedule-export-sharing-heading"
      >
        <SectionHeading id="schedule-export-sharing-heading">
          {SCHEDULE_EXPORT_SHARING_HEADING_JA}
        </SectionHeading>
        <ul className="flex list-disc flex-col gap-xs pl-lg text-body-sm">
          <li>{SCHEDULE_EXPORT_SHARING_OWNER_JA}</li>
          <li>{SCHEDULE_EXPORT_SHARING_RECIPIENT_JA}</li>
        </ul>
      </section>
    </div>
  );
}
