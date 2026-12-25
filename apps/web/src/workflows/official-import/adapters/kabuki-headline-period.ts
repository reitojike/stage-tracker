import { SourceParseFailure } from "../acquisition";
import {
  enumerateDates,
  parseJapaneseClock,
  tokyoDateTime,
} from "./japanese-date";

type Clock = { hour: number; minute: number };
export type KabukiHeadlinePart = { name: string; clock: Clock };
type Part = KabukiHeadlinePart;
const WEEKDAYS = "日月火水木金土";

export function validateKabukiWeekdayAnnotation(
  date: string,
  annotation: string,
): void {
  const match = annotation.match(
    /^([日月火水木金土])(?:・(祝|休))?$|^(?:祝|休)・([日月火水木金土])$/u,
  );
  const weekday = match?.[1] ?? match?.[3];
  if (
    weekday === undefined ||
    weekday !== WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()]
  )
    throw new SourceParseFailure();
}

function parseStrictJapaneseClock(value: string): Clock {
  const match = value
    .trim()
    .match(/^(?:午前|午後)\s*(\d{1,2})時(?:\s*(\d{1,2})分)?$/u);
  const hour = Number(match?.[1]);
  const minute = Number(match?.[2] ?? 0);
  const clock = parseJapaneseClock(value);
  if (match === null || hour < 1 || hour > 12 || minute > 59 || clock === null)
    throw new SourceParseFailure();
  return clock;
}

function dateForDayInRange(
  day: number,
  startsOn: string,
  endsOn: string,
): string {
  const matches = enumerateDates(startsOn, endsOn).filter(
    (date) => Number(date.slice(-2)) === day,
  );
  if (matches.length !== 1 || matches[0] === undefined)
    throw new SourceParseFailure();
  return matches[0];
}

export function parseKabukiDaySet(
  value: string,
  startsOn: string,
  endsOn: string,
): Set<string> {
  const pattern = /(\d{1,2})日(?:[（(]([^）)]+)[）)])?/gu;
  const matches = [...value.matchAll(pattern)];
  if (
    matches.length === 0 ||
    value.replace(pattern, "").replace(/[、，\s]/gu, "") !== ""
  )
    throw new SourceParseFailure();
  const dates = matches.map((match) => {
    const date = dateForDayInRange(Number(match[1]), startsOn, endsOn);
    if (match[2] !== undefined) validateKabukiWeekdayAnnotation(date, match[2]);
    return date;
  });
  if (new Set(dates).size !== dates.length) throw new SourceParseFailure();
  return new Set(dates);
}

export function parseKabukiBaseTimes(base: string): readonly Part[] {
  const pattern =
    /([昼夜朝]の部|第(?:[一二三四五六]|[1-6])部)\s*((?:午前|午後)\s*\d{1,2}時(?:\s*\d{1,2}分)?)\s*[～〜]/gu;
  const matches = [...base.matchAll(pattern)];
  const parts: Part[] = [];
  if (matches.length === 0) {
    if (
      !/^(?:午前|午後)\s*\d{1,2}時(?:\s*\d{1,2}分)?\s*[～〜]$/u.test(
        base.trim(),
      )
    )
      throw new SourceParseFailure();
    const clock = parseStrictJapaneseClock(base.trim().replace(/[～〜]$/u, ""));
    parts.push({ name: "単独", clock });
  } else {
    // Only separators and whitespace may remain between fully parsed parts.
    if (base.replace(pattern, "").replace(/[／/\s]/gu, "") !== "")
      throw new SourceParseFailure();
    for (const match of matches) {
      const clock = parseStrictJapaneseClock(match[2] ?? "");
      if (match[1] === undefined) throw new SourceParseFailure();
      parts.push({ name: match[1], clock });
    }
  }
  if (
    new Set(parts.map((part) => part.name)).size !== parts.length ||
    new Set(parts.map((part) => `${part.clock.hour}:${part.clock.minute}`))
      .size !== parts.length
  )
    throw new SourceParseFailure();
  return parts;
}

/**
 * Headline-only base parser that also recognizes observed parts whose opening
 * time is explicitly unpublished ("決定次第お知らせいたします") alongside at
 * least one published part. Calendar pages continue to use parseKabukiBaseTimes.
 */
