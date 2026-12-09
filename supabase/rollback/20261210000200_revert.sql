-- Undoes 20261210000200_invoice_copies.sql. Saved invoice copies (kind
-- 'invoices') are removed from the record first (the audit log keeps who
-- saved what, and when; their files stay in the bucket).

delete from public.document_packages where kind = 'invoices';
alter table public.document_packages drop constraint if exists document_packages_invoices_customer;
drop index public.document_packages_party_uq;
drop index public.document_packages_customer_uq;
create unique index document_packages_party_uq on public.document_packages (week_id, party_id, version) where party_id is not null;
create unique index document_packages_customer_uq on public.document_packages (week_id, customer_id, version) where customer_id is not null;
alter table public.document_packages drop column kind;

do $$
begin
  if to_regclass('storage.objects') is null then
    return;
  end if;
  drop policy if exists "shipping-docs: read" on storage.objects;
  execute $p$
    create policy "shipping-docs: read" on storage.objects for select to authenticated
      using (bucket_id = 'shipping-docs' and (select public.can_view_any(array['downloads', 'invoices'])))
  $p$;
end $$;
