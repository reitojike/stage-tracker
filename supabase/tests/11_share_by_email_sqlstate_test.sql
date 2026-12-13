-- The legacy email-share RPC is dropped (Issue #1016). No signature, overload,
-- or callable compatibility boundary remains.
\ir helpers/auth.psql

begin;
create extension if not exists pgtap with schema extensions;

select plan(3);

select hasnt_function(
  'public',
  'share_schedule_entry_by_email',
  array['uuid', 'text'],
  'legacy email share RPC signature is dropped'
);

select is(
  (select count(*)::int from pg_catalog.pg_proc p
    where p.proname = 'share_schedule_entry_by_email'),
  0,
  'no legacy email share overload remains in any schema'
);

select pg_temp.create_test_user() as owner_id \gset
call pg_temp.auth_as_user(:'owner_id');

-- A caller that still names the old RPC reaches no function at all.
select throws_ok(
  format('select public.share_schedule_entry_by_email(%L::uuid, %L)',
    gen_random_uuid(), 'nobody-a8@example.test'),
  '42883',
  null,
  'calling the dropped legacy email share RPC finds no function'
);

select * from finish();
rollback;
