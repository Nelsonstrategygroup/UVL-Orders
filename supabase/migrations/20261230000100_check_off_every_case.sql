-- The check-off sheet lists every case on the route, not one customer's
-- (Lucas, 12/22/26): Plymouth checks in the whole load with it. SPEC 31.
--
-- So a "check_off" row no longer names a customer. Plymouth Poultry's loses
-- its PCC limit. The app ignores the limit already, so what prints doesn't
-- depend on this; it lets Setup > Routes tick the sheet with no customer.
--
-- Changes no order, box, pallet, invoice or price.
--
-- Undo: supabase/rollback/20261230000100_revert.sql

select set_config('uvl.source', 'check-off sheet lists every case (Lucas 12/22/26)', false);
alter table public.party_documents drop constraint party_documents_summary_customer;
update public.party_documents set only_customer_id = null where kind = 'check_off';
alter table public.party_documents drop constraint party_documents_only_customer;
alter table public.party_documents
  add constraint party_documents_only_customer
    check (only_customer_id is null or (party_id is not null and kind in ('invoices', 'weight_summary'))),
  add constraint party_documents_summary_customer
    check (kind <> 'weight_summary' or not gets or only_customer_id is not null);
select set_config('uvl.source', '', false);
