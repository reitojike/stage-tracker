// Match-only keys for cross-route Event identity (Issue #1166).
//
// These keys are used only to compare an incoming official proposal with
// existing catalog Events. They never replace the stored title or venue.

/** NFKC + lowercase + whitespace / punctuation removal (the current rule). */
export function normalizeMatchText(value: string | null | undefined): string {
  return (value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}]+/gu, "");
}

// A leading "YYYY.MM.DD", "YYYY/MM/DD" or "M/D" date, optionally followed by a
// weekday such as "(火)" (full-width parentheses become ASCII under NFKC).
const LEADING_DATE =
  /^\s*(?:\d{4}[./]\d{1,2}[./]\d{1,2}|\d{1,2}\/\d{1,2})\s*(?:\([月火水木金土日](?:・?祝)?\))?\s*/u;
const BRACKETED = [/『([^』]+)』/u, /「([^」]+)」/u] as const;
// "＠会場名" and everything after it. The venue is compared separately.
const AT_VENUE = /\s*@.*$/u;
// Trailing announcement phrases that are not part of the performance name.
const ANNOUNCEMENT_SUFFIX =
  /\s*(?:に出演いたします|に出演します|出演決定)[!！。.]*\s*$/u;

/**
 * Extracts the performance-name core used only for matching:
 * 1. removes a leading date / weekday prefix,
 * 2. prefers the inside of 『…』 or 「…」 when present,
 * 3. otherwise removes "＠会場" onwards and trailing announcement phrases,
 * 4. applies {@link normalizeMatchText}.
 * Performer names listed around the core are not removed (semantic matching
 * owns that range).
 */
export function coreTitleKey(title: string): string {
  const text = title.normalize("NFKC").replace(LEADING_DATE, "");
  for (const pattern of BRACKETED) {
    const inner = pattern.exec(text)?.[1];
    if (inner !== undefined && normalizeMatchText(inner) !== "") {
      return normalizeMatchText(inner);
    }
  }
  return normalizeMatchText(
    text.replace(AT_VENUE, "").replace(ANNOUNCEMENT_SUFFIX, ""),
  );
}

const PREFECTURES = [
  "北海道",
  "青森",
  "岩手",
  "宮城",
  "秋田",
  "山形",
  "福島",
  "茨城",
  "栃木",
  "群馬",
  "埼玉",
  "千葉",
  "東京",
  "神奈川",
  "新潟",
  "富山",
  "石川",
  "福井",
  "山梨",
  "長野",
  "岐阜",
  "静岡",
  "愛知",
  "三重",
  "滋賀",
  "京都",
  "大阪",
  "兵庫",
  "奈良",
  "和歌山",
  "鳥取",
  "島根",
  "岡山",
  "広島",
  "山口",
  "徳島",
  "香川",
  "愛媛",
  "高知",
  "福岡",
  "佐賀",
  "長崎",
  "熊本",
  "大分",
  "宮崎",
  "鹿児島",
  "沖縄",
] as const;
const MAJOR_CITIES = [
  "札幌",
  "仙台",
  "横浜",
  "川崎",
  "名古屋",
  "神戸",
  "博多",
] as const;
// A known region prefix such as "大阪・" or "東京 " in front of the venue name.
const REGION_PREFIX = new RegExp(
  `^\\s*(?:${[...PREFECTURES, ...MAJOR_CITIES].join("|")})(?:都|道|府|県|市)?\\s*[・･/／]\\s*`,
  "u",
);

/** Venue key with a known leading region prefix removed. */
export function venueMatchKey(venue: string | null | undefined): string {
  return normalizeMatchText(
    (venue ?? "").normalize("NFKC").replace(REGION_PREFIX, ""),
  );
}

/**
 * A missing venue is "unknown" (no information), never "different".
 * Venues are the same when their normalized text matches exactly or after a
 * known region prefix is removed.
 */
export type VenueRelation = "same" | "different" | "unknown";

export function venueRelation(
  left: string | null | undefined,
  right: string | null | undefined,
): VenueRelation {
  const leftText = normalizeMatchText(left);
  const rightText = normalizeMatchText(right);
  if (leftText === "" || rightText === "") return "unknown";
  if (leftText === rightText) return "same";
  return venueMatchKey(left) !== "" &&
    venueMatchKey(left) === venueMatchKey(right)
    ? "same"
    : "different";
}

/**
 * Route class used for the merged title priority. Schedule routes publish the
 * performance name itself; notice routes (skiyaki) publish announcement text.
 */
export type RouteClass = "schedule" | "notice";

export function routeClassOf(sourceKey: string | null): RouteClass {
  return sourceKey?.startsWith("skiyaki:") === true ? "notice" : "schedule";
}
