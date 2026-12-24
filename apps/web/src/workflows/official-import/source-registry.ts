export type OfficialImportDomainKind = "event" | "ticket_opportunity";
export type SourceFamilyAdapter =
  "http_html" | "http_json" | "pdf" | "calendar_feed" | "future_fallback";
export type SourceExtractorFamily =
  | "kabuki_bito"
  | "takarazuka_revue"
  | "takarazuka_general_sale"
  | "skiyaki_calendar"
  | "shochiku_ticket"
  | "takarazuka_friends_pdf"
  | "bitfan_schedules"
  | "wordpress_tribe_events"
  | "google_calendar_ics"
  | "ticket_foundation"
  | "future_event";
export type SourcePolicyState = "approved" | "planned" | "hold";
export type FetchCadenceHint = "daily" | "weekly";
/**
 * How the 取得の状況 row starts a fetch: "shadow" starts an ordinary manual
 * shadow run (`/api/official-import/shadow`), "trial" starts a shadow trial
 * that never reaches review (`/api/official-import/shadow-trial`).
 */
export type SourceManualRunKind = "shadow" | "trial";
/** Held-page report shown inside the source's row, when it has one. */
export type SourceHeldReportKind =
  "kabuki_event" | "takarazuka_event" | "shochiku_ticket";

/** The source's row on /catalog/imports (取得の状況 tab). */
export interface OfficialSourceScreenRow {
  /** Ascending position of the row on the screen. */
  readonly order: number;
  /** Row name; also names the fetch button ("<name>をいま取得"). */
  readonly name: string;
  /** A source-specific operating note, when one is needed. */
  readonly note?: string;
  /** Manual fetch offered by the row; null when the row has none. */
  readonly manualRun: SourceManualRunKind | null;
  readonly heldReport: SourceHeldReportKind | null;
}

export interface OfficialSourceDefinition {
  readonly id: string;
  readonly canonicalUrl: string;
  readonly allowedOrigin: string;
  readonly allowedPathPrefixes: readonly string[];
  /**
   * Whole-path patterns also allowed on `allowedOrigin`. Each pattern must be
   * anchored (`^…$`) so it matches the entire pathname, not a prefix.
   */
  readonly allowedPathPatterns?: readonly RegExp[];
  readonly additionalAllowedLocations?: readonly {
    readonly origin: string;
    readonly pathPrefixes: readonly string[];
  }[];
  readonly adapter: SourceFamilyAdapter;
  readonly extractor: SourceExtractorFamily;
  readonly domainKind: OfficialImportDomainKind;
  readonly enabled: boolean;
  /** Separate operator policy/cadence gate for Production Cron. */
  readonly scheduledEnabled: boolean;
  readonly shadow: true;
  readonly policyState: SourcePolicyState;
  /**
   * Standing default for all sources is weekly (Saturday 07:00 JST).
   * Since 2026-12-22, every scheduled source temporarily runs daily
   * (07:00 JST) until ingestion stabilizes; revert to weekly after 7
   * consecutive clean days or once 2027-01-09 has passed.
   */
  readonly fetchCadenceHint: FetchCadenceHint;
  /**
   * Row on the import screen. Every enabled, approved source must offer a
   * manual shadow run here (adding a source and its button go together).
   */
  readonly screen: OfficialSourceScreenRow;
}

