import { resolveAdminTarget } from './lib/adminTarget.mjs';
import {
  assertRecordPathAvailable,
  buildMergeResultRecord,
  executeCatalogEventMerge,
  formatMergeReport,
  loadMergeDefinitionFile,
  parseMergeCatalogEventsArgs,
  writeMergeResultRecord,
} from './lib/catalogEventMerge.mjs';
import { findUserByEmail } from './lib/findUserByEmail.mjs';

// Operator-only CLI for merging duplicate catalog Events (Issue #1166, stage 4,
// unit U3). Dry-run is the default: only plan_catalog_event_merge is called
// unless --apply is explicitly passed.
//
// Dry-run (local):  node scripts/merge-catalog-events.mjs <definition.json>
// Dry-run (remote): node scripts/merge-catalog-events.mjs <definition.json> --remote
// Apply (local):    node scripts/merge-catalog-events.mjs <definition.json> --apply --actor <email> --record <result.json>
// Apply (remote):   node scripts/merge-catalog-events.mjs <definition.json> --apply --actor <email> --record <result.json> --remote
//   (--remote requires STAGE_TRACKER_REMOTE_SUPABASE_URL and
//    STAGE_TRACKER_REMOTE_SERVICE_ROLE_KEY — see scripts/lib/adminTarget.mjs)

function fail(message) {
  console.error(message);
  process.exitCode = 1;
  process.exit();
}

const request = parseMergeCatalogEventsArgs(process.argv.slice(2));
if (!request.ok) {
  fail(request.message);
}

const loaded = loadMergeDefinitionFile(request.definitionPath);
if (!loaded.ok) {
  fail(`Invalid merge definition:\n  - ${loaded.problems.join('\n  - ')}`);
}

if (request.recordPath !== null) {
  try {
    assertRecordPathAvailable(request.recordPath);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
}

const admin = resolveAdminTarget(request.remote);

let actor = null;
if (request.actorEmail !== null) {
  try {
    actor = await findUserByEmail(admin, request.actorEmail);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
  if (actor === null) {
    fail(
      `No account found for ${request.actorEmail}. Provision it first: node scripts/provision-user.mjs ${request.actorEmail}${request.remote ? ' --remote' : ''}`,
    );
  }
}

const execution = await executeCatalogEventMerge(admin, loaded.definition, {
  apply: request.apply,
  actorId: actor?.id ?? null,
});

console.log(
  formatMergeReport(execution, {
    remote: request.remote,
    actorEmail: request.actorEmail,
    definitionPath: request.definitionPath,
  }),
);

if (request.recordPath !== null) {
  const record = buildMergeResultRecord(execution, {
    remote: request.remote,
    definitionPath: request.definitionPath,
    actorEmail: request.actorEmail,
    actorId: actor?.id ?? null,
  });
  try {
    const writtenPath = writeMergeResultRecord(request.recordPath, record);
    console.log(`\nResult record written to: ${writtenPath}`);
  } catch (error) {
    fail(
      `Failed to write result record: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

if (!execution.ok) {
  process.exitCode = 1;
}
