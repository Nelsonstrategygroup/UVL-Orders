-- Undo 20261213000100_order_lines_from_freezer.sql: the functions as they were, then the new
-- functions, trigger and columns dropped. Every freezer part on order lines and requests is lost
-- (those lines go back to all fresh).

create or replace function public.move_line_to_next_week(p_week date, p_customer uuid, p_product text)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_qty numeric;
  v_unit text;
  v_id uuid;
begin
  if not (public.can_change('orders') or public.can_change('calls')) then
    raise exception 'You don''t have permission to change orders.' using errcode = '42501';
  end if;
  delete from public.order_lines l
  using public.orders o
  where o.id = l.order_id and o.week_id = p_week and o.customer_id = p_customer and l.product_id = p_product
  returning l.qty, l.unit into v_qty, v_unit;
  if v_qty is null then
    raise exception 'That line isn''t on this week''s order any more.' using errcode = 'P0002';
  end if;
  insert into public.weeks (id) values (p_week + 7) on conflict (id) do nothing;
  insert into public.order_requests (week_id, customer_id, product_id, qty, unit, moved_from_week)
  values (p_week + 7, p_customer, p_product, v_qty, v_unit, p_week)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.undo_move_line(p_request uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  r public.order_requests;
begin
  if not (public.can_change('orders') or public.can_change('calls')) then
    raise exception 'You don''t have permission to change orders.' using errcode = '42501';
  end if;
  delete from public.order_requests where id = p_request returning * into r;
  if r.id is null or r.moved_from_week is null then
    raise exception 'That move can''t be undone any more.' using errcode = 'P0002';
  end if;
  perform public.add_to_order(r.moved_from_week, r.customer_id, r.product_id, r.qty, r.unit);
end;
$$;

create or replace function public.confirm_request(p_request uuid, p_qty numeric default null)
returns void
language plpgsql
set search_path = ''
as $$
declare
  r public.order_requests;
begin
  if not (public.can_change('orders') or public.can_change('calls')) then
    raise exception 'You don''t have permission to change orders.' using errcode = '42501';
  end if;
  delete from public.order_requests where id = p_request returning * into r;
  if r.id is null then
    raise exception 'That request isn''t there any more.' using errcode = 'P0002';
  end if;
  if coalesce(p_qty, r.qty) > 0 then
    perform public.add_to_order(r.week_id, r.customer_id, r.product_id, coalesce(p_qty, r.qty), r.unit);
  end if;
end;
$$;

create or replace function public.box_on_order(p_order uuid, p_product text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.order_lines l
    join public.products p on p.id = l.product_id
    join public.products me on me.id = p_product
    where l.order_id = p_order
      and case when l.only_if_extra then coalesce(l.fill_qty, 0) else l.qty end > 0
      and (l.product_id = p_product or (btrim(me.packed_with) <> '' and p.packed_with = me.packed_with))
  );
$$;

CREATE OR REPLACE FUNCTION public.fill_cut_set(p_set uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_before jsonb;
  v_week date;
  v_lambs int;
  v_sort int;
  v_added int := 0;
  v_requested int := 0;
  v_most numeric;
  r record;
begin
  if not (public.can_change('cutsheet')) then
    raise exception 'You don''t have permission to change the cut sheet.' using errcode = '42501';
  end if;

  select s.week_id, s.lambs into v_week, v_lambs from public.cut_sets s where s.id = p_set for update;
  if v_week is null then
    raise exception 'That set no longer exists.' using errcode = 'P0002';
  end if;
  v_before := public.cut_set_snapshot(p_set);

  select coalesce(max(sort), -1) into v_sort from public.cut_set_lines where set_id = p_set;

  select count(*) into v_requested
  from public.cut_set_customers c
  join public.order_requests q on q.customer_id = c.customer_id and q.week_id = v_week
  where c.set_id = p_set;

  for r in
    select pc.cut_spec_id,
      ceil(sum(x.qty / pc.units_per_cut)) as qty
    from public.cut_set_customers c
    join (
      select o.customer_id, l.product_id,
        public.line_will_get(l.qty, l.unit, l.only_if_extra, l.fill_qty, p.unit, p.lb_per_unit) as qty
      from public.orders o
      join public.order_lines l on l.order_id = o.id
      join public.products p on p.id = l.product_id
      where o.week_id = v_week
      union all
      select q.customer_id, q.product_id, public.qty_in_product_unit(q.qty, q.unit, p.unit, p.lb_per_unit)
      from public.order_requests q
      join public.products p on p.id = q.product_id
      where q.week_id = v_week
    ) x on x.customer_id = c.customer_id
    join public.products p on p.id = x.product_id
    join public.product_cut_specs pc on pc.product_id = p.id
    where c.set_id = p_set
    group by pc.cut_spec_id
    having ceil(sum(x.qty / pc.units_per_cut)) > 0
    order by min(p.sort), min(pc.sort)
  loop
    update public.cut_set_lines
    set qty = coalesce(qty, 0) + r.qty
    where id = (
      select id from public.cut_set_lines
      where set_id = p_set and kind = 'line' and cut_spec_id = r.cut_spec_id
      order by sort limit 1
    );
    if not found then
      v_sort := v_sort + 1;
      insert into public.cut_set_lines (set_id, kind, cut_spec_id, qty, sort)
      values (p_set, 'line', r.cut_spec_id, r.qty, v_sort);
    end if;
    v_added := v_added + 1;
  end loop;

  if coalesce(v_lambs, 0) = 0 then
    select max(t.used) into v_most
    from (
      select u.part_id, sum(coalesce(l.qty, 0) * u.mult) as used
      from public.cut_set_lines l
      left join public.cut_specs sp on sp.id = l.cut_spec_id
      cross join lateral public.cut_use_parts(coalesce(sp.use_type, l.use_type), l.shank_on) u
      where l.set_id = p_set and l.kind = 'line'
      group by u.part_id
    ) t;
    if coalesce(v_most, 0) > 0 then
      update public.cut_sets set lambs = ceil(v_most / 2) where id = p_set;
    end if;
  end if;

  update public.cut_sets set filled_week = v_week where id = p_set;
  return jsonb_build_object('added', v_added, 'before', v_before, 'requested', v_requested);
end;
$function$;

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

create or replace function public.invoice_fingerprint(p_week date, p_customer uuid)
returns text
language sql
stable
set search_path = ''
as $$
  select md5(
    coalesce((
      select string_agg(w.id::text || ':' || w.product_id || ':' || w.weight::text, '|' order by w.id)
      from public.packing_weights w
      join public.orders o on o.id = w.order_id
      where o.week_id = p_week and o.customer_id = p_customer
    ), '') || '#' ||
    coalesce((
      select string_agg(l.product_id || ':' || coalesce(l.packed_qty::text, '-'), '|' order by l.product_id)
      from public.packing_lines l
      join public.orders o on o.id = l.order_id
      where o.week_id = p_week and o.customer_id = p_customer
    ), '') || '#' ||
    coalesce((
      select string_agg(l.product_id || ':' || l.qty::text
        || case when l.only_if_extra then ':x' || coalesce(l.fill_qty::text, '0') else '' end, '|' order by l.product_id)
      from public.order_lines l
      join public.orders o on o.id = l.order_id
      where o.week_id = p_week and o.customer_id = p_customer
    ), '') || '#' ||
    coalesce((
      select string_agg(p.id || ':' || p.price_unit || ':' || p.packed_with, '|' order by p.id)
      from public.products p
      where p.id in (
        select w.product_id from public.packing_weights w
        join public.orders o on o.id = w.order_id
        where o.week_id = p_week and o.customer_id = p_customer
        union
        select l.product_id from public.packing_lines l
        join public.orders o on o.id = l.order_id
        where o.week_id = p_week and o.customer_id = p_customer
        union
        select l.product_id from public.order_lines l
        join public.orders o on o.id = l.order_id
        where o.week_id = p_week and o.customer_id = p_customer
      )
    ), '')
  );
$$;

drop function if exists public.set_order_freezer(date, uuid, jsonb, boolean);
drop function if exists public.add_freezer_to_line(date, uuid, text, numeric);
drop function if exists public.line_to_cut(numeric, text, boolean, numeric, numeric, text, numeric);
drop trigger if exists order_lines_freezer_fit on public.order_lines;
drop function if exists public.order_lines_freezer_fit();
-- Ask views without the freezer part (before the columns go).
drop view if exists ai.order_lines;
create view ai.order_lines as
  select order_id, product_id, qty, unit, only_if_extra, fill_qty, fill_chosen, fill_locked
  from public.order_lines;
drop view if exists ai.order_requests;
create view ai.order_requests as
  select id, week_id, customer_id, product_id, qty, unit, requested_at, requested_by, moved_from_week
  from public.order_requests;
-- Dropping a view drops its grants: give each reader back what its role allows.
select ai_private.sync_reader_grants();
alter table public.order_requests drop column if exists freezer_qty;
alter table public.order_lines drop column if exists freezer_qty;