const SOURCES: readonly OfficialSourceDefinition[] = [
  {
    id: "event.kabuki-bito.schedule",
    canonicalUrl: "https://www.kabuki-bito.jp/schedule/",
    allowedOrigin: "https://www.kabuki-bito.jp",
    allowedPathPrefixes: ["/schedule/", "/theaters/"],
    adapter: "http_html",
    extractor: "kabuki_bito",
    domainKind: "event",
    enabled: true,
    scheduledEnabled: true,
    shadow: true,
    policyState: "approved",
    fetchCadenceHint: "daily",
    screen: {
      order: 60,
      name: "歌舞伎 公演情報",
      manualRun: "shadow",
      heldReport: "kabuki_event",
    },
  },
  {
    id: "event.takarazuka.revue",
    canonicalUrl: "https://kageki.hankyu.co.jp/sp/revue/index.html",
    allowedOrigin: "https://kageki.hankyu.co.jp",
    allowedPathPrefixes: ["/sp/revue/", "/revue/"],
    adapter: "http_html",
    extractor: "takarazuka_revue",
    domainKind: "event",
    enabled: true,
    scheduledEnabled: true,
    shadow: true,
    policyState: "approved",
    fetchCadenceHint: "daily",
    screen: {
      order: 10,
      name: "宝塚 公演情報",
      manualRun: "shadow",
      heldReport: "takarazuka_event",
    },
  },
  {
    id: "event.cynhn.calendar",
    canonicalUrl: "https://cynhn.com/vertical_calendar",
    allowedOrigin: "https://cynhn.com",
    // `/vertical_calendar/<year>/<month>` is the next-month page.
    allowedPathPrefixes: [
      "/vertical_calendar",
      "/vertical_calendar/",
      "/contents/",
    ],
    adapter: "http_html",
    extractor: "skiyaki_calendar",
    domainKind: "event",
    enabled: true,
    scheduledEnabled: true,
    shadow: true,
    policyState: "approved",
    fetchCadenceHint: "daily",
    screen: {
      order: 110,
      name: "CYNHN",
      manualRun: "shadow",
      heldReport: null,
    },
  },
  {
    id: "event.meme-tokyo.calendar",
    canonicalUrl: "https://www.memetokyo.com/vertical_calendar",
    allowedOrigin: "https://www.memetokyo.com",
    allowedPathPrefixes: ["/vertical_calendar", "/contents/"],
    adapter: "http_html",
    extractor: "skiyaki_calendar",
    domainKind: "event",
    enabled: true,
    scheduledEnabled: true,
    shadow: true,
    policyState: "approved",
    fetchCadenceHint: "daily",
    screen: {
      order: 80,
      name: "ミームトーキョー",
      manualRun: "shadow",
      heldReport: null,
    },
  },
  {
    id: "event.kyurushite.schedule",
    canonicalUrl: "https://www.kyurushite.com/schedule/",
    allowedOrigin: "https://www.kyurushite.com",
    allowedPathPrefixes: [
      "/schedule/",
      "/event/",
      "/wp-json/tribe/events/v1/events",
      "/wp-json/tribe/events/v1/events/",
    ],
    adapter: "http_json",
    extractor: "wordpress_tribe_events",
    domainKind: "event",
    enabled: true,
    scheduledEnabled: true,
    shadow: true,
    policyState: "approved",
    fetchCadenceHint: "daily",
    screen: {
      order: 130,
      name: "きゅるりんってしてみて",
      manualRun: "shadow",
      heldReport: null,
    },
  },
  {
    id: "event.chumtoto.schedule",
    canonicalUrl: "https://chumtoto.jp/schedule/",
    allowedOrigin: "https://chumtoto.jp",
    allowedPathPrefixes: [
      "/schedule/",
      "/event/",
      "/wp-json/tribe/events/v1/events",
      "/wp-json/tribe/events/v1/events/",
    ],
    adapter: "http_json",
    extractor: "wordpress_tribe_events",
    domainKind: "event",
    enabled: true,
    scheduledEnabled: true,
    shadow: true,
    policyState: "approved",
    fetchCadenceHint: "daily",
    screen: {
      order: 140,
      name: "ChumToto",
      manualRun: "shadow",
      heldReport: null,
    },
  },
  {
    id: "event.sayostay.schedule",
    canonicalUrl: "https://sayostay.dspm.jp/schedules/menu/18610",
    allowedOrigin: "https://sayostay.dspm.jp",
    allowedPathPrefixes: ["/schedules/menu/18610"],
    additionalAllowedLocations: [
      {
        origin: "https://user-api.bitfan.id",
        pathPrefixes: ["/fanclubs/sayostay/schedules"],
      },
    ],
    adapter: "http_json",
    extractor: "bitfan_schedules",
    domainKind: "event",
    enabled: true,
    scheduledEnabled: true,
    shadow: true,
    policyState: "approved",
    fetchCadenceHint: "daily",
    screen: {
      order: 100,
      name: "さよならステイチューン",
      manualRun: "shadow",
      heldReport: null,
    },
  },
  {
    id: "event.arcana-project.calendar",
    canonicalUrl: "https://arcana-project.com/calendar",
    allowedOrigin: "https://arcana-project.com",
    allowedPathPrefixes: ["/calendar", "/contents/"],
    adapter: "http_html",
    extractor: "skiyaki_calendar",
    domainKind: "event",
    enabled: true,
    scheduledEnabled: true,
    shadow: true,
    policyState: "approved",
    fetchCadenceHint: "daily",
    screen: {
      order: 90,
      name: "ARCANA PROJECT",
      manualRun: "shadow",
      heldReport: null,
    },
  },
  {
    id: "event.pupa.schedule",
    canonicalUrl: "https://pupa11.com/schedule/",
    allowedOrigin: "https://pupa11.com",
    allowedPathPrefixes: ["/schedule/"],
    additionalAllowedLocations: [
      {
        // The official page only embeds this public calendar.
        origin: "https://calendar.google.com",
        pathPrefixes: [
          "/calendar/ical/pupa11music%40gmail.com/public/basic.ics",
        ],
      },
    ],
    adapter: "calendar_feed",
    extractor: "google_calendar_ics",
    domainKind: "event",
    enabled: true,
    scheduledEnabled: true,
    shadow: true,
    policyState: "approved",
    fetchCadenceHint: "daily",
    screen: {
      order: 120,
      name: "ピューパ!!",
      manualRun: "shadow",
      heldReport: null,
    },
  },
  {
    id: "ticket.shochiku.schedule",
    canonicalUrl: "https://www1.ticket-web-shochiku.com/t/info/schedule.html",
    allowedOrigin: "https://www1.ticket-web-shochiku.com",
    allowedPathPrefixes: [
      "/t/info/schedule.html",
      "/t/info/sale_schedule_east.html",
      "/t/info/sale_schedule_west.html",
    ],
    additionalAllowedLocations: [
      {
        origin: "https://www.kabuki-bito.jp",
        pathPrefixes: ["/schedule/", "/theaters/"],
      },
    ],
    adapter: "http_html",
    extractor: "shochiku_ticket",
    domainKind: "ticket_opportunity",
    enabled: true,
    scheduledEnabled: true,
    shadow: true,
    policyState: "approved",
    fetchCadenceHint: "daily",
    screen: {
      order: 70,
      name: "歌舞伎 チケット販売情報",
      note: "Eventとの対応が不明なものは保留されます。",
      manualRun: "shadow",
      heldReport: "shochiku_ticket",
    },
  },
  {
    id: "ticket.takarazuka.revue-general-sale",
    canonicalUrl: "https://kageki.hankyu.co.jp/sp/revue/index.html",
    allowedOrigin: "https://kageki.hankyu.co.jp",
    allowedPathPrefixes: ["/sp/revue/"],
    adapter: "http_html",
    extractor: "takarazuka_general_sale",
    domainKind: "ticket_opportunity",
    enabled: true,
    scheduledEnabled: false,
    shadow: true,
    policyState: "approved",
    fetchCadenceHint: "weekly",
    screen: {
      order: 20,
      name: "宝塚 チケット販売情報",
      note: "先に宝塚の公演候補を確認・反映し、変更なしの再取得を確認してください。",
      manualRun: "shadow",
      heldReport: null,
    },
  },
  {
    id: "ticket.takarazuka-friends.schedule-pdf",
    canonicalUrl: "https://kageki.hankyu.co.jp/friends/pdf/schedule.pdf",
    allowedOrigin: "https://kageki.hankyu.co.jp",
    allowedPathPrefixes: ["/friends/pdf/schedule.pdf"],
    adapter: "pdf",
    extractor: "takarazuka_friends_pdf",
    domainKind: "ticket_opportunity",
    enabled: true,
    scheduledEnabled: true,
    shadow: true,
    policyState: "approved",
    fetchCadenceHint: "daily",
    screen: {
      order: 30,
      name: "宝塚友の会 公演スケジュールPDF",
      manualRun: "shadow",
      heldReport: null,
    },
  },
  {
    id: "ticket.vpass.takarazuka-east",
    canonicalUrl: "https://www.vpassticket.jp/category/takarazuka-east/",
    allowedOrigin: "https://www.vpassticket.jp",
    allowedPathPrefixes: ["/category/takarazuka-east/"],
    // Detail pages linked from the listing live at numeric paths directly
    // under the document root, such as "/270472/".
    allowedPathPatterns: [/^\/\d+\/$/u],
    adapter: "http_html",
    extractor: "ticket_foundation",
    domainKind: "ticket_opportunity",
    enabled: false,
    scheduledEnabled: false,
    shadow: true,
    policyState: "hold",
    fetchCadenceHint: "weekly",
    screen: {
      order: 40,
      name: "Vpass 宝塚（東）影試験",
      note: "試験取得のみ。候補は反映されません。",
      manualRun: "trial",
      heldReport: null,
    },
  },
  {
    id: "ticket.vpass.takarazuka-west",
    canonicalUrl: "https://www.vpassticket.jp/category/takarazuka-west/",
    allowedOrigin: "https://www.vpassticket.jp",
    allowedPathPrefixes: ["/category/takarazuka-west/"],
    // Same shared detail-page shape as the east source: numeric paths
    // directly under the document root.
    allowedPathPatterns: [/^\/\d+\/$/u],
    adapter: "http_html",
    extractor: "ticket_foundation",
    domainKind: "ticket_opportunity",
    enabled: false,
    scheduledEnabled: false,
    shadow: true,
    policyState: "hold",
    fetchCadenceHint: "weekly",
    screen: {
      order: 50,
      name: "Vpass 宝塚（西）影試験",
      note: "試験取得のみ。候補は反映されません。",
      manualRun: "trial",
      heldReport: null,
    },
  },
];