function parseKabukiHeadlineBaseTimes(base: string): {
  readonly parts: readonly Part[];
  readonly undecidedParts: readonly string[];
} {
  const partPattern =
    /([昼夜朝]の部|第(?:[一二三四五六]|[1-6])部)\s*(?:((?:午前|午後)\s*\d{1,2}時(?:\s*\d{1,2}分)?)\s*[～〜]|(決定次第お知らせいたします。?))/gu;
  const matches = [...base.matchAll(partPattern)];
  if (matches.length === 0) {
    return { parts: parseKabukiBaseTimes(base), undecidedParts: [] };
  }
  if (base.replace(partPattern, "").replace(/[／/\s]/gu, "") !== "")
    throw new SourceParseFailure();
  const parts: Part[] = [];
  const undecidedParts: string[] = [];
  const seenNames = new Set<string>();
  for (const match of matches) {
    const name = match[1];
    if (name === undefined || seenNames.has(name))
      throw new SourceParseFailure();
    seenNames.add(name);
    if (match[2] !== undefined) {
      parts.push({ name, clock: parseStrictJapaneseClock(match[2]) });
    } else if (match[3] !== undefined) {
      undecidedParts.push(name);
    } else {
      throw new SourceParseFailure();
    }
  }
  if (
    parts.length === 0 ||
    new Set(parts.map((part) => `${part.clock.hour}:${part.clock.minute}`))
      .size !== parts.length
  )
    throw new SourceParseFailure();
  return { parts, undecidedParts };
}

/** Full-width "HH：MM" label a verified calendar uses as an unnamed column. */
export function kabukiClockLabel(clock: Clock): string {
  return `${String(clock.hour).padStart(2, "0")}：${String(clock.minute).padStart(2, "0")}`;
}

/**
 * Calendar-path only: two or more opening clocks with no part names, such as
 * "午前11時30分～ 午後4時30分～" (owner decision, 2026-12-15). Each clock is
 * named by its "HH：MM" label, so the verified calendar accepts it only when
 * its table column headings are exactly those clocks in the same order. The
 * clocks must be strictly ascending. Returns null for any other base text so
 * the caller can fall back to the existing grammar; the headline-only path
 * never uses this, because without a table nothing confirms the mapping.
 */
export function parseKabukiUnnamedCalendarClocks(
  base: string,
): readonly Part[] | null {
  const clock = /(?:午前|午後)\s*\d{1,2}時(?:\s*\d{1,2}分)?\s*[～〜]/gu;
  const text = base.trim();
  const matches = [...text.matchAll(clock)];
  if (matches.length < 2 || text.replace(clock, "").replace(/\s/gu, "") !== "")
    return null;
  const parts = matches.map((match) => {
    const parsed = parseStrictJapaneseClock(match[0].replace(/[～〜]$/u, ""));
    return { name: kabukiClockLabel(parsed), clock: parsed };
  });
  for (let index = 1; index < parts.length; index += 1) {
    const previous = parts[index - 1]?.clock;
    const current = parts[index]?.clock;
    if (
      previous === undefined ||
      current === undefined ||
      current.hour * 60 + current.minute <= previous.hour * 60 + previous.minute
    )
      throw new SourceParseFailure();
  }
  return parts;
}

export function validateApproximateClosingTimes(
  note: string,
  parts: readonly Part[],
): ReadonlyMap<string, Clock> {
  const pattern =
    /([昼夜朝]の部|第(?:[一二三四五六]|[1-6])部)\s*((?:午前|午後)\s*\d{1,2}時\s*\d{1,2}分)頃/gu;
  const matches = [...note.matchAll(pattern)];
  if (
    matches.length !== parts.length ||
    note.replace(pattern, "").replace(/[／/\s]/gu, "") !== ""
  )
    throw new SourceParseFailure();
  const closingTimes = new Map<string, Clock>();
  for (const [index, match] of matches.entries()) {
    const part = parts[index];
    const clock = parseStrictJapaneseClock(match[2] ?? "");
    if (
      part === undefined ||
      match[1] !== part.name ||
      clock.hour * 60 + clock.minute <= part.clock.hour * 60 + part.clock.minute
    )
      throw new SourceParseFailure();
    closingTimes.set(part.name, clock);
  }
  return closingTimes;
}

export function validateDailyApproximateClosingTimes(
  note: string,
  part: Part,
  startsOn: string,
  endsOn: string,
): ReadonlyMap<string, Clock> {
  const dates = enumerateDates(startsOn, endsOn);
  const pattern =
    /(\d{1,2})日(?:[（(]([^）)]+)[）)])?\s*((?:午前|午後)\s*\d{1,2}時(?:\s*\d{1,2}分)?)頃/gu;
  const matches = [...note.matchAll(pattern)];
  if (
    matches.length !== dates.length ||
    note.replace(pattern, "").replace(/[／/、，\s]/gu, "") !== ""
  )
    throw new SourceParseFailure();
  const closingTimes = new Map<string, Clock>();
  for (const match of matches) {
    const date = dateForDayInRange(Number(match[1]), startsOn, endsOn);
    if (match[2] !== undefined) validateKabukiWeekdayAnnotation(date, match[2]);
    const clock = parseStrictJapaneseClock(match[3] ?? "");
    if (
      closingTimes.has(date) ||
      clock.hour * 60 + clock.minute <= part.clock.hour * 60 + part.clock.minute
    )
      throw new SourceParseFailure();
    closingTimes.set(date, clock);
  }
  if (dates.some((date) => !closingTimes.has(date)))
    throw new SourceParseFailure();
  return closingTimes;
}

