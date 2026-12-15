-- Lot numbers on invoices: in the header, on a line only when different
-- (12/15/26, Raven via Lucas). SPEC 15.
--
-- 1. weeks.standard_lot: the week's standard lot, typed by an admin. Blank
--    (null) means worked out by itself: the lot on the most boxes packed
--    that week (week_standard_lot()). Only an admin can change it (the
--    weeks_standard_lot_admin trigger); every change is in the audit log
--    (weeks_audit: who, when, old and new).
-- 2. customer_invoice_requirements.lot_mode: "Lot numbers on invoice".
--    header     = Header, lines only when different (the default)
--    every_line = Every line (each line lists all its lots)
--    none       = None
--    Blank on a location: its chain's. Blank on a chain: header.
-- 3. invoice_requirements_for() returns lot_mode, and a finalized invoice
--    keeps the week's standard lot as it was then (requirements.standard_lot),
--    so a sent invoice prints its lots the same way forever. Invoices
--    finalized before this keep no lot_mode: the app prints them the old way.
--
-- Box lots, scanning, manifests, packing lists and cut sheets are untouched.
-- No foreign key added.
--
-- Undo: supabase/rollback/20261221000100_revert.sql

-- ---------------------------------------------------------------------------
-- 1. The week's standard lot
-- ---------------------------------------------------------------------------
alter table public.weeks
  add column standard_lot text
  check (standard_lot is null or (standard_lot = btrim(standard_lot) and standard_lot <> '' and length(standard_lot) <= 30));
comment on column public.weeks.standard_lot is
  'The week''s standard lot for invoice headers, typed by an admin (12/15/26). Null: the lot on the most boxes packed that week (week_standard_lot()).';

-- Only an admin changes it. The service role (no signed-in user) may, for fixes.
create or replace function public.weeks_standard_lot_admin()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.standard_lot is distinct from (case when tg_op = 'UPDATE' then old.standard_lot else null end)
     and auth.uid() is not null and not public.is_admin() then
    raise exception 'Only an admin can change the standard lot' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger weeks_standard_lot_admin before insert or update of standard_lot on public.weeks
  for each row execute function public.weeks_standard_lot_admin();

-- The lot on the most boxes on the week's orders. A tie: the lot packed
-- most recently, then the first in order. None: null. Same rule as
-- autoStandardLot() in lib/calc/invoiceLots.ts.
create or replace function public.week_auto_lot(p_week date)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select btrim(w.lot)
  from public.packing_weights w
  join public.orders o on o.id = w.order_id
  where o.week_id = p_week and w.lot is not null and btrim(w.lot) <> ''
  group by btrim(w.lot)
  order by count(*) desc, max(w.pack_date) desc nulls last, btrim(w.lot) collate "C"
  limit 1;
$$;

-- The typed one, else the automatic one.
create or replace function public.week_standard_lot(p_week date)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select standard_lot from public.weeks where id = p_week), public.week_auto_lot(p_week));
$$;
revoke execute on function public.week_auto_lot(date), public.week_standard_lot(date) from public, anon;
grant execute on function public.week_auto_lot(date), public.week_standard_lot(date) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. The customer setting
-- ---------------------------------------------------------------------------
alter table public.customer_invoice_requirements
  add column lot_mode text check (lot_mode is null or lot_mode in ('header', 'every_line', 'none'));
comment on column public.customer_invoice_requirements.lot_mode is
  'Lot numbers on invoice (12/15/26): header (header, lines only when different), every_line, none. Blank: the chain''s, else header.';

-- ---------------------------------------------------------------------------
-- 3. Worked out for a location, and kept when finalized
-- ---------------------------------------------------------------------------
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
  -- The location's own code for a product, else its chain's.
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
    'lot_mode', coalesce(l.lot_mode, c.lot_mode, 'header'),
    'codes', v_codes
  );
end;
$$;

create or replace function public.invoices_keep_requirements()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'draft' and new.status <> 'draft' and new.requirements is null then
    new.requirements := public.invoice_requirements_for(new.customer_id)
      || jsonb_build_object('standard_lot', coalesce(public.week_standard_lot(new.week_id), ''));
  elsif new.status = 'draft' and old.status <> 'draft' then
    new.requirements := null;
  end if;
  return new;
end;
$$;