const SOURCE_BY_ID = new Map(SOURCES.map((source) => [source.id, source]));

export class OfficialSourceRegistryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OfficialSourceRegistryError";
  }
}

export function listOfficialSources(): readonly OfficialSourceDefinition[] {
  return SOURCES;
}

/** Sources that have a manual-fetch row, in screen order. */
export function listManualRunSources(): readonly OfficialSourceDefinition[] {
  return SOURCES.filter((source) => source.screen.manualRun !== null).sort(
    (a, b) => a.screen.order - b.screen.order,
  );
}

export function isScheduledShadowSource(
  source: OfficialSourceDefinition,
): boolean {
  return (
    source.scheduledEnabled &&
    source.enabled &&
    source.shadow &&
    source.policyState === "approved"
  );
}

export function listScheduledShadowSources(): readonly OfficialSourceDefinition[] {
  return SOURCES.filter(isScheduledShadowSource);
}

export function getOfficialSource(
  sourceId: string,
): OfficialSourceDefinition | null {
  return SOURCE_BY_ID.get(sourceId) ?? null;
}

export function requireEnabledShadowSource(
  sourceId: string,
): OfficialSourceDefinition {
  const source = getOfficialSource(sourceId);
  if (source === null) {
    throw new OfficialSourceRegistryError(
      `Unknown official source id: ${sourceId}`,
    );
  }
  if (!source.enabled || !source.shadow || source.policyState !== "approved") {
    throw new OfficialSourceRegistryError(
      `Official source is not enabled for shadow runs: ${sourceId}`,
    );
  }
  return source;
}

