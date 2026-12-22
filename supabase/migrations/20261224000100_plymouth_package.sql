-- The Plymouth Poultry package (Lucas, 12/21/26). SPEC 30.
--
-- 1. Invoices to a party can be limited to one customer (a chain covers its
--    stores): party_documents.only_customer_id. PCC asked for full invoices
--    with its deliveries; Key City and Port Townsend ride the same route and
--    theirs stay out.
-- 2. A new document, "weight_summary": one chain's cases and weight by pallet
--    and by delivery, right after the bill of lading. It always names its
--    chain (only_customer_id), and only a party can get it.
--
-- only_customer_id is not a foreign key on purpose: party_documents already
-- links to customers (customer_id), and a second link breaks API embeds
-- (10/26/26 outage). If that customer is ever deleted, nothing matches, so no
-- invoice goes out.
--
-- Settings: Plymouth Poultry gets PCC's invoices, with the reason logged, and
-- the PCC weight summary. Changes no order, box, pallet, invoice or price.
--
-- Undo: supabase/rollback/20261224000100_revert.sql

alter table public.party_documents add column only_customer_id uuid;
comment on column public.party_documents.only_customer_id is
  'Only this customer''s (a chain: its stores'') documents: which invoices a party gets (null: every location on its routes), and whose weight summary. A customers id; no foreign key on purpose.';

alter table public.party_documents drop constraint party_documents_kind_check;
alter table public.party_documents
  add constraint party_documents_kind_check
    check (kind in ('bol', 'weight_summary', 'pallet_labels', 'packing_lists', 'invoices')),
  add constraint party_documents_only_customer
    check (only_customer_id is null or (party_id is not null and kind in ('invoices', 'weight_summary'))),
  add constraint party_documents_summary_customer
    check (kind <> 'weight_summary' or not gets or only_customer_id is not null);

do $$
declare v_party uuid; v_pcc uuid;
begin
  perform set_config('uvl.source', 'Plymouth package (Lucas 12/21/26)', true);
  select id into v_party from public.parties where code = 'PP' and name = 'Plymouth Poultry';
  select id into v_pcc from public.customers where name = 'PCC' and parent_customer_id is null;
  if v_party is null or v_pcc is null then
    raise notice 'Plymouth Poultry or PCC not found: set who gets what in Setup > Routes.';
    return;
  end if;
  insert into public.party_documents (party_id, kind, gets, reason, only_customer_id)
  values (v_party, 'invoices', true, 'PCC requested full invoices with deliveries (12/21/26)', v_pcc),
         (v_party, 'weight_summary', true, '', v_pcc)
  on conflict (party_id, kind) where party_id is not null
  do update set gets = excluded.gets, reason = excluded.reason, only_customer_id = excluded.only_customer_id;
end $$;
