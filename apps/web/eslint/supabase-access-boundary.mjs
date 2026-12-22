// 画面側（許可境界の外）からの Supabase テーブル／RPC 直接アクセスを禁止する
// architecture rule。official-ingestion-boundary.mjs / google-calendar-boundary.mjs
// と同型の、型情報を使わない構文検査。
//
// 許可パス（ルール内で除外）:
// - src/lib/data/**（共通の読み取り層）
// - src/lib/actions/**（Server Action の書き込み境界）
// - src/workflows/official-import/privileged/**（特権の取り込み Workflow）
//
// 上記以外の src/** で次の形を拒否する:
// 1. x.from(...) / x.rpc(...) / x.schema(...) の呼び出し（?. や固定文字列の
//    ブラケット記法を含む）。Array.from / Buffer.from 等の既知グローバルは除外。
// 2. client.from.bind(...) のように from / rpc を呼び出さずに取り出すメンバー参照。
// 3. const { from } = client / const { rpc: f } = client のような分割代入
//    （`({ rpc } = client)` のような宣言を伴わない分割代入を含む）。

const ALLOWED_DIRECTORIES = [
  "lib/data",
  "lib/actions",
  "workflows/official-import/privileged",
];

const GLOBAL_FROM_RECEIVERS = new Set([
  "Array",
  "Buffer",
  "Uint8Array",
  "Uint16Array",
  "Uint32Array",
  "Int8Array",
  "Int16Array",
  "Int32Array",
  "Float32Array",
  "Float64Array",
  "BigInt64Array",
  "BigUint64Array",
  "Uint8ClampedArray",
  "Iterator",
  "Readable",
  "ReadableStream",
]);

const CALL_METHOD_NAMES = new Set(["from", "rpc", "schema"]);
const EXTRACT_METHOD_NAMES = new Set(["from", "rpc"]);

const DIRECT_CALL_MESSAGE =
  "画面側から Supabase のテーブル／RPC を直接呼ばないでください（`{{name}}`）。読み取りは `src/lib/data`（`@/lib/data`）、書き込みは `src/lib/actions` の境界を通してください。";
const EXTRACT_METHOD_MESSAGE =
  "Supabase クライアントの `{{name}}` を取り出して使わないでください。読み取りは `src/lib/data`、書き込みは `src/lib/actions` の境界を通してください。";

function normalize(filename) {
  return filename.replaceAll("\\", "/");
}

function isUnder(filename, directory) {
  const normalized = normalize(filename);
  return (
    normalized.startsWith(`src/${directory}/`) ||
    normalized.includes(`/src/${directory}/`)
  );
}

function isAllowedFile(filename) {
  return ALLOWED_DIRECTORIES.some((directory) => isUnder(filename, directory));
}

// 文字列 Literal と補間のない TemplateLiteral を固定文字列へ解決する。
function staticString(node) {
  if (node === null || node === undefined) return null;
  if (node.type === "Literal" && typeof node.value === "string") {
    return node.value;
  }
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) {
    return node.quasis[0]?.value.cooked ?? null;
  }
  return null;
}

function memberName(member) {
  if (member.type !== "MemberExpression") return null;
  if (!member.computed && member.property.type === "Identifier") {
    return member.property.name;
  }
  if (member.computed) {
    return staticString(member.property);
  }
  return null;
}

function isGlobalFromReceiver(member) {
  return (
    member.object.type === "Identifier" &&
    GLOBAL_FROM_RECEIVERS.has(member.object.name)
  );
}

function unwrapChain(node) {
  return node?.type === "ChainExpression" ? node.expression : node;
}

export const noDirectSupabaseAccess = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow direct Supabase table/RPC access outside allowed data/action/workflow boundaries.",
    },
    schema: [],
    messages: {
      directCall: DIRECT_CALL_MESSAGE,
      extractMethod: EXTRACT_METHOD_MESSAGE,
    },
  },
  create(context) {
    if (isAllowedFile(context.filename)) return {};

    function reportExtractedKeys(pattern) {
      for (const property of pattern.properties) {
        if (property.type !== "Property") continue;
        const key = property.computed
          ? staticString(property.key)
          : property.key.type === "Identifier"
            ? property.key.name
            : staticString(property.key);
        if (key === null || !EXTRACT_METHOD_NAMES.has(key)) continue;
        context.report({
          node: property,
          messageId: "extractMethod",
          data: { name: key },
        });
      }
    }

    return {
      CallExpression(node) {
        const callee = unwrapChain(node.callee);
        if (callee?.type !== "MemberExpression") return;
        const name = memberName(callee);
        if (name === null || !CALL_METHOD_NAMES.has(name)) return;
        if (name === "from" && isGlobalFromReceiver(callee)) return;
        context.report({
          node,
          messageId: "directCall",
          data: { name },
        });
      },
      // `client.from.bind(client)` のように from / rpc がさらにメンバーアクセスの
      // 受け手になる取り出し形を検出する。`range.from` のような単なるプロパティ
      // 読み取りは誤検出を避けるため対象外。
      MemberExpression(node) {
        if (
          node.parent?.type === "CallExpression" &&
          node.parent.callee === node
        ) {
          return;
        }
        if (
          node.parent?.type === "ChainExpression" &&
          node.parent.parent?.type === "CallExpression" &&
          node.parent.parent.callee === node.parent
        ) {
          return;
        }
        const name = memberName(node);
        if (name === null || !EXTRACT_METHOD_NAMES.has(name)) return;
        if (name === "from" && isGlobalFromReceiver(node)) return;
        if (
          node.parent?.type === "MemberExpression" &&
          node.parent.object === node
        ) {
          context.report({
            node,
            messageId: "extractMethod",
            data: { name },
          });
        }
      },
      VariableDeclarator(node) {
        if (node.id.type !== "ObjectPattern" || node.init === null) return;
        reportExtractedKeys(node.id);
      },
      // `let rpc; ({ rpc } = client);` のような宣言を伴わない分割代入も、
      // 宣言時の分割代入と同じく取り出し形として扱う。
      AssignmentExpression(node) {
        if (node.left.type !== "ObjectPattern") return;
        reportExtractedKeys(node.left);
      },
    };
  },
};