export function assertAllowedSourceUrl(
  source: OfficialSourceDefinition,
  candidateUrl: string,
): string {
  let parsed: URL;
  try {
    parsed = new URL(candidateUrl);
  } catch {
    throw new OfficialSourceRegistryError(
      `Source URL is not absolute for ${source.id}`,
    );
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.username !== "" ||
    parsed.password !== ""
  ) {
    throw new OfficialSourceRegistryError(
      `Source URL is outside the allowlisted origin for ${source.id}`,
    );
  }
  const paths =
    parsed.origin === source.allowedOrigin
      ? source.allowedPathPrefixes
      : source.additionalAllowedLocations?.find(
          (location) => location.origin === parsed.origin,
        )?.pathPrefixes;
  if (paths === undefined) {
    throw new OfficialSourceRegistryError(
      `Source URL is outside the allowlisted origin for ${source.id}`,
    );
  }
  const pathAllowed =
    paths.some((prefix) =>
      prefix.endsWith("/")
        ? parsed.pathname.startsWith(prefix)
        : parsed.pathname === prefix,
    ) ||
    (parsed.origin === source.allowedOrigin &&
      (source.allowedPathPatterns ?? []).some((pattern) =>
        pattern.test(parsed.pathname),
      ));
  if (!pathAllowed) {
    throw new OfficialSourceRegistryError(
      `Source URL is outside the allowlisted path for ${source.id}`,
    );
  }
  parsed.hash = "";
  return parsed.toString();
}
