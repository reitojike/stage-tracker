-- Issue #1186: record bounded terminal failure URLs for every registry source.
-- Migration ordering: additive. The allowed set only widens: the four existing
-- branches are copied verbatim and the ten new branches add shapes derived from
-- apps/web/src/workflows/official-import/source-registry.ts. Rows valid under
-- the old CHECK remain valid. Old runtime never sends URLs for the new sources,
-- and a new runtime against the old schema has its URLs normalized to NULL by
-- the RPC, so either deploy order keeps failures recordable.
--
-- Keep each branch on one `when '<source id>' then ...` line, identical in the
-- CHECK and the RPC (failure_url vs p_failure_url). failure-clue.test.ts parses
-- this file and compares it with the runtime allowlist and the registry.

-- The previous failure_url CHECK was declared inline on the column, but its
-- expression also reads failure_phase and source_id, so PostgreSQL stored it as
-- a table constraint with a generic generated name (not
-- official_import_runs_failure_url_check). Find it by its definition instead:
-- it is the only CHECK on this table that applies a regex to failure_url.
-- official_import_runs_terminal_clues_check also reads failure_url, but only
-- with IS NULL tests, so it never matches and stays in place.
do $$
declare
  v_names text[];
begin
  select array_agg(con.conname::text order by con.conname)
  into v_names
  from pg_catalog.pg_constraint as con
  where con.conrelid = 'public.official_import_runs'::regclass
    and con.contype = 'c'
    and pg_catalog.pg_get_constraintdef(con.oid) like '%failure_url ~%';

  if coalesce(pg_catalog.array_length(v_names, 1), 0) <> 1 then
    raise exception 'expected exactly one failure_url shape CHECK on official_import_runs, found %',
      coalesce(pg_catalog.array_length(v_names, 1), 0);
  end if;

  execute pg_catalog.format(
    'alter table public.official_import_runs drop constraint %I',
    v_names[1]
  );
end;
$$;

alter table public.official_import_runs
  add constraint official_import_runs_failure_url_check check (failure_url is null or (failure_phase <> 'publication' and (char_length(failure_url) between 1 and 2048 and (case source_id
      when 'event.kabuki-bito.schedule' then failure_url ~ '^https://www[.]kabuki-bito[.]jp/(schedule/|theaters/[a-z-]{1,64}/play/[0-9]{1,10}/?)$'
      when 'ticket.shochiku.schedule' then failure_url ~ '^https://www[.]kabuki-bito[.]jp/(schedule/|theaters/[a-z-]{1,64}/play/[0-9]{1,10}/?)$' or failure_url ~ '^https://www1[.]ticket-web-shochiku[.]com/t/info/(schedule|sale_schedule_east|sale_schedule_west)[.]html$'
      when 'event.takarazuka.revue' then failure_url ~ '^https://kageki[.]hankyu[.]co[.]jp/(sp/)?revue/(index[.]html|[0-9]{4}/[a-z0-9_-]{1,80}/(index|schedule_takarazuka|schedule_tokyo|ticket_takarazuka|ticket_tokyo)[.]html)$'
      when 'ticket.takarazuka.revue-general-sale' then failure_url ~ '^https://kageki[.]hankyu[.]co[.]jp/(sp/)?revue/(index[.]html|[0-9]{4}/[a-z0-9_-]{1,80}/(index|schedule_takarazuka|schedule_tokyo|ticket_takarazuka|ticket_tokyo)[.]html)$' and failure_url like 'https://kageki.hankyu.co.jp/sp/revue/%'
      when 'event.cynhn.calendar' then failure_url ~ '^https://cynhn[.]com/(vertical_calendar|(vertical_calendar|contents)/([a-z0-9_-]{1,80}(/[a-z0-9_-]{1,80}){0,2}/?)?)$'
      when 'event.meme-tokyo.calendar' then failure_url ~ '^https://www[.]memetokyo[.]com/(vertical_calendar|contents/([a-z0-9_-]{1,80}(/[a-z0-9_-]{1,80}){0,2}/?)?)$'
      when 'event.kyurushite.schedule' then failure_url ~ '^https://www[.]kyurushite[.]com/(wp-json/tribe/events/v1/events|(schedule|event|wp-json/tribe/events/v1/events)/([a-z0-9_-]{1,80}(/[a-z0-9_-]{1,80}){0,2}/?)?)$'
      when 'event.chumtoto.schedule' then failure_url ~ '^https://chumtoto[.]jp/(wp-json/tribe/events/v1/events|(schedule|event|wp-json/tribe/events/v1/events)/([a-z0-9_-]{1,80}(/[a-z0-9_-]{1,80}){0,2}/?)?)$'
      when 'event.sayostay.schedule' then failure_url ~ '^https://sayostay[.]dspm[.]jp/schedules/menu/18610$' or failure_url ~ '^https://user-api[.]bitfan[.]id/fanclubs/sayostay/schedules$'
      when 'event.arcana-project.calendar' then failure_url ~ '^https://arcana-project[.]com/(calendar|contents/([a-z0-9_-]{1,80}(/[a-z0-9_-]{1,80}){0,2}/?)?)$'
      when 'event.pupa.schedule' then failure_url ~ '^https://pupa11[.]com/schedule/([a-z0-9_-]{1,80}(/[a-z0-9_-]{1,80}){0,2}/?)?$' or failure_url ~ '^https://calendar[.]google[.]com/calendar/ical/pupa11music%40gmail[.]com/public/basic[.]ics$'
      when 'ticket.takarazuka-friends.schedule-pdf' then failure_url ~ '^https://kageki[.]hankyu[.]co[.]jp/friends/pdf/schedule[.]pdf$'
      when 'ticket.vpass.takarazuka-east' then failure_url ~ '^https://www[.]vpassticket[.]jp/(category/takarazuka-east/([a-z0-9_-]{1,80}(/[a-z0-9_-]{1,80}){0,2}/?)?|[0-9]{1,10}/)$'
      when 'ticket.vpass.takarazuka-west' then failure_url ~ '^https://www[.]vpassticket[.]jp/category/takarazuka-west/([a-z0-9_-]{1,80}(/[a-z0-9_-]{1,80}){0,2}/?)?$'
      else false end))));

