-- Order lines filled from the freezer (Lucas, 12/10-11/26).
--
-- Christmas week: a few customers (Emerson and others) want product that
-- will come out of the freezer. Entered as normal lines it went on the cut
-- sheet and Mohawk would cut lambs for it. Now part (or all) of a line can
-- be "From freezer": order_lines.freezer_qty, in the line's own unit, never
-- more than the line. Fresh is the rest.
--
-- The freezer part:
-- - stays on the customer's order: order sheets, box labels (their own
--   "From freezer" sheet), Packing, the manifest, shipping documents and the
--   invoice, the same as a fresh line;
-- - doesn't count toward the lamb count, the carcass balance, the cut sheet
--   or "Put these on this set" (worked out in the app, lib/weekCalc.ts, and
--   here in fill_cut_set);
-- - is a firm order even when the line is "Only if extra" (Lucas): then the
--   fresh part fills from extras and the freezer part goes out regardless;
-- - holds that freezer stock (Freezer, "Held for orders"), worked out in the
--   app, not stored.
--
-- "Move to next week" and confirming the request carry the freezer amount
-- (order_requests.freezer_qty). Blank everywhere means all fresh, so nothing
-- changes for existing orders. Sale prices, closed weeks, the freezer value
-- and Packing's "Put in freezer" are untouched. No new tables, no new
-- foreign keys.
--
-- Undo: supabase/rollback/20261213000100_revert.sql

alter table public.order_lines
  add column freezer_qty numeric check (freezer_qty > 0);
comment on column public.order_lines.freezer_qty is
  'From freezer: how much of this line comes out of the freezer, in the line''s unit (never more than qty). Doesn''t count toward the lamb count or the cut sheet. Blank: all fresh.';

alter table public.order_requests
  add column freezer_qty numeric check (freezer_qty > 0);
comment on column public.order_requests.freezer_qty is
  'From freezer: carried from a line moved to next week, put back on the line when confirmed. Blank: all fresh.';

-- ---------------------------------------------------------------------------
-- The freezer part is never more than the line, and 0 means none. A line
-- made smaller takes its freezer part down with it.
-- ---------------------------------------------------------------------------
create or replace function public.order_lines_freezer_fit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.freezer_qty is not null and new.freezer_qty <= 0 then
    new.freezer_qty := null;
  end if;
  if new.freezer_qty is not null and new.freezer_qty > new.qty then
    new.freezer_qty := new.qty;
  end if;
  return new;
end;
$$;
create trigger order_lines_freezer_fit before insert or update of qty, freezer_qty on public.order_lines
  for each row execute function public.order_lines_freezer_fit();

