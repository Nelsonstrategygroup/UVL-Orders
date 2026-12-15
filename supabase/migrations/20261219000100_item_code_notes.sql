-- Item code notes, and PCC's shanks all billed as 3001 (12/15/26).
--
-- 1. customer_item_codes.note: a note for whoever keeps the codes, shown in
--    Setup only. Never printed on an invoice (invoice_requirements_for()
--    doesn't read it).
-- 2. PCC has an item number only for Front Shanks. Until PCC gives us codes
--    for the others, Hind Shanks and Mixed Shanks print as 3001 UVL LAMB
--    FRONT SHANKS on PCC invoices (Lucas, 12/15/26). Front Shanks and Mixed
--    Shanks already had that code (saved 12/13); Hind Shanks gets a new row.
--    Hind Shanks and Mixed Shanks get the note "Temporary: PCC has no code
--    for this yet (12/15/26)."
--
-- Two of our products may share one customer item number: nothing stops it
-- (the one-active-row rule is per customer and OUR product). Invoice lines
-- stay one per our product, with their own price, weight and cases.
--
-- Finalized and sent invoices keep the codes they were finalized with
-- (invoices.requirements), so they don't change. Drafts read today's codes.
--
-- No foreign key added. Labeled Hind Shanks is left alone (PCC has never
-- ordered it).
--
-- Undo: supabase/rollback/20261219000100_revert.sql

alter table public.customer_item_codes
  add column note text not null default '' check (length(note) <= 300);
comment on column public.customer_item_codes.note is
  'A note for whoever keeps the codes. Shown in Setup only, never on an invoice (12/15/26).';

do $$
declare
  v_pcc uuid;
  v_note constant text := 'Temporary: PCC has no code for this yet (12/15/26).';
begin
  select id into v_pcc from public.customers where name = 'PCC' and parent_customer_id is null;
  if v_pcc is null then
    return;
  end if;

  if exists (select 1 from public.products where id = 'cp-hind-shanks')
     and not exists (select 1 from public.customer_item_codes where customer_id = v_pcc and product_id = 'cp-hind-shanks' and active) then
    insert into public.customer_item_codes (customer_id, product_id, item_no, item_name, note)
    values (v_pcc, 'cp-hind-shanks', '3001', 'UVL LAMB FRONT SHANKS', v_note);
  end if;

  update public.customer_item_codes k
  set note = v_note
  from public.products p
  where p.id = k.product_id
    and k.customer_id = v_pcc
    and k.active
    and k.item_no = '3001'
    and p.name in ('Hind Shanks', 'Mixed Shanks')
    and k.note = '';
end;
$$;
