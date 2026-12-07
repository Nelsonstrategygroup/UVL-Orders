-- Undoes 20261207000200_paperwork_printed.sql (the print stamps are lost).
drop function if exists public.mark_paperwork_printed(date);
alter table public.weeks drop column if exists paperwork_printed_at, drop column if exists paperwork_printed_by_name;
