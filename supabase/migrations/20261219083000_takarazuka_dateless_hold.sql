-- The existing starts_on <= ends_on check accepts NULL (unknown).
-- Keep complete, ordered periods for all other reports.
alter table public.official_import_held_pages
  alter column starts_on drop not null,
  alter column ends_on drop not null,
  add constraint official_import_held_pages_period_present check (
    (starts_on is not null and ends_on is not null)
    or (source_id = 'event.takarazuka.revue' and reason_code = 'source_parse'
        and starts_on is null and ends_on is null)
  );
