// Pure logic for scripts/register-google-calendar-target.mjs (Issue #1030,
// Spec 014 GCR-018 / GCR-020). Kept separate from the entry script so the
// argument and calendar ID validation, and the exact table writes, can be
// tested without a Supabase stack.
//
// Scope is deliberately limited to the one-shot registration destination:
// public.google_calendar_targets holds only (user_id -> calendar_id). No sync
// status, registration history, or created-event mapping is written here
// (Spec 014 GCR-003 / GCR-016).

export const USAGE =
  'Usage: node scripts/register-google-calendar-target.mjs <email> <calendar-id> [--remote]\n' +
  '       node scripts/register-google-calendar-target.mjs <email> --remove [--remote]';

// A user's *dedicated* Google Calendar (Spec 014 GCR-017) is a secondary
// calendar, whose ID always has this suffix. Rejecting anything else keeps an
// operator from registering a user's primary calendar (their Gmail address) or
// pasting a calendar URL / embed snippet by mistake.
const DEDICATED_CALENDAR_ID_PATTERN = /^[A-Za-z0-9._%+-]+@group\.calendar\.google\.com$/;

export function isDedicatedCalendarId(value) {
  return typeof value === 'string' && DEDICATED_CALENDAR_ID_PATTERN.test(value);
}

/**
 * @returns {{ ok: true, email: string, remote: boolean, action: 'register', calendarId: string }
 *   | { ok: true, email: string, remote: boolean, action: 'remove' }
 *   | { ok: false, message: string }}
 */
export function parseRegisterGoogleCalendarTargetArgs(rawArgv) {
  // `pnpm run calendar:register-target -- <email> ...`（runbook の呼び出し形式）
  // では、引数区切りの `--` がそのまま script に渡る。区切り自体は意味を持たない
  // ため取り除き、その前後の引数を同じ規則で解析する。
  const argv = rawArgv.filter((arg) => arg !== '--');
  const remote = argv.includes('--remote');
  const remove = argv.includes('--remove');
  const unknownFlags = argv.filter(
    (arg) => arg.startsWith('--') && arg !== '--remote' && arg !== '--remove',
  );
  const positional = argv.filter((arg) => !arg.startsWith('--'));
  if (unknownFlags.length > 0) {
    return { ok: false, message: `Unknown option: ${unknownFlags.join(', ')}\n${USAGE}` };
  }

  const [email, calendarId, ...rest] = positional;
  if (typeof email !== 'string' || email.trim().length === 0 || rest.length > 0) {
    return { ok: false, message: USAGE };
  }

  if (remove) {
    if (calendarId !== undefined) {
      return { ok: false, message: `--remove does not take a calendar ID.\n${USAGE}` };
    }
    return { ok: true, email: email.trim(), remote, action: 'remove' };
  }

  if (calendarId === undefined) {
    return { ok: false, message: USAGE };
  }
  const trimmed = calendarId.trim();
  if (!isDedicatedCalendarId(trimmed)) {
    return {
      ok: false,
      message:
        'The calendar ID must be the dedicated (secondary) calendar ID shown in Google Calendar ' +
        '"Settings and sharing" > "Integrate calendar", ending in @group.calendar.google.com.',
    };
  }
  return { ok: true, email: email.trim(), remote, action: 'register', calendarId: trimmed };
}

/**
 * Applies the parsed request to public.google_calendar_targets with a
 * service-role client. Register is an upsert on user_id, so re-running it (or
 * replacing a user's calendar) is idempotent rather than a duplicate-key
 * failure. Remove deletes the row, returning the user to the "not registered"
 * state that GCR-020 answers at the moment of the operation.
 *
 * @returns {Promise<{ error: { message: string } | null }>}
 */
export async function applyGoogleCalendarTarget(admin, userId, request) {
  if (request.action === 'remove') {
    const { error } = await admin.from('google_calendar_targets').delete().eq('user_id', userId);
    return { error };
  }
  const { error } = await admin
    .from('google_calendar_targets')
    .upsert({ user_id: userId, calendar_id: request.calendarId }, { onConflict: 'user_id' });
  return { error };
}
