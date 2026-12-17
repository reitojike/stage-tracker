begin;
create extension if not exists pgtap with schema extensions;
select plan(27);

select ok(to_regclass(name) is null, name || ' is retired')
from (values
  ('public.personal_schedule_shares'),
  ('public.schedule_contact_aliases'),
  ('public.personal_schedule_entries'),
  ('public.schedule_contact_requests'),
  ('public.schedule_contacts'),
  ('private.schedule_contact_request_budgets')
) retired(name);

-- Reject every overload, including functions hidden from the API by grants.
select ok(not exists (
  select from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = retired.schema_name and p.proname = retired.function_name
), schema_name || '.' || function_name || ' is retired')
from (values
  ('public', 'share_schedule_entry_with_contact'),
  ('public', 'list_schedule_share_recipient_emails'),
  ('public', 'set_schedule_contact_alias'),
  ('public', 'unlink_schedule_contact'),
  ('public', 'list_schedule_contacts'),
  ('public', 'list_received_schedule_contact_requests'),
  ('public', 'accept_schedule_contact_request'),
  ('public', 'decline_schedule_contact_request'),
  ('public', 'cancel_schedule_contact_request_by_email'),
  ('public', 'request_schedule_contact_by_email'),
  ('private', 'can_read_current_schedule_share'),
  ('public', 'is_personal_schedule_entry_owner'),
  ('private', 'require_new_schedule_share_contact'),
  ('private', 'validate_schedule_share_contact'),
  ('private', 'validate_schedule_contact_alias'),
  ('public', 'set_personal_schedule_entries_updated_at'),
  ('private', 'lock_schedule_contact'),
  ('private', 'consume_schedule_contact_request_budget'),
  ('private', 'lock_schedule_contact_pair'),
  ('private', 'require_schedule_contact_registration'),
  ('public', 'schedule_contact_registration_enabled')
) retired(schema_name, function_name);

select * from finish();
rollback;
