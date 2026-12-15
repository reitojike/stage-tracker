import { tokyoCalendarDateSchema } from "@stage-tracker/domain";
import { StatePanel } from "@stage-tracker/ui";
import {
  PERSONAL_SCHEDULE_CREATION_STOPPED_JA,
  PERSONAL_SCHEDULE_CREATION_STOPPED_TITLE_JA,
} from "@/lib/actions/schedule/schedule-creation-stopped";
import { BackLink, PageHeading } from "../_components/PageChrome";

type NewSchedulePageProps = {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/**
 * Personal Schedule create route. Lifecycle semantics belong to Spec 007;
 * route and back-link behavior are runtime-owned.
 *
 * 個人予定の新規作成は停止済み（Issue #1036）。既存のブックマークや履歴から
 * 開かれた場合も作成フォームは出さず、Google カレンダーへの案内だけを表示する。
 * `createScheduleEntryAction` も同じ理由で拒否する。
 */
function resolvePrefillDate(rawDate: string | undefined): string | undefined {
  if (rawDate === undefined) {
    return undefined;
  }
  // 不正/欠如時は日付なしの戻り先（runtime contract）- エラー表示は
  // 出さず、静かに無視する。
  return tokyoCalendarDateSchema.safeParse(rawDate).success
    ? rawDate
    : undefined;
}

export default async function NewSchedulePage({
  searchParams,
}: NewSchedulePageProps) {
  const params = await searchParams;
  const rawDate = typeof params.date === "string" ? params.date : undefined;
  const prefillDate = resolvePrefillDate(rawDate);
  const backHref = prefillDate ? `/calendar?date=${prefillDate}` : "/calendar";

  return (
    <div className="flex flex-col gap-4">
      <BackLink href={backHref}>カレンダーへ戻る</BackLink>
      <PageHeading>予定を追加</PageHeading>
      <StatePanel
        variant="unavailable"
        title={PERSONAL_SCHEDULE_CREATION_STOPPED_TITLE_JA}
        description={PERSONAL_SCHEDULE_CREATION_STOPPED_JA}
      />
    </div>
  );
}
