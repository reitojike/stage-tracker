-- Issue #1039. Migration ordering: runtime-first-required.
-- Deploy the removal of the last application callers (#1091) first.
-- Fail on unexpected dependencies. No data is migrated.
begin;
set local lock_timeout = '10s';
set local search_path = '';

-- The entries read policy references shares. The shares policies in turn
-- depend on the ownership and visibility helpers.
drop policy personal_schedule_entries_select_owner_or_shared on public.personal_schedule_entries;
drop policy personal_schedule_shares_select_owner_or_recipient on public.personal_schedule_shares;
drop policy personal_schedule_shares_delete_owner_or_self on public.personal_schedule_shares;

-- Remove both functions returning table row types before dropping the tables.
drop function public.share_schedule_entry_with_contact(uuid, uuid);
drop function private.lock_schedule_contact(uuid, uuid);

-- DROP TABLE also removes each table's remaining policies and triggers.
drop table public.personal_schedule_shares;
drop table public.schedule_contact_aliases;
drop table public.personal_schedule_entries;
drop table public.schedule_contact_requests;
drop table public.schedule_contacts;
drop table private.schedule_contact_request_budgets;

drop function public.list_schedule_share_recipient_emails(uuid);
drop function public.set_schedule_contact_alias(uuid, text);
drop function public.unlink_schedule_contact(uuid);
drop function public.list_schedule_contacts();
drop function public.list_received_schedule_contact_requests();
drop function public.accept_schedule_contact_request(uuid);
drop function public.decline_schedule_contact_request(uuid);
drop function public.cancel_schedule_contact_request_by_email(text);
drop function public.request_schedule_contact_by_email(text);
drop function private.can_read_current_schedule_share(uuid);
drop function public.is_personal_schedule_entry_owner(uuid);
drop function private.require_new_schedule_share_contact();
drop function private.validate_schedule_share_contact();
drop function private.validate_schedule_contact_alias();
drop function public.set_personal_schedule_entries_updated_at();
drop function private.consume_schedule_contact_request_budget(uuid);
drop function private.lock_schedule_contact_pair(uuid, uuid);
drop function private.require_schedule_contact_registration();
drop function public.schedule_contact_registration_enabled();

commit;
