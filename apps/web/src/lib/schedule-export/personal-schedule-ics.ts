import type { PersonalScheduleEntry, UserId } from "@stage-tracker/domain";

/**
 * 既存の個人予定を Google カレンダーへ移すための ICS（RFC 5545）書き出し
 * （Spec 007 の段階的廃止「移行手段の提供」）。
 *
 * 純粋関数として、本人の entry 配列から VCALENDAR 文字列を作る。
 * - 書き出し対象は `ownerId` が owner の entry だけ。取得経路
 *   （`listOwnPersonalSchedule`）でも絞り込むが、ここでも重ねて除外し、
 *   他の利用者の予定（自分宛に共有された予定を含む）が書き出しへ混ざらないようにする。
 * - all-day は `VALUE=DATE` で表し、RFC 5545 に従い DTEND は終了日の翌日（排他的）にする。
 *   Asia/Tokyo の calendar date をそのまま日付として書くため、取り込み先のタイムゾーンに
 *   よって日付がずれない。
 * - time-bounded は UTC の DATE-TIME（末尾 `Z`）で表す。終了未確定（`endsAt === null`）の
 *   entry には DTEND を書かず、暗黙の終了時刻を補わない（Spec 007 PS-008）。
 * - blocking は空き時間の扱い（TRANSP）へ写す。true は OPAQUE（予定あり）、
 *   false は TRANSPARENT（空き時間として扱う）。
 */

const CRLF = "\r\n";
const MAX_LINE_OCTETS = 75;
const PRODID = "-//stage-tracker//Personal Schedule Export//JA";
const UID_DOMAIN = "personal-schedule.stage-tracker";

export const PERSONAL_SCHEDULE_ICS_FILENAME =
  "stage-tracker-personal-schedule.ics";
export const PERSONAL_SCHEDULE_ICS_CONTENT_TYPE =
  "text/calendar; charset=utf-8";

export interface BuildPersonalScheduleIcsOptions {
  /** 認証済み session から得た書き出し本人の id。これ以外が owner の entry は書き出さない。 */
  readonly ownerId: UserId;
  /** DTSTAMP に使う書き出し時刻。 */
  readonly generatedAt: Date;
}

/** RFC 5545 3.3.11 TEXT の escape。 */
export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/gu, "\\\\")
    .replace(/;/gu, "\\;")
    .replace(/,/gu, "\\,")
    .replace(/\r\n|\r|\n/gu, "\\n");
}

/**
 * RFC 5545 3.1 の行折り返し。1行は CRLF を除き 75 octet 以内とし、
 * 続きの行は空白1文字で始める。UTF-8 の多バイト文字の途中では折らない。
 */
export function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let current = "";
  let currentOctets = 0;
  let limit = MAX_LINE_OCTETS;
  for (const char of line) {
    const octets = encoder.encode(char).length;
    if (currentOctets + octets > limit) {
      parts.push(current);
      current = "";
      currentOctets = 0;
      // 継続行の先頭の空白1 octet 分を差し引く。
      limit = MAX_LINE_OCTETS - 1;
    }
    current += char;
    currentOctets += octets;
  }
  parts.push(current);
  return parts.join(`${CRLF} `);
}

function pad(value: number, length = 2): string {
  return String(value).padStart(length, "0");
}

function formatUtcDateTime(date: Date): string {
  return (
    `${pad(date.getUTCFullYear(), 4)}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

function parseCalendarDate(value: string): { y: number; m: number; d: number } {
  const [y, m, d] = value.split("-").map(Number);
  return { y: y ?? 0, m: m ?? 0, d: d ?? 0 };
}

function formatCalendarDate(value: string, addDays = 0): string {
  const { y, m, d } = parseCalendarDate(value);
  const date = new Date(Date.UTC(y, m - 1, d + addDays));
  return `${pad(date.getUTCFullYear(), 4)}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}`;
}

const TOKYO_OFFSET_MS = 9 * 60 * 60 * 1000;

/** 並び順用の開始時刻（epoch ms）。all-day は Asia/Tokyo の開始日 0:00。 */
function startEpochMs(entry: PersonalScheduleEntry): number {
  if (entry.temporal.kind === "all-day") {
    const { y, m, d } = parseCalendarDate(entry.temporal.startsOn);
    return Date.UTC(y, m - 1, d) - TOKYO_OFFSET_MS;
  }
  return Date.parse(entry.temporal.startsAt);
}

function eventLines(entry: PersonalScheduleEntry, dtstamp: string): string[] {
  const lines = [
    "BEGIN:VEVENT",
    `UID:${entry.id}@${UID_DOMAIN}`,
    `DTSTAMP:${dtstamp}`,
  ];
  if (entry.temporal.kind === "all-day") {
    lines.push(
      `DTSTART;VALUE=DATE:${formatCalendarDate(entry.temporal.startsOn)}`,
      `DTEND;VALUE=DATE:${formatCalendarDate(entry.temporal.endsOn, 1)}`,
    );
  } else {
    lines.push(
      `DTSTART:${formatUtcDateTime(new Date(entry.temporal.startsAt))}`,
    );
    if (entry.temporal.endsAt !== null) {
      lines.push(`DTEND:${formatUtcDateTime(new Date(entry.temporal.endsAt))}`);
    }
  }
  lines.push(`SUMMARY:${escapeIcsText(entry.title)}`);
  if (entry.memo !== null && entry.memo !== "") {
    lines.push(`DESCRIPTION:${escapeIcsText(entry.memo)}`);
  }
  lines.push(
    `TRANSP:${entry.blocking ? "OPAQUE" : "TRANSPARENT"}`,
    "END:VEVENT",
  );
  return lines;
}

/** 本人の個人予定から ICS 文字列（CRLF 区切り、末尾 CRLF）を作る。 */
export function buildPersonalScheduleIcs(
  entries: readonly PersonalScheduleEntry[],
  { ownerId, generatedAt }: BuildPersonalScheduleIcsOptions,
): string {
  const dtstamp = formatUtcDateTime(generatedAt);
  const ownEntries = entries
    .filter((entry) => entry.ownerId === ownerId)
    .toSorted(
      (a, b) =>
        startEpochMs(a) - startEpochMs(b) ||
        (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    );

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:${PRODID}`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    ...ownEntries.flatMap((entry) => eventLines(entry, dtstamp)),
    "END:VCALENDAR",
  ];
  return lines.map(foldIcsLine).join(CRLF) + CRLF;
}