// Trailing ※ notices are accepted only in these observed, non-scheduling
// shapes. Each one names parts (and a date) that are cross-checked against the
// parsed schedule below; any other trailing notice still fails closed.
const NOTICE_PARTS = "((?:[昼夜朝]・)*[昼夜朝])の部";
const KIMONO_DAY_NOTICE = new RegExp(
  `※(\\d{1,2}日[（(][日月火水木金土](?:・(?:祝|休))?[）)])\\s*${NOTICE_PARTS}は[「『]([^「」『』]{0,20}着物[^「」『』]{0,20})[」』]です。皆様(?:ぜひ)?、お着物でご観劇ください。?$`,
  "u",
);
const TENTATIVE_OPENING_NOTICE = new RegExp(
  `※${NOTICE_PARTS}の開演時間は予定です。?$`,
  "u",
);

function noticePartNames(value: string): readonly string[] {
  const names = value.split("・").map((head) => `${head}の部`);
  if (new Set(names).size !== names.length) throw new SourceParseFailure();
  return names;
}

export function parseKabukiHeadlinePeriod(
  startsOn: string,
  endsOn: string,
  timetable: string,
  onParts?: (parts: readonly KabukiHeadlinePart[]) => void,
  onUndecidedParts?: (partNames: readonly string[]) => void,
): readonly { startsAt: string; endsAt: string | null }[] {
  if (/現地時間/u.test(timetable)) throw new SourceParseFailure();
  const text = timetable.trim();
  const morningOnly = text.match(
    /※(\d{1,2}日(?:[（(][^）)]+[）)])?)は、午前の部のみ1回公演$/u,
  );
  let schedule =
    morningOnly === null
      ? text
      : text.slice(0, morningOnly.index ?? text.length).trim();
  const closingNote = schedule.match(
    /終演予定時間：(.+?)※終演予定時間は変更になる可能性があります$/u,
  );
  if (closingNote !== null)
    schedule = schedule.slice(0, closingNote.index ?? schedule.length).trim();
  const schoolNote = "※下記日程は学校団体様がいらっしゃいます";
  const schoolNoteIndex = schedule.indexOf(schoolNote);
  const schoolDates =
    schoolNoteIndex < 0
      ? null
      : schedule.slice(schoolNoteIndex + schoolNote.length).trim();
  if (schoolNoteIndex >= 0)
    schedule = schedule.slice(0, schoolNoteIndex).trim();
  const doorNote = "※開場は開演の1時間前を予定";
  if (schedule.endsWith(doorNote))
    schedule = schedule.slice(0, -doorNote.length).trim();
  let kimonoDay: { day: string; parts: readonly string[] } | null = null;
  let tentativeParts: readonly string[] | null = null;
  for (;;) {
    const kimono: RegExpMatchArray | null =
      kimonoDay === null ? schedule.match(KIMONO_DAY_NOTICE) : null;
    if (kimono !== null) {
      kimonoDay = {
        day: kimono[1] ?? "",
        parts: noticePartNames(kimono[2] ?? ""),
      };
      schedule = schedule.slice(0, kimono.index ?? schedule.length).trim();
      continue;
    }
    const tentative: RegExpMatchArray | null =
      tentativeParts === null ? schedule.match(TENTATIVE_OPENING_NOTICE) : null;
    if (tentative !== null) {
      tentativeParts = noticePartNames(tentative[1] ?? "");
      schedule = schedule.slice(0, tentative.index ?? schedule.length).trim();
      continue;
    }
    break;
  }
  const markers = [...schedule.matchAll(/[【〖](休演|貸切)[】〗]/gu)];
  const { parts, undecidedParts } = parseKabukiHeadlineBaseTimes(
    schedule.slice(0, markers[0]?.index ?? schedule.length),
  );
  if (closingNote !== null && undecidedParts.length > 0)
    throw new SourceParseFailure();
  const singleUnlabeledPart =
    parts.length === 1 && parts[0]?.name === "単独" ? parts[0] : null;
  const closingTimes =
    closingNote === null || singleUnlabeledPart !== null
      ? null
      : validateApproximateClosingTimes(closingNote[1] ?? "", parts);
  const dailyClosingTimes =
    closingNote === null || singleUnlabeledPart === null
      ? null
      : validateDailyApproximateClosingTimes(
          closingNote[1] ?? "",
          singleUnlabeledPart,
          startsOn,
          endsOn,
        );
  if (schoolDates !== null) {
    const labels = [
      ...schoolDates.matchAll(
        /([昼夜朝]の部|第(?:[一二三四五六]|[1-6])部)[:：]/gu,
      ),
    ];
    if (
      labels.length === 0 ||
      schoolDates.slice(0, labels[0]?.index ?? 0).trim() !== "" ||
      new Set(labels.map((label) => label[1])).size !== labels.length
    )
      throw new SourceParseFailure();
    for (const [index, label] of labels.entries()) {
      if (!parts.some((part) => part.name === label[1]))
        throw new SourceParseFailure();
      parseKabukiDaySet(
        schoolDates.slice(
          (label.index ?? 0) + label[0].length,
          labels[index + 1]?.index ?? schoolDates.length,
        ),
        startsOn,
        endsOn,
      );
    }
  }

  let closed = new Set<string>();
  let hasClosure = false;
  const privateByPart = new Map<string, Set<string>>();
  let hasPrivate = false;
  for (const [index, marker] of markers.entries()) {
    const content = schedule
      .slice(
        (marker.index ?? 0) + marker[0].length,
        markers[index + 1]?.index ?? schedule.length,
      )
      .trim();
    if (marker[1] === "休演") {
      if (hasClosure) throw new SourceParseFailure();
      hasClosure = true;
      closed = parseKabukiDaySet(content, startsOn, endsOn);
      continue;
    }
    if (marker[1] !== "貸切" || hasPrivate) throw new SourceParseFailure();
    hasPrivate = true;
    const privateText = content.replace(/^※幕見席は営業\s*/u, "");
    const labels = [
      ...privateText.matchAll(
        /([昼夜朝]の部|第(?:[一二三四五六]|[1-6])部)[:：]/gu,
      ),
    ];
    if (
      labels.length === 0 &&
      parts.length === 1 &&
      undecidedParts.length === 0
    ) {
      privateByPart.set(
        parts[0]?.name ?? "",
        parseKabukiDaySet(privateText, startsOn, endsOn),
      );
      continue;
    }
    if (
      labels.length === 0 ||
      privateText.slice(0, labels[0]?.index ?? 0).trim() !== ""
    )
      throw new SourceParseFailure();
    for (const [partIndex, label] of labels.entries()) {
      const name = label[1];
      if (
        name === undefined ||
        !parts.some((part) => part.name === name) ||
        privateByPart.has(name)
      )
        throw new SourceParseFailure();
      privateByPart.set(
        name,
        parseKabukiDaySet(
          privateText.slice(
            (label.index ?? 0) + label[0].length,
            labels[partIndex + 1]?.index ?? privateText.length,
          ),
          startsOn,
          endsOn,
        ),
      );
    }
  }
  if (morningOnly !== null) {
    if (undecidedParts.length > 0) throw new SourceParseFailure();
    const morningParts = parts.filter((part) => part.clock.hour < 12);
    if (parts.length !== 2 || morningParts.length !== 1)
      throw new SourceParseFailure();
    const afternoon = parts.find((part) => part !== morningParts[0]);
    if (afternoon === undefined || privateByPart.has(afternoon.name))
      throw new SourceParseFailure();
    privateByPart.set(
      afternoon.name,
      parseKabukiDaySet(morningOnly[1] ?? "", startsOn, endsOn),
    );
  }
  if (tentativeParts?.some((name) => !parts.some((part) => part.name === name)))
    throw new SourceParseFailure();
  if (kimonoDay !== null) {
    // The announced day must be a public performance of every named part.
    const [date] = parseKabukiDaySet(kimonoDay.day, startsOn, endsOn);
    if (
      date === undefined ||
      closed.has(date) ||
      kimonoDay.parts.some(
        (name) =>
          !parts.some((part) => part.name === name) ||
          privateByPart.get(name)?.has(date) === true,
      )
    )
      throw new SourceParseFailure();
  }

  if (dailyClosingTimes !== null && (closed.size > 0 || privateByPart.size > 0))
    throw new SourceParseFailure();

  const occurrences = enumerateDates(startsOn, endsOn).flatMap((date) =>
    closed.has(date)
      ? []
      : parts.flatMap((part) => {
          const closingClock =
            dailyClosingTimes?.get(date) ?? closingTimes?.get(part.name);
          return privateByPart.get(part.name)?.has(date)
            ? []
            : [
                {
                  startsAt: tokyoDateTime(
                    date,
                    part.clock.hour,
                    part.clock.minute,
                  ),
                  endsAt:
                    closingClock === undefined
                      ? null
                      : tokyoDateTime(
                          date,
                          closingClock.hour,
                          closingClock.minute,
                        ),
                },
              ];
        }),
  );
  if (occurrences.length === 0) throw new SourceParseFailure();
  if (undecidedParts.length > 0) onUndecidedParts?.(undecidedParts);
  else onParts?.(parts);
  return occurrences;
}
