-- Undoes 20261211000100_invoice_requirements.sql. The settings, item codes
-- and print-anyway reasons go (the audit log keeps every change). Finalized
-- invoices lose their kept requirements and print as they did before.
-- The invoice footer note is left as it is.

drop trigger if exists invoices_keep_requirements on public.invoices;
drop function if exists public.invoices_keep_requirements();
alter table public.invoices drop column if exists requirements;
drop function if exists public.invoice_requirements_for(uuid);

alter publication supabase_realtime drop table public.print_warning_overrides;
drop table public.print_warning_overrides;
drop function if exists public.print_warning_overrides_stamp();

alter publication supabase_realtime drop table public.customer_item_codes;
drop table public.customer_item_codes;
drop function if exists public.customer_item_codes_stamp();

alter publication supabase_realtime drop table public.customer_invoice_requirements;
drop table public.customer_invoice_requirements;

comment on column public.parties.vendor_number is 'UVL''s vendor number with this company (PCC: 212689), for its invoices.';
