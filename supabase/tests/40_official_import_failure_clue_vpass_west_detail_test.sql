-- Issue #1194: a Vpass west numeric detail page keeps its failure URL, with the
-- same bounded shape as the east source, in both the RPC and the CHECK.
begin;
create extension if not exists pgtap with schema extensions;
select plan(15);

select is(
  (select count(*) from pg_constraint
    where conrelid = 'public.official_import_runs'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%failure_url ~%'),
  1::bigint,
  'exactly one CHECK constrains failure_url shapes'
);
select ok(
  exists (select 1 from pg_constraint
    where conrelid = 'public.official_import_runs'::regclass
      and conname = 'official_import_runs_failure_url_check'),
  'failure_url CHECK keeps its name'
);
select ok(has_function_privilege('service_role', 'public.fail_official_import_run_attempt(uuid,text,text,text,text,text,text)', 'EXECUTE'), 'ingestion can still call the seven-argument RPC');
select ok(not has_function_privilege('authenticated', 'public.fail_official_import_run_attempt(uuid,text,text,text,text,text,text)', 'EXECUTE'), 'clients still cannot call the seven-argument RPC');

-- URL retained by the RPC after a terminal failure (NULL when normalized away).
create function pg_temp.retained(p_source text, p_url text) returns text
language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  perform public.claim_official_import_run_attempt(v_id, p_source, 'owner', 300);
  if public.fail_official_import_run_attempt(v_id, p_source, 'owner', 'source_parse', 'acquisition', 'unsupported_format', p_url) <> 'failed' then
    raise exception 'fixture did not fail';
  end if;
  return (select failure_url from public.official_import_runs where id = v_id);
end;
$$;

-- Bypasses the RPC normalization so only the CHECK constraint decides.
create function pg_temp.direct_fail(p_source text, p_url text) returns void
language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  perform public.claim_official_import_run_attempt(v_id, p_source, 'owner', 300);
  perform set_config('stage_tracker.official_import_attempt_run_id', v_id::text, true);
  perform set_config('stage_tracker.official_import_attempt_token', 'owner', true);
  update public.official_import_runs
  set status = 'failed',
      finished_at = clock_timestamp(),
      failure_classification = 'validation',
      failure_phase = 'planning',
      failure_reason = 'validation',
      failure_url = p_url,
      active_attempt_token = null,
      active_attempt_lease_expires_at = null
  where id = v_id;
  perform set_config('stage_tracker.official_import_attempt_token', '', true);
  perform set_config('stage_tracker.official_import_attempt_run_id', '', true);
end;
$$;

set local role service_role;

-- The RPC keeps the west detail page and still keeps the listing pages.
select is(pg_temp.retained('ticket.vpass.takarazuka-west', 'https://www.vpassticket.jp/280001/'), 'https://www.vpassticket.jp/280001/', 'Vpass west numeric detail page');
select is(pg_temp.retained('ticket.vpass.takarazuka-west', 'https://www.vpassticket.jp/category/takarazuka-west/page/2/'), 'https://www.vpassticket.jp/category/takarazuka-west/page/2/', 'Vpass west listing page unchanged');
select is(pg_temp.retained('ticket.vpass.takarazuka-east', 'https://www.vpassticket.jp/270472/'), 'https://www.vpassticket.jp/270472/', 'Vpass east detail page unchanged');

-- The detail alternative stays as narrow as the east one.
select is(pg_temp.retained('ticket.vpass.takarazuka-west', 'https://www.vpassticket.jp/280001'), null::text, 'detail page without trailing slash discarded');
select is(pg_temp.retained('ticket.vpass.takarazuka-west', 'https://www.vpassticket.jp/12345678901/'), null::text, 'over-long numeric id discarded');
select is(pg_temp.retained('ticket.vpass.takarazuka-west', 'https://www.vpassticket.jp/280001/extra/'), null::text, 'nested path under a detail page discarded');
select is(pg_temp.retained('ticket.vpass.takarazuka-west', 'https://www.vpassticket.jp/category/takarazuka-east/'), null::text, 'east listing still discarded for west');

-- Owned direct writes: the CHECK constraint agrees.
select lives_ok($$select pg_temp.direct_fail('ticket.vpass.takarazuka-west', 'https://www.vpassticket.jp/280001/')$$, 'CHECK accepts the west detail page');
select lives_ok($$select pg_temp.direct_fail('ticket.vpass.takarazuka-east', 'https://www.vpassticket.jp/270472/')$$, 'CHECK still accepts the east detail page');
select throws_like($$select pg_temp.direct_fail('ticket.vpass.takarazuka-west', 'https://www.vpassticket.jp/abc/')$$, '%official_import_runs_failure_url_check%', 'CHECK rejects a non-numeric root path');
select throws_like($$select pg_temp.direct_fail('ticket.vpass.takarazuka-west', 'https://www.vpassticket.jp/280001/?private=yes')$$, '%official_import_runs_failure_url_check%', 'CHECK rejects queries on the detail page');

reset role;

select * from finish();
rollback;
