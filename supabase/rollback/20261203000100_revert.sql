-- Undoes 20261203000100_price_history.sql. Ended customer prices apply
-- again (price_on goes back to ignoring ends_on); reasons, who entered each
-- price and when are lost. No price amounts or dates change.

-- (A view can't drop columns with create or replace: drop and recreate it.)
drop view if exists ai.prices;
create view ai.prices as
  select id, product_id, customer_id, price, effective_from, note from public.prices;
select ai_private.sync_reader_grants();

create or replace function public.price_on(p_product text, p_customer uuid, p_date date)
returns numeric
language sql
stable
set search_path = ''
as $$
  select coalesce(
    (select price from public.prices
      where product_id = p_product and customer_id = p_customer and effective_from <= p_date
      order by effective_from desc limit 1),
    (select pr.price from public.prices pr
      join public.customers c on c.parent_customer_id = pr.customer_id
      where pr.product_id = p_product and c.id = p_customer and pr.effective_from <= p_date
      order by pr.effective_from desc limit 1),
    (select price from public.prices
      where product_id = p_product and customer_id is null and effective_from <= p_date
      order by effective_from desc limit 1));
$$;

drop trigger if exists prices_stamp on public.prices;
drop function if exists public.prices_stamp();
alter table public.prices
  drop constraint if exists prices_ends_on,
  drop column if exists reason,
  drop column if exists entered_at,
  drop column if exists entered_by_name,
  drop column if exists ends_on;
