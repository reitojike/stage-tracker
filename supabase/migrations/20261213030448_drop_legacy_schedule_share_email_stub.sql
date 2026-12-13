-- Issue #1016: drop the closed legacy email-share stub left by #825 P3.
-- Migration ordering: runtime-first-required. The application stopped calling
-- this RPC in PR #1017; after that deployment no runtime depends on it.
-- P3 kept the signature only for a bounded rollback-compatible runtime. An
-- older runtime that still calls it now receives PostgREST PGRST202 instead of
-- 42501, which its generic failure path already handles as fail-closed.
-- Unknown code or privileges abort the transaction; this never uses CASCADE.
begin;
set local lock_timeout = '10s';
set local search_path = '';

do $$
declare
  -- Exact stub body from 20261016154603 (and re-checked by 20261017122928);
  -- normalize line endings only. Unexpected deployed code is a HOLD.
  v_stub_body constant text := $stub$
begin
  raise exception 'legacy email sharing is closed' using errcode = '42501';
end;
$stub$;
begin
  if (select count(*) from pg_catalog.pg_proc p
      where p.proname = 'share_schedule_entry_by_email') <> 1
    or pg_catalog.to_regprocedure('public.share_schedule_entry_by_email(uuid,text)') is null then
    raise exception 'unexpected legacy sharing overloads; inventory required' using errcode = '55000';
  end if;
  if not exists (select 1 from pg_catalog.pg_proc p
    where p.oid = 'public.share_schedule_entry_by_email(uuid,text)'::regprocedure
      and p.prokind = 'f' and p.proowner = 'postgres'::regrole
      and not p.prosecdef
      and p.prolang = (select oid from pg_catalog.pg_language where lanname = 'plpgsql')
      and p.prorettype = 'public.personal_schedule_shares'::regtype and not p.proretset
      and p.proargnames is not distinct from array['p_schedule_entry_id','p_recipient_email']::text[]
      and p.proconfig = array['search_path=""']
      and replace(p.prosrc, E'\r\n', E'\n') = replace(v_stub_body, E'\r\n', E'\n')) then
    raise exception 'legacy email share stub definition differs; inventory required' using errcode = '55000';
  end if;
  if has_function_privilege('anon', 'public.share_schedule_entry_by_email(uuid,text)', 'EXECUTE')
    or has_function_privilege('authenticated', 'public.share_schedule_entry_by_email(uuid,text)', 'EXECUTE')
    or exists (select 1 from pg_catalog.pg_proc p, pg_catalog.aclexplode(p.proacl) x
      where p.oid = 'public.share_schedule_entry_by_email(uuid,text)'::regprocedure
        and x.grantee = 0) then
    raise exception 'legacy email share stub privilege differs; inventory required' using errcode = '55000';
  end if;
end;
$$;

-- No CASCADE: an unexpected dependent object aborts the drop instead.
drop function public.share_schedule_entry_by_email(uuid, text);

do $$
begin
  if pg_catalog.to_regprocedure('public.share_schedule_entry_by_email(uuid,text)') is not null
    or exists (select 1 from pg_catalog.pg_proc p
      where p.proname = 'share_schedule_entry_by_email') then
    raise exception 'legacy email share drop postcondition failed' using errcode = '55000';
  end if;
end;
$$;

notify pgrst, 'reload schema';
commit;
