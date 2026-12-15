-- Donated product (Lucas, 12/14-15/26). Kathy donated product to the Oregon
-- Sheep Growers Association (OSGA) for their convention. A donation leaves
-- inventory and stays traceable like any order, but it isn't income: no money
-- came in.
--
-- An order can be marked a Donation (admins only, set_order_donation). Its
-- customer is who it was donated to; donation_note is optional ("OSGA
-- convention 2026"). Packing, scanning, freezer take-outs and box records work
-- exactly as for any order.
--
-- Its invoice (invoices.donation, copied from the order) prints as a Donation
-- Receipt: every line at the normal price, then "Donated, no charge" bringing
-- the amount due to $0. Number: the week's number + the code + -D
-- (3007-OSGA-D; a reissue adds -R1 after it). When it's finalized, the full
-- value goes to donated_value and total is $0, so nothing reads it as owed:
-- not Open invoices, not payments (refused), not Ask.
--
-- Additive only. New columns: orders.donation, orders.donation_note,
-- invoices.donation, invoices.donated_value, pnl_week_summaries.donated,
-- pnl_week_summaries.product_moved. Replaced functions:
-- invoice_number_for (adds -D), price_report_lines (leaves donations out).
-- The Ask views get the new columns at the end. No new table, no new foreign
-- key.
-- Undo: supabase/rollback/20261218000100_revert.sql

-- ---------------------------------------------------------------------------
-- Orders: the donation mark.
-- ---------------------------------------------------------------------------
alter table public.orders
  add column donation boolean not null default false,
  add column donation_note text not null default '';
comment on column public.orders.donation is
  'A donation (no charge): the order''s customer is who it was donated to. Not income. Set only by set_order_donation (admins).';
comment on column public.orders.donation_note is
  'Optional, with a donation ("OSGA convention 2026").';

-- Only set_order_donation changes the mark (and the back end, nobody signed in).
create or replace function public.orders_donation_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('uvl.donation_fn', true), '') = 'on' or auth.uid() is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.donation or btrim(new.donation_note) <> '' then
      raise exception 'Only an admin can mark an order as a donation (Donation on the order).' using errcode = '42501';
    end if;
  elsif (new.donation, new.donation_note) is distinct from (old.donation, old.donation_note) then
    raise exception 'Only an admin can mark an order as a donation (Donation on the order).' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger orders_donation_guard before insert or update of donation, donation_note on public.orders
  for each row execute function public.orders_donation_guard();

-- ---------------------------------------------------------------------------
-- Invoices: the donation, copied from the order, and the value given.
-- ---------------------------------------------------------------------------
alter table public.invoices
  add column donation boolean not null default false,
  add column donated_value numeric(12, 2);
comment on column public.invoices.donation is
  'A Donation Receipt, not a sale: copied from its order (orders.donation). Never on a stand-alone sale.';
comment on column public.invoices.donated_value is
  'A finalized donation: the lines at normal price, added up. total is $0 (nothing owed). Null otherwise.';

-- The number: the week's number + the location code, -D for a donation, -R1 for a reissue.
create or replace function public.invoice_number_for(p_week date, p_customer uuid, p_reissue int default 0)
returns text
language sql
stable
set search_path = ''
as $$
  select w.invoice_number::text || '-' || b.invoice_code
    || case when exists (
         select 1 from public.orders o where o.week_id = p_week and o.customer_id = p_customer and o.donation)
       then '-D' else '' end
    || case when p_reissue > 0 then '-R' || p_reissue::text else '' end
  from public.weeks w, public.customer_billing b
  where w.id = p_week and b.customer_id = p_customer
    and w.invoice_number is not null and b.invoice_code is not null;
$$;

-- A weekly invoice takes the mark from its order when it's made.
-- Finalizing a donation moves the total to donated_value and leaves $0 owed;
-- reopening clears it. Only the functions change the mark.
create or replace function public.invoices_donation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.donation := new.sale_no is null and exists (
      select 1 from public.orders o where o.week_id = new.week_id and o.customer_id = new.customer_id and o.donation);
    new.donated_value := null;
    return new;
  end if;
  if (new.donation, new.donated_value) is distinct from (old.donation, old.donated_value)
    and coalesce(current_setting('uvl.donation_fn', true), '') <> 'on'
    and coalesce(current_setting('uvl.invoice_fn', true), '') <> 'on' then
    raise exception 'Mark the order as a donation instead (admins).' using errcode = '42501';
  end if;
  if new.donation and old.status = 'draft' and new.status in ('finalized', 'sent') then
    new.donated_value := coalesce(new.total, 0);
    new.total := 0;
  elsif new.status = 'draft' then
    new.donated_value := null;
  end if;
  return new;
end;
$$;
create trigger invoices_donation before insert or update on public.invoices
  for each row execute function public.invoices_donation();

-- Nothing is owed on a donation, so no payments.
create or replace function public.payments_not_donation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (select 1 from public.invoices where id = new.invoice_id and donation) then
    raise exception 'This is a donation: nothing is owed.' using errcode = '22023';
  end if;
  return new;
