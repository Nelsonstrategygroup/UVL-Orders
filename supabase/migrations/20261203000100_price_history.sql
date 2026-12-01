-- Price history (Lucas, 11/30/26). Kathy is moving everyone to one price
-- list, so the Pricing report (Reports > Prices) shows what each product
-- cost, for whom, and from when. This is a lookup history, not an audit:
-- several saves on one start date keep only the last (as before).
--
-- prices gets four columns. No existing price, date, invoice or line changes.
--   reason           Optional, typed when saving ("PCC price sheet"). One
--                    reason covers every price saved with it.
--   entered_at       When the price was typed in (as opposed to when it
--                    starts). Starts as created_at for the rows already
--                    there; a re-save of the same start date updates it.
--   entered_by_name  Who typed it in. Filled from profiles for the rows
--                    already there (blank for the 11/14 loads, done by script).
--   ends_on          A customer's or chain's own price can be ended: the last
--                    day it applies. From the next day they pay their chain's
--                    price, else the default. Earlier invoices keep it. The
--                    default list is never ended.
--
-- price_on() (invoices) and lib/calc/prices.ts priceFor() (screens) now skip
-- an ended price: the newest price on or before the date is used unless it
-- ended before that date, then the next level down. An older price of the
-- same customer never comes back.
--
-- No new table and no new foreign key.
-- Undo: supabase/rollback/20261203000100_revert.sql

alter table public.prices
  add column reason text not null default '',
  add column entered_at timestamptz,
  add column entered_by_name text not null default '',
  add column ends_on date;

update public.prices set entered_at = created_at where entered_at is null;
update public.prices pr set entered_by_name = p.display_name
from public.profiles p
where p.id = pr.created_by and pr.entered_by_name = '';

alter table public.prices
  alter column entered_at set default now(),
  alter column entered_at set not null,
  add constraint prices_ends_on check (
    ends_on is null or (customer_id is not null and ends_on >= effective_from));

comment on column public.prices.reason is
  'Why it changed, as typed when saving ("PCC price sheet"). Optional; one reason covers a batch saved together.';
comment on column public.prices.entered_at is
  'When this price was typed in (effective_from is when it starts). A re-save of the same start date updates it.';
comment on column public.prices.entered_by_name is
  'Who typed it in. Blank for the opening prices loaded by script on 11/14/26.';
comment on column public.prices.ends_on is
  'A customer''s or chain''s own price: the last day it applies. Blank: until a newer one. The default is never ended.';

-- Who and when, set by the database from the signed-in person, on a new
-- price and when a price is re-saved (its amount changes).
create or replace function public.prices_stamp()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.price is distinct from old.price then
    new.entered_at := now();
    if auth.uid() is not null then
      new.entered_by_name := coalesce(
        (select display_name from public.profiles where id = auth.uid()), new.entered_by_name, '');
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.prices_stamp() from public, anon, authenticated;

create trigger prices_stamp before insert or update on public.prices
  for each row execute function public.prices_stamp();

-- The price on a date: the store's own, else its chain's, else the default.
-- At each level the newest on or before the date counts; if it has ended
-- before the date, that level has none.
create or replace function public.price_on(p_product text, p_customer uuid, p_date date)
returns numeric
language sql
stable
set search_path = ''
as $$
  select coalesce(
    (select case when ends_on is null or ends_on >= p_date then price end
      from public.prices
      where product_id = p_product and customer_id = p_customer and effective_from <= p_date
      order by effective_from desc limit 1),
    (select case when pr.ends_on is null or pr.ends_on >= p_date then pr.price end
      from public.prices pr
      join public.customers c on c.parent_customer_id = pr.customer_id
      where pr.product_id = p_product and c.id = p_customer and pr.effective_from <= p_date
      order by pr.effective_from desc limit 1),
    (select price from public.prices
      where product_id = p_product and customer_id is null and effective_from <= p_date
      order by effective_from desc limit 1));
$$;
comment on function public.price_on(text, uuid, date) is
  'The price on a date: the store''s own, else its chain''s (parent customer), else the default. An own price past its ends_on is skipped. Null: Price needed.';

-- Invoice lines by price, for the Pricing report: how many lines were billed
-- at each price, and lines whose price isn't the price list's for their date
-- and customer. Packed and freezer (inventory) lines on invoices that aren't
-- void. A draft line has no price of its own yet: it uses the price list.
-- Read-only. For anyone who can view Prices (Office can't see invoices).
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
revoke execute on function public.price_report_lines() from public, anon;
grant execute on function public.price_report_lines() to authenticated, service_role;

-- Who sees prices (Lucas, 11/30/26): Office views, Billing changes, Admin
-- always both. Role defaults only; a person's own setting still wins.
update public.role_permissions set level = 1 where role = 'office' and area = 'prices' and level < 1;
update public.role_permissions set level = 2 where role = 'billing' and area = 'prices' and level < 2;

-- The Ask assistant's view: the new columns too.
create or replace view ai.prices as
  select id, product_id, customer_id, price, effective_from, note, reason, entered_at, entered_by_name, ends_on
  from public.prices;
