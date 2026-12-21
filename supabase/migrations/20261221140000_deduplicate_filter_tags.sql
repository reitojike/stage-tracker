-- Issue #1164: deduplicate filter group tags and strip leading '劇場：' from events.venue.
--
-- Duplicate group rows in public.groups (caused by per-adapter non-canonical
-- keys) are merged into their canonical idol-* rows:
--   chumtoto   -> idol-chumtoto   (ChumToto)
--   cynhn      -> idol-cynhn      (CYNHN)
--   sayostay   -> idol-sayostay   (さよならステイチューン)
--   pupa       -> idol-pupa       (ピューパ!!)
--   meme-tokyo -> idol-meme-tokyo (ミームトーキョー)
--
-- Only public.event_groups references public.groups (via group_id FK with
-- primary key (event_id, group_id)). Re-pointing uses ON CONFLICT DO NOTHING so
-- an Event already linked to both duplicate and canonical keeps a single edge,
-- and total event_groups rows are conserved except for those exact overlaps.
-- Existing canonical group rows keep their existing display_name; out-of-scope
-- single-row groups (arcana-project, kyurushite) are untouched.
--
-- Leading '劇場：' (full-width colon) is removed from public.events.venue on
-- prefixed rows only.
--
-- Idempotent: safe to re-run when no duplicate groups or prefixed venues exist.
-- Migration ordering: runtime-first-required (deploy the updated official-import
-- adapters before applying so older adapters do not recreate duplicate keys or
-- prefixed venues).

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create or replace function private.deduplicate_filter_tags() returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- 1. If a duplicate group exists without its canonical counterpart, create
  --    the canonical row so re-pointing never loses event_groups associations.
  --    Existing canonical rows (including their display_name) are left intact.
  with mapping(duplicate_key, canonical_key, canonical_display_name) as (
    values
      ('chumtoto', 'idol-chumtoto', 'ChumToto'),
      ('cynhn', 'idol-cynhn', 'CYNHN'),
      ('sayostay', 'idol-sayostay', 'さよならステイチューン'),
      ('pupa', 'idol-pupa', 'ピューパ!!'),
      ('meme-tokyo', 'idol-meme-tokyo', 'ミームトーキョー')
  )
  insert into public.groups (key, display_name)
  select m.canonical_key, m.canonical_display_name
  from mapping as m
  where exists (
    select 1
    from public.groups as dup
    where dup.key = m.duplicate_key
  )
  on conflict (key) do nothing;

  -- 2. Re-point event_groups from each duplicate group to its canonical group.
  --    Events already associated with both keep one row via ON CONFLICT.
  with mapping(duplicate_key, canonical_key) as (
    values
      ('chumtoto', 'idol-chumtoto'),
      ('cynhn', 'idol-cynhn'),
      ('sayostay', 'idol-sayostay'),
      ('pupa', 'idol-pupa'),
      ('meme-tokyo', 'idol-meme-tokyo')
  ),
  pairs as (
    select dup.id as duplicate_id, canon.id as canonical_id
    from mapping as m
    join public.groups as dup on dup.key = m.duplicate_key
    join public.groups as canon on canon.key = m.canonical_key
  )
  insert into public.event_groups (event_id, group_id, created_at)
  select eg.event_id, p.canonical_id, eg.created_at
  from public.event_groups as eg
  join pairs as p on p.duplicate_id = eg.group_id
  on conflict (event_id, group_id) do nothing;

  -- 3. Remove the old event_groups edges pointing to the duplicate groups.
  delete from public.event_groups as eg
  using public.groups as dup
  where eg.group_id = dup.id
    and dup.key in ('chumtoto', 'cynhn', 'sayostay', 'pupa', 'meme-tokyo')
    and exists (
      select 1
      from (
        values
          ('chumtoto', 'idol-chumtoto'),
          ('cynhn', 'idol-cynhn'),
          ('sayostay', 'idol-sayostay'),
          ('pupa', 'idol-pupa'),
          ('meme-tokyo', 'idol-meme-tokyo')
      ) as m(duplicate_key, canonical_key)
      join public.groups as canon on canon.key = m.canonical_key
      where m.duplicate_key = dup.key
    );

  -- 4. Delete the 5 non-canonical duplicate group rows.
  delete from public.groups
  where key in ('chumtoto', 'cynhn', 'sayostay', 'pupa', 'meme-tokyo');

  -- 5. Strip leading '劇場：' from prefixed events.venue rows only.
  update public.events
  set venue = nullif(
    pg_catalog.btrim(pg_catalog.regexp_replace(venue, '^劇場：', '')),
    ''
  )
  where venue like '劇場：%';
end;
$$;

revoke all on function private.deduplicate_filter_tags()
  from public, anon, authenticated;

select private.deduplicate_filter_tags();
