-- Undo 20261219000100_item_code_notes.sql: PCC's Hind Shanks code is turned
-- off (codes are never deleted; Hind Shanks prints our name again and is
-- warned about), and the note column is dropped. Mixed Shanks keeps 3001, as
-- it had before 12/15/26.

update public.customer_item_codes k
set active = false
from public.customers c
where c.id = k.customer_id
  and c.name = 'PCC' and c.parent_customer_id is null
  and k.product_id = 'cp-hind-shanks'
  and k.item_no = '3001'
  and k.active;

alter table public.customer_item_codes drop column if exists note;
