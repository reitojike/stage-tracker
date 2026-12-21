import {
  CATALOG_FRESHNESS_WINDOW_DAYS,
  instantToTokyoCalendarDate,
  type CatalogFreshnessMark,
  type CatalogSourceCheck,
} from "@stage-tracker/domain";
import { AnchorButton, Badge } from "@stage-tracker/ui";
import { formatTokyoCalendarDateWithYearJa } from "@/lib/tokyo-format";

/**
 * Issue #1142 presentation shared by 公演 (Event detail) and 受付 (`/tickets`).
 * The meaning comes from `deriveCatalogFreshness`; these components only
 * render it, so every screen uses the same labels and wording.
 *
 * 最終確認日 is the day a completed official import compared the catalog with
 * the official page. It advances even when nothing changed, so the copy
 * always says 「公式と照合した日」 and never suggests a content change date.
 */
export const CATALOG_FRESHNESS_MARK_LABEL_JA = {
  new: "新着",
  updated: "更新",
} as const satisfies Record<CatalogFreshnessMark, string>;

const MARK_DESCRIPTION_JA: Record<CatalogFreshnessMark, string> = {
  new: `追加から${CATALOG_FRESHNESS_WINDOW_DAYS}日以内`,
  updated: `主な内容が${CATALOG_FRESHNESS_WINDOW_DAYS}日以内に変わりました`,
};

export const LAST_CHECKED_LABEL_JA = "最終確認日（公式と照合した日）";
export const LAST_CHECKED_NOTE_JA =
  "内容が変わった日ではありません。変更がなくても、公式と照合するたびに更新されます。";

function sourceHost(sourceUrl: string): string {
  return new URL(sourceUrl).hostname;
}

function checkedOn(sourceCheck: CatalogSourceCheck): string {
  return formatTokyoCalendarDateWithYearJa(
    instantToTokyoCalendarDate(sourceCheck.checkedAt),
  );
}

export function CatalogFreshnessBadge({
  mark,
}: {
  readonly mark: CatalogFreshnessMark | null;
}) {
  if (mark === null) return null;
  return (
    <Badge variant="outline" title={MARK_DESCRIPTION_JA[mark]}>
      {CATALOG_FRESHNESS_MARK_LABEL_JA[mark]}
    </Badge>
  );
}

/**
 * Compact one-line form for list rows. It is plain text because list rows
 * are already a link to the detail screen.
 */
export function CatalogSourceCheckCaption({
  sourceCheck,
}: {
  readonly sourceCheck: CatalogSourceCheck | null;
}) {
  if (sourceCheck === null) return null;
  return (
    <span className="text-caption text-muted-foreground break-words">
      出典：{sourceHost(sourceCheck.sourceUrl)}・{LAST_CHECKED_LABEL_JA}：
      {checkedOn(sourceCheck)}
    </span>
  );
}

/** Definition-list rows for detail screens, with the source as a link. */
export function CatalogSourceCheckDetails({
  sourceCheck,
}: {
  readonly sourceCheck: CatalogSourceCheck | null;
}) {
  if (sourceCheck === null) return null;
  return (
    <>
      <div className="flex flex-col gap-2xs">
        <dt className="text-caption text-muted-foreground">出典</dt>
        <dd className="min-w-0 text-body-sm [overflow-wrap:anywhere]">
          <AnchorButton
            href={sourceCheck.sourceUrl}
            target="_blank"
            rel="noreferrer noopener"
            variant="link"
            size="sm"
            className="h-auto max-w-full justify-start px-0 whitespace-normal break-all"
          >
            {sourceHost(sourceCheck.sourceUrl)}
          </AnchorButton>
        </dd>
      </div>
      <div className="flex flex-col gap-2xs">
        <dt className="text-caption text-muted-foreground">
          {LAST_CHECKED_LABEL_JA}
        </dt>
        <dd className="flex flex-col gap-2xs">
          <span className="text-body-sm text-foreground">
            {checkedOn(sourceCheck)}
          </span>
          <span className="text-caption text-muted-foreground">
            {LAST_CHECKED_NOTE_JA}
          </span>
        </dd>
      </div>
    </>
  );
}
