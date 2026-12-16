import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_PAGES_DIR = path.join(
  REPO_ROOT,
  'apps/web/src/workflows/official-import/adapters/__fixtures__/takarazuka-synthetic',
);

const OPPORTUNITY_FIELDS = [
  'displayName',
  'applicationStartDate',
  'applicationStartTime',
  'applicationEndDate',
  'applicationEndTime',
  'resultAnnouncementDate',
  'resultAnnouncementTime',
  'saleStartDate',
  'saleStartTime',
  'evidencePageNumber',
];

const MILESTONE_DATE_TIME_PAIRS = [
  ['applicationStartDate', 'applicationStartTime'],
  ['applicationEndDate', 'applicationEndTime'],
  ['resultAnnouncementDate', 'resultAnnouncementTime'],
  ['saleStartDate', 'saleStartTime'],
];

function parseArgs(argv) {
  const options = {
    pagesDir: DEFAULT_PAGES_DIR,
    groundTruth: null,
    out: null,
    extractionOut: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag === '--pdf' && value !== undefined) {
      options.pdf = path.resolve(value);
      i += 1;
    } else if (flag === '--pages-dir' && value !== undefined) {
      options.pagesDir = path.resolve(value);
      i += 1;
    } else if (flag === '--ground-truth' && value !== undefined) {
      options.groundTruth = path.resolve(value);
      i += 1;
    } else if (flag === '--out' && value !== undefined) {
      options.out = path.resolve(value);
      i += 1;
    } else if (flag === '--extraction-out' && value !== undefined) {
      options.extractionOut = path.resolve(value);
      i += 1;
    }
  }
  return options;
}

function loadPages(pagesDir) {
  const files = readdirSync(pagesDir)
    .filter((name) => /^p\d+\.txt$/u.test(name))
    .sort((a, b) => Number(a.slice(1, -4)) - Number(b.slice(1, -4)));
  return files.map((name) => ({
    pageNumber: Number(name.slice(1, -4)),
    text: readFileSync(path.join(pagesDir, name), 'utf8'),
  }));
}

function productionKey(prod) {
  return `${prod.title}|${prod.venue}|${prod.startsOn}|${prod.endsOn}`;
}

function isDatedOpportunity(opp) {
  return MILESTONE_DATE_TIME_PAIRS.some(([dateField]) => opp[dateField] !== null);
}

function countDatedMilestones(productions) {
  let total = 0;
  for (const prod of productions) {
    for (const opp of prod.opportunities) {
      for (const [dateField] of MILESTONE_DATE_TIME_PAIRS) {
        if (opp[dateField] !== null) total += 1;
      }
    }
  }
  return total;
}

