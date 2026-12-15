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
  // 補間のない固定テンプレート文字列も、引用符と同じ specifier として扱う。
  'void import(`@/lib/google-calendar/privileged/service-account`);',
  'void import(`../../lib/google-calendar/privileged`);',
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

  test('does not resolve a template literal with interpolation as a fixed specifier', () => {
    // 補間を含む specifier は静的に解決できないため、この rule の対象外（固定文字列のみ検査）。
    assert.deepEqual(
      lint('const name = "x"; void import(`@/lib/${name}`);', 'src/app/example/route.ts'),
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
    assert.deepEqual(
      lint(
        'void import(`@/workflows/official-import/privileged/supabase`);',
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
    // 補間のない固定テンプレート文字列でのブラケット参照。
    `export const key = process.env[\`${GOOGLE_CALENDAR_SERVICE_ACCOUNT_ENV}\`];`,
  ];

  // キーを静的に決められない process.env のブラケット参照。鍵の名前が
  // ソース上に現れなくても、変数・補間経由で鍵へ届きうる。
  const DYNAMIC_ENV_SOURCES = [
    'export function read(name) { return process.env[name]; }',
    'const prefix = "STAGE_TRACKER_GOOGLE_CALENDAR"; export const key = process.env[`${prefix}_SERVICE_ACCOUNT_KEY`];',
    'export const read = (name) => process.env?.[name];',
    'export const key = process["env"][["STAGE_TRACKER", "GOOGLE_CALENDAR_SERVICE_ACCOUNT_KEY"].join("_")];',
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

  test('rejects process.env bracket access with a computed key outside the privileged module', () => {
    for (const filename of ['src/app/example/route.ts', 'src/lib/google-calendar/register.ts']) {
      for (const source of DYNAMIC_ENV_SOURCES) {
        assertSingleViolation(source, filename, /src\/lib\/google-calendar\/privileged/);
      }
    }
  });

  test('rejects both the key name and the computed access when the key goes through a variable', () => {
    for (const source of [
      `const name = "${GOOGLE_CALENDAR_SERVICE_ACCOUNT_ENV}"; export const key = process.env[name];`,
      `const name = \`${GOOGLE_CALENDAR_SERVICE_ACCOUNT_ENV}\`; export const key = process.env[name];`,
    ]) {
      const messages = lint(source, 'src/app/example/route.ts');
      assert.equal(messages.length, 2, source);
      for (const message of messages) {
        assert.equal(message.ruleId, 'boundary/no-privileged-access');
        assert.match(message.message, /src\/lib\/google-calendar\/privileged/);
      }
      assert.match(
        messages[0].message,
        /^STAGE_TRACKER_GOOGLE_CALENDAR_SERVICE_ACCOUNT_KEY may only/,
      );
      assert.match(messages[1].message, /^process\.env with a computed key/);
    }
  });

  test('allows fixed-name process.env bracket access to unrelated variables', () => {
    for (const source of [
      'export const url = process.env["NEXT_PUBLIC_SUPABASE_URL"];',
      'export const url = process.env[`NEXT_PUBLIC_SUPABASE_URL`];',
      'export const mode = process.env.NODE_ENV;',
      'const config = {}; const name = "a"; export const value = config[name];',
    ]) {
      assert.deepEqual(lint(source, 'src/app/example/route.ts'), [], source);
    }
  });

  test('allows the privileged module and the env schema to name the variable', () => {
    for (const filename of [
      'src/lib/google-calendar/privileged/service-account.ts',
      `${WEB_ROOT}/src/lib/google-calendar/privileged/service-account.ts`,
      'src/env.ts',
      `${WEB_ROOT}/src/env.ts`,
    ]) {
      for (const source of [...ENV_SOURCES, ...DYNAMIC_ENV_SOURCES]) {
        assert.deepEqual(lint(source, filename), [], `${filename}: ${source}`);
      }
    }
  });
});
