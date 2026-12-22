-- Issue #1186: every registry source can keep a bounded official failure URL,
-- and the CHECK constraint (not only the RPC) rejects shapes outside it.
begin;
create extension if not exists pgtap with schema extensions;
select plan(38);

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
select ok(not has_function_privilege('anon', 'public.fail_official_import_run_attempt(uuid,text,text,text,text,text,text)', 'EXECUTE'), 'anonymous calls still denied');

-- URL retained by the RPC after a terminal failure (NULL when normalized away).
create function pg_temp.retained(p_source text, p_url text, p_phase text default 'acquisition') returns text
language plpgsql as $$
declare v_id uuid := gen_random_uuid();
begin
  perform public.claim_official_import_run_attempt(v_id, p_source, 'owner', 300);
  if public.fail_official_import_run_attempt(v_id, p_source, 'owner', 'source_parse', p_phase, 'unsupported_format', p_url) <> 'failed' then
    raise exception 'fixture did not fail';
  end if;
  return (select failure_url from public.official_import_runs where id = v_id);
end;
$$;

-- Bypasses the RPC normalization: an owned terminal UPDATE writing p_url
-- directly, so only the CHECK constraint decides.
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

-- Every registry source keeps a safe official locator.
select is(pg_temp.retained('event.kabuki-bito.schedule', 'https://www.kabuki-bito.jp/schedule/'), 'https://www.kabuki-bito.jp/schedule/', 'Kabuki unchanged');
select is(pg_temp.retained('ticket.shochiku.schedule', 'https://www1.ticket-web-shochiku.com/t/info/schedule.html'), 'https://www1.ticket-web-shochiku.com/t/info/schedule.html', 'Shochiku unchanged');
select is(pg_temp.retained('event.takarazuka.revue', 'https://kageki.hankyu.co.jp/revue/index.html'), 'https://kageki.hankyu.co.jp/revue/index.html', 'Takarazuka revue unchanged');
select is(pg_temp.retained('ticket.takarazuka.revue-general-sale', 'https://kageki.hankyu.co.jp/sp/revue/index.html'), 'https://kageki.hankyu.co.jp/sp/revue/index.html', 'Takarazuka general sale unchanged');
select is(pg_temp.retained('event.cynhn.calendar', 'https://cynhn.com/vertical_calendar/2027/1'), 'https://cynhn.com/vertical_calendar/2027/1', 'CYNHN next-month page');
select is(pg_temp.retained('event.cynhn.calendar', 'https://cynhn.com/contents/123456'), 'https://cynhn.com/contents/123456', 'CYNHN detail page');
select is(pg_temp.retained('event.meme-tokyo.calendar', 'https://www.memetokyo.com/vertical_calendar'), 'https://www.memetokyo.com/vertical_calendar', 'meme tokyo calendar');
select is(pg_temp.retained('event.kyurushite.schedule', 'https://www.kyurushite.com/wp-json/tribe/events/v1/events/'), 'https://www.kyurushite.com/wp-json/tribe/events/v1/events/', 'kyurushite events API page');
select is(pg_temp.retained('event.kyurushite.schedule', 'https://www.kyurushite.com/event/live-2027/'), 'https://www.kyurushite.com/event/live-2027/', 'kyurushite event page');
select is(pg_temp.retained('event.chumtoto.schedule', 'https://chumtoto.jp/schedule/'), 'https://chumtoto.jp/schedule/', 'chumtoto schedule');
select is(pg_temp.retained('event.sayostay.schedule', 'https://sayostay.dspm.jp/schedules/menu/18610'), 'https://sayostay.dspm.jp/schedules/menu/18610', 'SAYOSTAY official page');
select is(pg_temp.retained('event.sayostay.schedule', 'https://user-api.bitfan.id/fanclubs/sayostay/schedules'), 'https://user-api.bitfan.id/fanclubs/sayostay/schedules', 'SAYOSTAY registry API location');
select is(pg_temp.retained('event.arcana-project.calendar', 'https://arcana-project.com/contents/98765'), 'https://arcana-project.com/contents/98765', 'ARCANA detail page');
select is(pg_temp.retained('event.pupa.schedule', 'https://pupa11.com/schedule/'), 'https://pupa11.com/schedule/', 'pupa official page');
select is(pg_temp.retained('event.pupa.schedule', 'https://calendar.google.com/calendar/ical/pupa11music%40gmail.com/public/basic.ics'), 'https://calendar.google.com/calendar/ical/pupa11music%40gmail.com/public/basic.ics', 'pupa registry calendar feed');
select is(pg_temp.retained('ticket.takarazuka-friends.schedule-pdf', 'https://kageki.hankyu.co.jp/friends/pdf/schedule.pdf'), 'https://kageki.hankyu.co.jp/friends/pdf/schedule.pdf', 'Takarazuka Friends PDF');
select is(pg_temp.retained('ticket.vpass.takarazuka-east', 'https://www.vpassticket.jp/category/takarazuka-east/'), 'https://www.vpassticket.jp/category/takarazuka-east/', 'Vpass east listing');
select is(pg_temp.retained('ticket.vpass.takarazuka-east', 'https://www.vpassticket.jp/270472/'), 'https://www.vpassticket.jp/270472/', 'Vpass east numeric detail page');
select is(pg_temp.retained('ticket.vpass.takarazuka-west', 'https://www.vpassticket.jp/category/takarazuka-west/page/2/'), 'https://www.vpassticket.jp/category/takarazuka-west/page/2/', 'Vpass west listing page');