end;
$$;
create trigger payments_not_donation before insert or update on public.payments
  for each row execute function public.payments_not_donation();

-- ---------------------------------------------------------------------------
-- set_order_donation: admins mark an order as a donation or back to a sale.
-- Makes the order if the customer has none this week. Refused while the
-- week's invoice is finalized (reopen it first). The draft follows at once:
-- the mark and the number (-D) unless the number was typed.
-- ---------------------------------------------------------------------------
create or replace function public.set_order_donation(p_week date, p_customer uuid, p_donation boolean, p_note text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order uuid;
  r record;
begin
  if auth.uid() is not null and not public.is_admin() then
    raise exception 'Only an admin can mark an order as a donation.' using errcode = '42501';
  end if;
  if exists (select 1 from public.invoices
    where week_id = p_week and customer_id = p_customer and sale_no is null and status in ('finalized', 'sent')) then
    raise exception 'This customer''s invoice for the week is finalized. Reopen it first.' using errcode = '22023';
  end if;
  perform set_config('uvl.donation_fn', 'on', true);
  perform set_config('uvl.source', case when p_donation then 'marked a donation (order)' else 'marked a sale, not a donation (order)' end, true);
  select id into v_order from public.orders where week_id = p_week and customer_id = p_customer;
  if not found then
    insert into public.orders (week_id, customer_id, donation, donation_note)
    values (p_week, p_customer, p_donation, case when p_donation then btrim(coalesce(p_note, '')) else '' end);
  else
    update public.orders
    set donation = p_donation, donation_note = case when p_donation then btrim(coalesce(p_note, '')) else '' end
    where id = v_order;
  end if;
  update public.invoices set donation = p_donation
  where week_id = p_week and customer_id = p_customer and sale_no is null and status = 'draft' and donation <> p_donation;
  for r in select id from public.invoices where week_id = p_week and customer_id = p_customer and sale_no is null and status = 'draft' loop
    perform public.sync_invoice_draft(r.id);
  end loop;
  perform set_config('uvl.donation_fn', '', true);
end;
$$;
revoke execute on function public.set_order_donation(date, uuid, boolean, text) from public, anon;
grant execute on function public.set_order_donation(date, uuid, boolean, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Price history leaves donations out (no sale price was paid).
-- ---------------------------------------------------------------------------
create or replace function public.price_report_lines()
returns table (
  invoice_id uuid, number text, status text, invoice_date date, customer_id uuid,
  product_id text, kind text, line_price numeric, list_price numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.can_view_any(array['prices']) then
    raise exception 'Only someone who can see prices can open this.' using errcode = '42501';
  end if;
  return query
    select i.id, i.number, i.status, i.invoice_date, i.customer_id, l.product_id, l.kind,
           l.unit_price, public.price_on(l.product_id, i.customer_id, i.invoice_date)
    from public.invoice_lines l
    join public.invoices i on i.id = l.invoice_id
    where l.kind in ('packed', 'inventory') and l.product_id is not null and i.status <> 'void'
      and not i.donation;
end;
$$;

-- ---------------------------------------------------------------------------
-- P&L Trends' saved weeks: Donated product and Total product moved (Sales +
-- Donated). Neither is income.
-- ---------------------------------------------------------------------------
alter table public.pnl_week_summaries
  add column donated numeric(14, 2),
  add column product_moved numeric(14, 2);
comment on column public.pnl_week_summaries.donated is
  'Donated product at normal prices (not income, not in sales).';
comment on column public.pnl_week_summaries.product_moved is
  'Sales + Donated product: the week''s full output. Not income.';

-- ---------------------------------------------------------------------------
-- Ask: the new columns, at the end of each view (grants stay).
-- ---------------------------------------------------------------------------
create or replace view ai.orders as
  select id, week_id, customer_id, status, notes, updated_at, donation, donation_note from public.orders;
create or replace view ai.invoices as
  select id, week_id, customer_id, number, sale_no, reissue, replaces_id, status, invoice_date,
         terms_days, due_date, total, memo, created_at, finalized_at, sent_at, voided_at, void_reason,
         donation, donated_value
  from public.invoices;
create or replace view ai.pnl_week_trends as
  select s.week_id, s.invoice_number, s.status, s.draft, s.checks, s.lambs, s.carcass_lb, s.no_processing,
         s.income, s.expense, s.net, s.sales, s.other_income, s.freight_income, s.one_off_income,
         s.freezer_in, s.freezer_out, s.net_freezer, s.lines, s.sales_detail, s.source, s.computed_at,
         s.donated, s.product_moved
  from public.pnl_week_summaries s
  where coalesce(current_setting('uvl.trends_preview', true), '') <> 'on'
    and (current_user = 'ai_reader_owner'
         or (current_user = 'ai_reader_admin' and exists (select 1 from public.pl_trends_settings t where t.id and t.access = 'admins')));
