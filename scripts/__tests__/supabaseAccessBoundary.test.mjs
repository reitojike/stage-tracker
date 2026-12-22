import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { join } from 'node:path';
import { Linter } from 'eslint';
import tseslint from 'typescript-eslint';
import {
  noAppInfrastructureTypeImport,
  noDirectSupabaseAccess,
  supabaseAccessBoundaryPlugin,
} from '../../apps/web/eslint/supabase-access-boundary.mjs';

// 実際の ESLint 実行と同じく、repository 配下の絶対パスでも判定できることを確かめる。
const WEB_ROOT = join(process.cwd(), 'apps/web');
const RULE_ID = 'supabase-access-boundary/no-direct-table-access';

function lint(source, filename) {
  const linter = new Linter({ configType: 'flat' });
  return linter.verify(
    source,
    [
      {
        files: ['**/*.{ts,tsx}'],
        languageOptions: { ecmaVersion: 'latest', sourceType: 'module' },
        plugins: {
          'supabase-access-boundary': supabaseAccessBoundaryPlugin,
        },
        rules: { [RULE_ID]: 'error' },
      },
    ],
    { filename },
  );
}

const VIOLATION_CASES = [
  {
    source: 'client.from("events").select("*");',
    count: 1,
    pattern: /直接呼ばないでください（`from`）/,
  },
  {
    source: 'client.rpc("create_event", {});',
    count: 1,
    pattern: /直接呼ばないでください（`rpc`）/,
  },
  {
    source: 'client?.from("events");',
    count: 1,
    pattern: /直接呼ばないでください（`from`）/,
  },
  {
    source: 'client["from"]("events");',
    count: 1,
    pattern: /直接呼ばないでください（`from`）/,
  },
  {
    source: 'client[`rpc`]("x");',
    count: 1,
    pattern: /直接呼ばないでください（`rpc`）/,
  },
  {
    source: 'client.schema("public").from("events");',
    count: 2,
    pattern: /直接呼ばないでください（`(schema|from)`）/,
  },
  {
    source: 'client.storage.from("bucket");',
    count: 1,
    pattern: /直接呼ばないでください（`from`）/,
  },
  {
    source: 'const { from } = client; from("events");',
    count: 1,
    pattern: /`from` を取り出して使わないでください/,
  },
  {
    source: 'const { rpc: callRpc } = client; callRpc("x");',
    count: 1,
    pattern: /`rpc` を取り出して使わないでください/,
  },
  {
    source: 'let rpc; ({ rpc } = client); rpc("x");',
    count: 1,
    pattern: /`rpc` を取り出して使わないでください/,
  },
  {
    source: 'let from; ({ from } = client); from("events");',
    count: 1,
    pattern: /`from` を取り出して使わないでください/,
  },
  {
    source: 'let f; ({ \'rpc\': f } = client); f("x");',
    count: 1,
    pattern: /`rpc` を取り出して使わないでください/,
  },
  {
    source: 'let f; ({ ["from"]: f } = client); f("events");',
    count: 1,
    pattern: /`from` を取り出して使わないでください/,
  },
  {
    source: 'const f = client.from.bind(client);',
    count: 1,
    pattern: /`from` を取り出して使わないでください/,
  },
];