-- The RPC still normalizes unsupported shapes to NULL.
select is(pg_temp.retained('ticket.vpass.takarazuka-west', 'https://www.vpassticket.jp/category/takarazuka-east/'), null::text, 'another source''s listing is discarded');
select is(pg_temp.retained('event.kyurushite.schedule', 'https://www.kyurushite.com/event/%e3%81%82/'), null::text, 'encoded slug discarded');
select is(pg_temp.retained('event.cynhn.calendar', 'https://cynhn.com/contents/123456?private=yes'), null::text, 'query discarded');
select is(pg_temp.retained('event.pupa.schedule', 'https://pupa11.com/schedule/', 'publication'), null::text, 'publication still has no URL');

-- Owned direct writes: the CHECK constraint is the second layer.
select lives_ok($$select pg_temp.direct_fail('event.pupa.schedule', 'https://pupa11.com/schedule/')$$, 'CHECK accepts an allowed shape');
select lives_ok($$select pg_temp.direct_fail('ticket.vpass.takarazuka-east', 'https://www.vpassticket.jp/270472/')$$, 'CHECK accepts the registry detail pattern');
select throws_like($$select pg_temp.direct_fail('ticket.vpass.takarazuka-west', 'https://www.vpassticket.jp/category/takarazuka-east/')$$, '%official_import_runs_failure_url_check%', 'CHECK rejects another source''s pattern');
select throws_like($$select pg_temp.direct_fail('event.pupa.schedule', 'https://calendar.google.com/calendar/ical/other%40example.test/public/basic.ics')$$, '%official_import_runs_failure_url_check%', 'CHECK rejects another calendar feed');
select throws_like($$select pg_temp.direct_fail('event.kyurushite.schedule', 'https://www.kyurushite.com/event/%e3%81%82/')$$, '%official_import_runs_failure_url_check%', 'CHECK rejects encoded paths');
select throws_like($$select pg_temp.direct_fail('ticket.takarazuka-friends.schedule-pdf', 'https://kageki.hankyu.co.jp/friends/pdf/other.pdf')$$, '%official_import_runs_failure_url_check%', 'CHECK rejects a non-registry PDF');
select throws_like($$select pg_temp.direct_fail('event.cynhn.calendar', 'https://cynhn.com/contents/123456?private=yes')$$, '%official_import_runs_failure_url_check%', 'CHECK rejects queries');
select throws_like($$select pg_temp.direct_fail('event.sayostay.schedule', 'https://user-api.bitfan.id/fanclubs/other/schedules')$$, '%official_import_runs_failure_url_check%', 'CHECK rejects another fanclub API');
select throws_like($$select pg_temp.direct_fail('event.meme-tokyo.calendar', 'https://www.memetokyo.com/vertical_calendar/2027/1')$$, '%official_import_runs_failure_url_check%', 'CHECK follows per-source registry prefixes');
select throws_like($$select pg_temp.direct_fail('event.unknown.source', 'https://pupa11.com/schedule/')$$, '%official_import_runs_failure_url_check%', 'CHECK rejects URLs for sources outside the registry');

reset role;

select * from finish();
rollback;
