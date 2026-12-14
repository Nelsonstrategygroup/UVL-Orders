-- Undo 20261217000100_product_spoken_name.sql: spoken names are dropped. The
-- ai view loses the column first (it can't be replaced with fewer columns).

drop view if exists ai.products;
create view ai.products as
  select id, name, short_name, label_name, unit, alt_unit, lb_per_unit, pieces_per_pack, order_step,
         group_name, packed_with, draws_from, fills_product_id, price_unit, per_box, fresh_only,
         counts_toward_lambs, not_lamb, carcass, fill_note, active, confirmed, mohawk_item_no,
         box_lb_min, box_lb_max, note, sort
  from public.products;
select ai_private.sync_reader_grants();
alter table public.products drop column if exists spoken_name;
