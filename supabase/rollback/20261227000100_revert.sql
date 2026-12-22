-- Undoes 20261227000100_ground_lamb_cases.sql: back to the pack items only.
-- Stops if a case item is on an order, a box, an invoice or a request: move
-- those to the pack items first (cases x lb per case / lb per pack).

do $$
begin
  if exists (select 1 from public.order_lines l join public.products p on p.id = l.product_id where p.case_of is not null)
    or exists (select 1 from public.order_requests l join public.products p on p.id = l.product_id where p.case_of is not null)
    or exists (select 1 from public.packing_weights l join public.products p on p.id = l.product_id where p.case_of is not null)
    or exists (select 1 from public.invoice_lines l join public.products p on p.id = l.product_id where p.case_of is not null) then
    raise exception 'Case items are in use. Move them to the pack items first.';
  end if;
end $$;

delete from public.products where case_of is not null;

drop trigger freezer_boxes_aa_case_stock on public.freezer_boxes;
drop function public.freezer_boxes_case_stock();
drop trigger prices_not_on_cases on public.prices;
drop function public.prices_not_on_cases();
drop function public.box_counts_as(uuid, text, uuid, numeric);

create or replace function public.box_counts_as(p_order uuid, p_label text, p_box uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_target text;
  v_week date;
  v_customer uuid;
  v_planned int;
  v_have int;
begin
  select fills_product_id into v_target from public.products where id = p_label;
  if v_target is null or p_order is null then return p_label; end if;
  if not public.box_on_order(p_order, v_target) then return p_label; end if;
  if not public.box_on_order(p_order, p_label) then return v_target; end if;

  select week_id, customer_id into v_week, v_customer from public.orders where id = p_order;
  select count(*) into v_planned from public.box_labels
  where week_id = v_week and key like v_customer::text || '|' || p_label || '|%';
  select count(*) into v_have from public.packing_weights
  where order_id = p_order and product_id = p_label and id is distinct from p_box;
  return case when v_have >= greatest(v_planned, 1) then v_target else p_label end;
end;
$$;
revoke execute on function public.box_counts_as(uuid, text, uuid) from public, anon;
grant execute on function public.box_counts_as(uuid, text, uuid) to authenticated, service_role;

create or replace function public.packing_weights_counts_as()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_label text;
  v_target text;
  v_fills text;
  v_was text := case when tg_op = 'UPDATE' then old.product_id end;
begin
  if current_setting('uvl.restoring', true) = 'on' then return new; end if;
  if new.correction_reason is not null then return new; end if;

  -- Someone set the product outright: that's the box's product now.
  v_label := case
    when tg_op = 'UPDATE' and new.product_id is distinct from old.product_id then new.product_id
    else coalesce(new.label_product_id, new.product_id)
  end;
  select fills_product_id into v_fills from public.products where id = v_label;
  if v_fills is null and new.label_product_id is null then return new; end if;

  v_target := public.box_counts_as(new.order_id, v_label, new.id);
  new.product_id := v_target;
  new.label_product_id := nullif(v_label, v_target);

  if new.order_id is not null then
    new.off_order := not public.box_on_order(new.order_id, v_target);
    if not new.off_order then
      new.extra_ok_by := null;
      new.extra_ok_at := null;
    end if;
    -- Now in another product's row: the next free box there, if its place is taken.
    if v_target is distinct from v_was and new.slot is not null and exists (
      select 1 from public.packing_weights w
      where w.order_id = new.order_id and w.product_id = v_target and w.slot = new.slot and w.id is distinct from new.id
    ) then
      select coalesce(max(w.slot), 0) + 1 into new.slot
      from public.packing_weights w
      where w.order_id = new.order_id and w.product_id = v_target and w.id is distinct from new.id;
      new.label_no := null;
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.refresh_box_counts(p_order uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_week date;
  v_customer uuid;
begin
  select week_id, customer_id into v_week, v_customer from public.orders where id = p_order;
  if v_week is null or public.week_is_closed(v_week) then return; end if;
  if exists (select 1 from public.invoices i where i.week_id = v_week and i.customer_id = v_customer and i.status in ('finalized', 'sent')) then return; end if;
  perform set_config('uvl.source', 'order changed: shank boxes sorted again', true);
  update public.packing_weights w
  set order_id = w.order_id
  where w.order_id = p_order
    and w.correction_reason is null
    and exists (select 1 from public.products p where p.id = coalesce(w.label_product_id, w.product_id) and p.fills_product_id is not null)
    and public.box_counts_as(p_order, coalesce(w.label_product_id, w.product_id), w.id) <> w.product_id;
end;
$$;

create or replace function public.order_lines_box_counts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order uuid := coalesce(new.order_id, old.order_id);
  v_product text := coalesce(new.product_id, old.product_id);
begin
  if exists (select 1 from public.products p where p.fills_product_id = v_product or (p.id = v_product and p.fills_product_id is not null)) then
    perform public.refresh_box_counts(v_order);
  end if;
  return null;
end;
$$;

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
    select l.product_id, sum(case when l.only_if_extra then coalesce(l.fill_qty, 0) + coalesce(l.freezer_qty, 0) else l.qty end) as qty,
      -- The order in pounds, for a product billed by pack size: lb as taken, or packs x lb per pack.
      sum(case when l.only_if_extra then coalesce(l.fill_qty, 0) + coalesce(l.freezer_qty, 0) else l.qty end
          * case when coalesce(l.unit, p.unit) = 'lb' then 1 else p.lb_per_unit end) as ordered_lb
    from public.order_lines l
    join public.products p on p.id = l.product_id
    where l.order_id in (select id from o)
      and not (l.only_if_extra and coalesce(l.fill_qty, 0) + coalesce(l.freezer_qty, 0) = 0)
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

drop function public.case_item_for(uuid, text, numeric);

drop view ai.products;
create view ai.products as
  select id, name, short_name, label_name, unit, alt_unit, lb_per_unit, pieces_per_pack, order_step,
         group_name, packed_with, draws_from, fills_product_id, price_unit, per_box, fresh_only,
         counts_toward_lambs, not_lamb, carcass, fill_note, active, confirmed, mohawk_item_no,
         box_lb_min, box_lb_max, note, sort, spoken_name
  from public.products;
select ai_private.sync_reader_grants();

alter table public.products drop constraint products_case_of_size;
alter table public.products drop column case_of, drop column hide_from_orders;
