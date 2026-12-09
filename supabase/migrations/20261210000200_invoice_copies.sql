-- Saved copies of invoice PDFs (Lucas, 12/8/26). The week's invoices save as
-- one PDF per customer billed: a chain that pays for its stores (PCC) gets one
-- file with every store's invoice and a summary page; everyone else their
-- own. Saving counts as sending (Raven saves, then emails them), so a copy is
-- kept in document_packages, as for the shipping documents.
--
-- 1. document_packages.kind: 'shipping' (the shipping documents) or
--    'invoices' (the invoice PDFs). A location can have both in one week, so
--    the version numbers are counted per kind.
-- 2. The kept files can hold invoices (prices): reading a file now takes
--    seeing Invoices, not only Reports. The rows (who saved what, and when;
--    no prices) stay readable as before.
--
-- Changes no order, box, pallet, invoice or price. Undo:
-- supabase/rollback/20261210000200_revert.sql

alter table public.document_packages
  add column kind text not null default 'shipping' check (kind in ('shipping', 'invoices'));
comment on column public.document_packages.kind is
  'shipping: a party''s or location''s shipping documents. invoices: the invoice PDF for a customer billed (a chain that pays for its stores, or a location).';

drop index public.document_packages_party_uq;
drop index public.document_packages_customer_uq;
create unique index document_packages_party_uq on public.document_packages (week_id, kind, party_id, version) where party_id is not null;
create unique index document_packages_customer_uq on public.document_packages (week_id, kind, customer_id, version) where customer_id is not null;
-- Invoice PDFs are for a customer, never a company on a route.
alter table public.document_packages
  add constraint document_packages_invoices_customer check (kind <> 'invoices' or customer_id is not null);

do $$
begin
  if to_regclass('storage.objects') is null then
    return;
  end if;
  drop policy if exists "shipping-docs: read" on storage.objects;
  execute $p$
    create policy "shipping-docs: read" on storage.objects for select to authenticated
      using (bucket_id = 'shipping-docs' and (select public.can_view_any(array['invoices'])))
  $p$;
end $$;