describe('supabase direct table/RPC access boundary', () => {
  test('exports the rule under the expected plugin rule name', () => {
    assert.equal(
      supabaseAccessBoundaryPlugin.rules['no-direct-table-access'],
      noDirectSupabaseAccess,
    );
  });

  test('rejects direct table/RPC access and method extraction outside allowed boundaries', () => {
    for (const filename of [
      'src/app/example/page.tsx',
      'src/app/(app)/catalog/imports/_lib/loader.ts',
      `${WEB_ROOT}/src/app/api/x/route.ts`,
      'src/lib/example.ts',
      'src/workflows/official-import/steps/x.ts',
    ]) {
      for (const { source, count, pattern } of VIOLATION_CASES) {
        const messages = lint(source, filename);
        assert.equal(messages.length, count, `${filename}: ${source}`);
        for (const message of messages) {
          assert.equal(message.ruleId, RULE_ID);
          assert.match(message.message, pattern);
          assert.match(message.message, /src\/lib\/data/);
          assert.match(message.message, /src\/lib\/actions/);
        }
      }
    }
  });

  test('allows direct table/RPC access inside data, actions, and privileged workflow boundaries', () => {
    for (const filename of [
      'src/lib/data/reads/x.ts',
      `${WEB_ROOT}/src/lib/data/reads/x.ts`,
      'src/lib/actions/x.ts',
      `${WEB_ROOT}/src/lib/actions/x.ts`,
      'src/workflows/official-import/privileged/x.ts',
      `${WEB_ROOT}/src/workflows/official-import/privileged/x.ts`,
    ]) {
      for (const { source } of VIOLATION_CASES) {
        assert.deepEqual(lint(source, filename), [], `${filename}: ${source}`);
      }
    }
  });

  test('does not flag known global .from(), plain property reads, or supabase.auth calls', () => {
    for (const source of [
      'Array.from(xs); Buffer.from("a"); Uint8Array.from([1]); ReadableStream.from(xs);',
      'range.from; const x = filter.from;',
      'await supabase.auth.getUser(); await supabase.auth.signOut();',
    ]) {
      assert.deepEqual(lint(source, 'src/app/example/page.tsx'), [], source);
    }
  });
});

const TYPE_RULE_ID = 'supabase-access-boundary/no-app-infrastructure-type-import';

// `import type` と `import("...")` 型を実際の構文で検査するため、apps/web の
// ESLint と同じ typescript-eslint parser を使う。
function lintTypeImports(source, filename) {
  const linter = new Linter({ configType: 'flat' });
  return linter.verify(
    source,
    [
      {
        files: ['**/*.{ts,tsx}'],
        languageOptions: {
          ecmaVersion: 'latest',
          sourceType: 'module',
          parser: tseslint.parser,
        },
        plugins: {
          'supabase-access-boundary': supabaseAccessBoundaryPlugin,
        },
        rules: { [TYPE_RULE_ID]: 'error' },
      },
    ],
    { filename },
  );
}

const TYPE_IMPORT_VIOLATION_CASES = [
  {
    source: 'import type { SupabaseClient } from "@supabase/supabase-js";',
    module: '@supabase/supabase-js',
  },
  {
    source: 'import { createClient } from "@supabase/supabase-js";',
    module: '@supabase/supabase-js',
  },
  {
    source: 'import { type SupabaseClient } from "@supabase/supabase-js";',
    module: '@supabase/supabase-js',
  },
  {
    source: 'import { createServerClient } from "@supabase/ssr";',
    module: '@supabase/ssr',
  },
  {
    source: 'import type { Database } from "@/lib/data/database.types";',
    module: '@/lib/data/database.types',
  },
  {
    source: 'import type { Database } from "../../lib/data/database.types";',
    module: '../../lib/data/database.types',
  },
  {
    source: 'export type { Database } from "@/lib/data/database.types";',
    module: '@/lib/data/database.types',
  },
  {
    source: 'export * from "@supabase/supabase-js";',
    module: '@supabase/supabase-js',
  },
  {
    source: 'const sdk = await import("@supabase/supabase-js");',
    module: '@supabase/supabase-js',
  },
  {
    source:
      'type C = import("@supabase/supabase-js").SupabaseClient<import("@/lib/data/database.types").Database>;',
    module: '(@supabase/supabase-js|@/lib/data/database.types)',
    count: 2,
  },
];

