import { CompactList, ListRowLink, SectionHeading } from "@stage-tracker/ui";

export function ScheduleAndEventSection({
  canCreateEvent,
}: {
  canCreateEvent: boolean;
}) {
  if (!canCreateEvent) return null;
  return (
    <section
      aria-labelledby="mypage-schedule-event-heading"
      className="flex flex-col gap-sm border-b-2 border-border pb-lg"
    >
      <SectionHeading id="mypage-schedule-event-heading">
        イベント
      </SectionHeading>
      <CompactList>
        <li>
          <ListRowLink href="/catalog/events/new">イベントを追加</ListRowLink>
        </li>
        <li>
          <ListRowLink href="/catalog/imports">公式情報の確認</ListRowLink>
        </li>
      </CompactList>
    </section>
  );
}
