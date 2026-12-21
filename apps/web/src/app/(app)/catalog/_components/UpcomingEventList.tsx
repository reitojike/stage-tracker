import {
  isCanceled,
  type GroupId,
  type TokyoCalendarDate,
} from "@stage-tracker/domain";
import { CompactList, ListRowLink, SectionHeading } from "@stage-tracker/ui";
import type { EventCatalogEntry } from "@/lib/data";
import {
  formatTokyoCalendarDateJa,
  formatTokyoCalendarDateWithYearJa,
} from "@/lib/tokyo-format";
import { catalogListEventHref } from "../_lib/catalog-links";
import { ClassificationBadges } from "./ClassificationBadges";

export interface UpcomingEventListProps {
  readonly entries: readonly EventCatalogEntry[];
  readonly groupNameById: ReadonlyMap<GroupId, string>;
  readonly query?: string;
}

function formatUpcomingDateRangeJa(
  startsOn: TokyoCalendarDate,
  endsOn: TokyoCalendarDate,
): string {
  const start = formatTokyoCalendarDateWithYearJa(startsOn);
  if (startsOn === endsOn) {
    return start;
  }
  const end =
    startsOn.slice(0, 4) === endsOn.slice(0, 4)
      ? formatTokyoCalendarDateJa(endsOn)
      : formatTokyoCalendarDateWithYearJa(endsOn);
  return `${start} 〜 ${end}`;
}

/**
 * `/catalog?mode=list`（「今後の公演一覧」）の公演リスト表示。
 * `entries` は呼び出し側で `startsOn` 昇順へ整列済みの今日以降（`endsOn >= today`）
 * の Event 一覧を受け取り、公演名・開催期間・会場・分類バッジを描画する。
 */
export function UpcomingEventList({
  entries,
  groupNameById,
  query = "",
}: UpcomingEventListProps) {
  return (
    <section aria-label="今後の公演一覧" className="flex flex-col gap-sm">
      <SectionHeading className="flex items-baseline justify-between">
        今後の公演{" "}
        <span className="font-normal text-muted-foreground">
          {entries.length}件
        </span>
      </SectionHeading>
      <CompactList>
        {entries.map((entry) => (
          <li key={entry.event.id}>
            <ListRowLink href={catalogListEventHref(entry.event.id, query)}>
              <span className="flex flex-col gap-2xs">
                <span className="font-performance text-title font-medium text-foreground">
                  {entry.event.title}
                </span>
                <span className="text-body-sm text-muted-foreground">
                  {formatUpcomingDateRangeJa(
                    entry.event.startsOn,
                    entry.event.endsOn,
                  )}
                  {entry.event.venue !== null ? ` ・ ${entry.event.venue}` : ""}
                </span>
                <ClassificationBadges
                  classification={entry.classification}
                  groupNameById={groupNameById}
                  canceled={isCanceled(entry.event)}
                />
              </span>
            </ListRowLink>
          </li>
        ))}
      </CompactList>
    </section>
  );
}
