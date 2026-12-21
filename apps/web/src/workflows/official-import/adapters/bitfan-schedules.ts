import { createHash } from "node:crypto";
import { z } from "zod";
import {
  SourceFetchFailure,
  SourceParseFailure,
  withSourceParsePage,
  type EventAcquisitionDraft,
  type OfficialSourceAdapter,
} from "../acquisition";
import {
  attribute,
  descendants,
  elementName,
  normalizedText,
  parseHtml,
} from "./html";
import { fetchOfficialAuthorizedJson, fetchOfficialHtmlOnce } from "./http";

const API_URL = "https://user-api.bitfan.id/fanclubs/sayostay/schedules";
const MIN_TOKEN_LIFETIME_SECONDS = 300;
const MAX_MONTHS = 3;
const MAX_ROWS_PER_MONTH = 100;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const PLACEHOLDERS = new Set(["イベント予定", "ライブ予定"]);

const headerSchema = z.object({ alg: z.string().trim().min(1) });
const claimsSchema = z.object({ sub: z.null(), exp: z.number() });
const dateTimeSchema = z.iso
  .datetime({ offset: true, precision: 3 })
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}\+09:00$/u);
const pageSchema = z.object({
  schedules: z
    .array(
      z.object({
        id: z.number().int().positive(),
        title: z.string(),
        start_datetime: dateTimeSchema,
        end_datetime: dateTimeSchema.nullable(),
        all_day_flag: z.boolean(),
        location: z.string().nullish(),
        show_status: z.literal(true),
      }),
    )
    .max(MAX_ROWS_PER_MONTH - 1),
});

function anonymousToken(html: string): string {
  const metas = descendants(
    parseHtml(html),
    (node) =>
      elementName(node) === "meta" && attribute(node, "name") === "jwt-token",
  );
  const [meta] = metas;
  if (meta === undefined || metas.length !== 1) throw new SourceFetchFailure();
  const token = attribute(meta, "content");
  if (token === null) throw new SourceFetchFailure();
  const segments = token.split(".");
  const [encodedHeader, encodedClaims] = segments;
  if (
    encodedHeader === undefined ||
    encodedClaims === undefined ||
    segments.length !== 3 ||
    segments.some(
      (segment) =>
        !/^[A-Za-z0-9_-]+$/u.test(segment) ||
        Buffer.from(segment, "base64url").toString("base64url") !== segment,
    )
  )
    throw new SourceFetchFailure();

  try {
    const header: unknown = JSON.parse(
      Buffer.from(encodedHeader, "base64url").toString("utf8"),
    );
    const rawClaims: unknown = JSON.parse(
      Buffer.from(encodedClaims, "base64url").toString("utf8"),
    );
    const claims = claimsSchema.parse(rawClaims);
    headerSchema.parse(header);
    if (claims.exp > Date.now() / 1000 + MIN_TOKEN_LIFETIME_SECONDS)
      return token;
  } catch {
    throw new SourceFetchFailure();
  }
  throw new SourceFetchFailure();
}

function parseSchedules(body: string) {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    throw new SourceParseFailure();
  }
  const result = pageSchema.safeParse(raw);
  if (!result.success) {
    console.error(
      "Official Bitfan schedule schema mismatch",
      result.error.issues.map(({ path, code }) => ({
        path: path.join("."),
        code,
      })),
    );
    throw new SourceParseFailure();
  }
  return result.data.schedules;
}

function normalize(row: z.infer<typeof pageSchema>["schedules"][number]) {
  const title = normalizedText(parseHtml(row.title));
  const venue =
    row.location == null ? null : normalizedText(parseHtml(row.location));
  const start = row.start_datetime;
  const end = row.end_datetime;
  if (title === "" || venue === "" || (end !== null && end < start))
    throw new SourceParseFailure();
  if (
    row.all_day_flag &&
    (!start.endsWith("T00:00:00.000+09:00") ||
      !end?.endsWith("T23:59:59.000+09:00"))
  )
    throw new SourceParseFailure();
  return { title, venue, start, end, allDay: row.all_day_flag };
}

export function createBitfanSchedulesAdapter(
  transport: typeof fetch = fetch,
  pauseBetweenMonths: () => Promise<void> = () =>
    new Promise((resolve) => setTimeout(resolve, 1_000)),
): OfficialSourceAdapter {
  return {
    async acquire(source): Promise<readonly EventAcquisitionDraft[]> {
      const canonicalUrl = source.canonicalUrl;
      if (
        source.id !== "event.sayostay.schedule" ||
        source.extractor !== "bitfan_schedules"
      )
        throw new SourceParseFailure(canonicalUrl);
      const monthInJst = new Date(Date.now() + JST_OFFSET_MS);
      const token = anonymousToken(
        (await fetchOfficialHtmlOnce(source, canonicalUrl, transport)).body,
      );
      const seen = new Map<number, string>();
      const drafts: EventAcquisitionDraft[] = [];
      const skipped = { placeholder: 0, missingVenue: 0 };
      for (let offset = 0; offset < MAX_MONTHS; offset += 1) {
        const year = monthInJst.getUTCFullYear();
        const month = monthInJst.getUTCMonth() + offset;
        const url = new URL(API_URL);
        url.searchParams.set(
          "from_date",
          new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10),
        );
        url.searchParams.set(
          "to_date",
          new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10),
        );
        const document = await fetchOfficialAuthorizedJson(
          source,
          url.href,
          `Bearer ${token}`,
          transport,
        );
        withSourceParsePage(url.href, () => {
          const monthIds = new Set<number>();
          for (const row of parseSchedules(document.body)) {
            // A repeated row within one month may be a recurring schedule.
            if (monthIds.has(row.id)) throw new SourceParseFailure();
            monthIds.add(row.id);
            const facts = normalize(row);
            const signature = JSON.stringify(facts);
            const previous = seen.get(row.id);
            // Multi-day schedules can appear in both monthly responses.
            if (previous !== undefined) {
              if (previous !== signature) throw new SourceParseFailure();
              continue;
            }
            seen.set(row.id, signature);
            if (PLACEHOLDERS.has(facts.title)) {
              skipped.placeholder++;
            } else if (facts.venue === null) {
              skipped.missingVenue++;
            } else {
              if (facts.allDay && facts.end === null)
                throw new SourceParseFailure();
              const officialExternalId = String(row.id);
              const startsOn = facts.start.slice(0, 10);
              const proposal = {
                sourceKey: `bitfan:sayostay:${officialExternalId}`,
                title: facts.title,
                venue: facts.venue,
                sourceUrl: canonicalUrl,
                startsOn,
                endsOn: facts.end === null ? startsOn : facts.end.slice(0, 10),
                occurrences: facts.allDay
                  ? []
                  : [
                      {
                        doorsAt: null,
                        startsAt: facts.start,
                        endsAt: facts.end,
                      },
                    ],
                genre: "idol",
                groups: [
                  {
                    key: "idol-sayostay",
                    displayName: "さよならステイチューン",
                  },
                ],
              };
              drafts.push({
                candidateKind: "event",
                canonicalUrl,
                officialExternalId,
                observedAt: document.observedAt,
                contentHash: createHash("sha256")
                  .update(JSON.stringify(proposal))
                  .digest("hex"),
                evidenceLocator: {
                  fragmentId: officialExternalId,
                  rowLabel: startsOn,
                },
                proposal,
              });
            }
          }
        });
        if (offset + 1 < MAX_MONTHS) await pauseBetweenMonths();
      }
      console.info("Official Bitfan schedule skips", skipped);
      return drafts;
    },
  };
}
