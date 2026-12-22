# Official import terminal failure clues

Issue [#761](https://github.com/reitojike/stage-tracker/issues/761), under
[#634](https://github.com/reitojike/stage-tracker/issues/634), adds three nullable
scalars to an existing failed run: phase, bounded reason, and safe official URL.
The existing classification and finished timestamp remain authoritative.

The original four-argument failure RPC is unchanged. A seven-argument overload
has no defaults and performs the same source/status/token/lease gate and terminal
UPDATE. Optional values are normalized after that gate and written in the same
UPDATE. Invalid phase/reason combinations are discarded; unsupported URLs become
NULL. No diagnostic request, wait, lease renewal, retry or acquisition is added.
Transient release/retry behavior remains unchanged and has no durable clue.

Both signatures remain service-role-only, SECURITY INVOKER with an empty search
path. Existing creator SELECT RLS and client write restrictions apply. A narrow
run guard permits non-null clues only on the owned failure transition, using the
existing trusted service-role/attempt scope. It does not defend against trusted
service-role SQL deliberately forging that scope. Terminal runs and clues remain
immutable, and existing claimed/terminal deletion guards are unchanged.

URLs are limited to source-specific official page shapes. Issue
[#1186](https://github.com/reitojike/stage-tracker/issues/1186) extended the
allowlist from Kabuki/Shochiku and the two main Takarazuka theaters to every
source in `apps/web/src/workflows/official-import/source-registry.ts`. Runtime
validation also checks the source registry and removes query/fragment;
credentials, encoded/free-form paths and foreign origins are excluded.
Publication failures have no individual-page attribution. There is no raw
content, exception text, image, item ID, ownership token, generic JSON,
candidate count, coverage claim or transient-attempt history.

### Deriving a source's URL shape

Each source's shape is a subset of its registry entry, kept identical in three
places: the `official_import_runs_failure_url_check` CHECK constraint, the
seven-argument `fail_official_import_run_attempt` RPC, and `safeFailureUrl`
(`apps/web/src/workflows/official-import/failure-clue.ts`).

- A path prefix without a trailing slash (for example `/vertical_calendar`)
  allows only that exact path.
- A path prefix with a trailing slash (for example `/contents/`) allows the
  prefix itself, or the prefix followed by one to three `[a-z0-9_-]{1,80}`
  segments with an optional trailing slash. Percent-encoded, dotted or longer
  paths are not recorded. The four original sources keep their narrower
  page-specific shapes.
- `allowedPathPatterns` are bounded the same way (Vpass east's numeric detail
  page `^/\d+/$` becomes `/[0-9]{1,10}/`) and apply only to that source's
  `allowedOrigin`, as in the registry.
- `additionalAllowedLocations` are allowed with the same rules, following the
  Shochiku precedent that already allowed its Kabuki-bito pages. Those
  locations are fixed in the registry: the SAYOSTAY Bitfan schedule API path
  and the pupa public Google Calendar feed. Both are the exact resources that
  were fetched, without query or credentials.
- Exact registry resources such as the Takarazuka Friends PDF are allowed as
  that exact URL only.

### Adding or changing a source

When you add a source to the registry or change its allowed locations, do all of
the following in the same change set.

1. Add a new migration (never edit an applied one) that recreates
   `official_import_runs_failure_url_check` and the seven-argument
   `fail_official_import_run_attempt` RPC from their latest definitions. Add one
   `when '<source id>' then ...` line per source, identical in both places.
2. Add the same patterns to `FAILURE_URL_SHAPES` in `failure-clue.ts`.
3. The parity test in `failure-clue.test.ts` reads the latest migration that
   defines these branches. It fails if the SQL and runtime patterns differ, or
   if any registry source has no branch. Point it at the new migration.
4. Add pgTAP coverage under `supabase/tests/` showing that an allowed URL is
   kept and that a disallowed one is rejected by the CHECK constraint.

A source with no branch keeps failing safely (its URL is stored as NULL), but
the parity test blocks that state from merging. Widening the allowlist is an
additive migration. Narrowing it needs a separate ordering review, because
existing rows would violate the new CHECK.

## Deployment and rollback gate

Schema and runtime remain separate Drafts to satisfy the artifact sequencing
fence. Apply the schema through the authorized migration path, refresh/verify the
PostgREST schema cache, and exercise both four-key and seven-key requests before
activating the new runtime. Old workers remain compatible and leave clues NULL.
The new caller must not be activated against an unapplied schema. No schema probe
or optimistic seven-key failure followed by a four-key retry is permitted: that
extra wait would reintroduce the lease-expiry defect. Retarget/reconcile runtime
to main and repeat exact-head checks/review after schema merge.

Runtime rollback leaves the three nullable fields/overload harmless. No down
migration or historical-data removal is supplied. This task does not authorize
merge, production migration/activation, candidate approval/application, partial
success, weekly cadence restoration or Takarazuka scheduling.

The guarantee concerns ingestion semantics: the same ownership gate and terminal
transition with bounded optional fields. It excludes arbitrary process stops,
transaction/transport failures and identical wall-clock timing. Server-late
execution still uses the authoritative gate; committed terminal replay does not
acquire sources again. Existing cancellation/lost-response behavior is retained.
