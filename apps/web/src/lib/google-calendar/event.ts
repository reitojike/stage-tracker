import { isRenderableHttpUrl } from "@stage-tracker/domain";

type Snapshot = {
  id: string;
  event_id: string;
  starts_at: string;
  ends_at: string | null;
  doors_at: string | null;
  events: { title: string; venue: string | null; source_url: string | null };
};

const timeZone = "Asia/Tokyo";
const doorsFormat = new Intl.DateTimeFormat("ja-JP", {
  timeZone,
  dateStyle: "short",
  timeStyle: "short",
});

export function buildCalendarEvent(row: Snapshot) {
  const { title, venue, source_url } = row.events;
  const end =
    row.ends_at ??
    new Date(Date.parse(row.starts_at) + 3 * 60 * 60 * 1000).toISOString();
  const detail = new URL(
    `/catalog/events/${row.event_id}`,
    "https://stage-tracker.com",
  );
  detail.searchParams.set("occurrence", row.id);
  return {
    summary: title,
    start: { dateTime: row.starts_at, timeZone },
    end: { dateTime: end, timeZone },
    ...(venue ? { location: venue } : {}),
    description: [
      row.doors_at && `開場 ${doorsFormat.format(new Date(row.doors_at))}`,
      row.ends_at === null && "終演時刻未定",
      detail.href,
      source_url &&
        isRenderableHttpUrl(source_url) &&
        source_url
          .replaceAll("&", "&amp;")
          .replaceAll("<", "&lt;")
          .replaceAll(">", "&gt;"),
    ]
      .filter(Boolean)
      .join("\n"),
  };
}
