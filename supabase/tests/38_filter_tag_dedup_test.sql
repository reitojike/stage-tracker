-- Issue #1164: verify filter group tag deduplication, event_groups count
-- conservation, duplicate group deletion, leading '劇場：' removal from
-- events.venue, and idempotency.
\ir helpers/auth.psql

begin;
create extension if not exists pgtap with schema extensions;
select plan(18);

-- 1-2. Security boundary: client roles cannot execute the migration helper.
select ok(
  not has_function_privilege('anon', 'private.deduplicate_filter_tags()', 'EXECUTE'),
  'anon cannot execute private.deduplicate_filter_tags()'
);
select ok(
  not has_function_privilege('authenticated', 'private.deduplicate_filter_tags()', 'EXECUTE'),
  'authenticated cannot execute private.deduplicate_filter_tags()'
);

-- Fixture setup.
select pg_temp.create_test_user() as owner_id \gset

insert into public.events (owner_id, title, venue, starts_on, ends_on)
values (:'owner_id', 'chumtoto dup event', '会場A', '2027-03-01', '2027-03-01')
returning id as ev_chumtoto_dup \gset

insert into public.events (owner_id, title, venue, starts_on, ends_on)
values (:'owner_id', 'cynhn overlap event', '会場B', '2027-03-02', '2027-03-02')
returning id as ev_cynhn_both \gset

insert into public.events (owner_id, title, venue, starts_on, ends_on)
values (:'owner_id', 'sayostay dup event', '会場C', '2027-03-03', '2027-03-03')
returning id as ev_sayostay_dup \gset

insert into public.events (owner_id, title, venue, starts_on, ends_on)
values (:'owner_id', 'pupa dup-only event', '会場D', '2027-03-04', '2027-03-04')
returning id as ev_pupa_dup_only \gset

insert into public.events (owner_id, title, venue, starts_on, ends_on)
values (:'owner_id', 'meme dup event', '会場E', '2027-03-05', '2027-03-05')
returning id as ev_meme_dup \gset

insert into public.events (owner_id, title, venue, starts_on, ends_on)
values (:'owner_id', 'kabuki prefixed event', '劇場：歌舞伎座', '2027-03-06', '2027-03-06')
returning id as ev_kabuki_prefixed \gset

insert into public.events (owner_id, title, venue, starts_on, ends_on)
values (:'owner_id', 'kabuki other event', '劇場：その他', '2027-03-07', '2027-03-07')
returning id as ev_kabuki_other \gset

insert into public.events (owner_id, title, venue, starts_on, ends_on)
values (:'owner_id', 'kabuki plain event', '歌舞伎座', '2027-03-08', '2027-03-08')
returning id as ev_kabuki_plain \gset

insert into public.events (owner_id, title, venue, starts_on, ends_on)
values (:'owner_id', 'mid colon venue event', '京都劇場：ホール', '2027-03-09', '2027-03-09')
returning id as ev_mid_colon \gset

insert into public.events (owner_id, title, venue, starts_on, ends_on)
values (:'owner_id', 'null venue event', null, '2027-03-10', '2027-03-10')
returning id as ev_null_venue \gset

insert into public.events (owner_id, title, venue, starts_on, ends_on)
values (:'owner_id', 'untouched groups event', '会場F', '2027-03-11', '2027-03-11')
returning id as ev_untouched_group \gset

-- Duplicate groups (all 5).
insert into public.groups (key, display_name)
values ('chumtoto', 'ChumToto')
returning id as g_chumtoto_dup \gset

insert into public.groups (key, display_name)
values ('cynhn', 'CYNHN')
returning id as g_cynhn_dup \gset

insert into public.groups (key, display_name)
values ('sayostay', 'さよならステイチューン')
returning id as g_sayostay_dup \gset

insert into public.groups (key, display_name)
values ('pupa', 'ピューパ!!')
returning id as g_pupa_dup \gset

insert into public.groups (key, display_name)
values ('meme-tokyo', 'MEME TOKYO.')
returning id as g_meme_dup \gset

-- Existing canonical groups (omit idol-pupa to verify canonical creation when absent).
insert into public.groups (key, display_name)
values ('idol-chumtoto', 'ChumToto')
returning id as g_chumtoto_canon \gset

insert into public.groups (key, display_name)
values ('idol-cynhn', 'CYNHN')
returning id as g_cynhn_canon \gset

insert into public.groups (key, display_name)
values ('idol-sayostay', 'さよならステイチューン')
returning id as g_sayostay_canon \gset

insert into public.groups (key, display_name)
values ('idol-meme-tokyo', 'ミームトーキョー')
returning id as g_meme_canon \gset

-- Out-of-scope single-row groups.
insert into public.groups (key, display_name)
values ('arcana-project', 'ARCANA PROJECT')
returning id as g_arcana \gset

insert into public.groups (key, display_name)
values ('kyurushite', 'きゅるりんってしてみて')
returning id as g_kyurushite \gset

-- 9 event_groups rows total, with 1 duplicate/canonical overlap on ev_cynhn_both.
insert into public.event_groups (event_id, group_id) values
  (:'ev_chumtoto_dup', :'g_chumtoto_dup'),
  (:'ev_cynhn_both', :'g_cynhn_dup'),
  (:'ev_cynhn_both', :'g_cynhn_canon'),
  (:'ev_sayostay_dup', :'g_sayostay_dup'),
  (:'ev_pupa_dup_only', :'g_pupa_dup'),
  (:'ev_meme_dup', :'g_meme_dup'),
  (:'ev_kabuki_plain', :'g_meme_canon'),
  (:'ev_untouched_group', :'g_arcana'),
  (:'ev_untouched_group', :'g_kyurushite');

