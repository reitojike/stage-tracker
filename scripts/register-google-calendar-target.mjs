import { resolveAdminTarget } from './lib/adminTarget.mjs';
import { findUserByEmail } from './lib/findUserByEmail.mjs';
import {
  applyGoogleCalendarTarget,
  parseRegisterGoogleCalendarTargetArgs,
} from './lib/googleCalendarTarget.mjs';

// Registers (or removes) the dedicated Google Calendar ID that one-shot
// "参加する" registration writes to for an existing account - the operator
// half of Spec 014 GCR-018 (Issue #1030). Procedure:
// docs/runbooks/google-calendar-registration.md
//
// Mirrors scripts/grant-catalog-creator.mjs: the mapping lives in
// public.google_calendar_targets as data, only the service key can write it
// (authenticated may only read its own row), and the operator names the user
// by email rather than by UUID. No user identity or real calendar ID is ever
// committed to this repository.
//
// Local:  node scripts/register-google-calendar-target.mjs <email> <calendar-id>
//         node scripts/register-google-calendar-target.mjs <email> --remove
// Remote: append --remote
//   (requires STAGE_TRACKER_REMOTE_SUPABASE_URL /
//   STAGE_TRACKER_REMOTE_SERVICE_ROLE_KEY - see scripts/lib/adminTarget.mjs)

const request = parseRegisterGoogleCalendarTargetArgs(process.argv.slice(2));
if (!request.ok) {
  console.error(request.message);
  process.exitCode = 1;
  process.exit();
}

const admin = resolveAdminTarget(request.remote);

const user = await findUserByEmail(admin, request.email);
if (user === null) {
  console.error(
    `No account found for ${request.email}. Provision it first: node scripts/provision-user.mjs ${request.email}${request.remote ? ' --remote' : ''}`,
  );
  process.exitCode = 1;
  process.exit();
}

const { error } = await applyGoogleCalendarTarget(admin, user.id, request);
if (error) {
  const verb = request.action === 'remove' ? 'remove' : 'register';
  console.error(
    `Failed to ${verb} the Google Calendar target for ${request.email}: ${error.message}`,
  );
  process.exitCode = 1;
  process.exit();
}

if (request.action === 'remove') {
  console.log(`Removed the Google Calendar target for ${request.email} (user id: ${user.id}).`);
} else {
  console.log(`Registered the Google Calendar target for ${request.email} (user id: ${user.id}).`);
}
