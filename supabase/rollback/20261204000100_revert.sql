-- Undo 20261204000100_correct_box_order_line: back to the three-argument
-- correct_box_product from 20261123000200 (box only, no order line).

drop function if exists public.correct_box_product(uuid, text, text, boolean);

create or replace function public.correct_box_product(p_box uuid, p_product text, p_reason text)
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
revoke execute on function public.correct_box_product(uuid, text, text) from public, anon;
grant execute on function public.correct_box_product(uuid, text, text) to authenticated, service_role;
