import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  applyGoogleCalendarTarget,
  isDedicatedCalendarId,
  parseRegisterGoogleCalendarTargetArgs,
} from './googleCalendarTarget.mjs';

const CALENDAR_ID = 'c_0123456789abcdef@group.calendar.google.com';

describe('parseRegisterGoogleCalendarTargetArgs', () => {
  test('parses a local registration', () => {
    assert.deepEqual(parseRegisterGoogleCalendarTargetArgs(['user@example.com', CALENDAR_ID]), {
      ok: true,
      email: 'user@example.com',
      remote: false,
      action: 'register',
      calendarId: CALENDAR_ID,
    });
  });

  test('parses a remote registration and trims surrounding whitespace', () => {
    assert.deepEqual(
      parseRegisterGoogleCalendarTargetArgs([
        '--remote',
        ' user@example.com ',
        ` ${CALENDAR_ID}\n`,
      ]),
      {
        ok: true,
        email: 'user@example.com',
        remote: true,
        action: 'register',
        calendarId: CALENDAR_ID,
      },
    );
  });

  test('parses removal without a calendar ID', () => {
    assert.deepEqual(
      parseRegisterGoogleCalendarTargetArgs(['user@example.com', '--remove', '--remote']),
      { ok: true, email: 'user@example.com', remote: true, action: 'remove' },
    );
  });

  test('accepts the runbook form that passes the `--` separator through pnpm run', () => {
    assert.deepEqual(
      parseRegisterGoogleCalendarTargetArgs(['--', 'user@example.com', CALENDAR_ID, '--remote']),
      {
        ok: true,
        email: 'user@example.com',
        remote: true,
        action: 'register',
        calendarId: CALENDAR_ID,
      },
    );
    assert.deepEqual(
      parseRegisterGoogleCalendarTargetArgs(['--', 'user@example.com', '--remove', '--remote']),
      { ok: true, email: 'user@example.com', remote: true, action: 'remove' },
    );
    assert.deepEqual(
      parseRegisterGoogleCalendarTargetArgs(['--', 'user@example.com', CALENDAR_ID]),
      {
        ok: true,
        email: 'user@example.com',
        remote: false,
        action: 'register',
        calendarId: CALENDAR_ID,
      },
    );
  });

  test('still rejects unknown options and missing arguments after the `--` separator', () => {
    for (const argv of [
      ['--'],
      ['--', 'user@example.com'],
      ['--', 'user@example.com', CALENDAR_ID, '--force'],
      ['--', 'user@example.com', CALENDAR_ID, '--remove'],
      ['--', '--remove'],
    ]) {
      assert.equal(parseRegisterGoogleCalendarTargetArgs(argv).ok, false, argv.join(' '));
    }
  });

  test('rejects missing, extra, and unknown arguments', () => {
    for (const argv of [
      [],
      ['user@example.com'],
      ['user@example.com', CALENDAR_ID, 'extra'],
      ['user@example.com', CALENDAR_ID, '--force'],
      ['user@example.com', CALENDAR_ID, '--remove'],
      ['--remove'],
    ]) {
      assert.equal(parseRegisterGoogleCalendarTargetArgs(argv).ok, false, argv.join(' '));
    }
  });

  test('rejects calendar IDs that are not a dedicated calendar', () => {
    for (const calendarId of [
      'user@gmail.com',
      'primary',
      'https://calendar.google.com/calendar/embed?src=c_0123%40group.calendar.google.com',
      'c_0123 456@group.calendar.google.com',
      '@group.calendar.google.com',
    ]) {
      const parsed = parseRegisterGoogleCalendarTargetArgs(['user@example.com', calendarId]);
      assert.equal(parsed.ok, false, calendarId);
      assert.match(parsed.message, /@group\.calendar\.google\.com/);
    }
  });
});

describe('isDedicatedCalendarId', () => {
  test('accepts secondary calendar IDs', () => {
    assert.equal(isDedicatedCalendarId(CALENDAR_ID), true);
    assert.equal(isDedicatedCalendarId('abcdef0123456789@group.calendar.google.com'), true);
  });
});

function fakeAdmin(result = { error: null }) {
  const calls = [];
  const admin = {
    from(table) {
      calls.push(['from', table]);
      return {
        upsert(row, options) {
          calls.push(['upsert', row, options]);
          return Promise.resolve(result);
        },
        delete() {
          calls.push(['delete']);
          return {
            eq(column, value) {
              calls.push(['eq', column, value]);
              return Promise.resolve(result);
            },
          };
        },
      };
    },
  };
  return { admin, calls };
}

describe('applyGoogleCalendarTarget', () => {
  test('upserts only the user id and calendar id on user_id', async () => {
    const { admin, calls } = fakeAdmin();
    const { error } = await applyGoogleCalendarTarget(admin, 'user-1', {
      action: 'register',
      calendarId: CALENDAR_ID,
    });
    assert.equal(error, null);
    assert.deepEqual(calls, [
      ['from', 'google_calendar_targets'],
      ['upsert', { user_id: 'user-1', calendar_id: CALENDAR_ID }, { onConflict: 'user_id' }],
    ]);
  });

  test('deletes only the target row of the user on removal', async () => {
    const { admin, calls } = fakeAdmin();
    await applyGoogleCalendarTarget(admin, 'user-1', { action: 'remove' });
    assert.deepEqual(calls, [
      ['from', 'google_calendar_targets'],
      ['delete'],
      ['eq', 'user_id', 'user-1'],
    ]);
  });

  test('returns the database error to the caller', async () => {
    const { admin } = fakeAdmin({ error: { message: 'permission denied' } });
    const { error } = await applyGoogleCalendarTarget(admin, 'user-1', {
      action: 'register',
      calendarId: CALENDAR_ID,
    });
    assert.deepEqual(error, { message: 'permission denied' });
  });
});
