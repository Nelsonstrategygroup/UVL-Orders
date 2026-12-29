-- Undoes 20261230000200_retire_pet_mix.sql: Pet Mix is offered again, and its
-- name no longer leads to Organ Grind. The box size notes get their sentence back.

do $$
declare
  v_og text;
begin
  perform set_config('uvl.source', 'undo: Pet Mix folded into Organ Grind', true);
  update public.products set active = true where id = 'cp-pet';
  select id into v_og from public.products where name = 'Organ Grind';
  delete from public.product_aliases where product_id = v_og and alias in ('Pet Mix', 'Petmix');
  update public.product_box_limits
  set note = note || ' May be the same product as Pet Mix.'
  where product_id = v_og and note like 'Sheet says 35 and 18;%One case per box.';
end $$;