// apps/web の tsconfig（moduleResolution: "bundler"、allowJs）で同じ
// database.types.ts／Supabase SDK に解決される指定形。拡張子置換（.js / .jsx →
// .ts / .tsx）、.ts / .tsx / .d.ts の明示、`.` / `..` / 連続スラッシュを含むパスは
// TypeScript がそのまま解決し、型検査を通る。.mjs / .cjs / .mts / .cts / .d.mts /
// .d.cts は現状の database.types.ts には解決されないが、同名の .mts 等が置かれれば
// 解決されるため、フェイルクローズで同じく拒否する。
const TYPE_IMPORT_RESOLUTION_BYPASS_CASES = [
  ...[
    '@/lib/data/database.types.js',
    '@/lib/data/database.types.jsx',
    '@/lib/data/database.types.ts',
    '@/lib/data/database.types.tsx',
    '@/lib/data/database.types.d.ts',
    '@/lib/data/database.types.mjs',
    '@/lib/data/database.types.cjs',
    '@/lib/data/database.types.mts',
    '@/lib/data/database.types.cts',
    '@/lib/data/database.types.d.mts',
    '@/lib/data/database.types.d.cts',
    '../../lib/data/database.types.js',
    './database.types.js',
    '@/lib/data/./database.types.js',
    '@/lib/data//database.types',
    '@/lib/data/../data/database.types.js',
    '@/lib/supabase/../data/database.types',
    '@/lib/data/database.types/',
  ].map((module) => ({
    source: `import type { Database } from "${module}";`,
    module,
  })),
  {
    source: 'export type { Database } from "@/lib/data/database.types.js";',
    module: '@/lib/data/database.types.js',
  },
  {
    source: 'export * from "@/lib/data/database.types.js";',
    module: '@/lib/data/database.types.js',
  },
  {
    source: 'const types = await import("@/lib/data/database.types.js");',
    module: '@/lib/data/database.types.js',
  },
  {
    source: 'type D = import("@/lib/data/database.types.js").Database;',
    module: '@/lib/data/database.types.js',
  },
  {
    source: 'import type Types = require("@/lib/data/database.types.js");',
    module: '@/lib/data/database.types.js',
  },
  {
    source: 'import type { SupabaseClient } from "@supabase//supabase-js";',
    module: '@supabase//supabase-js',
  },
  {
    source: 'import type { SupabaseClient } from "@supabase/./supabase-js";',
    module: '@supabase/./supabase-js',
  },
  {
    source: 'type C = import("@supabase//ssr").SupabaseClient;',
    module: '@supabase//ssr',
  },
  {
    source: 'import type Sdk = require("@supabase/supabase-js");',
    module: '@supabase/supabase-js',
  },
  // TypeScript はモジュール指定中のバックスラッシュを `/` と同じ区切りとして扱う
  // （`@/lib/data\\database.types.js` も database.types.ts に解決され、型検査を通る）。
  // ソース上は `\\` と書くため、文字列値は 1 文字のバックスラッシュになる。
  ...[
    '@/lib/data\\database.types.js',
    '@/lib/data\\database.types',
    '@/lib\\data\\database.types',
    '@/lib\\data/database.types.ts',
    '@/lib/data\\\\database.types.js',
    '@/lib/data\\.\\database.types.js',
    '@/lib/data\\..\\data\\database.types.js',
    '@/lib/supabase\\..\\data\\database.types',
    '..\\..\\..\\lib\\data\\database.types.js',
    '.\\..\\..\\..\\lib\\data\\database.types',
    '..\\..\\..\\lib/data/database.types',
  ].map((module) => ({
    source: `import type { Database } from "${module.replaceAll('\\', '\\\\')}";`,
    module,
  })),
  ...[
    '@supabase\\supabase-js',
    '@supabase\\ssr',
    '@supabase\\supabase-js\\dist\\index.mjs',
    '@supabase\\.\\supabase-js',
    '@supabase/\\supabase-js',
    '@supabase\\\\supabase-js',
  ].map((module) => ({
    source: `import type { SupabaseClient } from "${module.replaceAll('\\', '\\\\')}";`,
    module,
  })),
  {
    source: 'type D = import("@/lib/data\\\\database.types.js").Database;',
    module: '@/lib/data\\database.types.js',
  },
  {
    source: 'import type Types = require("@/lib/data\\\\database.types.js");',
    module: '@/lib/data\\database.types.js',
  },
];

