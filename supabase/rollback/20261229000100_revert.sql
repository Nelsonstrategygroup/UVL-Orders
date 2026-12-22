-- Undoes 20261229000100_pcc_check_off.sql. Plymouth Poultry goes back to its
-- 12/21/26 package: packing lists, PCC's invoices only, the PCC weight
-- summary. If PCC can't be found, its invoices go off, never on for everyone.
-- The audit log keeps the settings in between.

do $$
declare v_party uuid; v_pcc uuid;
begin
  perform set_config('uvl.source', 'undo PCC check-off sheet', true);
  select id into v_party from public.parties where code = 'PP' and name = 'Plymouth Poultry';
  select id into v_pcc from public.customers where name = 'PCC' and parent_customer_id is null;
  update public.party_documents set gets = true, reason = '' where party_id = v_party and kind = 'packing_lists';
  update public.party_documents
    set gets = v_pcc is not null, only_customer_id = v_pcc,
        reason = case when v_pcc is null then '' else 'PCC requested full invoices with deliveries (12/21/26)' end
    where party_id = v_party and kind = 'invoices';
  update public.party_documents set gets = v_pcc is not null, only_customer_id = v_pcc where party_id = v_party and kind = 'weight_summary';
end $$;

delete from public.party_documents where kind = 'check_off';
alter table public.party_documents
  drop constraint party_documents_summary_customer,
  drop constraint party_documents_only_customer,
  drop constraint party_documents_kind_check,
  add constraint party_documents_kind_check
    check (kind in ('bol', 'weight_summary', 'pallet_labels', 'packing_lists', 'invoices')),
  add constraint party_documents_only_customer
    check (only_customer_id is null or (party_id is not null and kind in ('invoices', 'weight_summary'))),
  add constraint party_documents_summary_customer
    check (kind <> 'weight_summary' or not gets or only_customer_id is not null);
