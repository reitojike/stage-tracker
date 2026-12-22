-- Issue #1194: keep the failure URL of a Vpass west numeric detail page.
-- The registry gives ticket.vpass.takarazuka-west the same shared detail-page
-- pattern as the east source (`^/\d+/$` on https://www.vpassticket.jp), so its
-- branch gains the same bounded `[0-9]{1,10}/` alternative as the east branch.
-- Migration ordering: additive. Only the west branch widens; every other branch
-- is copied verbatim from 20261222031500_official_import_failure_clue_all_sources.sql.
-- Rows valid under the old CHECK remain valid. Old runtime never sends a west
-- detail URL, and a new runtime against the old schema has it normalized to
-- NULL by the RPC, so either deploy order keeps failures recordable.
--
-- Keep each branch on one `when '<source id>' then ...` line, identical in the
-- CHECK and the RPC (failure_url vs p_failure_url). failure-clue.test.ts parses
-- this file and compares it with the runtime allowlist and the registry.

-- 20261222031500 recreated the CHECK under this explicit name.
alter table public.official_import_runs
  drop constraint official_import_runs_failure_url_check;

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
      when 'ticket.vpass.takarazuka-west' then failure_url ~ '^https://www[.]vpassticket[.]jp/(category/takarazuka-west/([a-z0-9_-]{1,80}(/[a-z0-9_-]{1,80}){0,2}/?)?|[0-9]{1,10}/)$'
      else false end))));

-- Latest definition: 20261222031500_official_import_failure_clue_all_sources.sql.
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
      when 'ticket.vpass.takarazuka-west' then p_failure_url ~ '^https://www[.]vpassticket[.]jp/(category/takarazuka-west/([a-z0-9_-]{1,80}(/[a-z0-9_-]{1,80}){0,2}/?)?|[0-9]{1,10}/)$'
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
