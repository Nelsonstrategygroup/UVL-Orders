-- Undo 20261218000100_donated_product.sql: donations are dropped. Run only
-- once no invoice is a finalized donation you want to keep: a finalized
-- donation keeps total $0 and loses its donated_value.
-- The ai views lose their new columns first (they can't be replaced with fewer columns).

drop view if exists ai.orders;
create view ai.orders as
  select id, week_id, customer_id, status, notes, updated_at from public.orders;
drop view if exists ai.invoices;
create view ai.invoices as
  select id, week_id, customer_id, number, sale_no, reissue, replaces_id, status, invoice_date,
         terms_days, due_date, total, memo, created_at, finalized_at, sent_at, voided_at, void_reason
  from public.invoices;
drop view if exists ai.pnl_week_trends;
create view ai.pnl_week_trends as
  select s.week_id, s.invoice_number, s.status, s.draft, s.checks, s.lambs, s.carcass_lb, s.no_processing,
         s.income, s.expense, s.net, s.sales, s.other_income, s.freight_income, s.one_off_income,
         s.freezer_in, s.freezer_out, s.net_freezer, s.lines, s.sales_detail, s.source, s.computed_at
  from public.pnl_week_summaries s
  where coalesce(current_setting('uvl.trends_preview', true), '') <> 'on'
    and (current_user = 'ai_reader_owner'
         or (current_user = 'ai_reader_admin' and exists (select 1 from public.pl_trends_settings t where t.id and t.access = 'admins')));
select ai_private.sync_reader_grants();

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
    where l.kind in ('packed', 'inventory') and l.product_id is not null and i.status <> 'void';
end;
$$;

create or replace function public.invoice_number_for(p_week date, p_customer uuid, p_reissue int default 0)
returns text
language sql
stable
set search_path = ''
as $$
  select w.invoice_number::text || '-' || b.invoice_code
    || case when p_reissue > 0 then '-R' || p_reissue::text else '' end
  from public.weeks w, public.customer_billing b
  where w.id = p_week and b.customer_id = p_customer
    and w.invoice_number is not null and b.invoice_code is not null;
$$;

drop function if exists public.set_order_donation(date, uuid, boolean, text);
drop trigger if exists payments_not_donation on public.payments;
drop function if exists public.payments_not_donation();
drop trigger if exists invoices_donation on public.invoices;
drop function if exists public.invoices_donation();
drop trigger if exists orders_donation_guard on public.orders;
drop function if exists public.orders_donation_guard();

alter table public.pnl_week_summaries drop column if exists donated, drop column if exists product_moved;
alter table public.invoices drop column if exists donation, drop column if exists donated_value;
alter table public.orders drop column if exists donation, drop column if exists donation_note;