describe('app-side Database / Supabase SDK type import boundary', () => {
  test('rejects specifiers that resolve to the same Database / Supabase SDK modules', () => {
    for (const filename of [
      'src/app/(app)/_lib/home-loader.ts',
      `${WEB_ROOT}/src/app/api/x/route.ts`,
    ]) {
      for (const { source, module } of TYPE_IMPORT_RESOLUTION_BYPASS_CASES) {
        const messages = lintTypeImports(source, filename);
        assert.equal(messages.length, 1, `${filename}: ${source}`);
        assert.equal(messages[0].ruleId, TYPE_RULE_ID);
        assert.ok(
          messages[0].message.includes(`\`${module}\` を import しないでください`),
          `${filename}: ${source}: ${messages[0].message}`,
        );
      }
    }
  });

  test('allows the resolution bypass forms outside src/app', () => {
    for (const filename of [
      'src/lib/supabase/types.ts',
      'src/workflows/official-import/privileged/x.ts',
      'src/proxy.ts',
    ]) {
      for (const { source } of TYPE_IMPORT_RESOLUTION_BYPASS_CASES) {
        assert.deepEqual(lintTypeImports(source, filename), [], `${filename}: ${source}`);
      }
    }
  });

  test('does not reject look-alike specifiers inside src/app', () => {
    for (const source of [
      'import type { AppSupabaseClient } from "@/lib/supabase/types.js";',
      'import type { DatabaseTypes } from "./database.types.helpers.js";',
      'import type { DatabaseTypes } from "./database.typesx";',
      'import type { DatabaseTypes } from "./my-database.types.js";',
      'import type { DatabaseTypes } from "./database.types.json";',
      'import { createClient } from "@supabase/supabase-jsx";',
      'import { createClient } from "@supabase/ssr-lookalike";',
      'import type { AppSupabaseClient } from "@/lib/supabase/../supabase/types";',
      'import type { AppSupabaseClient } from "@/lib/supabase\\\\types";',
      'import type { AppSupabaseClient } from "@/lib/supabase\\\\..\\\\supabase\\\\types";',
      'import type { DatabaseTypes } from ".\\\\database.types.helpers.js";',
      'import { createClient } from "@supabase\\\\supabase-jsx";',
      'import { readEvents } from "@/lib\\\\data";',
      'import Types = Namespace.Types;',
    ]) {
      assert.deepEqual(lintTypeImports(source, 'src/app/example/page.tsx'), [], source);
    }
  });

  test('exports the rule under the expected plugin rule name', () => {
    assert.equal(
      supabaseAccessBoundaryPlugin.rules['no-app-infrastructure-type-import'],
      noAppInfrastructureTypeImport,
    );
  });

  test('rejects Database / Supabase SDK imports inside src/app', () => {
    for (const filename of [
      'src/app/example/page.tsx',
      'src/app/(app)/_lib/home-loader.ts',
      'src/app/(app)/_lib/home-loader.test.ts',
      `${WEB_ROOT}/src/app/api/x/route.ts`,
    ]) {
      for (const { source, module, count = 1 } of TYPE_IMPORT_VIOLATION_CASES) {
        const messages = lintTypeImports(source, filename);
        assert.equal(messages.length, count, `${filename}: ${source}`);
        for (const message of messages) {
          assert.equal(message.ruleId, TYPE_RULE_ID);
          assert.match(message.message, new RegExp(`\`${module}\` を import しないでください`));
          assert.match(message.message, /@\/lib\/supabase\/types/);
        }
      }
    }
  });

  test('allows the same imports outside src/app (infrastructure and test layers)', () => {
    for (const filename of [
      'src/lib/supabase/types.ts',
      `${WEB_ROOT}/src/lib/data/reads/x.ts`,
      'src/lib/actions/x.ts',
      'src/test/supabase-client.ts',
      'src/workflows/official-import/privileged/x.ts',
      'src/proxy.ts',
    ]) {
      for (const { source } of TYPE_IMPORT_VIOLATION_CASES) {
        assert.deepEqual(lintTypeImports(source, filename), [], `${filename}: ${source}`);
      }
    }
  });

  test('allows the shared client type alias and other modules inside src/app', () => {
    for (const source of [
      'import type { AppSupabaseClient } from "@/lib/supabase/types";',
      'import { createSupabaseServerClient } from "@/lib/supabase/server";',
      'import { createTestSupabaseClient } from "@/test/supabase-client";',
      'import { listTicketOpportunities } from "@/lib/data";',
      'import { createClient } from "@supabase-lookalike/supabase-js";',
      'import type { DatabaseTypes } from "./database.types.helpers";',
    ]) {
      assert.deepEqual(lintTypeImports(source, 'src/app/example/page.tsx'), [], source);
    }
  });
});
