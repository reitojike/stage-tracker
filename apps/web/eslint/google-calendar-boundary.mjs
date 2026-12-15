// Google カレンダー登録（Spec 014 GCR-018）のサービスアカウント資格情報を
// 通常の app surface から到達不能にする architecture rule。
// official-ingestion-boundary.mjs と同型で、次の 2 点を拒否する。
//
// 1. `src/lib/google-calendar/**` の外から privileged module への static /
//    dynamic import と re-export。
// 2. `src/lib/google-calendar/privileged/**`（と定義元の `src/env.ts`）の外での
//    サービスアカウント鍵の環境変数名の参照（`env.X` / `process.env.X` /
//    `process.env["X"]` / `process.env[\`X\`]` / 分割代入）と、キーを静的に
//    決められない `process.env[...]` のブラケット参照（`process.env[name]` など）。
//    import 境界だけでは `env` から直接読む経路が残るため。
//
// import specifier と環境変数名は、文字列 Literal に加えて補間のない
// TemplateLiteral（`` `...` ``）も同じ固定文字列として扱う。引用符を
// バッククォートに変えるだけで境界を回避できないようにするため。

export const GOOGLE_CALENDAR_SERVICE_ACCOUNT_ENV =
  "STAGE_TRACKER_GOOGLE_CALENDAR_SERVICE_ACCOUNT_KEY";

const IMPORT_MESSAGE =
  "The privileged Google Calendar module may only be imported from src/lib/google-calendar.";
const ENV_MESSAGE = `${GOOGLE_CALENDAR_SERVICE_ACCOUNT_ENV} may only be read by src/lib/google-calendar/privileged.`;
const DYNAMIC_ENV_MESSAGE = `process.env with a computed key may reach ${GOOGLE_CALENDAR_SERVICE_ACCOUNT_ENV}; read environment variables by a fixed name, or only inside src/lib/google-calendar/privileged.`;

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

function isEnvDefinitionFile(filename) {
  const normalized = normalize(filename);
  return normalized === "src/env.ts" || normalized.endsWith("/src/env.ts");
}

// `src/lib/google-calendar` の外から privileged へ届く specifier は、alias
// (`@/lib/google-calendar/privileged/...`) でも相対パス
// (`./google-calendar/privileged/...`、`../../lib/google-calendar/privileged`)
// でも `google-calendar/privileged` というパス区間を必ず含む。
function isPrivilegedImport(value) {
  const normalized = value.replaceAll("\\", "/");
  return (
    normalized.includes("google-calendar/privileged/") ||
    normalized.endsWith("google-calendar/privileged")
  );
}

// 文字列 Literal と補間のない TemplateLiteral を、その固定文字列へ解決する。
// それ以外（補間あり、識別子、式）は null。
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

// `process.env`（`process?.env` を含む）を指す MemberExpression か。
function isProcessEnv(node) {
  return (
    node.type === "MemberExpression" &&
    node.object.type === "Identifier" &&
    node.object.name === "process" &&
    (node.computed
      ? staticString(node.property) === "env"
      : node.property.type === "Identifier" && node.property.name === "env")
  );
}

export const noPrivilegedGoogleCalendarAccess = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Keep the Google Calendar service account credential inside its privileged module.",
    },
    schema: [],
    messages: {
      forbiddenImport: IMPORT_MESSAGE,
      forbiddenEnv: ENV_MESSAGE,
      forbiddenDynamicEnv: DYNAMIC_ENV_MESSAGE,
    },
  },
  create(context) {
    const filename = context.filename;
    const checkImports = !isUnder(filename, "lib/google-calendar");
    const checkEnv =
      !isUnder(filename, "lib/google-calendar/privileged") &&
      !isEnvDefinitionFile(filename);
    if (!checkImports && !checkEnv) return {};

    function reportImport(node, source) {
      if (!checkImports) return;
      const specifier = staticString(source);
      if (specifier !== null && isPrivilegedImport(specifier)) {
        context.report({ node, messageId: "forbiddenImport" });
      }
    }

    const visitors = {
      ImportDeclaration(node) {
        reportImport(node, node.source);
      },
      ExportNamedDeclaration(node) {
        if (node.source !== null) reportImport(node, node.source);
      },
      ExportAllDeclaration(node) {
        reportImport(node, node.source);
      },
      ImportExpression(node) {
        reportImport(node, node.source);
      },
    };

    if (checkEnv) {
      // `env.X` / `process.env.X` / `{ X } = env` は Identifier、
      // `process.env["X"]` は文字列 Literal、`process.env[\`X\`]` は補間のない
      // TemplateLiteral として現れる。
      visitors.Identifier = (node) => {
        if (node.name === GOOGLE_CALENDAR_SERVICE_ACCOUNT_ENV) {
          context.report({ node, messageId: "forbiddenEnv" });
        }
      };
      visitors.Literal = (node) => {
        if (node.value === GOOGLE_CALENDAR_SERVICE_ACCOUNT_ENV) {
          context.report({ node, messageId: "forbiddenEnv" });
        }
      };
      visitors.TemplateLiteral = (node) => {
        if (staticString(node) === GOOGLE_CALENDAR_SERVICE_ACCOUNT_ENV) {
          context.report({ node, messageId: "forbiddenEnv" });
        }
      };
      // `process.env[name]` / `process.env[\`${prefix}_KEY\`]` のように
      // キーを静的に決められないブラケット参照は、変数経由で鍵へ届きうるため
      // 拒否する。固定文字列のキーは上の Literal / TemplateLiteral が鍵の名前か
      // どうかを判定する。
      visitors.MemberExpression = (node) => {
        if (
          node.computed &&
          isProcessEnv(node.object) &&
          staticString(node.property) === null
        ) {
          context.report({ node, messageId: "forbiddenDynamicEnv" });
        }
      };
    }

    return visitors;
  },
};

export const googleCalendarBoundaryPlugin = {
  rules: { "no-privileged-access": noPrivilegedGoogleCalendarAccess },
};