-- Latest definition: 20261011000000_official_import_terminal_failure_clues.sql.
-- Only the URL branch list changes; the signature, ownership gate, terminal
-- UPDATE, SECURITY INVOKER, search_path and grants are unchanged.
create or replace function public.fail_official_import_run_attempt(
  p_run_id uuid,
  p_source_id text,
  p_attempt_token text,
  p_failure_classification text,
  p_failure_phase text,
  p_failure_reason text,
  p_failure_url text
) returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_run public.official_import_runs;
  v_phase text;
  v_reason text;
  v_url text;
begin
  if p_run_id is null
    or p_source_id is null
    or p_attempt_token is null
    or p_attempt_token is distinct from btrim(p_attempt_token)
    or char_length(p_attempt_token) not between 1 and 256
    or p_failure_classification is null
    or p_failure_classification not in (
      'source_fetch',
      'source_parse',
      'provider_unavailable',
      'validation',
      'unexpected'
    ) then
    raise exception 'invalid official import attempt failure'
      using errcode = '22023';
  end if;

  select run.* into v_run
  from public.official_import_runs as run
  where run.id = p_run_id
  for update;

  if not found then
    raise exception 'official import run is missing'
      using errcode = '22023';
  end if;
  if v_run.source_id is distinct from p_source_id then
    raise exception 'official import run source does not match'
      using errcode = '22023';
  end if;
  if v_run.status <> 'running' then
    return v_run.status;
  end if;
  if v_run.active_attempt_token is distinct from p_attempt_token
    or v_run.active_attempt_lease_expires_at <= clock_timestamp() then
    return 'not_owner';
  end if;

  -- Optional diagnostics are normalized only after the original ownership gate.
  -- No extra query, lock, request, wait, lease renewal or retry is introduced.
  if p_failure_phase in ('acquisition', 'planning', 'publication')
    and ((p_failure_classification = 'source_parse' and p_failure_reason in ('unsupported_format', 'request_limit'))
      or (p_failure_classification <> 'source_parse' and p_failure_reason = p_failure_classification)) then
    v_phase := p_failure_phase;
    v_reason := p_failure_reason;
    if v_phase <> 'publication' and char_length(p_failure_url) between 1 and 2048 and (case p_source_id
      when 'event.kabuki-bito.schedule' then p_failure_url ~ '^https://www[.]kabuki-bito[.]jp/(schedule/|theaters/[a-z-]{1,64}/play/[0-9]{1,10}/?)$'
      when 'ticket.shochiku.schedule' then p_failure_url ~ '^https://www[.]kabuki-bito[.]jp/(schedule/|theaters/[a-z-]{1,64}/play/[0-9]{1,10}/?)$' or p_failure_url ~ '^https://www1[.]ticket-web-shochiku[.]com/t/info/(schedule|sale_schedule_east|sale_schedule_west)[.]html$'
      when 'event.takarazuka.revue' then p_failure_url ~ '^https://kageki[.]hankyu[.]co[.]jp/(sp/)?revue/(index[.]html|[0-9]{4}/[a-z0-9_-]{1,80}/(index|schedule_takarazuka|schedule_tokyo|ticket_takarazuka|ticket_tokyo)[.]html)$'
      when 'ticket.takarazuka.revue-general-sale' then p_failure_url ~ '^https://kageki[.]hankyu[.]co[.]jp/(sp/)?revue/(index[.]html|[0-9]{4}/[a-z0-9_-]{1,80}/(index|schedule_takarazuka|schedule_tokyo|ticket_takarazuka|ticket_tokyo)[.]html)$' and p_failure_url like 'https://kageki.hankyu.co.jp/sp/revue/%'
      when 'event.cynhn.calendar' then p_failure_url ~ '^https://cynhn[.]com/(vertical_calendar|(vertical_calendar|contents)/([a-z0-9_-]{1,80}(/[a-z0-9_-]{1,80}){0,2}/?)?)$'
      when 'event.meme-tokyo.calendar' then p_failure_url ~ '^https://www[.]memetokyo[.]com/(vertical_calendar|contents/([a-z0-9_-]{1,80}(/[a-z0-9_-]{1,80}){0,2}/?)?)$'
      when 'event.kyurushite.schedule' then p_failure_url ~ '^https://www[.]kyurushite[.]com/(wp-json/tribe/events/v1/events|(schedule|event|wp-json/tribe/events/v1/events)/([a-z0-9_-]{1,80}(/[a-z0-9_-]{1,80}){0,2}/?)?)$'
      when 'event.chumtoto.schedule' then p_failure_url ~ '^https://chumtoto[.]jp/(wp-json/tribe/events/v1/events|(schedule|event|wp-json/tribe/events/v1/events)/([a-z0-9_-]{1,80}(/[a-z0-9_-]{1,80}){0,2}/?)?)$'
      when 'event.sayostay.schedule' then p_failure_url ~ '^https://sayostay[.]dspm[.]jp/schedules/menu/18610$' or p_failure_url ~ '^https://user-api[.]bitfan[.]id/fanclubs/sayostay/schedules$'
      when 'event.arcana-project.calendar' then p_failure_url ~ '^https://arcana-project[.]com/(calendar|contents/([a-z0-9_-]{1,80}(/[a-z0-9_-]{1,80}){0,2}/?)?)$'
      when 'event.pupa.schedule' then p_failure_url ~ '^https://pupa11[.]com/schedule/([a-z0-9_-]{1,80}(/[a-z0-9_-]{1,80}){0,2}/?)?$' or p_failure_url ~ '^https://calendar[.]google[.]com/calendar/ical/pupa11music%40gmail[.]com/public/basic[.]ics$'
      when 'ticket.takarazuka-friends.schedule-pdf' then p_failure_url ~ '^https://kageki[.]hankyu[.]co[.]jp/friends/pdf/schedule[.]pdf$'
      when 'ticket.vpass.takarazuka-east' then p_failure_url ~ '^https://www[.]vpassticket[.]jp/(category/takarazuka-east/([a-z0-9_-]{1,80}(/[a-z0-9_-]{1,80}){0,2}/?)?|[0-9]{1,10}/)$'
      when 'ticket.vpass.takarazuka-west' then p_failure_url ~ '^https://www[.]vpassticket[.]jp/category/takarazuka-west/([a-z0-9_-]{1,80}(/[a-z0-9_-]{1,80}){0,2}/?)?$'
      else false end) then
      v_url := p_failure_url;
    end if;
  end if;

  perform set_config('stage_tracker.official_import_attempt_run_id', p_run_id::text, true);
  perform set_config('stage_tracker.official_import_attempt_token', p_attempt_token, true);

  update public.official_import_runs as run
  set status = 'failed',
      finished_at = clock_timestamp(),
      failure_classification = p_failure_classification,
      failure_phase = v_phase,
      failure_reason = v_reason,
      failure_url = v_url,
      active_attempt_token = null,
      active_attempt_lease_expires_at = null
  where run.id = p_run_id;

  perform set_config('stage_tracker.official_import_attempt_token', '', true);
  perform set_config('stage_tracker.official_import_attempt_run_id', '', true);

  return 'failed';
end;
$$;

revoke execute on function public.fail_official_import_run_attempt(uuid, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.fail_official_import_run_attempt(uuid, text, text, text, text, text, text) to service_role;
