-- Ground lamb is billed by pack size, not box weight (Lucas, 12/1/26).
--
-- 36 packs of Ground Lamb 1 lb bill as 36 lb, whatever the box weighs. The
-- box weight is still recorded and still used for freight, the box detail
-- page, freezer value and pounds shipped. Only products with the new
-- setting products.bill_by_pack_size (and a lb per pack) are billed this
-- way: Ground Lamb 1 lb and Ground Lamb 5 lb.
--
-- Billed lb = packs x lb per pack. Packs: the count packing entered on the
-- line, else the amount ordered (an order taken in lb bills those lb). An
-- extra box with neither has no quantity: the invoice says Count needed.
-- The line's detail says "36 packs of 1 lb".
--
-- Live drafts follow at once; finalized invoices keep what they were issued
-- with. invoice_lines_from_packing is otherwise as in 20261109000100.
-- No new tables or foreign keys.
--
-- Undo: supabase/rollback/20261204000300_revert.sql

alter table public.products
  add column bill_by_pack_size boolean not null default false,
  add constraint products_bill_by_pack_size_lb check (not bill_by_pack_size or lb_per_unit is not null);
comment on column public.products.bill_by_pack_size is
  'Billed by pack size, not box weight: packs (counted, else ordered) x lb_per_unit. Ground lamb (Lucas, 12/1/26).';

update public.products set bill_by_pack_size = true
where id in ('cp-ground-1', 'cp-ground-5') and lb_per_unit is not null;

create or replace function public.invoice_lines_from_packing(p_week date, p_customer uuid)
returns table (
  kind text, product_id text, description text, ordered_qty numeric, ordered_unit text,
  boxes int, quantity numeric, price_unit text, not_on_order boolean, sort int, detail text
)
language sql
stable
set search_path = ''
as $$
  with o as (
    select id from public.orders where week_id = p_week and customer_id = p_customer
  ),
  b as (
    select w.product_id, count(*)::int as boxes, sum(w.weight) as lb
    from public.packing_weights w where w.order_id in (select id from o)
    group by w.product_id
  ),
  ol as (
    select l.product_id, sum(case when l.only_if_extra then coalesce(l.fill_qty, 0) else l.qty end) as qty,
      -- The order in pounds, for a product billed by pack size: lb as taken, or packs x lb per pack.
      sum(case when l.only_if_extra then coalesce(l.fill_qty, 0) else l.qty end
          * case when coalesce(l.unit, p.unit) = 'lb' then 1 else p.lb_per_unit end) as ordered_lb
    from public.order_lines l
    join public.products p on p.id = l.product_id
    where l.order_id in (select id from o)
      and not (l.only_if_extra and coalesce(l.fill_qty, 0) = 0)
    group by l.product_id
  ),
  pl as (
    select l.product_id, sum(l.packed_qty) as packed_qty from public.packing_lines l
    where l.order_id in (select id from o) group by l.product_id
  ),
  ids as (
    select b.product_id from b
    union select ol.product_id from ol
    union select pl.product_id from pl
      join public.products p on p.id = pl.product_id
      where p.price_unit = 'each' and pl.packed_qty > 0
  ),
  x as (
    select
      p.id, p.name, p.unit, p.sort,
      public.pack_group_product(p.id) as grp,
      btrim(p.packed_with) <> '' as together,
      ol.qty as ordered,
      ol.ordered_lb,
      coalesce(b.boxes, 0) as boxes,
      b.lb,
      pl.packed_qty
    from ids
    join public.products p on p.id = ids.product_id
    left join b on b.product_id = ids.product_id
    left join ol on ol.product_id = ids.product_id
    left join pl on pl.product_id = ids.product_id
  ),
  g as (
    select
      x.grp,
      bool_or(x.together) as together,
      count(*) as members,
      sum(x.boxes)::int as boxes,
      sum(x.lb) as lb,
      sum(x.packed_qty) as packed_qty,
      sum(x.ordered) as ordered,
      sum(x.ordered_lb) as ordered_lb,
      bool_or(x.ordered is not null) as any_ordered,
      min(x.sort) as sort,
      string_agg(x.name, ', ' order by x.sort, x.name) as names,
      string_agg(trim_scale(x.packed_qty)::text || ' ' || x.name, ', ' order by x.sort, x.name)
        filter (where x.packed_qty is not null) as counted
    from x group by x.grp
  ),
  y as (
    select g.*, p.price_unit, p.name as grp_name, p.unit as grp_unit,
      (p.bill_by_pack_size and p.price_unit = 'lb' and not g.together) as by_pack, p.lb_per_unit as pack_lb,
      (g.boxes > 0 or (p.price_unit = 'each' and coalesce(g.packed_qty, 0) > 0)) as went_out
    from g join public.products p on p.id = g.grp
  )
  select
    case when y.went_out then 'packed' else 'shorted' end,
    y.grp,
    case when y.together then y.names else y.grp_name end,
    -- Packed together: weight only, no ordered amount.
    case when y.together then null else y.ordered end,
    case when y.together then '' else y.grp_unit end,
    y.boxes,
    case
      when not y.went_out then 0
      -- Billed by pack size (ground lamb, 12/1/26): packs counted at packing, else as ordered, x lb per pack.
      -- Neither (an extra box with no count): null, so the invoice says Count needed.
      when y.by_pack then round(coalesce(y.packed_qty * y.pack_lb, y.ordered_lb), 3)
      when y.price_unit = 'lb' then round(y.lb, 3)
      when y.price_unit = 'case' then y.boxes
      else round(y.packed_qty, 3)
    end,
    y.price_unit,
    y.went_out and not y.any_ordered,
    (row_number() over (order by not y.went_out, y.sort, y.names))::int,
    case
      when y.together and y.went_out then coalesce(y.counted, '')
      when y.by_pack and y.went_out and coalesce(y.packed_qty * y.pack_lb, y.ordered_lb) is not null then
        trim_scale(round(coalesce(y.packed_qty, y.ordered_lb / y.pack_lb), 2))::text || ' packs of '
          || trim_scale(y.pack_lb)::text || ' lb'
      else ''
    end
  from y
  -- Only the shorted lines of products that were ordered.
  where y.went_out or y.any_ordered;
$$;
revoke execute on function public.invoice_lines_from_packing(date, uuid) from public, anon;
grant execute on function public.invoice_lines_from_packing(date, uuid) to authenticated, service_role;
