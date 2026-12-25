import { expect, it } from "vitest";
import { buildCalendarEvent } from "./event";

const row = {
  id: "show",
  event_id: "play",
  starts_at: "2026-12-31T22:00:00+09:00",
  ends_at: null,
  doors_at: null,
  events: { title: "年越し公演", venue: null, source_url: null },
  tickets: ["secret"],
  attendees: ["other"],
};
const detail = "https://stage-tracker.com/catalog/events/play?occurrence=show";

it("終演未定なら年をまたいで3時間加算し、任意項目や個人情報を補わない", () => {
  expect(buildCalendarEvent(row)).toEqual({
    summary: "年越し公演",
    start: { dateTime: row.starts_at, timeZone: "Asia/Tokyo" },
    end: { dateTime: "2026-12-31T16:00:00.000Z", timeZone: "Asia/Tokyo" },
    description: `終演時刻未定\n${detail}`,
  });
});
it("指定の終演・会場・東京時間の開場・公式ページを含める", () => {
  const ends_at = "2027-01-01T00:30:00+09:00";
  const event = buildCalendarEvent({
    ...row,
    ends_at,
    doors_at: "2026-12-31T12:30:00Z",
    events: {
      title: "年越し公演",
      venue: "大劇場",
      source_url: "https://example.org/",
    },
  });
  expect(event.end).toEqual({ dateTime: ends_at, timeZone: "Asia/Tokyo" });
  expect(event.location).toBe("大劇場");
  expect(event.description).toBe(
    `開場 2026/12/31 21:30\n${detail}\nhttps://example.org/`,
  );
});
