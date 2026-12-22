-- Fixed box sizes (Lucas, 12/21/26). SPEC 12.3 and 12.8.
--
-- 1. products.fold_in_lb: a remainder this small goes in the last full box
--    instead of a box of its own (null: never). Le Trim: 5 lb, so 45 lb is one
--    box and 85 lb is 40 + 45. Still never over the box cap.
-- 2. Le Trim: 40 lb at most in an MVM box (already set on 12/21; kept here).
-- 3. Stew Meat: 10 lb boxes only (already set on 12/21), ordered by 10 lb.
-- 4. Ground Lamb 5 lb: 30 lb (6 packs) to the case, never an MVM box; ordered
--    by 6 packs.
-- 5. Ground Lamb 1 lb: 36 or 18 to the case (Roll Stock was 37).
--
-- order_step only sets + and - and a gentle note; no amount is blocked.
-- Changes no order, box, price or invoice. Labels not yet printed follow the
-- new sizes.
--
-- Undo: supabase/rollback/20261225000100_revert.sql

alter table public.products
  add column fold_in_lb numeric constraint products_fold_in_lb_check check (fold_in_lb is null or (fold_in_lb > 0 and fold_in_lb <= 20));
comment on column public.products.fold_in_lb is
  'Pounds left over, up to this many, go in the last full box instead of one of their own (Le Trim 5). Null: never. The box cap still holds.';

do $$
begin
  perform set_config('uvl.source', 'Fixed box sizes (Lucas 12/21/26)', true);
  update public.products set fold_in_lb = 5 where id = 'cp-le-trim';
  update public.products set order_step = 10 where id = 'cp-stew-meat';
  update public.products set order_step = 6 where id = 'cp-ground-5';

  update public.product_box_limits set max_count = 40, max_lb = null, status = 'ok' where product_id = 'cp-le-trim' and box_type_id = 'mvm';
  update public.product_box_limits set max_count = 10, max_lb = null, status = 'ok' where product_id = 'cp-stew-meat' and box_type_id = 'baby';
  update public.product_box_limits set max_count = null, max_lb = null, status = 'does_not_fit' where product_id = 'cp-stew-meat' and box_type_id <> 'baby';
  update public.product_box_limits set max_count = null, max_lb = null, status = 'does_not_fit' where product_id = 'cp-ground-5' and box_type_id = 'mvm';
  update public.product_box_limits set max_count = 6, max_lb = null, status = 'ok' where product_id = 'cp-ground-5' and box_type_id = 'roll-stock';
  update public.product_box_limits set max_count = 36, max_lb = null, status = 'ok' where product_id = 'cp-ground-1' and box_type_id = 'roll-stock';
  update public.product_box_limits set max_count = 18, max_lb = null, status = 'ok' where product_id = 'cp-ground-1' and box_type_id = 'white';
end $$;
