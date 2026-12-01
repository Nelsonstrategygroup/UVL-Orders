-- Freezer value follows a price entered later (Lucas, 11/30/26). SPEC 17.4.
--
-- A box is worth the freezer percent of the default price in effect on the
-- day it went in (Kathy's rule). That value was worked out once, when the box
-- was added, so a price entered later with an earlier start date never
-- reached it (the 11/26 prices, entered 11/30; Tongue's price from 11/1).
--
-- Now, when a default price (customer_id blank) or the freezer percent is
-- added, changed or deleted, every box that went in on or after its start
-- date is priced again. Boxes from before keep their value, so a new price
-- never rewrites older inventory. Products packed together follow their
-- group's price (Kidney and Liver use Heart's).
--
-- A box that counts in a closed P&L week (going in, or a take-out coming out)
-- isn't changed: its value note says so. Reopening a week prices those boxes
-- again.
--
-- Run once at the end: Tongue (Nov 17) gets its 11/1 price, and the four
-- 11/30 boxes priced since 11/26 get the 11/26 prices.
--
-- No new tables or foreign keys. Undo: supabase/rollback/20261201000100_revert.sql

create or replace function public.reprice_freezer_boxes(p_from date, p_price_product text)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  b record;
  r record;
  n int := 0;
  v_closed text := 'Not re-priced: a week this box counts in is closed on the Weekly P&L. Reopen it to re-price.';
begin
  for b in
    select fb.id, fb.product_id, fb.qty, fb.weight_lb, fb.added_on, fb.week_id, fb.counts_as_income
    from public.freezer_boxes fb
    where (p_from is null or fb.added_on >= p_from)
      and (p_price_product is null or public.pack_group_product(fb.product_id) = p_price_product)
  loop
    select * into r from public.freezer_value(b.product_id, b.qty, b.weight_lb, b.added_on);
    if (b.counts_as_income and public.week_is_closed(b.week_id))
       or exists (select 1 from public.freezer_takes t where t.box_id = b.id and t.counts_in_pnl and public.week_is_closed(t.week_id)) then
      update public.freezer_box_values v set note = v_closed
      where v.box_id = b.id and v.value is distinct from r.value and v.note <> v_closed;
      continue;
    end if;
    update public.freezer_box_values v
    set priced_on = b.added_on, price_product_id = r.price_product_id, price = r.price, price_unit = r.price_unit,
        percent = r.percent, value = r.value, note = r.note
    where v.box_id = b.id
      and (v.price_product_id, v.price, v.price_unit, v.percent, v.value, v.note)
        is distinct from (r.price_product_id, r.price, r.price_unit, r.percent, r.value, r.note);
    if found then n := n + 1; end if;
  end loop;
  return n;
end $$;
revoke execute on function public.reprice_freezer_boxes(date, text) from public, anon, authenticated;
grant execute on function public.reprice_freezer_boxes(date, text) to service_role;

-- A default price added, changed or deleted.
create or replace function public.prices_reprice_freezer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op <> 'INSERT' and old.customer_id is null then
    perform public.reprice_freezer_boxes(old.effective_from, old.product_id);
  end if;
  if tg_op <> 'DELETE' and new.customer_id is null then
    perform public.reprice_freezer_boxes(new.effective_from, new.product_id);
  end if;
  return null;
end $$;
create trigger prices_reprice_freezer after insert or update or delete on public.prices
  for each row execute function public.prices_reprice_freezer();

-- The freezer percent added, changed or deleted.
create or replace function public.freezer_rates_reprice()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.reprice_freezer_boxes(
    least(case when tg_op <> 'INSERT' then old.effective_from end, case when tg_op <> 'DELETE' then new.effective_from end),
    null);
  return null;
end $$;
create trigger freezer_value_rates_reprice after insert or update or delete on public.freezer_value_rates
  for each row execute function public.freezer_rates_reprice();

-- A week reopened on the P&L: boxes held back by it are priced again.
create or replace function public.pnl_reopen_reprice_freezer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.reprice_freezer_boxes(null, null);
  return null;
end $$;
create trigger pnl_closed_weeks_reprice_freezer after delete on public.pnl_closed_weeks
  for each row execute function public.pnl_reopen_reprice_freezer();

-- Once now.
select set_config('uvl.source', 'freezer boxes re-priced for prices entered later (migration)', false);
select public.reprice_freezer_boxes(null, null);
select set_config('uvl.source', '', false);
