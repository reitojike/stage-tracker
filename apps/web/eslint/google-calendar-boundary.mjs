// Google カレンダー登録（Spec 014 GCR-018）のサービスアカウント資格情報を
// 通常の app surface から到達不能にする architecture rule。
// official-ingestion-boundary.mjs と同型で、次の 2 点を拒否する。
//
// 1. `src/lib/google-calendar/**` の外から privileged module への static /
//    dynamic import と re-export。
// 2. `src/lib/google-calendar/privileged/**`（と定義元の `src/env.ts`）の外での
//    サービスアカウント鍵の環境変数名の参照（`env.X` / `process.env.X` /
//    `process.env["X"]` / 分割代入）。import 境界だけでは `env` から直接
//    読む経路が残るため。

export const GOOGLE_CALENDAR_SERVICE_ACCOUNT_ENV =
  "STAGE_TRACKER_GOOGLE_CALENDAR_SERVICE_ACCOUNT_KEY";

const IMPORT_MESSAGE =
  "The privileged Google Calendar module may only be imported from src/lib/google-calendar.";
const ENV_MESSAGE = `${GOOGLE_CALENDAR_SERVICE_ACCOUNT_ENV} may only be read by src/lib/google-calendar/privileged.`;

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

export const noPrivilegedGoogleCalendarAccess = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Keep the Google Calendar service account credential inside its privileged module.",
    },
    schema: [],
    messages: { forbiddenImport: IMPORT_MESSAGE, forbiddenEnv: ENV_MESSAGE },
  },
  create(context) {
    const filename = context.filename;
    const checkImports = !isUnder(filename, "lib/google-calendar");
    const checkEnv =
      !isUnder(filename, "lib/google-calendar/privileged") &&
      !isEnvDefinitionFile(filename);
    if (!checkImports && !checkEnv) return {};

    function reportImport(node, source) {
      if (
        checkImports &&
        typeof source.value === "string" &&
        isPrivilegedImport(source.value)
      ) {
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
      // `process.env["X"]` は文字列 Literal として現れる。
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
    }

    return visitors;
  },
};

export const googleCalendarBoundaryPlugin = {
  rules: { "no-privileged-access": noPrivilegedGoogleCalendarAccess },
};