-- ---------------------------------------------------------------------------
-- Set the freezer part of a customer's lines for the week: {product: amount}
-- (null or 0: all fresh). With p_replace, every line not named goes back to
-- all fresh ("Same as last week" copies last week's freezer parts).
-- Runs as the person, so Row Level Security applies.
-- ---------------------------------------------------------------------------
create or replace function public.set_order_freezer(p_week date, p_customer uuid, p_freezer jsonb, p_replace boolean default false)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_order uuid;
begin
  if not (public.can_change('orders') or public.can_change('calls')) then
    raise exception 'You don''t have permission to change orders.' using errcode = '42501';
  end if;
  select o.id into v_order from public.orders o where o.week_id = p_week and o.customer_id = p_customer;
  if v_order is null then
    return;
  end if;
  update public.order_lines l
  set freezer_qty = nullif(greatest(coalesce((p_freezer ->> l.product_id)::numeric, 0), 0), 0)
  where l.order_id = v_order
    and (p_replace or p_freezer ? l.product_id)
    and l.freezer_qty is distinct from nullif(greatest(coalesce((p_freezer ->> l.product_id)::numeric, 0), 0), 0);
end;
$$;
revoke execute on function public.set_order_freezer(date, uuid, jsonb, boolean) from public, anon;
grant execute on function public.set_order_freezer(date, uuid, jsonb, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- What a line asks Mohawk to cut, in the product's own unit: an only-if-extra
-- line what it will get from extras; any other line what was ordered less
-- its freezer part.
-- ---------------------------------------------------------------------------
create or replace function public.line_to_cut(p_qty numeric, p_unit text, p_extra boolean, p_fill numeric, p_freezer numeric, p_product_unit text, p_lb_per_unit numeric)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case when p_extra then coalesce(p_fill, 0)
    else public.qty_in_product_unit(greatest(p_qty - coalesce(p_freezer, 0), 0), p_unit, p_product_unit, p_lb_per_unit) end;
$$;
revoke execute on function public.line_to_cut(numeric, text, boolean, numeric, numeric, text, numeric) from public, anon;
grant execute on function public.line_to_cut(numeric, text, boolean, numeric, numeric, text, numeric) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- "Move to next week" carries the freezer part; Undo and Confirm put it back.
-- ---------------------------------------------------------------------------
create or replace function public.move_line_to_next_week(p_week date, p_customer uuid, p_product text)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_qty numeric;
  v_unit text;
  v_freezer numeric;
  v_id uuid;
begin
  if not (public.can_change('orders') or public.can_change('calls')) then
    raise exception 'You don''t have permission to change orders.' using errcode = '42501';
  end if;
  delete from public.order_lines l
  using public.orders o
  where o.id = l.order_id and o.week_id = p_week and o.customer_id = p_customer and l.product_id = p_product
  returning l.qty, l.unit, l.freezer_qty into v_qty, v_unit, v_freezer;
  if v_qty is null then
    raise exception 'That line isn''t on this week''s order any more.' using errcode = 'P0002';
  end if;
  insert into public.weeks (id) values (p_week + 7) on conflict (id) do nothing;
  insert into public.order_requests (week_id, customer_id, product_id, qty, unit, moved_from_week, freezer_qty)
  values (p_week + 7, p_customer, p_product, v_qty, v_unit, p_week, v_freezer)
  returning id into v_id;
  return v_id;
end;
$$;

-- After add_to_order: add a request's freezer part to the line (the line's
-- trigger keeps it within the line).
create or replace function public.add_freezer_to_line(p_week date, p_customer uuid, p_product text, p_freezer numeric)
returns void
language sql
set search_path = ''
as $$
  update public.order_lines l
  set freezer_qty = coalesce(l.freezer_qty, 0) + p_freezer
  from public.orders o
  where o.id = l.order_id and o.week_id = p_week and o.customer_id = p_customer and l.product_id = p_product
    and coalesce(p_freezer, 0) > 0;
$$;
revoke execute on function public.add_freezer_to_line(date, uuid, text, numeric) from public, anon;
grant execute on function public.add_freezer_to_line(date, uuid, text, numeric) to authenticated, service_role;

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
  perform public.add_freezer_to_line(r.moved_from_week, r.customer_id, r.product_id, r.freezer_qty);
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
    perform public.add_freezer_to_line(r.week_id, r.customer_id, r.product_id, r.freezer_qty);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- A box on this order: an only-if-extra line with a freezer part is on the
-- order even when it gets nothing from extras. Otherwise as in 20261123000100.
-- ---------------------------------------------------------------------------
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
      and case when l.only_if_extra then coalesce(l.fill_qty, 0) + coalesce(l.freezer_qty, 0) else l.qty end > 0
      and (l.product_id = p_product or (btrim(me.packed_with) <> '' and p.packed_with = me.packed_with))
  );
$$;

-- ---------------------------------------------------------------------------
-- "Put these on this set": the freezer part isn't cut. Otherwise as in
-- 20261109000100.
-- ---------------------------------------------------------------------------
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
        public.line_to_cut(l.qty, l.unit, l.only_if_extra, l.fill_qty, l.freezer_qty, p.unit, p.lb_per_unit) as qty
      from public.orders o
      join public.order_lines l on l.order_id = o.id
      join public.products p on p.id = l.product_id
      where o.week_id = v_week
      union all
      select q.customer_id, q.product_id,
        public.line_to_cut(q.qty, q.unit, false, null, q.freezer_qty, p.unit, p.lb_per_unit)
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

-- ---------------------------------------------------------------------------
-- Invoices: an only-if-extra line's freezer part is ordered too. Otherwise
-- as in 20261204000300; firm lines read exactly as before.
-- ---------------------------------------------------------------------------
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
revoke execute on function public.invoice_lines_from_packing(date, uuid) from public, anon;
grant execute on function public.invoice_lines_from_packing(date, uuid) to authenticated, service_role;

-- The draft's fingerprint covers the freezer part (lines without one read exactly as before).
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
        || case when l.only_if_extra then ':x' || coalesce(l.fill_qty::text, '0') else '' end
        || case when l.freezer_qty is not null then ':f' || l.freezer_qty::text else '' end, '|' order by l.product_id)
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

-- Ask reads the freezer part too (the views list their columns; a new one goes on the end).
create or replace view ai.order_lines as
  select order_id, product_id, qty, unit, only_if_extra, fill_qty, fill_chosen, fill_locked, freezer_qty
  from public.order_lines;
create or replace view ai.order_requests as
  select id, week_id, customer_id, product_id, qty, unit, requested_at, requested_by, moved_from_week, freezer_qty
  from public.order_requests;
