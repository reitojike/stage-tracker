-- Issue #1146: the retired Occurrence participation / invitation /
-- notification tables and the personal TicketOpportunity state table are
-- dropped together with their RPCs, trigger functions, and enum types.
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

select ok(to_regclass(name) is null, name || ' is retired')
from (values
  ('public.occurrence_participations'),
  ('public.occurrence_invitations'),
  ('public.notifications'),
  ('public.user_ticket_opportunity_states')
) retired(name);

-- Reject every overload, including functions hidden from the API by grants.
select ok(not exists (
  select from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = retired.function_name
), 'public.' || function_name || ' is retired')
from (values
  ('invite_to_occurrence'),
  ('invite_to_occurrence_by_email'),
  ('decline_occurrence_invitation'),
  ('mark_notification_read'),
  ('create_invitation_received_notification'),
  ('resolve_pending_invitations_on_attending'),
  ('check_occurrence_participation_insert_not_canceled'),
  ('check_occurrence_participation_update_not_canceled'),
  ('set_occurrence_participations_updated_at'),
  ('set_occurrence_invitations_updated_at'),
  ('set_user_ticket_opportunity_states_updated_at')
) retired(function_name);

select ok(to_regtype(name) is null, name || ' is retired')
from (values
  ('public.notification_kind'),
  ('public.participation_status'),
  ('public.participation_visibility')
) retired(name);

-- The live hard-delete RPCs no longer refer to the dropped tables.
select ok(
  p.prosrc !~ '(occurrence_participations|occurrence_invitations)',
  'public.' || p.proname || ' no longer checks retired personal state'
)
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in ('delete_event', 'delete_event_occurrence')
order by p.proname;

select * from finish();
rollback;
