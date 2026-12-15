-- Undo 20261221000100_invoice_lots.sql: the old invoice_requirements_for()
-- and invoices_keep_requirements() (no lot_mode, no standard_lot), then the
-- columns, trigger and functions are dropped. Revert the app code first:
-- it reads weeks.standard_lot and customer_invoice_requirements.lot_mode.
-- Invoices finalized while it was in place keep lot_mode and standard_lot in
-- invoices.requirements; the old app ignores them.

create or replace function public.invoices_keep_requirements()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'draft' and new.status <> 'draft' and new.requirements is null then
    new.requirements := public.invoice_requirements_for(new.customer_id);
  elsif new.status = 'draft' and old.status <> 'draft' then
    new.requirements := null;
  end if;
  return new;
end;
$$;

create or replace function public.invoice_requirements_for(p_customer uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_chain uuid;
  l public.customer_invoice_requirements;
  c public.customer_invoice_requirements;
  v_codes jsonb;
begin
  select parent_customer_id into v_chain from public.customers where id = p_customer;
  select * into l from public.customer_invoice_requirements where customer_id = p_customer;
  if v_chain is not null then
    select * into c from public.customer_invoice_requirements where customer_id = v_chain;
  end if;
  select coalesce(jsonb_object_agg(x.product_id, jsonb_build_object('no', x.item_no, 'name', x.item_name)), '{}'::jsonb)
  into v_codes
  from (
    select distinct on (k.product_id) k.product_id, k.item_no, k.item_name
    from public.customer_item_codes k
    where k.active and (k.customer_id = p_customer or k.customer_id = v_chain)
    order by k.product_id, (k.customer_id = p_customer) desc
  ) x;
  return jsonb_build_object(
    'use_item_codes', coalesce(l.use_item_codes, c.use_item_codes, false),
    'vendor_number', coalesce(nullif(l.vendor_number, ''), nullif(c.vendor_number, ''), ''),
    'print_store', coalesce(l.print_store, c.print_store, false),
    'store_name', coalesce(l.store_name, ''),
    'store_number', coalesce(l.store_number, ''),
    'origin_on', coalesce(l.origin_on, c.origin_on, false),
    'origin_text', coalesce(nullif(l.origin_text, ''), nullif(c.origin_text, ''), ''),
    'origin_highlight', coalesce(l.origin_highlight, c.origin_highlight, false),
    'show_cases', coalesce(l.show_cases, c.show_cases, false),
    'rounding', coalesce(l.rounding, c.rounding, 'line'),
    'supplier', coalesce(nullif(l.supplier, ''), nullif(c.supplier, ''), 'UVL'),
    'received_by', coalesce(l.received_by, c.received_by, false),
    'bill_to_name', coalesce(nullif(l.bill_to_name, ''), nullif(c.bill_to_name, ''), ''),
    'codes', v_codes
  );
end;
$$;

alter table public.customer_invoice_requirements drop column if exists lot_mode;
drop function if exists public.week_standard_lot(date);
drop function if exists public.week_auto_lot(date);
drop trigger if exists weeks_standard_lot_admin on public.weeks;
drop function if exists public.weeks_standard_lot_admin();
alter table public.weeks drop column if exists standard_lot;
