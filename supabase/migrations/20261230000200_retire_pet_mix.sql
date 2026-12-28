-- Pet Mix is Organ Grind (Lucas, 12/28/26). SPEC 32.
--
-- The same product under two names; USDA requires "Organ Grind". Pet Mix is
-- turned off, not deleted, so its two old box labels and its history still
-- read. "Pet Mix" becomes another name for Organ Grind: order search, voice
-- orders and Ask all lead there. The box size notes no longer wonder whether
-- they're the same product.
--
-- Moves no records: on 12/28/26 nothing was on Pet Mix (no order line, box,
-- freezer stock or invoice line). If something has been put on it since, this
-- stops, so a person can look at it first.
--
-- Changes no price, box size, order, box, invoice or freezer value.
--
-- Undo: supabase/rollback/20261230000200_revert.sql

do $$
declare
  v_og text;
  v_found text;
begin
  perform set_config('uvl.source', 'Pet Mix folded into Organ Grind (Lucas 12/28/26)', true);

  select string_agg(t || ': ' || n, ', ') into v_found from (
    select 'order_lines' t, count(*) n from public.order_lines where product_id = 'cp-pet'
    union all select 'order_requests', count(*) from public.order_requests where product_id = 'cp-pet'
    union all select 'packing_lines', count(*) from public.packing_lines where product_id = 'cp-pet'
    union all select 'packing_weights', count(*) from public.packing_weights where 'cp-pet' in (product_id, label_product_id)
    union all select 'freezer_boxes', count(*) from public.freezer_boxes where product_id = 'cp-pet'
    union all select 'freezer_log', count(*) from public.freezer_log where product_id = 'cp-pet'
    union all select 'half_whole_choices', count(*) from public.half_whole_choices where product_id = 'cp-pet'
    union all select 'invoice_lines', count(*) from public.invoice_lines where product_id = 'cp-pet'
    union all select 'prices', count(*) from public.prices where product_id = 'cp-pet'
    union all select 'gtin_products', count(*) from public.gtin_products where product_id = 'cp-pet'
    union all select 'voice_drafts', count(*) from public.voice_drafts where status = 'pending' and lines::text like '%"cp-pet"%'
  ) x where n > 0;
  if v_found is not null then
    raise exception 'Pet Mix is in use (%). Move those to Organ Grind first.', v_found;
  end if;

  -- Organ Grind was added in the app, so its id isn't fixed. A new, empty database has neither product.
  select id into v_og from public.products where name = 'Organ Grind' and active;
  if v_og is null then
    if exists (select 1 from public.products where id = 'cp-pet') then
      raise exception 'Pet Mix is here but Organ Grind is not. Nothing was changed.';
    end if;
    return;
  end if;

  update public.products set active = false where id = 'cp-pet' and active;

  insert into public.product_aliases (product_id, alias)
  values (v_og, 'Pet Mix'), (v_og, 'Petmix')
  on conflict do nothing;

  update public.product_box_limits
  set note = btrim(replace(note, 'May be the same product as Pet Mix.', ''))
  where product_id = v_og and note like '%May be the same product as Pet Mix.%';
end $$;
