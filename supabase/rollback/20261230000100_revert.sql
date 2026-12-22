-- Undoes 20261230000100_check_off_every_case.sql: a check-off sheet names one
-- customer again. Ticked ones get PCC; with no PCC they're turned off.
alter table public.party_documents
  drop constraint party_documents_summary_customer,
  drop constraint party_documents_only_customer;
update public.party_documents
  set only_customer_id = (select id from public.customers where name = 'PCC' and parent_customer_id is null)
  where kind = 'check_off' and gets;
update public.party_documents set gets = false where kind = 'check_off' and only_customer_id is null;
alter table public.party_documents
  add constraint party_documents_only_customer
    check (only_customer_id is null or (party_id is not null and kind in ('invoices', 'check_off', 'weight_summary'))),
  add constraint party_documents_summary_customer
    check (kind not in ('check_off', 'weight_summary') or not gets or only_customer_id is not null);
