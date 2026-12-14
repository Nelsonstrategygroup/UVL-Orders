-- Spoken names for products (12/14/26, Lucas): how the voice assistant says a
-- product out loud, set on Setup > Products. Blank means the name, with the
-- usual abbreviations said in full (BNLS = boneless, BI = bone-in,
-- AO = H-out). Only what is said changes: screens, labels and papers keep
-- the name.
--
-- Undo: supabase/rollback/20261217000100_revert.sql

alter table public.products add column spoken_name text not null default ''
  check (length(spoken_name) <= 60);
comment on column public.products.spoken_name is
  'How the voice assistant says the product. Blank: the name, with BNLS, BI and AO said in full.';

-- The words Lucas gave on 12/14 for the abbreviated names, where the product exists.
update public.products p set spoken_name = v.spoken
from (values
  ('BNLS Loins', 'Boneless Loins'),
  ('BNLS Legs', 'Boneless Legs'),
  ('BI Legs', 'Bone-in Legs'),
  ('AO Legs', 'H-out Legs'),
  ('BNLS Shoulder', 'Boneless Shoulder'),
  ('BI Shoulder', 'Bone-in Shoulder'),
  ('Chops 4 pk', 'Chops, 4-pack')
) as v(name, spoken)
where p.name = v.name and p.spoken_name = '';

-- Ask reads it too, so spoken answers can use it (a new column goes on the end).
create or replace view ai.products as
  select id, name, short_name, label_name, unit, alt_unit, lb_per_unit, pieces_per_pack, order_step,
         group_name, packed_with, draws_from, fills_product_id, price_unit, per_box, fresh_only,
         counts_toward_lambs, not_lamb, carcass, fill_note, active, confirmed, mohawk_item_no,
         box_lb_min, box_lb_max, note, sort, spoken_name
  from public.products;
