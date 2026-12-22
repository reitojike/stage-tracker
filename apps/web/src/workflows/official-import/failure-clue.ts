import { SourceParseFailure } from "./acquisition";
import {
  assertAllowedSourceUrl,
  type OfficialSourceDefinition,
} from "./source-registry";
import type { RunFailureClassification } from "./shadow-execution";

export interface TerminalFailureClue {
  readonly phase: "acquisition" | "planning" | "publication";
  readonly reason:
    | Exclude<RunFailureClassification, "source_parse">
    | "unsupported_format"
    | "request_limit";
  readonly url: string | null;
}

// Mirrors the per-source branches of the latest migration that defines
// `official_import_runs_failure_url_check` and the seven-argument
// `fail_official_import_run_attempt` RPC. Pattern strings are copied verbatim
// from SQL (POSIX ARE and JavaScript agree on this subset); failure-clue.test.ts
// fails when they drift or when a registry source has no entry.
// See docs/architecture/official-import-terminal-failure-clues.md.
const KABUKI = String.raw`^https://www[.]kabuki-bito[.]jp/(schedule/|theaters/[a-z-]{1,64}/play/[0-9]{1,10}/?)$`;
const SHOCHIKU = String.raw`^https://www1[.]ticket-web-shochiku[.]com/t/info/(schedule|sale_schedule_east|sale_schedule_west)[.]html$`;
const TAKARAZUKA = String.raw`^https://kageki[.]hankyu[.]co[.]jp/(sp/)?revue/(index[.]html|[0-9]{4}/[a-z0-9_-]{1,80}/(index|schedule_takarazuka|schedule_tokyo|ticket_takarazuka|ticket_tokyo)[.]html)$`;
/** Below a registry prefix ending in "/": nothing, or 1-3 bounded segments. */
const TAIL = String.raw`([a-z0-9_-]{1,80}(/[a-z0-9_-]{1,80}){0,2}/?)?`;
const TRIBE = String.raw`(wp-json/tribe/events/v1/events|(schedule|event|wp-json/tribe/events/v1/events)/${TAIL})$`;

export interface FailureUrlShape {
  /** SQL `failure_url ~ '<pattern>'` alternatives; any one may match. */
  readonly patterns: readonly string[];
  /** SQL `failure_url like '<prefix>%'`, ANDed with the patterns. */
  readonly requiredPrefix?: string;
}

export const FAILURE_URL_SHAPES: Readonly<Record<string, FailureUrlShape>> = {
  "event.kabuki-bito.schedule": { patterns: [KABUKI] },
  "ticket.shochiku.schedule": { patterns: [KABUKI, SHOCHIKU] },
  "event.takarazuka.revue": { patterns: [TAKARAZUKA] },
  "ticket.takarazuka.revue-general-sale": {
    patterns: [TAKARAZUKA],
    requiredPrefix: "https://kageki.hankyu.co.jp/sp/revue/",
  },
  "event.cynhn.calendar": {
    patterns: [
      String.raw`^https://cynhn[.]com/(vertical_calendar|(vertical_calendar|contents)/${TAIL})$`,
    ],
  },
  "event.meme-tokyo.calendar": {
    patterns: [
      String.raw`^https://www[.]memetokyo[.]com/(vertical_calendar|contents/${TAIL})$`,
    ],
  },
  "event.kyurushite.schedule": {
    patterns: [String.raw`^https://www[.]kyurushite[.]com/${TRIBE}`],
  },
  "event.chumtoto.schedule": {
    patterns: [String.raw`^https://chumtoto[.]jp/${TRIBE}`],
  },
  "event.sayostay.schedule": {
    patterns: [
      String.raw`^https://sayostay[.]dspm[.]jp/schedules/menu/18610$`,
      String.raw`^https://user-api[.]bitfan[.]id/fanclubs/sayostay/schedules$`,
    ],
  },
  "event.arcana-project.calendar": {
    patterns: [
      String.raw`^https://arcana-project[.]com/(calendar|contents/${TAIL})$`,
    ],
  },
  "event.pupa.schedule": {
    patterns: [
      String.raw`^https://pupa11[.]com/schedule/${TAIL}$`,
      String.raw`^https://calendar[.]google[.]com/calendar/ical/pupa11music%40gmail[.]com/public/basic[.]ics$`,
    ],
  },
  "ticket.takarazuka-friends.schedule-pdf": {
    patterns: [
      String.raw`^https://kageki[.]hankyu[.]co[.]jp/friends/pdf/schedule[.]pdf$`,
    ],
  },
  "ticket.vpass.takarazuka-east": {
    patterns: [
      String.raw`^https://www[.]vpassticket[.]jp/(category/takarazuka-east/${TAIL}|[0-9]{1,10}/)$`,
    ],
  },
  "ticket.vpass.takarazuka-west": {
    patterns: [
      String.raw`^https://www[.]vpassticket[.]jp/(category/takarazuka-west/${TAIL}|[0-9]{1,10}/)$`,
    ],
  },
};

const COMPILED_SHAPES = new Map(
  Object.entries(FAILURE_URL_SHAPES).map(([id, shape]) => [
    id,
    {
      patterns: shape.patterns.map((pattern) => new RegExp(pattern)),
      requiredPrefix: shape.requiredPrefix,
    },
  ]),
);

export function safeFailureUrl(
  source: OfficialSourceDefinition,
  value: unknown,
): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(assertAllowedSourceUrl(source, value));
    if (url.username !== "" || url.password !== "") return null;
    url.search = "";
    url.hash = "";
    const canonical = url.toString();
    const shape = COMPILED_SHAPES.get(source.id);
    if (shape === undefined) return null;
    return shape.patterns.some((pattern) => pattern.test(canonical)) &&
      (shape.requiredPrefix === undefined ||
        canonical.startsWith(shape.requiredPrefix))
      ? canonical
      : null;
  } catch {
    return null;
  }
}

export function createTerminalFailureClue(
  source: OfficialSourceDefinition,
  error: unknown,
  classification: RunFailureClassification,
  phase: TerminalFailureClue["phase"],
  draftUrl: string | null,
): TerminalFailureClue | undefined {
  try {
    return {
      phase,
      reason:
        classification === "source_parse"
          ? error instanceof SourceParseFailure
            ? error.reason
            : "unsupported_format"
          : classification,
      url:
        phase === "publication"
          ? null
          : safeFailureUrl(
              source,
              error instanceof SourceParseFailure
                ? error.canonicalUrl
                : draftUrl,
            ),
    };
  } catch {
    return undefined;
  }
}
