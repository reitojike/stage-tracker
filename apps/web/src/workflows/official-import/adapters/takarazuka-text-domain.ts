import { tokyoCalendarDateSchema } from "@stage-tracker/domain";
import { z } from "zod";
import { SourceParseFailure } from "../acquisition";
import { compactSpaces } from "./takarazuka-text-lines";
import type {
  DetailProductionRecord,
  SummaryEntry,
} from "./takarazuka-text-tables";

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/u)
  .refine((value) => tokyoCalendarDateSchema.safeParse(value).success, {
    message: "Must be a real calendar date",
  });

const clockTime = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/u);

const opportunitySchema = z
  .object({
    phase: z.enum([
      "lottery",
      "lottery1",
      "lottery2",
      "lottery3",
      "general_sale",
    ]),
    displayName: z.string().trim().min(1).max(128),
    applicationStartDate: isoDate.nullable(),
    applicationStartTime: clockTime.nullable(),
    applicationEndDate: isoDate.nullable(),
    applicationEndTime: clockTime.nullable(),
    resultAnnouncementDate: isoDate.nullable(),
    resultAnnouncementTime: clockTime.nullable(),
    saleStartDate: isoDate.nullable(),
    saleStartTime: clockTime.nullable(),
    evidencePageNumber: z.number().int().positive().max(50),
  })
  .strict()
  .superRefine((value, context) => {
    for (const [dateField, timeField] of [
      ["applicationStartDate", "applicationStartTime"],
      ["applicationEndDate", "applicationEndTime"],
      ["resultAnnouncementDate", "resultAnnouncementTime"],
      ["saleStartDate", "saleStartTime"],
    ] as const) {
      if (value[dateField] === null && value[timeField] !== null) {
        context.addIssue({
          code: "custom",
          path: [timeField],
          message: "A printed time requires its printed date",
        });
      }
    }
  });

const productionSchema = z
  .object({
    title: z.string().trim().min(1).max(256),
    venue: z.string().trim().min(1).max(256),
    startsOn: isoDate,
    endsOn: isoDate,
    opportunities: z.array(opportunitySchema).min(1).max(8),
  })
  .strict()
  .refine((value) => value.startsOn <= value.endsOn, {
    path: ["endsOn"],
    message: "Production end date must not precede start date",
  });

const extractionSchema = z
  .object({ productions: z.array(productionSchema).min(1).max(200) })
  .strict();

export type TakarazukaFriendsExtraction = z.infer<typeof extractionSchema>;

type OpportunityPhase =
  TakarazukaFriendsExtraction["productions"][number]["opportunities"][number]["phase"];

type ParsedProduction = TakarazukaFriendsExtraction["productions"][number];

const PHASE_ORDER: Readonly<Record<OpportunityPhase, number>> = {
  lottery: 0,
  lottery1: 1,
  lottery2: 2,
  lottery3: 3,
  general_sale: 4,
};

function refineTitleWithDetailLines(
  summaryTitle: string,
  detailTitleLines: readonly string[],
): string {
  const compactLookup = new Map<string, string>();
  for (const line of detailTitleLines) {
    const key = compactSpaces(line);
    if (key.length > 0 && !compactLookup.has(key)) {
      compactLookup.set(key, line);
    }
  }

  return summaryTitle.replace(/『([^』]+)』/gu, (full, inner: string) => {
    const matched = compactLookup.get(compactSpaces(inner));
    return matched === undefined ? full : `『${matched}』`;
  });
}

function titleOverlapScore(
  summary: SummaryEntry,
  detail: DetailProductionRecord,
): number {
  let score = 0;
  const detailCompact = compactSpaces(detail.cleanTitleLines.join(""));
  for (const match of summary.title.matchAll(/『([^』]+)』/gu)) {
    const work = match[1];
    if (work !== undefined && detailCompact.includes(compactSpaces(work))) {
      score += 2;
    }
  }
  if (
    detail.detailVenue !== null &&
    compactSpaces(summary.venue).includes(compactSpaces(detail.detailVenue))
  ) {
    score += 3;
  }
  return score;
}

export function assembleTakarazukaExtraction(
  summaryEntries: readonly SummaryEntry[],
  detailRecords: readonly DetailProductionRecord[],
): TakarazukaFriendsExtraction {
  const usedSummaryIndices = new Set<number>();
  const matched: {
    readonly orderIndex: number;
    readonly production: ParsedProduction;
  }[] = [];

  for (const detail of detailRecords) {
    const candidates = summaryEntries.filter(
      (entry) =>
        !usedSummaryIndices.has(entry.orderIndex) &&
        entry.troupe === detail.troupe &&
        entry.startsOn === detail.startsOn &&
        entry.endsOn === detail.endsOn,
    );

    if (candidates.length === 0) {
      throw new SourceParseFailure();
    }

    let chosen = candidates[0];
    if (candidates.length > 1) {
      chosen = [...candidates].sort(
        (a, b) => titleOverlapScore(b, detail) - titleOverlapScore(a, detail),
      )[0];
    }

    if (chosen === undefined) {
      throw new SourceParseFailure();
    }

    usedSummaryIndices.add(chosen.orderIndex);
    const title = refineTitleWithDetailLines(
      chosen.title,
      detail.cleanTitleLines,
    );
    const venue = detail.detailVenue ?? chosen.venue;
    const opportunities = [...detail.opportunities].sort(
      (a, b) => PHASE_ORDER[a.phase] - PHASE_ORDER[b.phase],
    );

    matched.push({
      orderIndex: chosen.orderIndex,
      production: {
        title,
        venue,
        startsOn: detail.startsOn,
        endsOn: detail.endsOn,
        opportunities,
      },
    });
  }

  if (usedSummaryIndices.size !== summaryEntries.length) {
    throw new SourceParseFailure();
  }

  const productions = matched
    .sort((a, b) => a.orderIndex - b.orderIndex)
    .map((entry) => entry.production);

  return validateTakarazukaExtraction({ productions });
}

export function validateTakarazukaExtraction(
  value: unknown,
): TakarazukaFriendsExtraction {
  const parsed = extractionSchema.safeParse(value);
  if (!parsed.success) {
    throw new SourceParseFailure();
  }

  return parsed.data;
}
