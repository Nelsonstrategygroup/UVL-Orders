-- Undoes 20261224000100_plymouth_package.sql. The weight summary ticks are
-- removed. A party limited to one customer's invoices gets NO invoices after
-- this (not everyone's): without the limit it would get prices it shouldn't.
-- Tick it again in Setup > Routes if every location's invoice is wanted. The
-- audit log keeps the old settings.

delete from public.party_documents where kind = 'weight_summary';
update public.party_documents set gets = false, reason = '' where only_customer_id is not null;
alter table public.party_documents
  drop constraint party_documents_summary_customer,
  drop constraint party_documents_only_customer,
  drop constraint party_documents_kind_check,
  add constraint party_documents_kind_check check (kind in ('bol', 'pallet_labels', 'packing_lists', 'invoices'));
alter table public.party_documents drop column only_customer_id;
