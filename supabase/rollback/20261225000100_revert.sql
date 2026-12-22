-- Undoes 20261225000100_box_sizes.sql: back to the sizes on 12/21/26 just
-- before it. Le Trim's 40 lb and stew's 10 lb box were already set by then,
-- so they stay.

update public.products set order_step = 1 where id in ('cp-stew-meat', 'cp-ground-5');
update public.product_box_limits set max_count = 9, max_lb = 45, status = 'ok' where product_id = 'cp-ground-5' and box_type_id = 'mvm';
update public.product_box_limits set max_count = 37 where product_id = 'cp-ground-1' and box_type_id = 'roll-stock';
alter table public.products drop column fold_in_lb;
