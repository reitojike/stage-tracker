-- Issue #1146 (IS-1 phase 2). Migration ordering: runtime-first-required.
-- Deploy the removal of the last application code (phase 1, #1144) first.
-- Drops the retired Occurrence participation / invitation / notification
-- tables and the personal TicketOpportunity state table. The production row
-- counts were recorded before applying. No data is migrated.
-- Fail on unexpected dependencies: nothing here uses CASCADE.
begin;
set local lock_timeout = '10s';
set local search_path = '';

-- The Occurrence and Event hard-delete RPCs remain live. Replace their bodies
-- before the tables go so they never refer to a missing table. Signatures,
-- SECURITY DEFINER/search_path, grants, the 42501 opacity boundary, the
-- 90001 classification for explicit TicketOpportunity targets, and the row
-- locking order are kept.
create or replace function public.delete_event_occurrence(p_occurrence_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_event_id uuid;
begin
  if v_actor is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select eo.event_id into v_event_id
  from public.event_occurrences eo
  where eo.id = p_occurrence_id
  for update;

  if v_event_id is null or not exists (
    select 1 from public.events e where e.id = v_event_id and e.owner_id = v_actor
  ) then
    raise exception 'occurrence not found or not owned by the caller' using errcode = '42501';
  end if;

  if exists (
    select 1
    from public.ticket_opportunity_target_occurrences
    where occurrence_id = p_occurrence_id
  )
  then
    raise exception
      'occurrence cannot be deleted: dependent data exists'
      using errcode = '90001';
  end if;

  delete from public.event_occurrences where id = p_occurrence_id;
end;
$$;

revoke execute on function public.delete_event_occurrence(uuid) from public;
revoke execute on function public.delete_event_occurrence(uuid) from anon;
grant execute on function public.delete_event_occurrence(uuid) to authenticated;

create or replace function public.delete_event(p_event_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_owner_id uuid;
begin
  if v_actor is null then
    raise exception 'authentication required' using errcode = '42501';
  end if;

  select owner_id into v_owner_id from public.events where id = p_event_id for update;

  if v_owner_id is null or v_owner_id <> v_actor then
    raise exception 'event not found or not owned by the caller' using errcode = '42501';
  end if;

  -- Keep locking the child Occurrences in id order before deleting them.
  perform 1
  from public.event_occurrences
  where event_id = p_event_id
  order by id
  for update;

  delete from public.event_occurrences where event_id = p_event_id;
  delete from public.events where id = p_event_id;
end;
$$;

revoke execute on function public.delete_event(uuid) from public;
revoke execute on function public.delete_event(uuid) from anon;
grant execute on function public.delete_event(uuid) to authenticated;

-- Remove the RPCs first. Two of them return table row types, which would
-- otherwise block DROP TABLE.
drop function public.invite_to_occurrence(uuid, uuid);
drop function public.invite_to_occurrence_by_email(uuid, text);
drop function public.decline_occurrence_invitation(uuid);
drop function public.mark_notification_read(uuid);

-- DROP TABLE also removes each table's policies, triggers, indexes, and
-- constraints (including the FKs to auth.users, event_occurrences, and
-- ticket_opportunities). No other table, view, or function depends on them.
drop table public.notifications;
drop table public.occurrence_invitations;
drop table public.occurrence_participations;
drop table public.user_ticket_opportunity_states;

-- Trigger functions that only served the dropped tables.
drop function public.create_invitation_received_notification();
drop function public.resolve_pending_invitations_on_attending();
drop function public.check_occurrence_participation_insert_not_canceled();
drop function public.check_occurrence_participation_update_not_canceled();
drop function public.set_occurrence_participations_updated_at();
drop function public.set_occurrence_invitations_updated_at();
drop function public.set_user_ticket_opportunity_states_updated_at();

-- Enum types used only by the dropped tables.
drop type public.notification_kind;
drop type public.participation_status;
drop type public.participation_visibility;

commit;