// 画面側（src/app/**）から generated `Database` 型と Supabase SDK を import する
// ことを禁止する architecture rule（docs/prd.md の「generated `Database` types を
// infrastructure 層だけで consume する」）。official-ingestion-boundary.mjs と同型の
// import 元の構文検査で、`import type` も同じ ImportDeclaration として扱う。
// import 元は拡張子付き（`.js` など）や `.` / `..` を含むパスも、TypeScript の
// 解決規則に沿って正規化してから判定する。
// 画面側は `@/lib/supabase/types` のクライアント型エイリアスと、`@/lib/supabase`
// のクライアント生成・`@/lib/data` の読み取り層だけを使う。テストの client 生成は
// `@/test/supabase-client` が引き受ける。
const APP_DIRECTORY = "app";

const INFRASTRUCTURE_TYPE_IMPORT_MESSAGE =
  "画面側（`src/app/**`）から `{{source}}` を import しないでください。Supabase client の型は `@/lib/supabase/types`（`AppSupabaseClient` など）を使い、テストの client 生成は `@/test/supabase-client` を使ってください。";

const INFRASTRUCTURE_PACKAGES = new Set(["supabase-js", "ssr"]);

// apps/web の tsconfig は moduleResolution: "bundler"（allowJs）で、TypeScript は
// `.js` / `.jsx` を `.ts` / `.tsx` へ置き換え、`.ts` / `.tsx` / `.d.ts` の明示も
// 解決する。`.mjs` / `.cjs`（→ `.mts` / `.cts`）と `.mts` / `.cts` / `.d.mts` /
// `.d.cts` は現状の database.types.ts には解決されないが、同名ファイルが置かれれば
// 解決されるためフェイルクローズで含める。
const DATABASE_TYPES_SEGMENT = /^database\.types(\.d)?(\.[cm]?[jt]sx?)?$/;

// 指定のパス区切りを解決規則と同じく正規化した segment 列にする。連続スラッシュと
// 末尾スラッシュ（空 segment）・`.` を落とし、`..` は直前の segment と打ち消す
// （先頭の `..` は相対パスとして残す）。`@/lib/data/./database.types.js` や
// `@supabase//supabase-js` も同じモジュールとして判定するため。
// TypeScript はバックスラッシュも区切りとして扱う（`@/lib/data\database.types.js` も
// database.types.ts に解決される）ため、分割の前に `/` へ寄せる。
function specifierSegments(value) {
  const segments = [];
  for (const segment of value.replaceAll("\\", "/").split("/")) {
    if (segment === "" || segment === ".") continue;
    if (
      segment === ".." &&
      segments.length > 0 &&
      segments[segments.length - 1] !== ".."
    ) {
      segments.pop();
      continue;
    }
    segments.push(segment);
  }
  return segments;
}

function isInfrastructureTypeSource(value) {
  const segments = specifierSegments(value);
  if (segments.length === 0) return false;
  if (
    segments[0] === "@supabase" &&
    segments.length >= 2 &&
    INFRASTRUCTURE_PACKAGES.has(segments[1])
  ) {
    return true;
  }
  return DATABASE_TYPES_SEGMENT.test(segments[segments.length - 1]);
}

export const noAppInfrastructureTypeImport = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow importing generated Database types and Supabase SDK modules from src/app.",
    },
    schema: [],
    messages: { forbidden: INFRASTRUCTURE_TYPE_IMPORT_MESSAGE },
  },
  create(context) {
    if (!isUnder(context.filename, APP_DIRECTORY)) return {};

    function reportIfForbidden(node, source) {
      const value = staticString(source);
      if (value === null || !isInfrastructureTypeSource(value)) return;
      context.report({
        node,
        messageId: "forbidden",
        data: { source: value },
      });
    }

    return {
      ImportDeclaration(node) {
        reportIfForbidden(node, node.source);
      },
      ExportNamedDeclaration(node) {
        if (node.source !== null) reportIfForbidden(node, node.source);
      },
      ExportAllDeclaration(node) {
        reportIfForbidden(node, node.source);
      },
      ImportExpression(node) {
        reportIfForbidden(node, node.source);
      },
      // `type C = import("@supabase/supabase-js").SupabaseClient` の型 import。
      TSImportType(node) {
        const argument = node.argument;
        if (argument?.type === "TSLiteralType") {
          reportIfForbidden(node, argument.literal);
        } else if (node.source) {
          reportIfForbidden(node, node.source);
        }
      },
      // `import type T = require("@/lib/data/database.types.js")`。ESM 出力でも
      // `import type` 付きなら型検査を通るため、他の import 形と同じく扱う。
      TSImportEqualsDeclaration(node) {
        if (node.moduleReference?.type !== "TSExternalModuleReference") return;
        reportIfForbidden(node, node.moduleReference.expression);
      },
    };
  },
};

export const supabaseAccessBoundaryPlugin = {
  rules: {
    "no-direct-table-access": noDirectSupabaseAccess,
    "no-app-infrastructure-type-import": noAppInfrastructureTypeImport,
  },
};
