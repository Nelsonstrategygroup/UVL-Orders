-- PCC check-off sheet for Plymouth, and invoices instead of packing lists
-- (Lucas, 12/22/26). SPEC 31.
--
-- 1. A new document, "check_off": every case of one chain on a route by its
--    net weight, for the distributor to tick off. It always names its chain
--    (only_customer_id), and only a party can get it.
-- 2. Plymouth Poultry's settings: the PCC check-off sheet on, the PCC weight
--    summary off, packing lists off, and the invoices of every location on its
--    route, with the reason logged. This overrides the 12/2/26 price rule for
--    Plymouth only. No other company's settings change.
--
-- Changes no order, box, pallet, invoice or price.
--
-- Undo: supabase/rollback/20261229000100_revert.sql

alter table public.party_documents drop constraint party_documents_kind_check;
alter table public.party_documents drop constraint party_documents_only_customer;
alter table public.party_documents drop constraint party_documents_summary_customer;
alter table public.party_documents
  add constraint party_documents_kind_check
    check (kind in ('bol', 'check_off', 'weight_summary', 'pallet_labels', 'packing_lists', 'invoices')),
  add constraint party_documents_only_customer
    check (only_customer_id is null or (party_id is not null and kind in ('invoices', 'check_off', 'weight_summary'))),
  add constraint party_documents_summary_customer
    check (kind not in ('check_off', 'weight_summary') or not gets or only_customer_id is not null);

do $$
declare v_party uuid; v_pcc uuid;
begin
  perform set_config('uvl.source', 'PCC check-off sheet (Lucas 12/22/26)', true);
  select id into v_party from public.parties where code = 'PP' and name = 'Plymouth Poultry';
  select id into v_pcc from public.customers where name = 'PCC' and parent_customer_id is null;
  if v_party is null or v_pcc is null then
    raise notice 'Plymouth Poultry or PCC not found: set who gets what in Setup > Routes.';
    return;
  end if;
  insert into public.party_documents (party_id, kind, gets, reason, only_customer_id)
  values (v_party, 'check_off', true, '', v_pcc),
         (v_party, 'weight_summary', false, '', null),
         (v_party, 'packing_lists', false, 'Plymouth requested invoices, 12/22/26 (Lucas)', null),
         (v_party, 'invoices', true, 'Plymouth requested invoices, 12/22/26 (Lucas)', null)
  on conflict (party_id, kind) where party_id is not null
  do update set gets = excluded.gets, reason = excluded.reason, only_customer_id = excluded.only_customer_id;
end $$;
