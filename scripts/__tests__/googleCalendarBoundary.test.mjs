import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { join } from 'node:path';
import { Linter } from 'eslint';
import {
  GOOGLE_CALENDAR_SERVICE_ACCOUNT_ENV,
  noPrivilegedGoogleCalendarAccess,
} from '../../apps/web/eslint/google-calendar-boundary.mjs';

// 実際の ESLint 実行と同じく、repository 配下の絶対パスでも判定できることを確かめる。
const WEB_ROOT = join(process.cwd(), 'apps/web');

function lint(source, filename) {
  const linter = new Linter({ configType: 'flat' });
  return linter.verify(
    source,
    [
      {
        files: ['**/*.ts'],
        languageOptions: { ecmaVersion: 'latest', sourceType: 'module' },
        plugins: {
          boundary: { rules: { 'no-privileged-access': noPrivilegedGoogleCalendarAccess } },
        },
        rules: { 'boundary/no-privileged-access': 'error' },
      },
    ],
    { filename },
  );
}

function assertSingleViolation(source, filename, messageFragment) {
  const messages = lint(source, filename);
  assert.equal(messages.length, 1, `${filename}: ${source}`);
  assert.equal(messages[0].ruleId, 'boundary/no-privileged-access');
  assert.match(messages[0].message, messageFragment);
}

const IMPORT_SOURCES = [
  'import { getGoogleCalendarServiceAccountCredentials } from "@/lib/google-calendar/privileged/service-account";',
  'import * as privileged from "@/lib/google-calendar/privileged";',
  'export * from "../../lib/google-calendar/privileged/service-account";',
  'export { parseGoogleCalendarServiceAccountKey } from "@/lib/google-calendar/privileged/service-account";',
  'void import("@/lib/google-calendar/privileged/service-account");',
];

describe('privileged Google Calendar import boundary', () => {
  test('rejects static/dynamic imports and re-exports from ordinary app surfaces', () => {
    for (const filename of [
      'src/app/example/route.ts',
      'src/lib/actions/attendance.ts',
      `${WEB_ROOT}/src/components/example.ts`,
      'src/workflows/official-import/steps/example.ts',
    ]) {
      for (const source of IMPORT_SOURCES) {
        assertSingleViolation(source, filename, /src\/lib\/google-calendar/);
      }
    }
  });

  test('rejects a relative specifier from a sibling of src/lib/google-calendar', () => {
    assertSingleViolation(
      'import { getGoogleCalendarServiceAccountCredentials } from "./google-calendar/privileged/service-account";',
      'src/lib/example.ts',
      /src\/lib\/google-calendar/,
    );
  });

  test('allows imports from inside src/lib/google-calendar', () => {
    for (const filename of [
      'src/lib/google-calendar/register.ts',
      `${WEB_ROOT}/src/lib/google-calendar/register.ts`,
      'src/lib/google-calendar/privileged/client.ts',
    ]) {
      for (const source of IMPORT_SOURCES) {
        assert.deepEqual(lint(source, filename), [], `${filename}: ${source}`);
      }
    }
    assert.deepEqual(
      lint(
        'import { getGoogleCalendarServiceAccountCredentials } from "./privileged/service-account";',
        'src/lib/google-calendar/register.ts',
      ),
      [],
    );
  });

  test('ignores unrelated imports', () => {
    assert.deepEqual(
      lint(
        'import { createPrivilegedIngestionClient } from "@/workflows/official-import/privileged/supabase";',
        'src/app/example/route.ts',
      ),
      [],
    );
    assert.deepEqual(lint('import { env } from "@/env";', 'src/app/example/route.ts'), []);
  });
});

describe('Google Calendar service account env boundary', () => {
  const ENV_SOURCES = [
    `import { env } from "@/env"; export const key = env.${GOOGLE_CALENDAR_SERVICE_ACCOUNT_ENV};`,
    `export const key = process.env.${GOOGLE_CALENDAR_SERVICE_ACCOUNT_ENV};`,
    `export const key = process.env["${GOOGLE_CALENDAR_SERVICE_ACCOUNT_ENV}"];`,
    `import { env } from "@/env"; const { ${GOOGLE_CALENDAR_SERVICE_ACCOUNT_ENV}: key } = env; export { key };`,
  ];

  test('rejects reading the service account key outside the privileged module', () => {
    for (const filename of [
      'src/app/example/route.ts',
      'src/lib/google-calendar/register.ts',
      'src/lib/data/example.ts',
    ]) {
      for (const source of ENV_SOURCES) {
        assertSingleViolation(source, filename, /src\/lib\/google-calendar\/privileged/);
      }
    }
  });

  test('allows the privileged module and the env schema to name the variable', () => {
    for (const filename of [
      'src/lib/google-calendar/privileged/service-account.ts',
      `${WEB_ROOT}/src/lib/google-calendar/privileged/service-account.ts`,
      'src/env.ts',
      `${WEB_ROOT}/src/env.ts`,
    ]) {
      for (const source of ENV_SOURCES) {
        assert.deepEqual(lint(source, filename), [], `${filename}: ${source}`);
      }
    }
  });
});