select count(*) as eg_count_before
from public.event_groups
where event_id in (
  :'ev_chumtoto_dup',
  :'ev_cynhn_both',
  :'ev_sayostay_dup',
  :'ev_pupa_dup_only',
  :'ev_meme_dup',
  :'ev_kabuki_plain',
  :'ev_untouched_group'
) \gset

-- Run deduplication.
select private.deduplicate_filter_tags();

-- 3. All 5 duplicate group rows are removed.
select is(
  (select count(*) from public.groups
   where key in ('chumtoto', 'cynhn', 'sayostay', 'pupa', 'meme-tokyo')),
  0::bigint,
  'all 5 duplicate non-canonical group rows are deleted'
);

-- 4. All 5 canonical group rows exist.
select is(
  (select count(*) from public.groups
   where key in (
     'idol-chumtoto', 'idol-cynhn', 'idol-sayostay', 'idol-pupa', 'idol-meme-tokyo'
   )),
  5::bigint,
  'all 5 canonical idol-* group rows exist'
);

-- 5. idol-meme-tokyo keeps canonical Japanese display name and no MEME TOKYO. remains.
select ok(
  (select display_name from public.groups where key = 'idol-meme-tokyo') = 'ミームトーキョー'
  and not exists (select 1 from public.groups where display_name = 'MEME TOKYO.'),
  'idol-meme-tokyo uses ミームトーキョー and no MEME TOKYO. group remains'
);

-- 6. Missing canonical group (idol-pupa) is created with its canonical display name.
select is(
  (select display_name from public.groups where key = 'idol-pupa'),
  'ピューパ!!'::text,
  'canonical idol-pupa group is created when only duplicate pupa existed'
);

-- 7. Total event_groups count is conserved minus the 1 overlapping pair (9 - 1 = 8).
select is(
  (select count(*) from public.event_groups
   where event_id in (
     :'ev_chumtoto_dup',
     :'ev_cynhn_both',
     :'ev_sayostay_dup',
     :'ev_pupa_dup_only',
     :'ev_meme_dup',
     :'ev_kabuki_plain',
     :'ev_untouched_group'
   )),
  (:eg_count_before::bigint - 1::bigint),
  'event_groups count is conserved minus merged duplicate overlaps'
);

-- 8-12. Each migrated event points to its canonical group key.
select is(
  (select g.key from public.event_groups eg join public.groups g on g.id = eg.group_id
   where eg.event_id = :'ev_chumtoto_dup'),
  'idol-chumtoto'::text,
  'chumtoto event_groups row is re-pointed to idol-chumtoto'
);
select is(
  (select g.key from public.event_groups eg join public.groups g on g.id = eg.group_id
   where eg.event_id = :'ev_cynhn_both'),
  'idol-cynhn'::text,
  'overlapping cynhn + idol-cynhn event is deduplicated to a single idol-cynhn row'
);
select is(
  (select g.key from public.event_groups eg join public.groups g on g.id = eg.group_id
   where eg.event_id = :'ev_sayostay_dup'),
  'idol-sayostay'::text,
  'sayostay event_groups row is re-pointed to idol-sayostay'
);
select is(
  (select g.key from public.event_groups eg join public.groups g on g.id = eg.group_id
   where eg.event_id = :'ev_pupa_dup_only'),
  'idol-pupa'::text,
  'pupa event_groups row is re-pointed to newly created idol-pupa'
);
select is(
  (select g.key from public.event_groups eg join public.groups g on g.id = eg.group_id
   where eg.event_id = :'ev_meme_dup'),
  'idol-meme-tokyo'::text,
  'meme-tokyo event_groups row is re-pointed to idol-meme-tokyo'
);

-- 13. Out-of-scope groups remain untouched.
select results_eq(
  format(
    $$ select g.key from public.event_groups eg join public.groups g on g.id = eg.group_id where eg.event_id = %L order by g.key $$,
    :'ev_untouched_group'
  ),
  $$ values ('arcana-project'::text), ('kyurushite'::text) $$,
  'out-of-scope groups (arcana-project, kyurushite) remain untouched'
);

-- 14-16. Venue prefix normalization.
select is(
  (select venue from public.events where id = :'ev_kabuki_prefixed'),
  '歌舞伎座'::text,
  'leading 劇場： prefix is removed from 劇場：歌舞伎座'
);
select is(
  (select venue from public.events where id = :'ev_kabuki_other'),
  'その他'::text,
  'leading 劇場： prefix is removed from 劇場：その他'
);
select ok(
  (select venue from public.events where id = :'ev_kabuki_plain') = '歌舞伎座'
  and (select venue from public.events where id = :'ev_mid_colon') = '京都劇場：ホール'
  and (select venue from public.events where id = :'ev_null_venue') is null,
  'non-prefixed, mid-string, and null venues are untouched'
);

-- 17-18. Idempotency: re-running when no targets remain succeeds without changing counts.
select lives_ok(
  $$ select private.deduplicate_filter_tags() $$,
  're-running private.deduplicate_filter_tags() is idempotent'
);
select is(
  (select count(*) from public.event_groups
   where event_id in (
     :'ev_chumtoto_dup',
     :'ev_cynhn_both',
     :'ev_sayostay_dup',
     :'ev_pupa_dup_only',
     :'ev_meme_dup',
     :'ev_kabuki_plain',
     :'ev_untouched_group'
   )),
  (:eg_count_before::bigint - 1::bigint),
  'event_groups count is unchanged after idempotent re-run'
);

select * from finish();
rollback;