function compareExtractionWithGroundTruth(extracted, groundTruth) {
  const gtByKey = new Map(groundTruth.productions.map((p) => [productionKey(p), p]));
  const extByKey = new Map(extracted.productions.map((p) => [productionKey(p), p]));

  const missingProductions = [];
  const extraProductions = [];
  const opportunityMismatches = [];
  const milestoneMismatches = [];

  const fieldStats = Object.fromEntries(
    OPPORTUNITY_FIELDS.map((field) => [field, { matched: 0, total: 0 }]),
  );

  let exactMatchedProductions = 0;
  let phaseMatchedOpportunities = 0;
  let exactMatchedOpportunities = 0;
  let exactDateMatchedMilestones = 0;
  let exactDateAndTimeMatchedMilestones = 0;

  for (const [key, gtProd] of gtByKey.entries()) {
    const extProd = extByKey.get(key);
    if (extProd === undefined) {
      missingProductions.push({
        key,
        title: gtProd.title,
        venue: gtProd.venue,
        startsOn: gtProd.startsOn,
        endsOn: gtProd.endsOn,
      });
      continue;
    }

    exactMatchedProductions += 1;
    const gtOppByPhase = new Map(gtProd.opportunities.map((o) => [o.phase, o]));
    const extOppByPhase = new Map(extProd.opportunities.map((o) => [o.phase, o]));

    for (const [phase, gtOpp] of gtOppByPhase.entries()) {
      const extOpp = extOppByPhase.get(phase);
      if (extOpp === undefined) {
        opportunityMismatches.push({
          production: key,
          phase,
          reason: 'missing_opportunity',
          expected: gtOpp,
          actual: null,
        });
        continue;
      }

      phaseMatchedOpportunities += 1;
      const fieldDiffs = {};
      for (const field of OPPORTUNITY_FIELDS) {
        fieldStats[field].total += 1;
        if (extOpp[field] === gtOpp[field]) {
          fieldStats[field].matched += 1;
        } else {
          fieldDiffs[field] = { expected: gtOpp[field], actual: extOpp[field] };
        }
      }

      if (Object.keys(fieldDiffs).length === 0) {
        exactMatchedOpportunities += 1;
      } else {
        opportunityMismatches.push({
          production: key,
          phase,
          reason: 'field_mismatch',
          diffs: fieldDiffs,
        });
      }

      for (const [dateField, timeField] of MILESTONE_DATE_TIME_PAIRS) {
        if (gtOpp[dateField] === null) continue;
        if (extOpp[dateField] === gtOpp[dateField]) {
          exactDateMatchedMilestones += 1;
          if (extOpp[timeField] === gtOpp[timeField]) {
            exactDateAndTimeMatchedMilestones += 1;
          } else {
            milestoneMismatches.push({
              production: key,
              phase,
              field: timeField,
              expected: gtOpp[timeField],
              actual: extOpp[timeField],
            });
          }
        } else {
          milestoneMismatches.push({
            production: key,
            phase,
            field: dateField,
            expected: gtOpp[dateField],
            actual: extOpp[dateField],
          });
        }
      }
    }

    for (const [phase, extOpp] of extOppByPhase.entries()) {
      if (!gtOppByPhase.has(phase)) {
        opportunityMismatches.push({
          production: key,
          phase,
          reason: 'extra_opportunity',
          expected: null,
          actual: extOpp,
        });
      }
    }
  }

  for (const [key, extProd] of extByKey.entries()) {
    if (!gtByKey.has(key)) {
      extraProductions.push({
        key,
        title: extProd.title,
        venue: extProd.venue,
        startsOn: extProd.startsOn,
        endsOn: extProd.endsOn,
      });
    }
  }

  const gtOpps = groundTruth.productions.flatMap((p) => p.opportunities);
  const extOpps = extracted.productions.flatMap((p) => p.opportunities);
  const gtMilestones = countDatedMilestones(groundTruth.productions);
  const extMilestones = countDatedMilestones(extracted.productions);

  const allExactMatch =
    missingProductions.length === 0 &&
    extraProductions.length === 0 &&
    opportunityMismatches.length === 0 &&
    milestoneMismatches.length === 0 &&
    exactMatchedProductions === groundTruth.productions.length &&
    exactMatchedOpportunities === gtOpps.length &&
    exactDateAndTimeMatchedMilestones === gtMilestones;

  return {
    measuredAt: new Date().toISOString(),
    allExactMatch,
    productions: {
      groundTruth: groundTruth.productions.length,
      extracted: extracted.productions.length,
      exactMatched: exactMatchedProductions,
      missing: missingProductions,
      extra: extraProductions,
    },
    opportunities: {
      groundTruth: gtOpps.length,
      extracted: extOpps.length,
      phaseMatched: phaseMatchedOpportunities,
      exactMatched: exactMatchedOpportunities,
      datedGroundTruth: gtOpps.filter(isDatedOpportunity).length,
      datedExtracted: extOpps.filter(isDatedOpportunity).length,
      nullDatedGroundTruth: gtOpps.filter((o) => !isDatedOpportunity(o)).length,
      nullDatedExtracted: extOpps.filter((o) => !isDatedOpportunity(o)).length,
      mismatches: opportunityMismatches,
    },
    datedMilestones: {
      groundTruth: gtMilestones,
      extracted: extMilestones,
      exactDateMatched: exactDateMatchedMilestones,
      exactDateAndTimeMatched: exactDateAndTimeMatchedMilestones,
      mismatches: milestoneMismatches,
    },
    fieldAccuracy: fieldStats,
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));

  const server = await createServer({
    root: path.join(REPO_ROOT, 'apps/web'),
    configFile: false,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'error',
  });

  let extraction;
  try {
    const parserModule = await server.ssrLoadModule(
      '/src/workflows/official-import/adapters/takarazuka-text-parse.ts',
    );
    if (options.pdf) {
      const { takarazukaPdfProvider } = await server.ssrLoadModule(
        '/src/workflows/official-import/adapters/takarazuka-pdf.ts',
      );
      extraction = await takarazukaPdfProvider.extractTakarazukaFriends(readFileSync(options.pdf));
    } else {
      extraction = parserModule.parseTakarazukaSchedulePages(loadPages(options.pagesDir));
    }
  } finally {
    await server.close();
  }

  if (options.extractionOut !== null) {
    mkdirSync(path.dirname(options.extractionOut), { recursive: true });
    writeFileSync(options.extractionOut, `${JSON.stringify(extraction, null, 2)}\n`, 'utf8');
  }

  if (options.groundTruth === null) {
    process.stdout.write(`${JSON.stringify(extraction, null, 2)}\n`);
    return;
  }

  const groundTruth = JSON.parse(readFileSync(options.groundTruth, 'utf8'));
  const comparison = compareExtractionWithGroundTruth(extraction, groundTruth);
  const serialized = `${JSON.stringify(comparison, null, 2)}\n`;

  if (options.out !== null) {
    mkdirSync(path.dirname(options.out), { recursive: true });
    writeFileSync(options.out, serialized, 'utf8');
  }
  process.stdout.write(serialized);
}

await main();
