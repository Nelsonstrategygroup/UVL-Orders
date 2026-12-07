-- Undoes 20261207000100_deleted_records.sql.
--
-- WARNING: dropping deleted_records loses every saved copy of a deleted row.
-- Save it first:  select * from public.deleted_records;  (or a JSON backup).

drop function if exists public.restored_boxes(date);
drop function if exists public.restore_deleted_record(uuid);
drop function if exists public.delete_box(uuid, uuid, text);
drop function if exists public.schema_version();
drop table if exists public.deleted_records;
drop function if exists public.deleted_records_guard();
drop function if exists public.deleted_records_no_truncate();

-- The two packing_weights triggers as they were (20261015000100, 20261123000100).
create or replace function public.stamp_packing_weight()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.created_by := coalesce(auth.uid(), new.created_by);
  return new;
end;
$$;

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
