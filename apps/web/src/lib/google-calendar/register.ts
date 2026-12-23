import "server-only";
import { buildCalendarEvent } from "./event";
import { insertCalendarEvent } from "./privileged/insert";

export function registerCalendarEvent(
  calendarId: string,
  row: Parameters<typeof buildCalendarEvent>[0],
) {
  return insertCalendarEvent(calendarId, buildCalendarEvent(row));
}
