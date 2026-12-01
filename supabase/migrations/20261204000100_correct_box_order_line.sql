-- Changing a box's product can also fix the order line (Lucas, 12/1/26).
--
-- Key City's 25.55 lb box was scanned as Chops 4 pk but was Labeled Chops,
-- and Key City had ordered Labeled Chops: the order line was wrong too.
-- Changing only the box left Chops 4 pk with nothing packed (then marked
-- short) and the box as an extra. Now correct_box_product takes
-- p_order_line: true also changes the order's line for the box's old
-- product to the new product, same quantity, and moves its packing mark
-- (a "short" mark is dropped: the line has this box now).
--
-- Only when it's safe: the order has a line for the old product, none for
-- the new one (or anything packed with it), and no other box of the old
-- product. Needs Change on Orders as well as Packing. The box's own change
-- is as before.
--
-- No new tables or foreign keys. The old three-argument function is
-- replaced (a fourth argument with a default would make calls ambiguous).
--
-- Undo: supabase/rollback/20261204000100_revert.sql

drop function if exists public.correct_box_product(uuid, text, text);

create or replace function public.correct_box_product(p_box uuid, p_product text, p_reason text, p_order_line boolean default false)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  w record;
  v_label text;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_slot int;
begin
  if not public.can_change('packing') then
    raise exception 'You don''t have permission to change boxes.' using errcode = '42501';
  end if;
  if v_reason = '' then
    raise exception 'Type why the product is changing.' using errcode = '22023';
  end if;
  select pw.id, pw.order_id, pw.product_id, pw.label_product_id, pw.slot, o.week_id, o.customer_id into w
  from public.packing_weights pw
  left join public.orders o on o.id = pw.order_id
  where pw.id = p_box;
  if w.id is null then
    raise exception 'That box is gone.' using errcode = 'P0002';
  end if;
  if not exists (select 1 from public.products where id = p_product) then
    raise exception 'Pick a product.' using errcode = '22023';
  end if;
  if w.order_id is not null and exists (
    select 1 from public.invoices i
    where i.week_id = w.week_id and i.customer_id = w.customer_id and i.status in ('finalized', 'sent')
  ) then
    raise exception 'This store''s invoice is finalized. Reopen the invoice first.' using errcode = 'P0001';
  end if;

  v_label := coalesce(w.label_product_id, w.product_id);

  -- The order was wrong too: its line for the old product becomes the new one.
  if coalesce(p_order_line, false) and p_product is distinct from w.product_id then
    if not public.can_change('orders') then
      raise exception 'You don''t have permission to change orders.' using errcode = '42501';
    end if;
    if w.order_id is null then
      raise exception 'This box isn''t on an order.' using errcode = 'P0001';
    end if;
    if not exists (select 1 from public.order_lines where order_id = w.order_id and product_id = w.product_id) then
      raise exception 'The order has no line for this box''s product.' using errcode = 'P0001';
    end if;
    if public.box_on_order(w.order_id, p_product) or exists (
      select 1 from public.order_lines where order_id = w.order_id and product_id = p_product
    ) then
      raise exception 'The order already has that product. Change the box only.' using errcode = 'P0001';
    end if;
    if exists (
      select 1 from public.packing_weights x
      where x.order_id = w.order_id and x.product_id = w.product_id and x.id <> p_box
    ) then
      raise exception 'Other boxes are packed for that line. Change the box only, or fix the order on Orders.' using errcode = 'P0001';
    end if;

    perform set_config('uvl.source', 'order line changed with a box (Packing): ' || v_reason, true);
    update public.order_lines set product_id = p_product
    where order_id = w.order_id and product_id = w.product_id;
    delete from public.packing_lines
    where order_id = w.order_id and product_id = w.product_id and shorted;
    update public.packing_lines set product_id = p_product
    where order_id = w.order_id and product_id = w.product_id
      and not exists (select 1 from public.packing_lines y where y.order_id = w.order_id and y.product_id = p_product);
  end if;

  perform set_config('uvl.source', 'box product corrected (Packing): ' || v_reason, true);

  -- Back to what the label says: no longer a correction.
  if p_product = v_label then
    update public.packing_weights
    set product_id = p_product, label_product_id = null,
        corrected_at = null, corrected_by = null, correction_reason = null,
        off_order = w.order_id is not null and not public.box_on_order(w.order_id, p_product)
    where id = p_box;
    return;
  end if;

  v_slot := w.slot;
  if w.order_id is not null and p_product is distinct from w.product_id then
    select coalesce(max(x.slot), 0) + 1 into v_slot
    from public.packing_weights x where x.order_id = w.order_id and x.product_id = p_product;
  end if;
  update public.packing_weights
  set product_id = p_product,
      label_product_id = v_label,
      corrected_at = now(),
      corrected_by = auth.uid(),
      correction_reason = v_reason,
      off_order = w.order_id is not null and not public.box_on_order(w.order_id, p_product),
      extra_ok_by = null,
      extra_ok_at = null,
      slot = v_slot,
      label_no = case when p_product is distinct from w.product_id then null else label_no end
  where id = p_box;
end;
$$;
revoke execute on function public.correct_box_product(uuid, text, text, boolean) from public, anon;
grant execute on function public.correct_box_product(uuid, text, text, boolean) to authenticated, service_role;
